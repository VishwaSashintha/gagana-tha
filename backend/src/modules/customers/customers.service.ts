import { Injectable } from '@nestjs/common';
import { Prisma, RecordStatus } from '@prisma/client';
import { SL_DISTRICT_SET } from '../../common/constants/sl-districts';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  normalizePagination,
  paginatedResult,
  PaginationQueryDto,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { toCsvBuffer } from '../../common/utils/csv';
import { toXlsxBuffer } from '../../common/utils/excel';
import { moneyRound2, toDecimal } from '../../common/utils/money';
import {
  normalizeSlPhone,
  stripPhonePunctuation,
  tryNormalizeSlPhone,
} from '../../common/utils/phone';
import { SequenceService } from '../../common/utils/sequence.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  ArchiveCustomerDto,
  ChangeRiskLabelDto,
  CreateCustomerDto,
  CreateCustomerFlagDto,
  CustomerAddressInputDto,
  CustomerLookupQueryDto,
  ExportCustomersQueryDto,
  ListCustomersQueryDto,
  ResolveCustomerFlagDto,
  UpdateCustomerAddressDto,
  UpdateCustomerDto,
} from './dto/customers.dto';

export interface CustomerMatchDto {
  id: string;
  customerCode: string;
  fullName: string;
  phonePrimary: string;
  phoneSecondary: string | null;
  status: RecordStatus;
  riskLabel: {
    id: string;
    name: string;
    code: string;
    severity: number;
    color: string | null;
    blocksBooking: boolean;
  };
  orderCount: number;
  activeFlagsCount: number;
  matchReason: 'EXACT_PHONE' | 'NAME_SIMILARITY';
}

export interface CustomerStatsDto {
  totalOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  returnedOrders: number;
  codRefusals: number;
  failedDeliveries: number;
  unansweredCalls: number;
  totalSpent?: number;
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly auditService: AuditService,
  ) {}

  private hasFinancialPermission(actor: AuthUser): boolean {
    return (
      actor.permissions.includes('*') || actor.permissions.includes('accounts.financial')
    );
  }

  private assertValidDistrict(district: string): void {
    if (!SL_DISTRICT_SET.has(district)) {
      throw AppError.validation('Invalid Sri Lankan district', [
        { field: 'district', message: `Unsupported district: ${district}` },
      ]);
    }
  }

  private async findTrigramCustomerIds(term: string): Promise<string[]> {
    const trimmed = term.trim();
    if (trimmed.length < 3) return [];
    try {
      const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM customers
        WHERE deleted_at IS NULL
          AND similarity(full_name, ${trimmed}) > 0.25
        ORDER BY similarity(full_name, ${trimmed}) DESC
        LIMIT 50
      `;
      return rows.map((r) => r.id);
    } catch {
      return [];
    }
  }

  private async buildListWhere(
    query: Pick<ListCustomersQueryDto, 'q' | 'riskLabelId' | 'status' | 'hasFlags'>,
  ): Promise<Prisma.CustomerWhereInput> {
    const q = query.q?.trim();
    const orClauses: Prisma.CustomerWhereInput[] = [];

    if (q) {
      const normalizedPhone = tryNormalizeSlPhone(q);
      const stripped = stripPhonePunctuation(q);
      if (normalizedPhone) {
        orClauses.push(
          { phonePrimary: normalizedPhone },
          { phoneSecondary: normalizedPhone },
        );
      }
      if (stripped && stripped.length >= 3) {
        orClauses.push(
          { phonePrimary: { contains: stripped } },
          { phoneSecondary: { contains: stripped } },
        );
      }

      orClauses.push(
        { fullName: { contains: q, mode: 'insensitive' } },
        { customerCode: { contains: q, mode: 'insensitive' } },
        {
          orders: {
            some: {
              deletedAt: null,
              orderNumber: { contains: q, mode: 'insensitive' },
            },
          },
        },
        {
          addresses: {
            some: {
              deletedAt: null,
              OR: [
                { addressLine: { contains: q, mode: 'insensitive' } },
                { city: { contains: q, mode: 'insensitive' } },
                { district: { contains: q, mode: 'insensitive' } },
              ],
            },
          },
        },
      );

      const trigramIds = await this.findTrigramCustomerIds(q);
      if (trigramIds.length > 0) {
        orClauses.push({ id: { in: trigramIds } });
      }
    }

    return {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.riskLabelId ? { riskLabelId: query.riskLabelId } : {}),
      ...(query.hasFlags === true
        ? { flags: { some: { isActive: true } } }
        : query.hasFlags === false
          ? { flags: { none: { isActive: true } } }
          : {}),
      ...(orClauses.length > 0 ? { OR: orClauses } : {}),
    };
  }

  async findMatchingCustomers(
    params: {
      phones: string[];
      name?: string;
      excludeCustomerId?: string;
    },
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<CustomerMatchDto[]> {
    const normalizedPhones = Array.from(
      new Set(
        params.phones
          .map((p) => tryNormalizeSlPhone(p) ?? stripPhonePunctuation(p))
          .filter((p): p is string => Boolean(p && p.length > 0)),
      ),
    );

    const exactMatches =
      normalizedPhones.length > 0
        ? await client.customer.findMany({
            where: {
              deletedAt: null,
              ...(params.excludeCustomerId
                ? { id: { not: params.excludeCustomerId } }
                : {}),
              OR: [
                { phonePrimary: { in: normalizedPhones } },
                { phoneSecondary: { in: normalizedPhones } },
              ],
            },
            include: {
              riskLabel: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                  severity: true,
                  color: true,
                  blocksBooking: true,
                },
              },
              _count: {
                select: {
                  orders: { where: { deletedAt: null } },
                  flags: { where: { isActive: true } },
                },
              },
            },
            take: 20,
          })
        : [];

    const seenIds = new Set<string>();
    const results: CustomerMatchDto[] = [];

    for (const c of exactMatches) {
      seenIds.add(c.id);
      results.push({
        id: c.id,
        customerCode: c.customerCode,
        fullName: c.fullName,
        phonePrimary: c.phonePrimary,
        phoneSecondary: c.phoneSecondary,
        status: c.status,
        riskLabel: c.riskLabel,
        orderCount: c._count.orders,
        activeFlagsCount: c._count.flags,
        matchReason: 'EXACT_PHONE',
      });
    }

    const trimmedName = params.name?.trim();
    if (trimmedName && trimmedName.length >= 3) {
      const nameMatches = await client.customer.findMany({
        where: {
          deletedAt: null,
          ...(seenIds.size > 0 ? { id: { notIn: Array.from(seenIds) } } : {}),
          ...(params.excludeCustomerId && seenIds.size === 0
            ? { id: { not: params.excludeCustomerId } }
            : {}),
          fullName: { contains: trimmedName, mode: 'insensitive' },
        },
        include: {
          riskLabel: {
            select: {
              id: true,
              name: true,
              code: true,
              severity: true,
              color: true,
              blocksBooking: true,
            },
          },
          _count: {
            select: {
              orders: { where: { deletedAt: null } },
              flags: { where: { isActive: true } },
            },
          },
        },
        take: 10,
      });

      for (const c of nameMatches) {
        if (c.id === params.excludeCustomerId || seenIds.has(c.id)) continue;
        results.push({
          id: c.id,
          customerCode: c.customerCode,
          fullName: c.fullName,
          phonePrimary: c.phonePrimary,
          phoneSecondary: c.phoneSecondary,
          status: c.status,
          riskLabel: c.riskLabel,
          orderCount: c._count.orders,
          activeFlagsCount: c._count.flags,
          matchReason: 'NAME_SIMILARITY',
        });
      }
    }

    return results;
  }

  async computeStats(
    customerId: string,
    includeFinancial: boolean,
  ): Promise<CustomerStatsDto> {
    const orders = await this.prisma.order.findMany({
      where: { customerId, deletedAt: null },
      select: {
        id: true,
        status: true,
        total: true,
        paymentStatus: true,
        paymentMethod: { select: { kind: true } },
      },
    });

    const orderIds = orders.map((o) => o.id);
    const [codRefusals, failedDeliveries, unansweredCalls] =
      orderIds.length > 0
        ? await Promise.all([
            this.prisma.return.count({
              where: {
                customerId,
                reason: { isCustomerRefusal: true },
                order: { paymentMethod: { kind: 'COD' } },
              },
            }),
            this.prisma.shipment.count({
              where: {
                orderId: { in: orderIds },
                deliveryFailureReason: { not: null },
              },
            }),
            this.prisma.callAttempt.count({
              where: {
                orderId: { in: orderIds },
                outcome: { countsAsUnanswered: true },
              },
            }),
          ])
        : [0, 0, 0];

    let deliveredOrders = 0;
    let cancelledOrders = 0;
    let returnedOrders = 0;
    let totalSpent = toDecimal(0);

    for (const o of orders) {
      if (o.status === 'DELIVERED') {
        deliveredOrders += 1;
      } else if (o.status === 'CANCELLED') {
        cancelledOrders += 1;
      } else if (o.status === 'RETURNED' || o.status === 'RETURN_REQUESTED') {
        returnedOrders += 1;
      }
      if (includeFinancial && (o.status === 'DELIVERED' || o.paymentStatus === 'PAID')) {
        totalSpent = totalSpent.plus(toDecimal(o.total));
      }
    }

    return {
      totalOrders: orders.length,
      deliveredOrders,
      cancelledOrders,
      returnedOrders,
      codRefusals,
      failedDeliveries,
      unansweredCalls,
      ...(includeFinancial
        ? { totalSpent: Number(moneyRound2(totalSpent).toFixed(2)) }
        : {}),
    };
  }

  async list(query: ListCustomersQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const where = await this.buildListWhere(query);
    const orderBy = parseSort(
      query.sort,
      {
        createdAt: 'createdAt',
        fullName: 'fullName',
        customerCode: 'customerCode',
        updatedAt: 'updatedAt',
      },
      { createdAt: 'desc' },
    );

    const [rows, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          riskLabel: {
            select: {
              id: true,
              name: true,
              code: true,
              severity: true,
              color: true,
              blocksBooking: true,
            },
          },
          addresses: {
            where: { deletedAt: null },
            orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
            take: 1,
          },
          _count: {
            select: {
              orders: { where: { deletedAt: null } },
              flags: { where: { isActive: true } },
            },
          },
        },
      }),
      this.prisma.customer.count({ where }),
    ]);

    return paginatedResult(rows, total, page, limit);
  }

  async lookup(query: CustomerLookupQueryDto) {
    const matches = await this.findMatchingCustomers({
      phones: [query.phone],
      name: query.name,
    });
    return { matches };
  }

  async getById(id: string, actor: AuthUser) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, deletedAt: null },
      include: {
        riskLabel: true,
        addresses: {
          where: { deletedAt: null },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        },
        flags: {
          orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
          include: {
            resolvedByUser: { select: { id: true, fullName: true } },
          },
        },
      },
    });

    if (!customer) {
      throw AppError.notFound(`Customer ${id} not found`);
    }

    const stats = await this.computeStats(
      customer.id,
      this.hasFinancialPermission(actor),
    );

    return {
      ...customer,
      stats,
    };
  }

  async create(dto: CreateCustomerDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existingByUuid = await this.prisma.customer.findUnique({
        where: { clientUuid: dto.clientUuid },
      });
      if (existingByUuid) {
        return this.getById(existingByUuid.id, actor);
      }
    }

    const phonePrimary = normalizeSlPhone(dto.phonePrimary, 'phonePrimary');
    const phoneSecondary = dto.phoneSecondary?.trim()
      ? normalizeSlPhone(dto.phoneSecondary, 'phoneSecondary')
      : null;

    if (phoneSecondary && phoneSecondary === phonePrimary) {
      throw AppError.validation('Secondary phone cannot be identical to primary phone', [
        {
          field: 'phoneSecondary',
          message: 'Secondary phone must differ from primary phone',
        },
      ]);
    }

    const addresses = dto.addresses ?? [];
    for (const addr of addresses) {
      this.assertValidDistrict(addr.district);
    }

    const matches = await this.findMatchingCustomers({
      phones: phoneSecondary ? [phonePrimary, phoneSecondary] : [phonePrimary],
    });
    if (matches.length > 0 && dto.confirmDuplicate !== true) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_CUSTOMER,
        'Matching customer record(s) found',
        { matches },
      );
    }

    const normalRiskLabel = await this.prisma.riskLabel.findFirst({
      where: { isActive: true },
      orderBy: [{ code: 'asc' }, { severity: 'asc' }],
    });
    const exactNormal = await this.prisma.riskLabel.findUnique({
      where: { code: 'NORMAL' },
    });
    const defaultRiskLabel = exactNormal ?? normalRiskLabel;

    if (!defaultRiskLabel) {
      throw AppError.badRequest('Default NORMAL risk label is not configured');
    }

    const created = await this.prisma.$transactionWithRetry(async (tx) => {
      const customerCode = await this.sequenceService.next('CUSTOMER', tx);

      const hasExplicitDefault = addresses.some((a) => a.isDefault === true);
      let defaultAssigned = false;

      const customer = await tx.customer.create({
        data: {
          customerCode,
          fullName: dto.fullName.trim(),
          phonePrimary,
          phoneSecondary,
          email: dto.email?.trim() || null,
          notes: dto.notes?.trim() || null,
          riskLabelId: defaultRiskLabel.id,
          clientUuid: dto.clientUuid ?? null,
          createdBy: actor.id,
          updatedBy: actor.id,
          addresses:
            addresses.length > 0
              ? {
                  create: addresses.map((addr, idx) => {
                    let isDefault = false;
                    if (hasExplicitDefault) {
                      if (addr.isDefault === true && !defaultAssigned) {
                        isDefault = true;
                        defaultAssigned = true;
                      }
                    } else if (idx === 0) {
                      isDefault = true;
                    }
                    return {
                      label: addr.label?.trim() || null,
                      addressLine: addr.addressLine.trim(),
                      city: addr.city.trim(),
                      district: addr.district,
                      postalCode: addr.postalCode?.trim() || null,
                      instructions: addr.instructions?.trim() || null,
                      isDefault,
                      createdBy: actor.id,
                      updatedBy: actor.id,
                    };
                  }),
                }
              : undefined,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_CREATE',
          entityType: 'Customer',
          entityId: customer.id,
          after: {
            customerCode: customer.customerCode,
            fullName: customer.fullName,
            phonePrimary: customer.phonePrimary,
            phoneSecondary: customer.phoneSecondary,
            email: customer.email,
          },
          meta: {
            confirmDuplicate: Boolean(dto.confirmDuplicate),
            summary: `Created customer ${customer.customerCode} (${customer.fullName})`,
          },
        },
        tx,
      );

      return customer;
    });

    return this.getById(created.id, actor);
  }

  async update(id: string, dto: UpdateCustomerDto, actor: AuthUser) {
    const existing = await this.prisma.customer.findFirst({
      where: { id, deletedAt: null },
    });

    if (!existing) {
      throw AppError.notFound(`Customer ${id} not found`);
    }

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        'Customer was modified by another user',
        { expectedVersion: dto.version, currentVersion: existing.version },
      );
    }

    const nextPrimary =
      dto.phonePrimary !== undefined
        ? normalizeSlPhone(dto.phonePrimary, 'phonePrimary')
        : existing.phonePrimary;

    let nextSecondary: string | null = existing.phoneSecondary;
    if (dto.phoneSecondary !== undefined) {
      nextSecondary =
        dto.phoneSecondary && dto.phoneSecondary.trim().length > 0
          ? normalizeSlPhone(dto.phoneSecondary, 'phoneSecondary')
          : null;
    }

    if (nextSecondary && nextSecondary === nextPrimary) {
      throw AppError.validation('Secondary phone cannot be identical to primary phone', [
        {
          field: 'phoneSecondary',
          message: 'Secondary phone must differ from primary phone',
        },
      ]);
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      const updated = await tx.customer.update({
        where: { id },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
          phonePrimary: nextPrimary,
          phoneSecondary: nextSecondary,
          ...(dto.email !== undefined ? { email: dto.email?.trim() || null } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_UPDATE',
          entityType: 'Customer',
          entityId: id,
          before: {
            fullName: existing.fullName,
            phonePrimary: existing.phonePrimary,
            phoneSecondary: existing.phoneSecondary,
            email: existing.email,
            notes: existing.notes,
          },
          after: {
            fullName: updated.fullName,
            phonePrimary: updated.phonePrimary,
            phoneSecondary: updated.phoneSecondary,
            email: updated.email,
            notes: updated.notes,
          },
          meta: {
            phoneChanged:
              existing.phonePrimary !== updated.phonePrimary ||
              existing.phoneSecondary !== updated.phoneSecondary,
            summary: `Updated customer ${updated.customerCode}`,
          },
        },
        tx,
      );
    });

    return this.getById(id, actor);
  }

  async getHistory(id: string, query: PaginationQueryDto, actor: AuthUser) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${id} not found`);
    }

    const includeFinancial = this.hasFinancialPermission(actor);
    const { skip, take } = normalizePagination(query);

    const [stats, orders, returns, callAttempts, unansweredCalls] = await Promise.all([
      this.computeStats(id, includeFinancial),
      this.prisma.order.findMany({
        where: { customerId: id, deletedAt: null },
        orderBy: { orderDate: 'desc' },
        skip,
        take,
        select: {
          id: true,
          orderNumber: true,
          orderDate: true,
          status: true,
          ...(includeFinancial ? { total: true } : {}),
          paymentMethod: { select: { id: true, name: true, kind: true } },
          courier: { select: { id: true, name: true, code: true } },
          lastCallOutcome: { select: { id: true, name: true, code: true } },
        },
      }),
      this.prisma.return.findMany({
        where: { customerId: id },
        orderBy: { returnDate: 'desc' },
        take: 50,
        select: {
          id: true,
          returnNumber: true,
          returnDate: true,
          status: true,
          resolution: true,
          refundStatus: true,
          reason: { select: { id: true, name: true, isCustomerRefusal: true } },
        },
      }),
      this.prisma.callAttempt.count({
        where: { order: { customerId: id, deletedAt: null } },
      }),
      this.prisma.callAttempt.count({
        where: {
          order: { customerId: id, deletedAt: null },
          outcome: { countsAsUnanswered: true },
        },
      }),
    ]);

    const mappedOrders = orders.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      orderDate: order.orderDate,
      status: order.status,
      ...(includeFinancial && 'total' in order && order.total != null
        ? { total: Number(moneyRound2(order.total).toFixed(2)) }
        : {}),
      paymentMethod: order.paymentMethod,
      courier: order.courier,
      outcome: order.lastCallOutcome,
    }));

    return {
      stats,
      orders: mappedOrders,
      returns,
      callSummary: {
        attempts: callAttempts,
        unanswered: unansweredCalls,
      },
    };
  }

  async listAddresses(customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    return this.prisma.customerAddress.findMany({
      where: { customerId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
  }

  async addAddress(customerId: string, dto: CustomerAddressInputDto, actor: AuthUser) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    this.assertValidDistrict(dto.district);

    return this.prisma.$transactionWithRetry(async (tx) => {
      const existingCount = await tx.customerAddress.count({
        where: { customerId, deletedAt: null },
      });
      const makeDefault = existingCount === 0 || dto.isDefault === true;

      if (makeDefault && existingCount > 0) {
        await tx.customerAddress.updateMany({
          where: { customerId, deletedAt: null, isDefault: true },
          data: { isDefault: false, updatedBy: actor.id },
        });
      }

      const address = await tx.customerAddress.create({
        data: {
          customerId,
          label: dto.label?.trim() || null,
          addressLine: dto.addressLine.trim(),
          city: dto.city.trim(),
          district: dto.district,
          postalCode: dto.postalCode?.trim() || null,
          instructions: dto.instructions?.trim() || null,
          isDefault: makeDefault,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_ADDRESS_ADD',
          entityType: 'CustomerAddress',
          entityId: address.id,
          after: address,
          meta: { customerId },
        },
        tx,
      );

      return address;
    });
  }

  async updateAddress(
    customerId: string,
    addressId: string,
    dto: UpdateCustomerAddressDto,
    actor: AuthUser,
  ) {
    const existing = await this.prisma.customerAddress.findFirst({
      where: { id: addressId, customerId, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Address ${addressId} not found`);
    }

    if (dto.district !== undefined) {
      this.assertValidDistrict(dto.district);
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      if (dto.isDefault === true) {
        await tx.customerAddress.updateMany({
          where: {
            customerId,
            deletedAt: null,
            isDefault: true,
            id: { not: addressId },
          },
          data: { isDefault: false, updatedBy: actor.id },
        });
      }

      const updated = await tx.customerAddress.update({
        where: { id: addressId },
        data: {
          ...(dto.label !== undefined ? { label: dto.label?.trim() || null } : {}),
          ...(dto.addressLine !== undefined
            ? { addressLine: dto.addressLine.trim() }
            : {}),
          ...(dto.city !== undefined ? { city: dto.city.trim() } : {}),
          ...(dto.district !== undefined ? { district: dto.district } : {}),
          ...(dto.postalCode !== undefined
            ? { postalCode: dto.postalCode?.trim() || null }
            : {}),
          ...(dto.instructions !== undefined
            ? { instructions: dto.instructions?.trim() || null }
            : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_ADDRESS_UPDATE',
          entityType: 'CustomerAddress',
          entityId: addressId,
          before: existing,
          after: updated,
          meta: { customerId },
        },
        tx,
      );

      return updated;
    });
  }

  async removeAddress(
    customerId: string,
    addressId: string,
    actor: AuthUser,
  ): Promise<void> {
    const existing = await this.prisma.customerAddress.findFirst({
      where: { id: addressId, customerId, deletedAt: null },
    });
    if (!existing) {
      throw AppError.notFound(`Address ${addressId} not found`);
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.customerAddress.update({
        where: { id: addressId },
        data: {
          deletedAt: new Date(),
          deletedBy: actor.id,
          updatedBy: actor.id,
          isDefault: false,
        },
      });

      if (existing.isDefault) {
        const nextDefault = await tx.customerAddress.findFirst({
          where: { customerId, deletedAt: null },
          orderBy: { createdAt: 'asc' },
        });
        if (nextDefault) {
          await tx.customerAddress.update({
            where: { id: nextDefault.id },
            data: { isDefault: true, updatedBy: actor.id },
          });
        }
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_ADDRESS_DELETE',
          entityType: 'CustomerAddress',
          entityId: addressId,
          before: existing,
          meta: { customerId },
        },
        tx,
      );
    });
  }

  async addFlag(customerId: string, dto: CreateCustomerFlagDto, actor: AuthUser) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      select: { id: true, customerCode: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      const flag = await tx.customerFlag.create({
        data: {
          customerId,
          flagType: dto.flagType.trim(),
          note: dto.note?.trim() || null,
          isActive: true,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_FLAG_ADD',
          entityType: 'CustomerFlag',
          entityId: flag.id,
          after: flag,
          meta: { customerId, customerCode: customer.customerCode },
        },
        tx,
      );

      return flag;
    });
  }

  async resolveFlag(
    customerId: string,
    flagId: string,
    dto: ResolveCustomerFlagDto,
    actor: AuthUser,
  ) {
    const flag = await this.prisma.customerFlag.findFirst({
      where: { id: flagId, customerId },
    });
    if (!flag) {
      throw AppError.notFound(`CustomerFlag ${flagId} not found`);
    }

    if (!flag.isActive) {
      throw AppError.conflict(ErrorCodes.CONFLICT, 'Flag is already resolved');
    }

    const updatedNote = dto.note?.trim()
      ? flag.note
        ? `${flag.note}\nResolved: ${dto.note.trim()}`
        : `Resolved: ${dto.note.trim()}`
      : flag.note;

    return this.prisma.$transactionWithRetry(async (tx) => {
      const updated = await tx.customerFlag.update({
        where: { id: flagId },
        data: {
          isActive: false,
          resolvedBy: actor.id,
          resolvedAt: new Date(),
          note: updatedNote,
          updatedBy: actor.id,
        },
        include: {
          resolvedByUser: { select: { id: true, fullName: true } },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_FLAG_RESOLVE',
          entityType: 'CustomerFlag',
          entityId: flagId,
          before: flag,
          after: updated,
          meta: { customerId },
        },
        tx,
      );

      return updated;
    });
  }

  async changeRiskLabel(customerId: string, dto: ChangeRiskLabelDto, actor: AuthUser) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      include: { riskLabel: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    const nextLabel = await this.prisma.riskLabel.findFirst({
      where: { id: dto.riskLabelId, isActive: true },
    });
    if (!nextLabel) {
      throw AppError.notFound(`RiskLabel ${dto.riskLabelId} not found`);
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.customer.update({
        where: { id: customerId },
        data: {
          riskLabelId: nextLabel.id,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await tx.customerRiskLabelHistory.create({
        data: {
          customerId,
          previousLabelId: customer.riskLabelId,
          newLabelId: nextLabel.id,
          reason: dto.reason.trim(),
          changedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_RISK_LABEL_CHANGE',
          entityType: 'Customer',
          entityId: customerId,
          before: { riskLabelId: customer.riskLabelId, code: customer.riskLabel.code },
          after: { riskLabelId: nextLabel.id, code: nextLabel.code },
          meta: {
            reason: dto.reason.trim(),
            important: true,
            summary: `Changed risk label for ${customer.customerCode} to ${nextLabel.code}`,
          },
        },
        tx,
      );
    });

    return this.getById(customerId, actor);
  }

  async archive(
    customerId: string,
    dto: ArchiveCustomerDto,
    actor: AuthUser,
  ): Promise<void> {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    if (customer.status === RecordStatus.ARCHIVED) {
      return;
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.customer.update({
        where: { id: customerId },
        data: {
          status: RecordStatus.ARCHIVED,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_ARCHIVE',
          entityType: 'Customer',
          entityId: customerId,
          before: { status: customer.status },
          after: { status: RecordStatus.ARCHIVED },
          meta: { reason: dto.reason?.trim() || null, important: true },
        },
        tx,
      );
    });
  }

  async restore(customerId: string, actor: AuthUser) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    if (customer.status !== RecordStatus.ACTIVE) {
      await this.prisma.$transactionWithRetry(async (tx) => {
        await tx.customer.update({
          where: { id: customerId },
          data: {
            status: RecordStatus.ACTIVE,
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });

        await this.auditService.log(
          {
            userId: actor.id,
            action: 'CUSTOMER_RESTORE',
            entityType: 'Customer',
            entityId: customerId,
            before: { status: customer.status },
            after: { status: RecordStatus.ACTIVE },
            meta: { important: true },
          },
          tx,
        );
      });
    }

    return this.getById(customerId, actor);
  }

  async exportCustomers(query: ExportCustomersQueryDto, actor: AuthUser) {
    const where = await this.buildListWhere(query);
    const customers = await this.prisma.customer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 10000,
      include: {
        riskLabel: { select: { name: true, code: true } },
        addresses: {
          where: { deletedAt: null },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
          take: 1,
        },
        _count: {
          select: {
            orders: { where: { deletedAt: null } },
            flags: { where: { isActive: true } },
          },
        },
      },
    });

    const columns = [
      { key: 'customerCode', label: 'Customer Code' },
      { key: 'fullName', label: 'Full Name' },
      { key: 'phonePrimary', label: 'Primary Phone' },
      { key: 'phoneSecondary', label: 'Secondary Phone' },
      { key: 'email', label: 'Email' },
      { key: 'status', label: 'Status' },
      { key: 'riskLabel', label: 'Risk Label' },
      { key: 'district', label: 'District' },
      { key: 'city', label: 'City' },
      { key: 'addressLine', label: 'Default Address' },
      { key: 'orderCount', label: 'Orders' },
      { key: 'activeFlags', label: 'Active Flags' },
    ];

    const rows = customers.map((c) => {
      const addr = c.addresses[0];
      return {
        customerCode: c.customerCode,
        fullName: c.fullName,
        phonePrimary: c.phonePrimary,
        phoneSecondary: c.phoneSecondary ?? '',
        email: c.email ?? '',
        status: c.status,
        riskLabel: c.riskLabel.name,
        district: addr?.district ?? '',
        city: addr?.city ?? '',
        addressLine: addr?.addressLine ?? '',
        orderCount: c._count.orders,
        activeFlags: c._count.flags,
      };
    });

    const format = query.format ?? 'csv';
    const buffer =
      format === 'xlsx'
        ? await toXlsxBuffer(columns, rows, 'Customers')
        : await toCsvBuffer(columns, rows);

    await this.auditService.log({
      userId: actor.id,
      action: 'CUSTOMER_EXPORT',
      entityType: 'Customer',
      meta: { format, count: rows.length },
    });

    return {
      buffer,
      filename: `customers-export.${format}`,
      contentType:
        format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv; charset=utf-8',
    };
  }
}
