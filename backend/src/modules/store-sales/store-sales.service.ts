import { HttpStatus, Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import {
  CashMovementType,
  MovementType,
  PaymentKind,
  PaymentRecordStatus,
  Prisma,
  RecordStatus,
  ShiftStatus,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  normalizePagination,
  paginatedResult,
  parseSort,
} from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { withMeta } from '../../common/interceptors/response-envelope.interceptor';
import { toCsvBuffer } from '../../common/utils/csv';
import { toXlsxBuffer } from '../../common/utils/excel';
import {
  formatMoney,
  moneyMaxZero,
  moneyRound2,
  toDecimal,
} from '../../common/utils/money';
import {
  createPdfDocument,
  drawTextWithScriptSupport,
  mmToPt,
  pdfToBuffer,
  resolveBusinessLogoPath,
} from '../../common/utils/pdf-base';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { tryNormalizeSlPhone } from '../../common/utils/phone';
import { SequenceService } from '../../common/utils/sequence.service';
import {
  addDaysColombo,
  colomboDateString,
  colomboEndOfDayUtc,
  colomboStartOfDayUtc,
  parseDateOnly,
} from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StockService } from '../inventory/stock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import {
  CheckExternalRefQueryDto,
  CreateStoreSaleDto,
  CreateStoreVisitDto,
  ExportStoreSalesQueryDto,
  ListStoreSalesQueryDto,
  ListStoreVisitsQueryDto,
  ReceiptQueryDto,
  VoidStoreSaleDto,
} from './dto/store-sales.dto';

const RISKY_CREDIT_LABELS = new Set(['REVIEW_REQUIRED', 'SUSPICIOUS', 'RESTRICTED']);

@Injectable()
export class StoreSalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequenceService: SequenceService,
    private readonly stockService: StockService,
    private readonly periodGuard: PeriodGuardService,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  async list(query: ListStoreSalesQueryDto, actor?: AuthUser) {
    const { page, limit, skip } = normalizePagination(query);
    const orderBy = parseSort(
      query.sort,
      {
        saleDate: 'saleDate',
        createdAt: 'createdAt',
        invoiceNumber: 'invoiceNumber',
        total: 'total',
      },
      { saleDate: 'desc' },
    );

    const where = this.buildWhere(query);
    if (actor?.roleName === 'POS User') {
      where.createdBy = actor.id;
    }
    const [rows, total] = await Promise.all([
      this.prisma.storeSale.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: this.saleInclude(),
      }),
      this.prisma.storeSale.count({ where }),
    ]);

    return paginatedResult(
      rows.map((s) => this.serializeSale(s)),
      total,
      page,
      limit,
    );
  }

  async getById(id: string, actor?: AuthUser) {
    const sale = await this.prisma.storeSale.findUnique({
      where: { id },
      include: {
        ...this.saleInclude(),
        items: true,
      },
    });
    if (!sale) {
      throw AppError.notFound(`Store sale ${id} not found`);
    }
    if (actor?.roleName === 'POS User' && sale.createdBy !== actor.id) {
      throw AppError.forbidden('POS users can only view their own store sales');
    }

    const payments = await this.prisma.payment.findMany({
      where: { payableType: 'StoreSale', payableId: id },
      orderBy: { createdAt: 'asc' },
      include: {
        paymentMethod: { select: { id: true, name: true, code: true, kind: true } },
      },
    });

    return {
      ...this.serializeSale(sale),
      notes: sale.notes,
      voidReason: sale.voidReason,
      voidedByUser: sale.voidedByUser,
      voidedAt: sale.voidedAt?.toISOString() ?? null,
      items: sale.items.map((it) => ({
        id: it.id,
        variantId: it.variantId,
        sku: it.sku,
        productName: it.productName,
        variantLabel: it.variantLabel,
        quantity: it.quantity.toFixed(3),
        unitPrice: formatMoney(it.unitPrice),
        discount: formatMoney(it.discount),
        lineTotal: formatMoney(it.lineTotal),
      })),
      payments: payments.map((p) => ({
        id: p.id,
        paymentMethod: p.paymentMethod,
        direction: p.direction,
        amount: formatMoney(p.amount),
        status: p.status,
        transferReference: p.transferReference,
        shiftId: p.shiftId,
        receivedAt: p.receivedAt?.toISOString() ?? null,
        createdAt: p.createdAt.toISOString(),
      })),
    };
  }

  async create(dto: CreateStoreSaleDto, actor: AuthUser) {
    const existingByUuid = await this.prisma.storeSale.findUnique({
      where: { clientUuid: dto.clientUuid },
      select: { id: true },
    });
    if (existingByUuid) {
      return this.getById(existingByUuid.id);
    }

    const saleDate = dto.saleDate ? new Date(dto.saleDate) : new Date();
    if (Number.isNaN(saleDate.getTime())) {
      throw AppError.validation('Invalid saleDate', [
        { field: 'saleDate', message: 'Provide valid ISO date' },
      ]);
    }

    const saleDay = colomboDateString(saleDate);
    const todayDay = colomboDateString();
    if (saleDay < todayDay && !this.hasPermission(actor, 'store_sales.back_date')) {
      throw AppError.forbidden(
        'Missing store_sales.back_date permission for back-dated store sales',
      );
    }

    await this.periodGuard.assertOpen(saleDate, actor);

    const normalizedPhone = dto.phone?.trim()
      ? tryNormalizeSlPhone(dto.phone.trim())
      : null;
    if (dto.phone?.trim() && !normalizedPhone) {
      throw AppError.validation(`Invalid Sri Lankan phone number: ${dto.phone}`, [
        { field: 'phone', message: 'Invalid phone format' },
      ]);
    }

    let customer: {
      id: string;
      fullName: string;
      phonePrimary: string;
      riskLabel: { code: string } | null;
      creditAccount: {
        creditLimit: Prisma.Decimal;
        isEnabled: boolean;
      } | null;
    } | null = null;

    if (dto.customerId) {
      customer = await this.prisma.customer.findFirst({
        where: { id: dto.customerId, deletedAt: null },
        select: {
          id: true,
          fullName: true,
          phonePrimary: true,
          riskLabel: { select: { code: true } },
          creditAccount: { select: { creditLimit: true, isEnabled: true } },
        },
      });
      if (!customer) {
        throw AppError.notFound(`Customer ${dto.customerId} not found`);
      }
    }

    const orderDiscount = moneyRound2(dto.orderDiscount ?? 0);
    if (orderDiscount.lessThan(0)) {
      throw AppError.validation('orderDiscount cannot be negative', [
        { field: 'orderDiscount', message: 'Must be >= 0' },
      ]);
    }
    if (
      orderDiscount.greaterThan(0) &&
      !this.hasPermission(actor, 'orders.apply_discount')
    ) {
      throw AppError.forbidden('Missing permission orders.apply_discount');
    }

    const [
      taxEnabled,
      taxRate,
      taxInclusive,
      requireOpenShift,
      creditEnabled,
      creditDueDays,
    ] = await Promise.all([
      this.settingsService.getValue('tax.enabled'),
      this.settingsService.getValue('tax.rate'),
      this.settingsService.getValue('tax.inclusive'),
      this.settingsService.getValue('pos.require_open_shift'),
      this.settingsService.getValue('credit.enabled'),
      this.settingsService.getValue('credit.due_days'),
    ]);

    const variantIds = Array.from(new Set(dto.items.map((i) => i.variantId)));
    const variants = await this.prisma.productVariant.findMany({
      where: {
        id: { in: variantIds },
        deletedAt: null,
        status: RecordStatus.ACTIVE,
        showInPos: true,
        product: { deletedAt: null, status: RecordStatus.ACTIVE, showInPos: true },
      },
      include: { product: { select: { id: true, name: true, status: true } } },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    const resolvedItems: Array<{
      variant: (typeof variants)[number];
      quantity: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
      discount: Prisma.Decimal;
      lineTotal: Prisma.Decimal;
    }> = [];

    let subtotal = new Prisma.Decimal(0);
    for (let idx = 0; idx < dto.items.length; idx++) {
      const inp = dto.items[idx];
      const variant = variantMap.get(inp.variantId);
      if (!variant) {
        throw AppError.notFound(`Variant ${inp.variantId} not found`);
      }
      const qty = toDecimal(inp.quantity).toDecimalPlaces(3);
      if (qty.lessThanOrEqualTo(0)) {
        throw AppError.validation(`items[${idx}].quantity must be positive`, [
          { field: `items[${idx}].quantity`, message: 'Must be > 0' },
        ]);
      }

      const unitPrice =
        inp.unitPrice !== undefined
          ? moneyRound2(inp.unitPrice)
          : moneyRound2(variant.sellingPrice);
      if (
        !unitPrice.equals(moneyRound2(variant.sellingPrice)) &&
        !this.hasPermission(actor, 'orders.edit_price')
      ) {
        throw AppError.forbidden('Missing permission orders.edit_price');
      }

      const discount = moneyRound2(inp.discount ?? 0);
      if (discount.lessThan(0)) {
        throw AppError.validation(`items[${idx}].discount cannot be negative`, [
          { field: `items[${idx}].discount`, message: 'Must be >= 0' },
        ]);
      }
      if (
        discount.greaterThan(0) &&
        !this.hasPermission(actor, 'orders.apply_discount')
      ) {
        throw AppError.forbidden('Missing permission orders.apply_discount');
      }

      const lineTotal = moneyMaxZero(qty.times(unitPrice).minus(discount));
      subtotal = moneyRound2(subtotal.plus(lineTotal));
      resolvedItems.push({ variant, quantity: qty, unitPrice, discount, lineTotal });
    }

    const totalLineDiscounts = resolvedItems.reduce(
      (s, it) => s.plus(it.discount),
      new Prisma.Decimal(0),
    );
    const netBeforeTax = moneyMaxZero(subtotal.minus(orderDiscount));

    let taxTotal = new Prisma.Decimal(0);
    let total = netBeforeTax;
    if (taxEnabled && Number(taxRate) > 0) {
      const rateFrac = toDecimal(taxRate).div(100);
      if (taxInclusive) {
        taxTotal = moneyRound2(netBeforeTax.minus(netBeforeTax.div(rateFrac.plus(1))));
        total = netBeforeTax;
      } else {
        taxTotal = moneyRound2(netBeforeTax.times(rateFrac));
        total = moneyRound2(netBeforeTax.plus(taxTotal));
      }
    }

    const paymentInputs = dto.payments ?? [];
    const methodIds = Array.from(new Set(paymentInputs.map((p) => p.paymentMethodId)));
    const methods = methodIds.length
      ? await this.prisma.paymentMethod.findMany({
          where: { id: { in: methodIds }, isActive: true },
        })
      : [];
    const methodMap = new Map(methods.map((m) => [m.id, m]));

    let needsCashShift = false;
    let totalCashSubmitted = new Prisma.Decimal(0);
    let totalNonCashSubmitted = new Prisma.Decimal(0);

    const parsedPayments = paymentInputs.map((p, idx) => {
      const method = methodMap.get(p.paymentMethodId);
      if (!method) {
        throw AppError.validation(`Invalid paymentMethodId at index ${idx}`, [
          {
            field: `payments[${idx}].paymentMethodId`,
            message: 'Method not found or inactive',
          },
        ]);
      }
      if (method.kind === PaymentKind.COD) {
        throw AppError.validation('COD payment method is not valid for in-store sales', [
          {
            field: `payments[${idx}].paymentMethodId`,
            message: 'COD not supported in store sales',
          },
        ]);
      }
      const amt = moneyRound2(p.amount);
      if (amt.lessThanOrEqualTo(0)) {
        throw AppError.validation(`payments[${idx}].amount must be positive`, [
          { field: `payments[${idx}].amount`, message: 'Must be > 0' },
        ]);
      }
      if (method.affectsCashDrawer) {
        needsCashShift = true;
        totalCashSubmitted = moneyRound2(totalCashSubmitted.plus(amt));
      } else {
        totalNonCashSubmitted = moneyRound2(totalNonCashSubmitted.plus(amt));
      }
      return {
        method,
        submittedAmount: amt,
        transferReference: p.transferReference?.trim() || null,
      };
    });

    if (totalNonCashSubmitted.greaterThan(total)) {
      throw AppError.conflict(
        ErrorCodes.OVERPAYMENT,
        'Non-cash payments exceed store sale total',
      );
    }

    const totalTendered = moneyRound2(totalCashSubmitted.plus(totalNonCashSubmitted));
    const change = totalTendered.greaterThan(total)
      ? moneyRound2(totalTendered.minus(total))
      : new Prisma.Decimal(0);

    let cashCapRemaining = moneyMaxZero(total.minus(totalNonCashSubmitted));
    const normalizedPayments: Array<{
      method: (typeof methods)[number];
      storedAmount: Prisma.Decimal;
      status: PaymentRecordStatus;
      transferReference: string | null;
    }> = [];

    for (const p of parsedPayments) {
      let storedAmount = p.submittedAmount;
      if (p.method.affectsCashDrawer) {
        storedAmount = Prisma.Decimal.min(p.submittedAmount, cashCapRemaining);
        cashCapRemaining = moneyMaxZero(cashCapRemaining.minus(storedAmount));
      }
      if (storedAmount.lessThanOrEqualTo(0)) continue;

      const status =
        p.method.kind === PaymentKind.BANK_TRANSFER && p.method.requiresVerification
          ? PaymentRecordStatus.AWAITING_CONFIRMATION
          : PaymentRecordStatus.CONFIRMED;

      normalizedPayments.push({
        method: p.method,
        storedAmount,
        status,
        transferReference: p.transferReference,
      });
    }

    const totalApplied = normalizedPayments.reduce(
      (s, p) => moneyRound2(s.plus(p.storedAmount)),
      new Prisma.Decimal(0),
    );
    const amountPaidConfirmed = normalizedPayments
      .filter((p) => p.status === PaymentRecordStatus.CONFIRMED)
      .reduce((s, p) => moneyRound2(s.plus(p.storedAmount)), new Prisma.Decimal(0));
    const hasAwaiting = normalizedPayments.some(
      (p) => p.status === PaymentRecordStatus.AWAITING_CONFIRMATION,
    );

    const isCredit = Boolean(dto.isCredit);
    const unpaidAmount = moneyMaxZero(total.minus(totalApplied));

    if (!isCredit && unpaidAmount.greaterThan(0)) {
      throw AppError.validation(
        `Payment total (${formatMoney(totalApplied)}) is less than sale total (${formatMoney(total)})`,
        [{ field: 'payments', message: 'Full payment required unless isCredit is true' }],
      );
    }

    if (isCredit) {
      if (!creditEnabled) {
        throw new AppError(
          ErrorCodes.NOT_SUPPORTED,
          'Customer credit sales are disabled in settings',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (!this.hasPermission(actor, 'credit.sell')) {
        throw AppError.forbidden('Missing permission credit.sell');
      }
      if (!customer) {
        throw AppError.validation('customerId is required for credit sales', [
          { field: 'customerId', message: 'Select a customer for credit sale' },
        ]);
      }
      if (!customer.creditAccount || !customer.creditAccount.isEnabled) {
        throw AppError.conflict(
          ErrorCodes.CREDIT_WARNING,
          'Customer does not have an enabled credit account',
        );
      }
    }

    let shift: { id: string; registerId: string; register: { branchId: string } } | null =
      null;
    if (needsCashShift && requireOpenShift) {
      shift = await this.prisma.shiftSession.findFirst({
        where: {
          status: ShiftStatus.OPEN,
          ...(dto.registerId ? { registerId: dto.registerId } : {}),
        },
        orderBy: { openedAt: 'desc' },
        select: {
          id: true,
          registerId: true,
          register: { select: { branchId: true } },
        },
      });
      if (!shift) {
        throw AppError.conflict(
          ErrorCodes.SHIFT_CLOSED,
          'An open POS shift is required to record cash store sale payments',
        );
      }
    } else if (dto.registerId || needsCashShift) {
      shift = await this.prisma.shiftSession.findFirst({
        where: {
          status: ShiftStatus.OPEN,
          ...(dto.registerId ? { registerId: dto.registerId } : {}),
        },
        orderBy: { openedAt: 'desc' },
        select: {
          id: true,
          registerId: true,
          register: { select: { branchId: true } },
        },
      });
    }

    const warnings: string[] = [];
    const extRef = dto.externalInvoiceRef?.trim() || null;
    if (extRef) {
      const dupExt = await this.prisma.storeSale.count({
        where: {
          externalInvoiceRef: { equals: extRef, mode: 'insensitive' },
          status: { not: 'VOID' },
        },
      });
      if (dupExt > 0) {
        warnings.push('DUPLICATE_EXTERNAL_REF');
      }
    }

    const paymentStatus = amountPaidConfirmed.greaterThanOrEqualTo(total)
      ? 'PAID'
      : hasAwaiting || amountPaidConfirmed.greaterThan(0) || isCredit
        ? 'PARTIALLY_PAID'
        : 'PENDING';

    const saleId = await this.prisma.$transactionWithRetry(async (tx) => {
      if (isCredit && customer && unpaidAmount.greaterThan(0)) {
        const lastLedger = await tx.creditLedger.findFirst({
          where: { customerId: customer.id },
          orderBy: [{ createdAt: 'desc' }],
          select: { runningBalance: true },
        });
        const currentBal = lastLedger
          ? toDecimal(lastLedger.runningBalance)
          : new Prisma.Decimal(0);
        const projectedBal = moneyRound2(currentBal.plus(unpaidAmount));
        const limit = toDecimal(customer.creditAccount!.creditLimit);
        const isRisky =
          customer.riskLabel && RISKY_CREDIT_LABELS.has(customer.riskLabel.code);

        if (projectedBal.greaterThan(limit) || isRisky) {
          const canOverride =
            dto.creditOverride === true && this.hasPermission(actor, 'credit.set_limit');
          if (!canOverride) {
            throw AppError.conflict(
              ErrorCodes.CREDIT_WARNING,
              isRisky
                ? `Customer risk label (${customer.riskLabel!.code}) requires credit override`
                : `Projected credit balance (${formatMoney(projectedBal)}) exceeds limit (${formatMoney(limit)})`,
            );
          }
        }
      }

      const invoiceNumber = await this.sequenceService.next('INVOICE', tx);
      const sale = await tx.storeSale.create({
        data: {
          invoiceNumber,
          externalInvoiceRef: extRef,
          saleDate,
          enteredAt: new Date(),
          status: 'COMPLETED',
          customerId: customer?.id ?? null,
          customerName: dto.customerName?.trim() || customer?.fullName || null,
          phone: normalizedPhone ?? customer?.phonePrimary ?? null,
          shiftId: shift?.id ?? null,
          registerId: dto.registerId ?? shift?.registerId ?? null,
          branchId: shift?.register.branchId ?? actor.branchId ?? null,
          subtotal,
          discountTotal: moneyRound2(totalLineDiscounts.plus(orderDiscount)),
          taxTotal,
          total,
          amountPaid: amountPaidConfirmed,
          paymentStatus,
          isCredit,
          notes: dto.notes?.trim() || null,
          clientUuid: dto.clientUuid,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });

      const qtyByVariant = new Map<
        string,
        { qty: Prisma.Decimal; cost: Prisma.Decimal; sku: string }
      >();

      for (const it of resolvedItems) {
        await tx.storeSaleItem.create({
          data: {
            storeSaleId: sale.id,
            variantId: it.variant.id,
            sku: it.variant.sku,
            productName: it.variant.product.name,
            variantLabel: it.variant.label,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            discount: it.discount,
            lineTotal: it.lineTotal,
            unitCost: it.variant.costPrice,
          },
        });

        const prev = qtyByVariant.get(it.variant.id);
        qtyByVariant.set(it.variant.id, {
          qty: prev ? prev.qty.plus(it.quantity) : it.quantity,
          cost: it.variant.costPrice,
          sku: it.variant.sku,
        });
      }

      for (const [variantId, entry] of qtyByVariant.entries()) {
        const mov = await this.stockService.recordMovement(
          {
            variantId,
            movementType: MovementType.SALE_STORE,
            quantity: entry.qty.negated(),
            unitCost: entry.cost,
            referenceType: 'StoreSale',
            referenceId: sale.id,
            reason: `Store sale ${invoiceNumber}`,
            createdBy: actor.id,
            allowNegativeOverride: Boolean(dto.offline),
          },
          tx,
        );

        if (dto.offline && toDecimal(mov.balanceAfter).isNegative()) {
          await this.notificationsService.emit(
            'STOCK_NEGATIVE_AFTER_SYNC',
            { useRule: true },
            {
              title: `Negative stock after offline sale ${invoiceNumber}`,
              body: `SKU ${entry.sku} balance reached ${mov.balanceAfter.toFixed(3)}`,
              entityType: 'ProductVariant',
              entityId: variantId,
              severity: 'WARN',
            },
            `neg-sync-${sale.id}-${variantId}`,
            tx,
          );
        }
      }

      for (const p of normalizedPayments) {
        await tx.payment.create({
          data: {
            payableType: 'StoreSale',
            payableId: sale.id,
            customerId: customer?.id ?? null,
            paymentMethodId: p.method.id,
            direction: 'IN',
            amount: p.storedAmount,
            status: p.status,
            transferReference: p.transferReference,
            receivedAt: saleDate,
            shiftId: p.method.affectsCashDrawer ? (shift?.id ?? null) : null,
            verifiedBy: p.status === PaymentRecordStatus.CONFIRMED ? actor.id : null,
            verifiedAt: p.status === PaymentRecordStatus.CONFIRMED ? new Date() : null,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
      }

      if (isCredit && customer && unpaidAmount.greaterThan(0)) {
        const lastLedger = await tx.creditLedger.findFirst({
          where: { customerId: customer.id },
          orderBy: [{ createdAt: 'desc' }],
          select: { runningBalance: true },
        });
        const prevBal = lastLedger
          ? toDecimal(lastLedger.runningBalance)
          : new Prisma.Decimal(0);
        const dueDateStr = addDaysColombo(
          colomboDateString(saleDate),
          Number(creditDueDays || 30),
        );

        await tx.creditLedger.create({
          data: {
            customerId: customer.id,
            entryType: 'CHARGE',
            amount: unpaidAmount,
            runningBalance: moneyRound2(prevBal.plus(unpaidAmount)),
            storeSaleId: sale.id,
            shiftId: shift?.id ?? null,
            dueDate: parseDateOnly(dueDateStr),
            note: `Credit sale ${invoiceNumber}`,
            createdBy: actor.id,
          },
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'STORE_SALE_CREATED',
          entityType: 'StoreSale',
          entityId: sale.id,
          after: {
            invoiceNumber,
            total: formatMoney(total),
            amountPaid: formatMoney(amountPaidConfirmed),
            isCredit,
            offline: Boolean(dto.offline),
          },
        },
        tx,
      );

      return sale.id;
    });

    const detail = await this.getById(saleId);
    const responseData = change.greaterThan(0)
      ? { ...detail, change: formatMoney(change) }
      : detail;

    return warnings.length > 0 ? withMeta(responseData, { warnings }) : responseData;
  }

  async voidSale(id: string, dto: VoidStoreSaleDto, actor: AuthUser) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw AppError.validation('Void reason is required', [
        { field: 'reason', message: 'Provide void reason' },
      ]);
    }

    const sale = await this.prisma.storeSale.findUnique({
      where: { id },
      include: { items: true, shift: { select: { id: true, status: true } } },
    });
    if (!sale) {
      throw AppError.notFound(`Store sale ${id} not found`);
    }
    if (sale.status === 'VOID') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Store sale ${sale.invoiceNumber} is already voided`,
      );
    }

    await this.periodGuard.assertOpen(sale.saleDate, actor);

    const payments = await this.prisma.payment.findMany({
      where: { payableType: 'StoreSale', payableId: id },
      include: { paymentMethod: { select: { affectsCashDrawer: true } } },
    });

    const confirmedCashTotal = payments
      .filter(
        (p) =>
          p.direction === 'IN' &&
          p.status === PaymentRecordStatus.CONFIRMED &&
          p.paymentMethod.affectsCashDrawer,
      )
      .reduce((s, p) => moneyRound2(s.plus(p.amount)), new Prisma.Decimal(0));

    let refundShiftId: string | null = null;
    if (confirmedCashTotal.greaterThan(0)) {
      if (sale.shift && sale.shift.status === ShiftStatus.OPEN) {
        refundShiftId = sale.shift.id;
      } else {
        const currentOpenShift = await this.prisma.shiftSession.findFirst({
          where: { status: ShiftStatus.OPEN },
          orderBy: { openedAt: 'desc' },
          select: { id: true },
        });
        if (!currentOpenShift) {
          throw AppError.conflict(
            ErrorCodes.SHIFT_CLOSED,
            'An open POS shift is required to void a cash store sale',
          );
        }
        refundShiftId = currentOpenShift.id;
      }
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      const qtyByVariant = new Map<
        string,
        { qty: Prisma.Decimal; cost: Prisma.Decimal | null }
      >();
      for (const item of sale.items) {
        const prev = qtyByVariant.get(item.variantId);
        qtyByVariant.set(item.variantId, {
          qty: prev ? prev.qty.plus(item.quantity) : item.quantity,
          cost: item.unitCost,
        });
      }

      for (const [variantId, entry] of qtyByVariant.entries()) {
        await this.stockService.recordMovement(
          {
            variantId,
            movementType: MovementType.SALE_VOID_RESTOCK,
            quantity: entry.qty,
            unitCost: entry.cost,
            referenceType: 'StoreSale',
            referenceId: sale.id,
            reason: `Void store sale ${sale.invoiceNumber}: ${reason}`,
            createdBy: actor.id,
          },
          tx,
        );
      }

      await tx.payment.updateMany({
        where: {
          payableType: 'StoreSale',
          payableId: id,
          status: {
            in: [PaymentRecordStatus.PENDING, PaymentRecordStatus.AWAITING_CONFIRMATION],
          },
        },
        data: { status: PaymentRecordStatus.CANCELLED, updatedBy: actor.id },
      });

      if (confirmedCashTotal.greaterThan(0) && refundShiftId) {
        await tx.cashMovement.create({
          data: {
            shiftId: refundShiftId,
            movementType: CashMovementType.CASH_OUT,
            amount: confirmedCashTotal,
            note: `Void store sale ${sale.invoiceNumber}: ${reason}`,
            isSystemGenerated: true,
            occurredAt: new Date(),
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
      }

      if (sale.isCredit && sale.customerId) {
        const chargeAgg = await tx.creditLedger.aggregate({
          where: { storeSaleId: sale.id, entryType: 'CHARGE' },
          _sum: { amount: true },
        });
        const charged = toDecimal(chargeAgg._sum.amount ?? 0);
        if (charged.greaterThan(0)) {
          const lastLedger = await tx.creditLedger.findFirst({
            where: { customerId: sale.customerId },
            orderBy: [{ createdAt: 'desc' }],
            select: { runningBalance: true },
          });
          const prevBal = lastLedger
            ? toDecimal(lastLedger.runningBalance)
            : new Prisma.Decimal(0);
          await tx.creditLedger.create({
            data: {
              customerId: sale.customerId,
              entryType: 'REVERSAL',
              amount: charged.negated(),
              runningBalance: moneyRound2(prevBal.minus(charged)),
              storeSaleId: sale.id,
              shiftId: refundShiftId,
              note: `Void reversal for ${sale.invoiceNumber}: ${reason}`,
              createdBy: actor.id,
            },
          });
        }
      }

      await tx.storeSale.update({
        where: { id },
        data: {
          status: 'VOID',
          voidReason: reason,
          voidedBy: actor.id,
          voidedAt: new Date(),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'STORE_SALE_VOIDED',
          entityType: 'StoreSale',
          entityId: id,
          after: {
            reason,
            status: 'VOID',
            cashReversed: formatMoney(confirmedCashTotal),
          },
        },
        tx,
      );
    });

    return this.getById(id);
  }

  async generateReceiptPdf(id: string, query: ReceiptQueryDto, actor?: AuthUser) {
    const sale = await this.getById(id, actor);
    const format = query.format ?? 'thermal80';

    const [bizName, bizPhone, bizAddress, footer, currency, taxEnabled, businessLogo] =
      await Promise.all([
        this.settingsService.getValue('business.name'),
        this.settingsService.getValue('business.phone'),
        this.settingsService.getValue('business.address'),
        this.settingsService.getValue('business.receipt_footer'),
        this.settingsService.getValue('currency'),
        this.settingsService.getValue('tax.enabled'),
        this.settingsService.getValue('business.logo_url'),
      ]);

    const cur = String(currency || 'LKR');
    const isThermal = format === 'thermal80';
    const widthPt = isThermal ? mmToPt(80) : mmToPt(210);
    const heightPt = isThermal
      ? mmToPt(Math.max(120, 145 + sale.items.length * 14 + sale.payments.length * 8))
      : mmToPt(297);
    const margin = isThermal ? 12 : 36;
    const contentW = widthPt - margin * 2;

    const doc = createPdfDocument({ size: [widthPt, heightPt], margin });
    doc.addPage();

    let y = margin;
    const logoPath = resolveBusinessLogoPath(String(businessLogo ?? ''));
    if (logoPath) {
      const logoHeight = isThermal ? 34 : 50;
      doc.image(readFileSync(logoPath), margin, y, {
        fit: [contentW, logoHeight],
        align: 'center',
        valign: 'center',
      });
      y += logoHeight + (isThermal ? 5 : 8);
    }

    drawTextWithScriptSupport(doc, String(bizName || 'Gagana Tharu'), margin, y, {
      bold: true,
      fontSize: isThermal ? 12 : 16,
      width: contentW,
      align: 'center',
    });
    y += isThermal ? 16 : 22;

    const bizMeta = [bizAddress, bizPhone].filter(Boolean).join(' • ');
    if (bizMeta) {
      drawTextWithScriptSupport(doc, bizMeta, margin, y, {
        fontSize: isThermal ? 7.5 : 9,
        width: contentW,
        align: 'center',
      });
      y += isThermal ? 16 : 18;
    }

    drawTextWithScriptSupport(
      doc,
      `Invoice: ${sale.invoiceNumber}${sale.status === 'VOID' ? ' (VOID)' : ''}`,
      margin,
      y,
      { bold: true, fontSize: isThermal ? 9 : 11, width: contentW },
    );
    y += 13;

    drawTextWithScriptSupport(
      doc,
      `Date: ${colomboDateString(new Date(sale.saleDate))}`,
      margin,
      y,
      { fontSize: isThermal ? 8 : 9.5, width: contentW },
    );
    y += 12;

    if (sale.customerName || sale.phone) {
      drawTextWithScriptSupport(
        doc,
        `Customer: ${[sale.customerName, sale.phone].filter(Boolean).join(' - ')}`,
        margin,
        y,
        { fontSize: isThermal ? 8 : 9.5, width: contentW },
      );
      y += 13;
    }

    doc
      .moveTo(margin, y)
      .lineTo(widthPt - margin, y)
      .lineWidth(0.5)
      .stroke('#94A3B8');
    y += 6;

    for (const item of sale.items) {
      const label = item.variantLabel
        ? `${item.productName} (${item.variantLabel})`
        : item.productName;
      drawTextWithScriptSupport(doc, label, margin, y, {
        bold: true,
        fontSize: isThermal ? 8 : 9.5,
        width: contentW * 0.65,
      });
      drawTextWithScriptSupport(
        doc,
        `${cur} ${item.lineTotal}`,
        margin + contentW * 0.65,
        y,
        { fontSize: isThermal ? 8 : 9.5, width: contentW * 0.35, align: 'right' },
      );
      y += 11;
      drawTextWithScriptSupport(
        doc,
        `${Number(item.quantity)} x ${cur} ${item.unitPrice}`,
        margin,
        y,
        { fontSize: isThermal ? 7 : 8.5, width: contentW },
      );
      y += 11;
    }

    doc
      .moveTo(margin, y)
      .lineTo(widthPt - margin, y)
      .lineWidth(0.5)
      .stroke('#94A3B8');
    y += 6;

    const addTotalRow = (label: string, val: string, bold = false) => {
      drawTextWithScriptSupport(doc, label, margin, y, {
        bold,
        fontSize: bold ? (isThermal ? 9.5 : 11) : isThermal ? 8 : 9.5,
        width: contentW * 0.6,
      });
      drawTextWithScriptSupport(doc, val, margin + contentW * 0.6, y, {
        bold,
        fontSize: bold ? (isThermal ? 9.5 : 11) : isThermal ? 8 : 9.5,
        width: contentW * 0.4,
        align: 'right',
      });
      y += bold ? 14 : 12;
    };

    addTotalRow('Subtotal', `${cur} ${sale.subtotal}`);
    if (Number(sale.discountTotal) > 0) {
      addTotalRow('Discount', `-${cur} ${sale.discountTotal}`);
    }
    if (taxEnabled || Number(sale.taxTotal) > 0) {
      addTotalRow('Tax', `${cur} ${sale.taxTotal}`);
    }
    addTotalRow('Total', `${cur} ${sale.total}`, true);

    for (const p of sale.payments) {
      addTotalRow(`${p.paymentMethod.name} (${p.status})`, `${cur} ${p.amount}`);
    }

    y += 6;
    if (footer) {
      drawTextWithScriptSupport(doc, String(footer), margin, y, {
        fontSize: isThermal ? 7.5 : 9,
        width: contentW,
        align: 'center',
      });
    }

    return {
      buffer: await pdfToBuffer(doc),
      filename: `receipt-${sale.invoiceNumber}.pdf`,
    };
  }

  async checkExternalRef(query: CheckExternalRefQueryDto) {
    const ref = query.ref.trim();
    if (!ref) {
      return { exists: false, matches: [] };
    }
    const matches = await this.prisma.storeSale.findMany({
      where: {
        externalInvoiceRef: { equals: ref, mode: 'insensitive' },
        status: { not: 'VOID' },
      },
      select: { id: true, invoiceNumber: true, saleDate: true },
      take: 10,
    });
    return {
      exists: matches.length > 0,
      matches: matches.map((m) => ({
        id: m.id,
        invoiceNumber: m.invoiceNumber,
        saleDate: m.saleDate.toISOString(),
      })),
    };
  }

  async exportSales(query: ExportStoreSalesQueryDto) {
    const where = this.buildWhere(query);
    const rows = await this.prisma.storeSale.findMany({
      where,
      orderBy: { saleDate: 'desc' },
      take: 10000,
      include: this.saleInclude(),
    });

    const columns = [
      { key: 'invoiceNumber', label: 'Invoice #' },
      { key: 'externalInvoiceRef', label: 'External Ref' },
      { key: 'saleDate', label: 'Sale Date' },
      { key: 'customerName', label: 'Customer' },
      { key: 'phone', label: 'Phone' },
      { key: 'status', label: 'Status' },
      { key: 'paymentStatus', label: 'Payment Status' },
      { key: 'isCredit', label: 'Credit Sale' },
      { key: 'total', label: 'Total' },
      { key: 'amountPaid', label: 'Amount Paid' },
    ];

    const data = rows.map((s) => ({
      invoiceNumber: s.invoiceNumber,
      externalInvoiceRef: s.externalInvoiceRef ?? '',
      saleDate: colomboDateString(s.saleDate),
      customerName: s.customerName ?? 'Walk-In',
      phone: s.phone ?? '',
      status: s.status,
      paymentStatus: s.paymentStatus,
      isCredit: s.isCredit ? 'Yes' : 'No',
      total: formatMoney(s.total),
      amountPaid: formatMoney(s.amountPaid),
    }));

    if (query.format === 'xlsx') {
      return {
        buffer: await toXlsxBuffer(columns, data, 'Store Sales'),
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: `store-sales-${colomboDateString()}.xlsx`,
      };
    }

    return {
      buffer: await toCsvBuffer(columns, data),
      contentType: 'text/csv; charset=utf-8',
      filename: `store-sales-${colomboDateString()}.csv`,
    };
  }

  async createVisit(dto: CreateStoreVisitDto, actor: AuthUser) {
    if (dto.clientUuid) {
      const existing = await this.prisma.storeVisit.findUnique({
        where: { clientUuid: dto.clientUuid },
        include: { customer: { select: { id: true, fullName: true } } },
      });
      if (existing) {
        return this.serializeVisit(existing);
      }
    }

    const phone = dto.phone?.trim() ? tryNormalizeSlPhone(dto.phone.trim()) : null;
    if (dto.phone?.trim() && !phone) {
      throw AppError.validation(`Invalid Sri Lankan phone number: ${dto.phone}`, [
        { field: 'phone', message: 'Invalid phone format' },
      ]);
    }

    const openShift = await this.prisma.shiftSession.findFirst({
      where: { status: ShiftStatus.OPEN },
      orderBy: { openedAt: 'desc' },
      select: { id: true },
    });

    const visit = await this.prisma.storeVisit.create({
      data: {
        visitDate: dto.visitDate ? new Date(dto.visitDate) : new Date(),
        customerId: dto.customerId ?? null,
        customerName: dto.customerName?.trim() || null,
        phone,
        notes: dto.notes?.trim() || null,
        shiftId: openShift?.id ?? null,
        clientUuid: dto.clientUuid ?? null,
        createdBy: actor.id,
        updatedBy: actor.id,
      },
      include: { customer: { select: { id: true, fullName: true } } },
    });

    return this.serializeVisit(visit);
  }

  async listVisits(query: ListStoreVisitsQueryDto, actor: AuthUser) {
    const { page, limit, skip } = normalizePagination(query);
    const fromDate = query.from
      ? colomboStartOfDayUtc(query.from.slice(0, 10))
      : undefined;
    const toDate = query.to ? colomboEndOfDayUtc(query.to.slice(0, 10)) : undefined;

    const where: Prisma.StoreVisitWhereInput = {};
    if (actor.roleName === 'POS User') {
      where.createdBy = actor.id;
    }
    if (fromDate || toDate) {
      where.visitDate = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      where.OR = [
        { customerName: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
        { notes: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.storeVisit.findMany({
        where,
        skip,
        take: limit,
        orderBy: { visitDate: 'desc' },
        include: { customer: { select: { id: true, fullName: true } } },
      }),
      this.prisma.storeVisit.count({ where }),
    ]);

    return paginatedResult(
      rows.map((v) => this.serializeVisit(v)),
      total,
      page,
      limit,
    );
  }

  private buildWhere(query: ListStoreSalesQueryDto): Prisma.StoreSaleWhereInput {
    const where: Prisma.StoreSaleWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.shiftId) where.shiftId = query.shiftId;
    if (query.paymentStatus) where.paymentStatus = query.paymentStatus;
    if (query.isCredit !== undefined) where.isCredit = query.isCredit;
    if (query.createdBy) where.createdBy = query.createdBy;

    const fromDate = query.from
      ? colomboStartOfDayUtc(query.from.slice(0, 10))
      : undefined;
    const toDate = query.to ? colomboEndOfDayUtc(query.to.slice(0, 10)) : undefined;
    if (fromDate || toDate) {
      where.saleDate = {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }

    if (query.q?.trim()) {
      const q = query.q.trim();
      where.OR = [
        { invoiceNumber: { contains: q, mode: 'insensitive' } },
        { externalInvoiceRef: { contains: q, mode: 'insensitive' } },
        { customerName: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
    }
    return where;
  }

  private saleInclude() {
    return {
      customer: { select: { id: true, customerCode: true, fullName: true } },
      shift: { select: { id: true, registerId: true } },
      register: { select: { id: true, name: true } },
      voidedByUser: { select: { id: true, fullName: true } },
    } satisfies Prisma.StoreSaleInclude;
  }

  private serializeSale(
    s: Prisma.StoreSaleGetPayload<{
      include: ReturnType<StoreSalesService['saleInclude']>;
    }>,
  ) {
    return {
      id: s.id,
      invoiceNumber: s.invoiceNumber,
      externalInvoiceRef: s.externalInvoiceRef,
      saleDate: s.saleDate.toISOString(),
      enteredAt: s.enteredAt.toISOString(),
      status: s.status,
      customerId: s.customerId,
      customer: s.customer,
      customerName: s.customerName,
      phone: s.phone,
      shiftId: s.shiftId,
      register: s.register,
      subtotal: formatMoney(s.subtotal),
      discountTotal: formatMoney(s.discountTotal),
      taxTotal: formatMoney(s.taxTotal),
      total: formatMoney(s.total),
      amountPaid: formatMoney(s.amountPaid),
      paymentStatus: s.paymentStatus,
      isCredit: s.isCredit,
      version: s.version,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  private serializeVisit(v: {
    id: string;
    visitDate: Date;
    customerId: string | null;
    customerName: string | null;
    phone: string | null;
    notes: string | null;
    shiftId: string | null;
    createdAt: Date;
    customer: { id: string; fullName: string } | null;
  }) {
    return {
      id: v.id,
      visitDate: v.visitDate.toISOString(),
      customerId: v.customerId,
      customer: v.customer,
      customerName: v.customerName,
      phone: v.phone,
      notes: v.notes,
      shiftId: v.shiftId,
      createdAt: v.createdAt.toISOString(),
    };
  }
}
