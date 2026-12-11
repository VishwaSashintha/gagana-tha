import { Injectable } from '@nestjs/common';
import { CashMovementType, GrnStatus, Prisma, ShiftStatus } from '@prisma/client';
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
import { FilesService } from '../files/files.service';
import { SupplierLedgerService } from '../suppliers/supplier-ledger.service';
import {
  CreateSupplierPaymentDto,
  ListSupplierPaymentsQueryDto,
  VoidSupplierPaymentDto,
} from './dto/supplier-payments.dto';

function moneyNum(v: Prisma.Decimal | number | string): number {
  return Number(moneyRound2(v).toFixed(2));
}

@Injectable()
export class SupplierPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly periodGuard: PeriodGuardService,
    private readonly supplierLedgerService: SupplierLedgerService,
    private readonly filesService: FilesService,
    private readonly auditService: AuditService,
  ) {}

  private serializePayment(row: {
    id: string;
    paymentNumber: string;
    supplierId: string;
    paymentDate: Date;
    amount: Prisma.Decimal;
    paymentMethodId: string;
    reference: string | null;
    shiftId: string | null;
    notes: string | null;
    status: string;
    voidedBy: string | null;
    voidedAt: Date | null;
    voidReason: string | null;
    createdAt: Date;
    supplier?: { id: string; supplierCode: string; name: string };
    paymentMethod?: {
      id: string;
      name: string;
      code: string;
      kind: string;
      affectsCashDrawer: boolean;
    };
    voidedByUser?: { id: string; fullName: string } | null;
    allocations?: Array<{
      id: string;
      grnId: string | null;
      amount: Prisma.Decimal;
      grn?: { id: string; grnNumber: string; payableAmount: Prisma.Decimal } | null;
    }>;
  }) {
    return {
      id: row.id,
      paymentNumber: row.paymentNumber,
      supplierId: row.supplierId,
      supplier: row.supplier,
      paymentDate: formatDateOnly(row.paymentDate),
      amount: moneyNum(row.amount),
      paymentMethodId: row.paymentMethodId,
      paymentMethod: row.paymentMethod,
      reference: row.reference,
      shiftId: row.shiftId,
      notes: row.notes,
      status: row.status,
      voidedBy: row.voidedByUser ?? row.voidedBy,
      voidedAt: row.voidedAt,
      voidReason: row.voidReason,
      createdAt: row.createdAt,
      ...(row.allocations
        ? {
            allocations: row.allocations.map((a) => ({
              id: a.id,
              grnId: a.grnId,
              isAdvance: a.grnId === null,
              amount: moneyNum(a.amount),
              grn: a.grn
                ? {
                    id: a.grn.id,
                    grnNumber: a.grn.grnNumber,
                    payableAmount: moneyNum(a.grn.payableAmount),
                  }
                : null,
            })),
          }
        : {}),
    };
  }

  async list(query: ListSupplierPaymentsQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const paymentDate = buildDateOnlyRangeFilter(query.from, query.to);

    const where: Prisma.SupplierPaymentWhereInput = {
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(paymentDate ? { paymentDate } : {}),
    };

    const orderBy = parseSort(
      query.sort,
      {
        paymentDate: 'paymentDate',
        paymentNumber: 'paymentNumber',
        createdAt: 'createdAt',
      },
      { paymentDate: 'desc' },
    );

    const [rows, total] = await Promise.all([
      this.prisma.supplierPayment.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          supplier: { select: { id: true, supplierCode: true, name: true } },
          paymentMethod: {
            select: {
              id: true,
              name: true,
              code: true,
              kind: true,
              affectsCashDrawer: true,
            },
          },
          allocations: {
            include: {
              grn: { select: { id: true, grnNumber: true, payableAmount: true } },
            },
          },
        },
      }),
      this.prisma.supplierPayment.count({ where }),
    ]);

    return paginatedResult(
      rows.map((r) => this.serializePayment(r)),
      total,
      page,
      limit,
    );
  }

  async getById(id: string) {
    const payment = await this.prisma.supplierPayment.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, supplierCode: true, name: true } },
        paymentMethod: {
          select: {
            id: true,
            name: true,
            code: true,
            kind: true,
            affectsCashDrawer: true,
          },
        },
        voidedByUser: { select: { id: true, fullName: true } },
        allocations: {
          include: {
            grn: { select: { id: true, grnNumber: true, payableAmount: true } },
          },
        },
      },
    });
    if (!payment) {
      throw AppError.notFound(`SupplierPayment ${id} not found`);
    }

    const attachments = await this.prisma.attachment.findMany({
      where: { entityType: 'supplier_payment', entityId: id },
      orderBy: { createdAt: 'desc' },
    });

    return {
      ...this.serializePayment(payment),
      attachments,
    };
  }

  async create(dto: CreateSupplierPaymentDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existing = await this.prisma.supplierPayment.findUnique({
        where: { clientUuid: dto.clientUuid },
      });
      if (existing) {
        return this.getById(existing.id);
      }
    }

    const [supplier, paymentMethod] = await Promise.all([
      this.prisma.supplier.findFirst({
        where: { id: dto.supplierId, deletedAt: null },
        select: { id: true },
      }),
      this.prisma.paymentMethod.findFirst({
        where: { id: dto.paymentMethodId, isActive: true },
      }),
    ]);

    if (!supplier) {
      throw AppError.notFound(`Supplier ${dto.supplierId} not found`);
    }
    if (!paymentMethod) {
      throw AppError.notFound(`PaymentMethod ${dto.paymentMethodId} not found`);
    }

    const totalAmount = moneyRound2(dto.amount);
    const rawAllocations = dto.allocations ?? [];

    const allocatedByGrn = new Map<string, Prisma.Decimal>();
    let allocatedSum = new Prisma.Decimal(0);
    for (const alloc of rawAllocations) {
      const amt = moneyRound2(alloc.amount);
      allocatedSum = allocatedSum.plus(amt);
      const prev = allocatedByGrn.get(alloc.grnId) ?? new Prisma.Decimal(0);
      allocatedByGrn.set(alloc.grnId, prev.plus(amt));
    }

    if (allocatedSum.greaterThan(totalAmount)) {
      throw AppError.validation('Sum of GRN allocations cannot exceed payment amount', [
        { field: 'allocations', message: 'Allocations exceed payment amount' },
      ]);
    }

    const advanceRemainder = moneyRound2(totalAmount.minus(allocatedSum));
    const paymentDateStr = dto.paymentDate ?? colomboDateString();

    const createdId = await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        paymentDateStr,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      for (const [grnId, requestedAlloc] of allocatedByGrn.entries()) {
        const grn = await tx.grn.findUnique({ where: { id: grnId } });
        if (
          !grn ||
          grn.supplierId !== dto.supplierId ||
          grn.status !== GrnStatus.POSTED
        ) {
          throw AppError.validation(
            `GRN ${grnId} must be POSTED and belong to the same supplier`,
            [{ field: 'allocations', message: `Invalid GRN ${grnId}` }],
          );
        }

        const priorAlloc = await tx.supplierPaymentAllocation.aggregate({
          where: { grnId, payment: { status: 'POSTED' } },
          _sum: { amount: true },
        });
        const alreadyPaid = toDecimal(priorAlloc._sum.amount ?? 0);
        const outstanding = moneyRound2(grn.payableAmount.minus(alreadyPaid));

        if (requestedAlloc.greaterThan(outstanding)) {
          throw AppError.conflict(
            ErrorCodes.OVERPAYMENT,
            `Allocation (${requestedAlloc.toFixed(2)}) exceeds GRN ${grn.grnNumber} outstanding balance (${outstanding.toFixed(2)})`,
          );
        }
      }

      let shiftId: string | null = null;
      let cashReasonId: string | null = null;
      if (paymentMethod.affectsCashDrawer) {
        const openShift = await tx.shiftSession.findFirst({
          where: {
            status: ShiftStatus.OPEN,
            ...(actor.branchId ? { register: { branchId: actor.branchId } } : {}),
          },
          orderBy: { openedAt: 'desc' },
        });
        if (!openShift) {
          throw AppError.conflict(
            ErrorCodes.SHIFT_CLOSED,
            'An open POS shift is required to pay a supplier from the cash drawer',
          );
        }
        shiftId = openShift.id;

        const reason = await tx.cashOutReason.findFirst({
          where: {
            isActive: true,
            OR: [{ code: 'SUPPLIER_PAYMENT' }, { isSupplierPayment: true }],
          },
        });
        cashReasonId = reason?.id ?? null;
      }

      const paymentNumber = await this.sequenceService.next('SUPPLIER_PAYMENT', tx);

      const allocRows: Array<{ grnId: string | null; amount: Prisma.Decimal }> = [
        ...Array.from(allocatedByGrn.entries()).map(([grnId, amount]) => ({
          grnId,
          amount,
        })),
        ...(advanceRemainder.greaterThan(0)
          ? [{ grnId: null, amount: advanceRemainder }]
          : []),
      ];

      const payment = await tx.supplierPayment.create({
        data: {
          paymentNumber,
          supplierId: dto.supplierId,
          paymentDate: parseDateOnly(paymentDateStr),
          amount: totalAmount,
          paymentMethodId: paymentMethod.id,
          reference: dto.reference?.trim() || null,
          shiftId,
          notes: dto.notes?.trim() || null,
          status: 'POSTED',
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
          ...(allocRows.length > 0
            ? {
                allocations: {
                  create: allocRows,
                },
              }
            : {}),
        },
      });

      // Cash drawer CASH_OUT WITHOUT creating an Expense row (prevents P&L double counting!)
      if (shiftId) {
        await tx.cashMovement.create({
          data: {
            shiftId,
            movementType: CashMovementType.CASH_OUT,
            amount: totalAmount,
            reasonId: cashReasonId,
            note: `${paymentNumber}: Supplier payment${dto.reference ? ` (${dto.reference})` : ''}`,
            supplierPaymentId: payment.id,
            isSystemGenerated: true,
            occurredAt: new Date(),
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
      }

      await this.supplierLedgerService.recordEntry(
        {
          supplierId: dto.supplierId,
          entryType: 'PAYMENT',
          amount: totalAmount.negated(),
          paymentId: payment.id,
          note: `Payment ${paymentNumber}${advanceRemainder.greaterThan(0) ? ` (Advance: ${advanceRemainder.toFixed(2)})` : ''}`,
          createdBy: actor.id,
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SUPPLIER_PAYMENT_CREATE',
          entityType: 'SupplierPayment',
          entityId: payment.id,
          after: {
            paymentNumber,
            supplierId: dto.supplierId,
            amount: totalAmount,
            advanceAmount: advanceRemainder,
            shiftId,
          },
        },
        tx,
      );

      return payment.id;
    });

    if (dto.receiptFileId) {
      await this.filesService.linkOrphanFiles(
        [dto.receiptFileId],
        'supplier_payment',
        createdId,
      );
    }

    return this.getById(createdId);
  }

  async voidPayment(id: string, dto: VoidSupplierPaymentDto, actor: AuthUser) {
    const existing = await this.prisma.supplierPayment.findUnique({
      where: { id },
      include: {
        cashMovements: { include: { shift: true } },
      },
    });
    if (!existing) {
      throw AppError.notFound(`SupplierPayment ${id} not found`);
    }

    if (existing.status === 'VOID') {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        `Supplier payment ${existing.paymentNumber} is already voided`,
      );
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await this.periodGuard.assertOpen(
        existing.paymentDate,
        actor,
        dto.periodOverrideReason,
        tx,
      );

      await tx.supplierPayment.update({
        where: { id },
        data: {
          status: 'VOID',
          voidedBy: actor.id,
          voidedAt: new Date(),
          voidReason: dto.reason.trim(),
          updatedBy: actor.id,
        },
      });

      for (const cm of existing.cashMovements) {
        if (cm.shift?.status === ShiftStatus.CLOSED) {
          await tx.cashMovement.create({
            data: {
              shiftId: cm.shiftId,
              movementType: CashMovementType.ADJUSTMENT_IN,
              amount: cm.amount,
              note: `Void of supplier payment ${existing.paymentNumber}: ${dto.reason.trim()}`,
              supplierPaymentId: existing.id,
              isSystemGenerated: true,
              occurredAt: new Date(),
              createdBy: actor.id,
              updatedBy: actor.id,
            },
          });
        } else {
          await tx.cashMovement.delete({ where: { id: cm.id } });
        }
      }

      await this.supplierLedgerService.recordEntry(
        {
          supplierId: existing.supplierId,
          entryType: 'PAYMENT_VOID',
          amount: existing.amount,
          paymentId: existing.id,
          note: `Voided payment ${existing.paymentNumber}: ${dto.reason.trim()}`,
          createdBy: actor.id,
        },
        tx,
      );

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SUPPLIER_PAYMENT_VOID',
          entityType: 'SupplierPayment',
          entityId: id,
          before: { status: 'POSTED' },
          after: { status: 'VOID', voidReason: dto.reason.trim() },
          meta: { important: true },
        },
        tx,
      );
    });

    return this.getById(id);
  }
}
