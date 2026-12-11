import { Injectable } from '@nestjs/common';
import { GrnStatus, MovementType, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { buildDateOnlyRangeFilter } from '../../common/dto/date-range.dto';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { SequenceService } from '../../common/utils/sequence.service';
import {
  colomboDateString,
  formatDateOnly,
  parseDateOnly,
} from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StockService } from '../inventory/stock.service';
import { SupplierLedgerService } from '../suppliers/supplier-ledger.service';
import {
  CreateSupplierReturnDto,
  ListSupplierReturnsQueryDto,
} from './dto/supplier-returns.dto';

function moneyNum(v: Prisma.Decimal | number | string): number {
  return Number(moneyRound2(v).toFixed(2));
}

function qtyNum(v: Prisma.Decimal | number | string): number {
  return Number(new Prisma.Decimal(v).toFixed(3));
}

@Injectable()
export class SupplierReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly periodGuard: PeriodGuardService,
    private readonly stockService: StockService,
    private readonly supplierLedgerService: SupplierLedgerService,
    private readonly auditService: AuditService,
  ) {}

  private serializeReturn(row: {
    id: string;
    returnNumber: string;
    supplierId: string;
    grnId: string | null;
    returnDate: Date;
    reason: string;
    total: Prisma.Decimal;
    status: string;
    notes: string | null;
    createdAt: Date;
    supplier?: { id: string; supplierCode: string; name: string };
    grn?: { id: string; grnNumber: string } | null;
    items?: Array<{
      id: string;
      variantId: string;
      quantity: Prisma.Decimal;
      unitCost: Prisma.Decimal;
      variant?: {
        id: string;
        sku: string;
        label: string | null;
        product: { id: string; name: string };
      };
    }>;
  }) {
    return {
      id: row.id,
      returnNumber: row.returnNumber,
      supplierId: row.supplierId,
      supplier: row.supplier,
      grnId: row.grnId,
      grn: row.grn ?? null,
      returnDate: formatDateOnly(row.returnDate),
      reason: row.reason,
      total: moneyNum(row.total),
      status: row.status,
      notes: row.notes,
      createdAt: row.createdAt,
      ...(row.items
        ? {
            items: row.items.map((item) => ({
              id: item.id,
              variantId: item.variantId,
              variant: item.variant,
              quantity: qtyNum(item.quantity),
              unitCost: moneyNum(item.unitCost),
              lineTotal: moneyNum(item.quantity.times(item.unitCost)),
            })),
          }
        : {}),
    };
  }

  async list(query: ListSupplierReturnsQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const returnDate = buildDateOnlyRangeFilter(query.from, query.to);

    const where: Prisma.SupplierReturnWhereInput = {
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(returnDate ? { returnDate } : {}),
    };

    const orderBy = parseSort(
      query.sort,
      { returnDate: 'returnDate', returnNumber: 'returnNumber', createdAt: 'createdAt' },
      { returnDate: 'desc' },
    );

    const [rows, total] = await Promise.all([
      this.prisma.supplierReturn.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          supplier: { select: { id: true, supplierCode: true, name: true } },
          grn: { select: { id: true, grnNumber: true } },
        },
      }),
      this.prisma.supplierReturn.count({ where }),
    ]);

    return paginatedResult(
      rows.map((r) => this.serializeReturn(r)),
      total,
      page,
      limit,
    );
  }

  async getById(id: string) {
    const row = await this.prisma.supplierReturn.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, supplierCode: true, name: true } },
        grn: { select: { id: true, grnNumber: true } },
        items: {
          include: {
            variant: {
              select: {
                id: true,
                sku: true,
                label: true,
                product: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });
    if (!row) {
      throw AppError.notFound(`SupplierReturn ${id} not found`);
    }
    return this.serializeReturn(row);
  }

  async create(dto: CreateSupplierReturnDto, actor: AuthUser) {
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: dto.supplierId, deletedAt: null },
      select: { id: true },
    });
    if (!supplier) {
      throw AppError.notFound(`Supplier ${dto.supplierId} not found`);
    }

    const grn = dto.grnId
      ? await this.prisma.grn.findUnique({
          where: { id: dto.grnId },
          include: { items: true },
        })
      : null;

    if (dto.grnId) {
      if (!grn) {
        throw AppError.notFound(`GRN ${dto.grnId} not found`);
      }
      if (grn.supplierId !== dto.supplierId || grn.status !== GrnStatus.POSTED) {
        throw AppError.conflict(
          ErrorCodes.CONFLICT,
          'Supplier return GRN must belong to the same supplier and be POSTED',
        );
      }
    }

    const returnDateStr = dto.returnDate ?? colomboDateString();

    const createdId = await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        returnDateStr,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      const variantIds = Array.from(new Set(dto.items.map((i) => i.variantId)));
      const lockedVariants = await this.stockService.lockVariants(tx, variantIds);
      const variantMap = new Map(lockedVariants.map((v) => [v.id, v]));

      const priorReturnedByVariant = new Map<string, Prisma.Decimal>();
      if (grn) {
        const priorRows = await tx.supplierReturnItem.findMany({
          where: {
            supplierReturn: { grnId: grn.id, status: 'POSTED' },
          },
          select: { variantId: true, quantity: true },
        });
        for (const pr of priorRows) {
          const prev = priorReturnedByVariant.get(pr.variantId) ?? new Prisma.Decimal(0);
          priorReturnedByVariant.set(pr.variantId, prev.plus(pr.quantity));
        }
      }

      let total = new Prisma.Decimal(0);
      const resolvedItems: Array<{
        variantId: string;
        quantity: Prisma.Decimal;
        unitCost: Prisma.Decimal;
      }> = [];

      for (const item of dto.items) {
        const variant = variantMap.get(item.variantId)!;
        const qty = toDecimal(item.quantity).toDecimalPlaces(3);
        let unitCost =
          item.unitCost !== undefined ? moneyRound2(item.unitCost) : variant.costPrice;

        if (grn) {
          const grnLines = grn.items.filter((gi) => gi.variantId === item.variantId);
          const acceptedOnGrn = grnLines.reduce(
            (acc, l) => acc.plus(l.acceptedQty),
            new Prisma.Decimal(0),
          );
          if (acceptedOnGrn.lessThanOrEqualTo(0)) {
            throw AppError.validation(
              `Variant ${variant.sku} has no accepted quantity on GRN ${grn.grnNumber}`,
              [{ field: 'items', message: 'Variant not on GRN' }],
            );
          }

          const alreadyReturned =
            priorReturnedByVariant.get(item.variantId) ?? new Prisma.Decimal(0);
          if (alreadyReturned.plus(qty).greaterThan(acceptedOnGrn)) {
            throw AppError.conflict(
              ErrorCodes.CONFLICT,
              `Return qty exceeds remaining returnable GRN qty for ${variant.sku}`,
            );
          }
          priorReturnedByVariant.set(item.variantId, alreadyReturned.plus(qty));

          if (item.unitCost === undefined) {
            unitCost = grnLines[0].effectiveUnitCost;
          }
        }

        total = total.plus(moneyRound2(qty.times(unitCost)));
        resolvedItems.push({ variantId: item.variantId, quantity: qty, unitCost });
      }

      total = moneyRound2(total);
      const returnNumber = await this.sequenceService.next('SUPPLIER_RETURN', tx);

      const ret = await tx.supplierReturn.create({
        data: {
          returnNumber,
          supplierId: dto.supplierId,
          grnId: dto.grnId ?? null,
          returnDate: parseDateOnly(returnDateStr),
          reason: dto.reason.trim(),
          total,
          status: 'POSTED',
          notes: dto.notes?.trim() || null,
          createdBy: actor.id,
          updatedBy: actor.id,
          items: {
            create: resolvedItems,
          },
        },
      });

      for (const ri of resolvedItems) {
        await this.stockService.recordMovement(
          {
            variantId: ri.variantId,
            movementType: MovementType.SUPPLIER_RETURN,
            quantity: ri.quantity.negated(),
            unitCost: ri.unitCost,
            referenceType: 'SupplierReturn',
            referenceId: ret.id,
            reason: `${returnNumber}: ${dto.reason.trim()}`,
            createdBy: actor.id,
          },
          tx,
        );
      }

      await this.supplierLedgerService.recordEntry(
        {
          supplierId: dto.supplierId,
          entryType: 'RETURN',
          amount: total.negated(),
          supplierReturnId: ret.id,
          grnId: dto.grnId ?? null,
          note: `Debit Note ${returnNumber}: ${dto.reason.trim()}`,
          createdBy: actor.id,
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SUPPLIER_RETURN_CREATE',
          entityType: 'SupplierReturn',
          entityId: ret.id,
          after: {
            returnNumber,
            supplierId: dto.supplierId,
            total,
          },
          meta: { important: true },
        },
        tx,
      );

      return ret.id;
    });

    return this.getById(createdId);
  }
}
