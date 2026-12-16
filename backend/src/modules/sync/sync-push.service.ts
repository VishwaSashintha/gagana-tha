import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, SyncStatus } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { normalizePagination, paginatedResult } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { toDecimal } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CustomersService } from '../customers/customers.service';
import { CreateCustomerDto } from '../customers/dto/customers.dto';
import { DeliveriesService } from '../deliveries/deliveries.service';
import { BookShipmentDto, ManualDispatchDto } from '../deliveries/dto/deliveries.dto';
import { CreateExpenseDto } from '../expenses/dto/expenses.dto';
import { ExpensesService } from '../expenses/expenses.service';
import { CreateGrnDto } from '../grns/dto/grns.dto';
import { GrnsService } from '../grns/grns.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AddOrderNoteDto, CreateOrderDto } from '../orders/dto/orders.dto';
import { SubmitOrderDto } from '../orders/dto/order-workflow.dto';
import { LogCallAttemptDto, UpdateLeadFollowupDto } from '../orders/leads/dto/leads.dto';
import { LeadsService } from '../orders/leads/leads.service';
import { OrderWorkflowService } from '../orders/order-workflow.service';
import { OrdersService } from '../orders/orders.service';
import { RecordOrderPaymentDto } from '../payments/dto/payments.dto';
import { PaymentsService } from '../payments/payments.service';
import { CloseShiftDto, CreateCashMovementDto, OpenShiftDto } from '../pos/dto/pos.dto';
import { PosService } from '../pos/pos.service';
import { SettingsService } from '../settings/settings.service';
import {
  CreateStoreSaleDto,
  CreateStoreVisitDto,
} from '../store-sales/dto/store-sales.dto';
import { StoreSalesService } from '../store-sales/store-sales.service';
import {
  ListSyncConflictsQueryDto,
  ResolveSyncConflictDto,
  SyncPushDto,
  SyncPushOperationDto,
} from './dto/sync.dto';

export interface SyncPushOpOutcome {
  clientUuid: string;
  status: 'SUCCESS' | 'FAILED' | 'CONFLICT' | 'SKIPPED_DUPLICATE';
  error?: { code: string; message: string };
  result?: {
    entityId?: string;
    number?: string;
    idMap?: Record<string, string>;
  };
}

interface OpSpec {
  entityType: string;
  permissions: readonly string[];
  anyPermission?: boolean;
}

const OP_SPECS: Record<string, OpSpec> = {
  CUSTOMER_CREATE: { entityType: 'Customer', permissions: ['customers.create'] },
  LEAD_CREATE: {
    entityType: 'Order',
    permissions: ['orders.create', 'leads.create'],
    anyPermission: true,
  },
  ORDER_CREATE: { entityType: 'Order', permissions: ['orders.create'] },
  CALL_LOG_CREATE: { entityType: 'CallAttempt', permissions: ['leads.log_call'] },
  FOLLOWUP_UPDATE: { entityType: 'Order', permissions: ['leads.update'] },
  STORE_SALE_CREATE: { entityType: 'StoreSale', permissions: ['store_sales.create'] },
  STORE_VISIT_CREATE: { entityType: 'StoreVisit', permissions: ['store_sales.create'] },
  SHIFT_OPEN: { entityType: 'RegisterShift', permissions: ['pos.open_shift'] },
  SHIFT_MOVEMENT_CREATE: {
    entityType: 'CashMovement',
    permissions: ['pos.cash_movement'],
  },
  SHIFT_CLOSE: { entityType: 'RegisterShift', permissions: ['pos.close_shift'] },
  GRN_DRAFT_CREATE: {
    entityType: 'GoodsReceivedNote',
    permissions: ['purchasing.receive_grn'],
  },
  MANUAL_DISPATCH_CREATE: {
    entityType: 'Shipment',
    permissions: ['deliveries.manual_dispatch'],
  },
  ORDER_NOTE_CREATE: {
    entityType: 'OrderNote',
    permissions: ['orders.update', 'orders.verify', 'leads.update'],
    anyPermission: true,
  },
  PAYMENT_RECORD: { entityType: 'Payment', permissions: ['payments.record'] },
  EXPENSE_CREATE: { entityType: 'Expense', permissions: ['expenses.create'] },
  ORDER_BOOKING_REQUEST: { entityType: 'Shipment', permissions: ['deliveries.book'] },
  ORDER_SUBMIT: { entityType: 'Order', permissions: ['orders.submit'] },
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class SyncPushService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    private readonly customersService: CustomersService,
    private readonly ordersService: OrdersService,
    private readonly orderWorkflowService: OrderWorkflowService,
    private readonly leadsService: LeadsService,
    private readonly storeSalesService: StoreSalesService,
    private readonly posService: PosService,
    private readonly grnsService: GrnsService,
    private readonly deliveriesService: DeliveriesService,
    private readonly paymentsService: PaymentsService,
    private readonly expensesService: ExpensesService,
  ) {}

  private hasPermission(actor: AuthUser, perm: string): boolean {
    return (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes(perm)
    );
  }

  private isAuthorized(actor: AuthUser, spec: OpSpec): boolean {
    if (actor.isSystemAdmin || actor.permissions.includes('*')) return true;
    return spec.anyPermission
      ? spec.permissions.some((p) => actor.permissions.includes(p))
      : spec.permissions.every((p) => actor.permissions.includes(p));
  }

  async push(dto: SyncPushDto, actor: AuthUser) {
    const results: SyncPushOpOutcome[] = [];
    const batchOutcomes = new Map<string, SyncStatus>();
    const idMap: Record<string, string> = {};

    for (const op of dto.operations) {
      const outcome = await this.processOperation(
        dto.deviceId,
        op,
        actor,
        batchOutcomes,
        idMap,
      );
      results.push(outcome);
    }

    return { results, idMap };
  }

  private async processOperation(
    deviceId: string,
    op: SyncPushOperationDto,
    actor: AuthUser,
    batchOutcomes: Map<string, SyncStatus>,
    idMap: Record<string, string>,
  ): Promise<SyncPushOpOutcome> {
    const existing = await this.prisma.syncOperation.findUnique({
      where: { clientUuid: op.clientUuid },
    });

    if (existing && existing.status !== SyncStatus.PENDING) {
      if (existing.userId !== actor.id && !this.hasPermission(actor, 'sync.resolve')) {
        return {
          clientUuid: op.clientUuid,
          status: 'FAILED',
          error: {
            code: ErrorCodes.FORBIDDEN,
            message: 'Sync clientUuid belongs to another user',
          },
        };
      }

      const storedResult = (existing.result ?? undefined) as
        SyncPushOpOutcome['result'] | undefined;
      if (storedResult?.idMap) {
        Object.assign(idMap, storedResult.idMap);
      }
      batchOutcomes.set(op.clientUuid, existing.status);

      if (existing.status === SyncStatus.SUCCESS) {
        return {
          clientUuid: op.clientUuid,
          status: 'SKIPPED_DUPLICATE',
          result: storedResult,
        };
      }

      if (existing.status === SyncStatus.CONFLICT) {
        return {
          clientUuid: op.clientUuid,
          status: 'CONFLICT',
          error: {
            code: existing.errorCode ?? ErrorCodes.CONFLICT,
            message: existing.errorMessage ?? 'Version conflict',
          },
        };
      }

      return {
        clientUuid: op.clientUuid,
        status: 'FAILED',
        error: {
          code: existing.errorCode ?? ErrorCodes.VALIDATION_ERROR,
          message: existing.errorMessage ?? 'Previously failed sync operation',
        },
      };
    }

    const spec = OP_SPECS[op.opType];
    if (!spec) {
      await this.persistOperation(existing?.id, {
        clientUuid: op.clientUuid,
        deviceId,
        userId: actor.id,
        opType: op.opType,
        entityType: 'Unknown',
        payload: op.payload,
        dependsOn: op.dependsOn,
        baseVersion: op.baseVersion,
        clientCreatedAt: op.clientCreatedAt,
        status: SyncStatus.FAILED,
        errorCode: ErrorCodes.NOT_SUPPORTED,
        errorMessage: `Unsupported sync opType: ${op.opType}`,
      });
      batchOutcomes.set(op.clientUuid, SyncStatus.FAILED);
      return {
        clientUuid: op.clientUuid,
        status: 'FAILED',
        error: {
          code: ErrorCodes.NOT_SUPPORTED,
          message: `Unsupported sync opType: ${op.opType}`,
        },
      };
    }

    if (!this.isAuthorized(actor, spec)) {
      const msg = `Forbidden: requires ${spec.permissions.join(spec.anyPermission ? ' or ' : ' & ')} for ${op.opType}`;
      await this.persistOperation(existing?.id, {
        clientUuid: op.clientUuid,
        deviceId,
        userId: actor.id,
        opType: op.opType,
        entityType: spec.entityType,
        payload: op.payload,
        dependsOn: op.dependsOn,
        baseVersion: op.baseVersion,
        clientCreatedAt: op.clientCreatedAt,
        status: SyncStatus.FAILED,
        errorCode: ErrorCodes.FORBIDDEN,
        errorMessage: msg,
      });
      batchOutcomes.set(op.clientUuid, SyncStatus.FAILED);
      await this.notifySyncFailure(actor.id, op.opType, msg);
      return {
        clientUuid: op.clientUuid,
        status: 'FAILED',
        error: { code: ErrorCodes.FORBIDDEN, message: msg },
      };
    }

    if (op.dependsOn && op.dependsOn.length > 0) {
      const failedDep = await this.findFailedDependency(op.dependsOn, batchOutcomes);
      if (failedDep) {
        const msg = `Dependency operation ${failedDep} failed or is unresolved`;
        await this.persistOperation(existing?.id, {
          clientUuid: op.clientUuid,
          deviceId,
          userId: actor.id,
          opType: op.opType,
          entityType: spec.entityType,
          payload: op.payload,
          dependsOn: op.dependsOn,
          baseVersion: op.baseVersion,
          clientCreatedAt: op.clientCreatedAt,
          status: SyncStatus.FAILED,
          errorCode: ErrorCodes.DEPENDENCY_FAILED,
          errorMessage: msg,
        });
        batchOutcomes.set(op.clientUuid, SyncStatus.FAILED);
        return {
          clientUuid: op.clientUuid,
          status: 'FAILED',
          error: { code: ErrorCodes.DEPENDENCY_FAILED, message: msg },
        };
      }
    }

    const { value: resolvedPayload, unresolvedTempIds } = this.resolveTempIds(
      op.payload,
      idMap,
    );
    if (unresolvedTempIds.length > 0) {
      const msg = `Unresolved temp IDs: ${unresolvedTempIds.join(', ')}`;
      await this.persistOperation(existing?.id, {
        clientUuid: op.clientUuid,
        deviceId,
        userId: actor.id,
        opType: op.opType,
        entityType: spec.entityType,
        payload: resolvedPayload,
        dependsOn: op.dependsOn,
        baseVersion: op.baseVersion,
        clientCreatedAt: op.clientCreatedAt,
        status: SyncStatus.FAILED,
        errorCode: ErrorCodes.DEPENDENCY_FAILED,
        errorMessage: msg,
      });
      batchOutcomes.set(op.clientUuid, SyncStatus.FAILED);
      return {
        clientUuid: op.clientUuid,
        status: 'FAILED',
        error: { code: ErrorCodes.DEPENDENCY_FAILED, message: msg },
      };
    }

    if (op.baseVersion !== undefined && op.baseVersion !== null) {
      const conflictCheck = await this.checkBaseVersion(
        op.opType,
        spec.entityType,
        resolvedPayload,
        op.baseVersion,
      );
      if (conflictCheck) {
        const savedOp = await this.persistOperation(existing?.id, {
          clientUuid: op.clientUuid,
          deviceId,
          userId: actor.id,
          opType: op.opType,
          entityType: spec.entityType,
          payload: resolvedPayload,
          dependsOn: op.dependsOn,
          baseVersion: op.baseVersion,
          clientCreatedAt: op.clientCreatedAt,
          status: SyncStatus.CONFLICT,
          errorCode: ErrorCodes.CONFLICT,
          errorMessage: conflictCheck.message,
        });

        await this.prisma.syncConflict.create({
          data: {
            syncOperationId: savedOp.id,
            entityType: conflictCheck.entityType,
            entityId: conflictCheck.entityId,
            serverVersion: conflictCheck.serverVersion,
            serverSnapshot: conflictCheck.serverSnapshot as Prisma.InputJsonValue,
            clientPayload: resolvedPayload as Prisma.InputJsonValue,
            status: 'OPEN',
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });

        batchOutcomes.set(op.clientUuid, SyncStatus.CONFLICT);
        await this.notifySyncFailure(actor.id, op.opType, conflictCheck.message);
        return {
          clientUuid: op.clientUuid,
          status: 'CONFLICT',
          error: { code: ErrorCodes.CONFLICT, message: conflictCheck.message },
        };
      }
    }

    try {
      const dispatchRes = await this.dispatchOp(
        op.opType,
        resolvedPayload,
        op.clientUuid,
        op.clientCreatedAt,
        actor,
      );

      const opTempIdMap: Record<string, string> = {};
      if (dispatchRes.entityId) {
        if (op.tempIds) {
          for (const key of Object.keys(op.tempIds)) {
            if (key.startsWith('tmp:')) {
              opTempIdMap[key] = dispatchRes.entityId;
              idMap[key] = dispatchRes.entityId;
            }
          }
        }
        const rawTemp = op.payload._tempId ?? op.payload.tempId;
        if (typeof rawTemp === 'string' && rawTemp.startsWith('tmp:')) {
          opTempIdMap[rawTemp] = dispatchRes.entityId;
          idMap[rawTemp] = dispatchRes.entityId;
        }
        const defaultTmp = `tmp:${op.clientUuid}`;
        opTempIdMap[defaultTmp] = dispatchRes.entityId;
        idMap[defaultTmp] = dispatchRes.entityId;
      }

      const resultObj: NonNullable<SyncPushOpOutcome['result']> = {
        entityId: dispatchRes.entityId,
        ...(dispatchRes.number ? { number: dispatchRes.number } : {}),
        ...(Object.keys(opTempIdMap).length > 0 ? { idMap: opTempIdMap } : {}),
      };

      await this.persistOperation(existing?.id, {
        clientUuid: op.clientUuid,
        deviceId,
        userId: actor.id,
        opType: op.opType,
        entityType: spec.entityType,
        payload: resolvedPayload,
        dependsOn: op.dependsOn,
        baseVersion: op.baseVersion,
        clientCreatedAt: op.clientCreatedAt,
        status: SyncStatus.SUCCESS,
        result: resultObj as unknown as Prisma.InputJsonValue,
      });
      batchOutcomes.set(op.clientUuid, SyncStatus.SUCCESS);

      return {
        clientUuid: op.clientUuid,
        status: 'SUCCESS',
        result: resultObj,
      };
    } catch (err) {
      const code = err instanceof AppError ? err.code : ErrorCodes.INTERNAL_ERROR;
      const message =
        err instanceof Error ? err.message : 'Unexpected sync operation failure';

      if (err instanceof AppError && err.code === ErrorCodes.INSUFFICIENT_STOCK) {
        const savedOp = await this.persistOperation(existing?.id, {
          clientUuid: op.clientUuid,
          deviceId,
          userId: actor.id,
          opType: op.opType,
          entityType: spec.entityType,
          payload: resolvedPayload,
          dependsOn: op.dependsOn,
          baseVersion: op.baseVersion,
          clientCreatedAt: op.clientCreatedAt,
          status: SyncStatus.CONFLICT,
          errorCode: ErrorCodes.INSUFFICIENT_STOCK,
          errorMessage: message,
        });

        await this.prisma.syncConflict.create({
          data: {
            syncOperationId: savedOp.id,
            entityType: spec.entityType,
            entityId: null,
            serverVersion: null,
            serverSnapshot: {
              reason: 'INSUFFICIENT_STOCK',
              details: err.details ?? null,
            } as Prisma.InputJsonValue,
            clientPayload: resolvedPayload as Prisma.InputJsonValue,
            status: 'OPEN',
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });

        batchOutcomes.set(op.clientUuid, SyncStatus.CONFLICT);
        await this.notifySyncFailure(actor.id, op.opType, message);
        return {
          clientUuid: op.clientUuid,
          status: 'CONFLICT',
          error: { code: ErrorCodes.INSUFFICIENT_STOCK, message },
        };
      }

      await this.persistOperation(existing?.id, {
        clientUuid: op.clientUuid,
        deviceId,
        userId: actor.id,
        opType: op.opType,
        entityType: spec.entityType,
        payload: resolvedPayload,
        dependsOn: op.dependsOn,
        baseVersion: op.baseVersion,
        clientCreatedAt: op.clientCreatedAt,
        status: SyncStatus.FAILED,
        errorCode: code,
        errorMessage: message,
      });
      batchOutcomes.set(op.clientUuid, SyncStatus.FAILED);
      await this.notifySyncFailure(actor.id, op.opType, message);

      return {
        clientUuid: op.clientUuid,
        status: 'FAILED',
        error: { code, message },
      };
    }
  }

  private async dispatchOp(
    opType: string,
    payload: Record<string, unknown>,
    clientUuid: string,
    clientCreatedAt: string | undefined,
    actor: AuthUser,
  ): Promise<{ entityId?: string; number?: string }> {
    const cleanPayload = { ...payload };
    delete cleanPayload._tempId;
    delete cleanPayload.tempId;

    switch (opType) {
      case 'CUSTOMER_CREATE': {
        const res = await this.customersService.create(
          cleanPayload as unknown as CreateCustomerDto,
          actor,
        );
        return { entityId: res.id, number: res.phonePrimary };
      }
      case 'LEAD_CREATE': {
        const dto = {
          ...(cleanPayload as unknown as CreateOrderDto),
          isLead: true,
        };
        const raw = await this.ordersService.create(dto, actor);
        const res = this.unwrapData<{ id: string; orderNumber: string }>(raw);
        return { entityId: res.id, number: res.orderNumber };
      }
      case 'ORDER_CREATE': {
        const raw = await this.ordersService.create(
          cleanPayload as unknown as CreateOrderDto,
          actor,
        );
        const res = this.unwrapData<{ id: string; orderNumber: string }>(raw);
        return { entityId: res.id, number: res.orderNumber };
      }
      case 'CALL_LOG_CREATE': {
        const { orderId, rest } = this.extractUuidField(cleanPayload, 'orderId');
        const dto: LogCallAttemptDto = {
          ...(rest as unknown as LogCallAttemptDto),
          clientUuid,
          attemptedAt:
            typeof rest.attemptedAt === 'string' ? rest.attemptedAt : clientCreatedAt,
        };
        const res = await this.leadsService.logCall(orderId, dto, actor);
        return { entityId: res.id };
      }
      case 'FOLLOWUP_UPDATE': {
        const { orderId, rest } = this.extractUuidField(cleanPayload, 'orderId');
        const res = await this.leadsService.updateFollowup(
          orderId,
          rest as unknown as UpdateLeadFollowupDto,
          actor,
        );
        return { entityId: res.id, number: res.orderNumber };
      }
      case 'STORE_SALE_CREATE': {
        const dto: CreateStoreSaleDto = {
          ...(cleanPayload as unknown as CreateStoreSaleDto),
          clientUuid,
          offline: true,
        };
        const envelope = await this.storeSalesService.create(dto, actor);
        const sale = this.unwrapData<{ id: string; invoiceNumber: string }>(envelope);
        return { entityId: sale.id, number: sale.invoiceNumber };
      }
      case 'STORE_VISIT_CREATE': {
        const dto: CreateStoreVisitDto = {
          ...(cleanPayload as unknown as CreateStoreVisitDto),
          clientUuid,
        };
        const res = await this.storeSalesService.createVisit(dto, actor);
        return { entityId: res.id };
      }
      case 'SHIFT_OPEN': {
        const dto: OpenShiftDto = {
          ...(cleanPayload as unknown as OpenShiftDto),
          clientUuid,
        };
        const res = await this.posService.openShift(dto, actor);
        return { entityId: res.id };
      }
      case 'SHIFT_MOVEMENT_CREATE': {
        const { shiftId, rest } = this.extractShiftId(cleanPayload);
        const dto: CreateCashMovementDto = {
          ...(rest as unknown as CreateCashMovementDto),
          clientUuid,
        };
        const res = await this.posService.addMovement(shiftId, dto, actor);
        return { entityId: res.id };
      }
      case 'SHIFT_CLOSE': {
        const { shiftId, rest } = this.extractShiftId(cleanPayload);
        const res = await this.posService.closeShift(
          shiftId,
          rest as unknown as CloseShiftDto,
          actor,
        );
        return { entityId: res.id };
      }
      case 'GRN_DRAFT_CREATE': {
        const res = await this.grnsService.create(
          cleanPayload as unknown as CreateGrnDto,
          actor,
        );
        return { entityId: res.id, number: res.grnNumber };
      }
      case 'MANUAL_DISPATCH_CREATE': {
        const { orderId, rest } = this.extractUuidField(cleanPayload, 'orderId');
        const raw = await this.deliveriesService.manualDispatch(
          orderId,
          rest as unknown as ManualDispatchDto,
          actor,
        );
        const res = this.unwrapData<{ id: string; waybillNumber: string | null }>(raw);
        return { entityId: res.id, number: res.waybillNumber ?? undefined };
      }
      case 'ORDER_NOTE_CREATE': {
        const { orderId, rest } = this.extractUuidField(cleanPayload, 'orderId');
        const res = await this.ordersService.addNote(
          orderId,
          rest as unknown as AddOrderNoteDto,
          actor,
        );
        return { entityId: res.id };
      }
      case 'PAYMENT_RECORD': {
        const { orderId, rest } = this.extractUuidField(cleanPayload, 'orderId');
        const dto: RecordOrderPaymentDto = {
          ...(rest as unknown as RecordOrderPaymentDto),
          clientUuid,
        };
        const res = await this.paymentsService.recordForOrder(orderId, dto, actor);
        return { entityId: res.id };
      }
      case 'EXPENSE_CREATE': {
        const res = await this.expensesService.create(
          cleanPayload as unknown as CreateExpenseDto,
          actor,
        );
        return { entityId: res.id, number: res.expenseNumber };
      }
      case 'ORDER_BOOKING_REQUEST': {
        const { orderId, rest } = this.extractUuidField(cleanPayload, 'orderId');
        await this.verifyOfflineBookingStock(orderId);
        const res = await this.deliveriesService.bookShipment(
          orderId,
          rest as unknown as BookShipmentDto,
          actor,
        );
        return { entityId: res.id, number: res.waybillNumber ?? undefined };
      }
      case 'ORDER_SUBMIT': {
        const { orderId, rest } = this.extractUuidField(cleanPayload, 'orderId');
        const res = await this.orderWorkflowService.submit(
          orderId,
          rest as unknown as SubmitOrderDto,
          actor,
        );
        return { entityId: res.id, number: res.orderNumber };
      }
      default:
        throw new AppError(
          ErrorCodes.NOT_SUPPORTED,
          `Unsupported sync opType: ${opType}`,
          HttpStatus.BAD_REQUEST,
        );
    }
  }

  private async verifyOfflineBookingStock(orderId: string): Promise<void> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
      select: {
        id: true,
        orderNumber: true,
        stockDeducted: true,
        items: {
          select: {
            variantId: true,
            quantity: true,
          },
        },
      },
    });
    if (!order || order.stockDeducted) return;

    const allowNegative = Boolean(
      await this.settingsService.getValue('inventory.allow_negative_stock'),
    );
    if (allowNegative) return;

    const qtyByVariant = new Map<string, number>();
    for (const item of order.items) {
      if (!item.variantId) continue;
      qtyByVariant.set(
        item.variantId,
        (qtyByVariant.get(item.variantId) ?? 0) + toDecimal(item.quantity).toNumber(),
      );
    }
    if (qtyByVariant.size === 0) return;

    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: [...qtyByVariant.keys()] } },
      select: { id: true, sku: true, currentStock: true, reservedStock: true },
    });

    const shortages: Array<{
      field: string;
      message: string;
      variantId: string;
      sku: string;
      requested: number;
      available: number;
    }> = [];
    for (const v of variants) {
      const requested = qtyByVariant.get(v.id) ?? 0;
      const available = toDecimal(v.currentStock)
        .minus(toDecimal(v.reservedStock))
        .toNumber();
      if (available < requested) {
        shortages.push({
          field: 'items',
          message: `SKU ${v.sku} requested ${requested}, available ${available}`,
          variantId: v.id,
          sku: v.sku,
          requested,
          available,
        });
      }
    }

    if (shortages.length > 0) {
      throw AppError.conflict(
        ErrorCodes.INSUFFICIENT_STOCK,
        `Insufficient stock for queued booking on order ${order.orderNumber}`,
        shortages,
      );
    }
  }

  private extractUuidField(
    payload: Record<string, unknown>,
    key: 'orderId',
  ): { orderId: string; rest: Record<string, unknown> } {
    const raw = payload[key] ?? payload.id;
    if (typeof raw !== 'string' || !UUID_REGEX.test(raw)) {
      throw AppError.validation(`Valid ${key} UUID is required`, [
        { field: key, message: `Valid ${key} UUID is required` },
      ]);
    }
    const rest = { ...payload };
    delete rest[key];
    return { orderId: raw, rest };
  }

  private extractShiftId(payload: Record<string, unknown>): {
    shiftId: string;
    rest: Record<string, unknown>;
  } {
    const raw = payload.shiftId ?? payload.id;
    if (typeof raw !== 'string' || !UUID_REGEX.test(raw)) {
      throw AppError.validation('Valid shiftId UUID is required', [
        { field: 'shiftId', message: 'Valid shiftId UUID is required' },
      ]);
    }
    const rest = { ...payload };
    delete rest.shiftId;
    return { shiftId: raw, rest };
  }

  private unwrapData<T>(value: unknown): T {
    if (
      value &&
      typeof value === 'object' &&
      'data' in value &&
      (value as { data?: unknown }).data !== undefined
    ) {
      return (value as { data: T }).data;
    }
    return value as T;
  }

  private async findFailedDependency(
    dependsOn: string[],
    batchOutcomes: Map<string, SyncStatus>,
  ): Promise<string | null> {
    for (const depUuid of dependsOn) {
      const batchStatus = batchOutcomes.get(depUuid);
      if (batchStatus !== undefined) {
        if (
          batchStatus === SyncStatus.FAILED ||
          batchStatus === SyncStatus.CONFLICT ||
          batchStatus === SyncStatus.PENDING
        ) {
          return depUuid;
        }
        continue;
      }

      const dbDep = await this.prisma.syncOperation.findUnique({
        where: { clientUuid: depUuid },
        select: { status: true },
      });
      if (
        !dbDep ||
        dbDep.status === SyncStatus.FAILED ||
        dbDep.status === SyncStatus.CONFLICT ||
        dbDep.status === SyncStatus.PENDING
      ) {
        return depUuid;
      }
    }
    return null;
  }

  private resolveTempIds(
    payload: Record<string, unknown>,
    idMap: Record<string, string>,
  ): { value: Record<string, unknown>; unresolvedTempIds: string[] } {
    const unresolved = new Set<string>();
    const visit = (node: unknown, keyName?: string): unknown => {
      if (typeof node === 'string') {
        if (node.startsWith('tmp:')) {
          if (keyName === '_tempId' || keyName === 'tempId') {
            return node;
          }
          if (idMap[node]) {
            return idMap[node];
          }
          unresolved.add(node);
          return node;
        }
        return node;
      }
      if (Array.isArray(node)) {
        return node.map((item) => visit(item));
      }
      if (node && typeof node === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(node)) {
          out[k] = visit(v, k);
        }
        return out;
      }
      return node;
    };

    const resolved = visit(payload) as Record<string, unknown>;
    return { value: resolved, unresolvedTempIds: [...unresolved] };
  }

  private async checkBaseVersion(
    opType: string,
    defaultEntityType: string,
    payload: Record<string, unknown>,
    baseVersion: number,
  ): Promise<{
    entityType: string;
    entityId: string | null;
    serverVersion: number;
    serverSnapshot: Record<string, unknown>;
    message: string;
  } | null> {
    if (
      opType === 'FOLLOWUP_UPDATE' ||
      opType === 'ORDER_SUBMIT' ||
      opType === 'ORDER_NOTE_CREATE' ||
      opType === 'ORDER_BOOKING_REQUEST' ||
      opType === 'MANUAL_DISPATCH_CREATE' ||
      opType === 'CALL_LOG_CREATE'
    ) {
      const orderId =
        typeof payload.orderId === 'string'
          ? payload.orderId
          : typeof payload.id === 'string'
            ? payload.id
            : null;
      if (!orderId || !UUID_REGEX.test(orderId)) return null;

      const order = await this.prisma.order.findFirst({
        where: { id: orderId, deletedAt: null },
        select: {
          id: true,
          orderNumber: true,
          status: true,
          followupStatus: true,
          nextFollowupAt: true,
          confirmationRecorded: true,
          courierId: true,
          total: true,
          version: true,
          updatedAt: true,
        },
      });
      if (!order) return null;
      if (order.version !== baseVersion) {
        return {
          entityType: 'Order',
          entityId: order.id,
          serverVersion: order.version,
          serverSnapshot: {
            id: order.id,
            orderNumber: order.orderNumber,
            status: order.status,
            followupStatus: order.followupStatus,
            nextFollowupAt: order.nextFollowupAt?.toISOString() ?? null,
            confirmationRecorded: order.confirmationRecorded,
            courierId: order.courierId,
            total: String(order.total),
            version: order.version,
            updatedAt: order.updatedAt.toISOString(),
          },
          message: `Version conflict on Order ${order.orderNumber}: client baseVersion=${baseVersion}, server version=${order.version}`,
        };
      }
      return null;
    }

    if (opType === 'SHIFT_CLOSE' || opType === 'SHIFT_MOVEMENT_CREATE') {
      const shiftId =
        typeof payload.shiftId === 'string'
          ? payload.shiftId
          : typeof payload.id === 'string'
            ? payload.id
            : null;
      if (!shiftId || !UUID_REGEX.test(shiftId)) return null;

      const shift = await this.prisma.shiftSession.findUnique({
        where: { id: shiftId },
        select: {
          id: true,
          status: true,
          version: true,
          updatedAt: true,
        },
      });
      if (!shift) return null;
      if (shift.version !== baseVersion) {
        return {
          entityType: 'RegisterShift',
          entityId: shift.id,
          serverVersion: shift.version,
          serverSnapshot: {
            id: shift.id,
            status: shift.status,
            version: shift.version,
            updatedAt: shift.updatedAt.toISOString(),
          },
          message: `Shift ${shift.id} changed on server (version=${shift.version}, status=${shift.status})`,
        };
      }
      return null;
    }

    const customerId =
      defaultEntityType === 'Customer' && typeof payload.id === 'string'
        ? payload.id
        : null;
    if (customerId && UUID_REGEX.test(customerId)) {
      const customer = await this.prisma.customer.findFirst({
        where: { id: customerId, deletedAt: null },
        select: {
          id: true,
          fullName: true,
          phonePrimary: true,
          version: true,
          updatedAt: true,
        },
      });
      if (customer && customer.version !== baseVersion) {
        return {
          entityType: 'Customer',
          entityId: customer.id,
          serverVersion: customer.version,
          serverSnapshot: {
            id: customer.id,
            fullName: customer.fullName,
            phonePrimary: customer.phonePrimary,
            version: customer.version,
            updatedAt: customer.updatedAt.toISOString(),
          },
          message: `Version conflict on Customer ${customer.fullName}: client baseVersion=${baseVersion}, server version=${customer.version}`,
        };
      }
    }

    return null;
  }

  private async persistOperation(
    existingId: string | undefined,
    data: {
      clientUuid: string;
      deviceId: string;
      userId: string;
      opType: string;
      entityType: string;
      payload: Record<string, unknown>;
      dependsOn?: string[];
      baseVersion?: number;
      clientCreatedAt?: string;
      status: SyncStatus;
      errorCode?: string;
      errorMessage?: string;
      result?: Prisma.InputJsonValue;
    },
  ) {
    if (existingId) {
      return this.prisma.syncOperation.update({
        where: { id: existingId },
        data: {
          status: data.status,
          errorCode: data.errorCode ?? null,
          errorMessage: data.errorMessage ?? null,
          result: data.result ?? Prisma.JsonNull,
          processedAt: new Date(),
        },
      });
    }

    return this.prisma.syncOperation.create({
      data: {
        clientUuid: data.clientUuid,
        deviceId: data.deviceId,
        userId: data.userId,
        opType: data.opType,
        entityType: data.entityType,
        payload: data.payload as Prisma.InputJsonValue,
        dependsOn: data.dependsOn
          ? (data.dependsOn as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        baseVersion: data.baseVersion ?? null,
        clientCreatedAt: data.clientCreatedAt ? new Date(data.clientCreatedAt) : null,
        processedAt: new Date(),
        status: data.status,
        errorCode: data.errorCode ?? null,
        errorMessage: data.errorMessage ?? null,
        result: data.result ?? Prisma.JsonNull,
      },
    });
  }

  private async notifySyncFailure(userId: string, opType: string, message: string) {
    try {
      await this.notificationsService.emit(
        'SYNC_FAILED',
        { userIds: [userId], useRule: false },
        {
          title: `Offline sync issue (${opType})`,
          body: message.slice(0, 300),
          entityType: 'SyncOperation',
          severity: 'WARN',
        },
      );
    } catch {
      void 0;
    }
  }

  async listConflicts(query: ListSyncConflictsQueryDto) {
    const { page, limit, skip } = normalizePagination(query);
    const where: Prisma.SyncConflictWhereInput = {};
    if (query.status) where.status = query.status;

    const [rows, total] = await Promise.all([
      this.prisma.syncConflict.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        include: {
          syncOperation: {
            select: {
              id: true,
              clientUuid: true,
              opType: true,
              deviceId: true,
              userId: true,
              baseVersion: true,
              clientCreatedAt: true,
              receivedAt: true,
              user: { select: { id: true, fullName: true } },
            },
          },
          resolvedByUser: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.syncConflict.count({ where }),
    ]);

    return paginatedResult(
      rows.map((c) => this.serializeConflict(c)),
      total,
      page,
      limit,
    );
  }

  async resolveConflict(id: string, dto: ResolveSyncConflictDto, actor: AuthUser) {
    const conflict = await this.prisma.syncConflict.findUnique({
      where: { id },
      include: {
        syncOperation: {
          select: {
            id: true,
            clientUuid: true,
            opType: true,
            deviceId: true,
            userId: true,
            baseVersion: true,
            clientCreatedAt: true,
            receivedAt: true,
            user: { select: { id: true, fullName: true } },
          },
        },
        resolvedByUser: { select: { id: true, fullName: true } },
      },
    });

    if (!conflict) {
      throw AppError.notFound(`Sync conflict ${id} not found`);
    }
    if (conflict.status !== 'OPEN') {
      throw AppError.conflict(
        ErrorCodes.INVALID_TRANSITION,
        `Sync conflict ${id} is already ${conflict.status}`,
      );
    }

    if (dto.resolution === 'MERGED' && !dto.mergedPayload) {
      throw AppError.validation('mergedPayload is required when resolution is MERGED', [
        { field: 'mergedPayload', message: 'mergedPayload is required' },
      ]);
    }

    let applyResult: { entityId?: string; number?: string } | null = null;
    if (dto.resolution === 'APPLY_CLIENT' || dto.resolution === 'MERGED') {
      const chosenPayload =
        dto.resolution === 'MERGED'
          ? (dto.mergedPayload as Record<string, unknown>)
          : ((conflict.clientPayload ?? {}) as Record<string, unknown>);

      const refreshedPayload = await this.refreshVersionFields(
        conflict.entityType,
        conflict.entityId,
        chosenPayload,
      );

      applyResult = await this.dispatchOp(
        conflict.syncOperation.opType,
        refreshedPayload,
        conflict.syncOperation.clientUuid,
        conflict.syncOperation.clientCreatedAt?.toISOString(),
        actor,
      );
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const resolvedConflict = await tx.syncConflict.update({
        where: { id },
        data: {
          status: 'RESOLVED',
          resolution: dto.resolution,
          mergedPayload:
            dto.resolution === 'MERGED' && dto.mergedPayload
              ? (dto.mergedPayload as Prisma.InputJsonValue)
              : undefined,
          resolvedBy: actor.id,
          resolvedAt: new Date(),
          updatedBy: actor.id,
        },
        include: {
          syncOperation: {
            select: {
              id: true,
              clientUuid: true,
              opType: true,
              deviceId: true,
              userId: true,
              baseVersion: true,
              clientCreatedAt: true,
              receivedAt: true,
              user: { select: { id: true, fullName: true } },
            },
          },
          resolvedByUser: { select: { id: true, fullName: true } },
        },
      });

      await tx.syncOperation.update({
        where: { id: conflict.syncOperationId },
        data: {
          status: SyncStatus.SUCCESS,
          errorCode: null,
          errorMessage: null,
          processedAt: new Date(),
          result: (applyResult ?? { resolvedKeepServer: true }) as Prisma.InputJsonValue,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'SYNC_CONFLICT_RESOLVED',
          entityType: 'SyncConflict',
          entityId: id,
          after: {
            resolution: dto.resolution,
            note: dto.note,
            targetEntityType: conflict.entityType,
            targetEntityId: conflict.entityId,
            applyResult,
          },
        },
        tx,
      );

      return resolvedConflict;
    });

    return this.serializeConflict(updated);
  }

  private async refreshVersionFields(
    entityType: string,
    entityId: string | null,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (!entityId) return payload;
    const out = { ...payload };
    if (entityType === 'Order') {
      const current = await this.prisma.order.findUnique({
        where: { id: entityId },
        select: { version: true },
      });
      if (current && 'version' in out) {
        out.version = current.version;
      }
    } else if (entityType === 'Customer') {
      const current = await this.prisma.customer.findUnique({
        where: { id: entityId },
        select: { version: true },
      });
      if (current && 'version' in out) {
        out.version = current.version;
      }
    }
    return out;
  }

  private computeDiff(
    serverSnapshot: unknown,
    clientPayload: unknown,
  ): Array<{ field: string; serverValue: unknown; clientValue: unknown }> {
    const serverObj =
      serverSnapshot && typeof serverSnapshot === 'object'
        ? (serverSnapshot as Record<string, unknown>)
        : {};
    const clientObj =
      clientPayload && typeof clientPayload === 'object'
        ? (clientPayload as Record<string, unknown>)
        : {};

    const keys = new Set([...Object.keys(serverObj), ...Object.keys(clientObj)]);
    const diff: Array<{ field: string; serverValue: unknown; clientValue: unknown }> = [];
    for (const key of keys) {
      const sv = serverObj[key];
      const cv = clientObj[key];
      if (JSON.stringify(sv) !== JSON.stringify(cv)) {
        diff.push({ field: key, serverValue: sv ?? null, clientValue: cv ?? null });
      }
    }
    return diff;
  }

  private serializeConflict(
    conflict: Prisma.SyncConflictGetPayload<{
      include: {
        syncOperation: {
          select: {
            id: true;
            clientUuid: true;
            opType: true;
            deviceId: true;
            userId: true;
            baseVersion: true;
            clientCreatedAt: true;
            receivedAt: true;
            user: { select: { id: true; fullName: true } };
          };
        };
        resolvedByUser: { select: { id: true; fullName: true } };
      };
    }>,
  ) {
    return {
      id: conflict.id,
      syncOperationId: conflict.syncOperationId,
      entityType: conflict.entityType,
      entityId: conflict.entityId,
      serverVersion: conflict.serverVersion,
      serverSnapshot: conflict.serverSnapshot,
      clientPayload: conflict.clientPayload,
      diff: this.computeDiff(conflict.serverSnapshot, conflict.clientPayload),
      status: conflict.status,
      resolution: conflict.resolution,
      mergedPayload: conflict.mergedPayload,
      resolvedBy: conflict.resolvedByUser ?? null,
      resolvedAt: conflict.resolvedAt?.toISOString() ?? null,
      createdAt: conflict.createdAt.toISOString(),
      syncOperation: {
        id: conflict.syncOperation.id,
        clientUuid: conflict.syncOperation.clientUuid,
        opType: conflict.syncOperation.opType,
        deviceId: conflict.syncOperation.deviceId,
        userId: conflict.syncOperation.userId,
        user: conflict.syncOperation.user,
        baseVersion: conflict.syncOperation.baseVersion,
        clientCreatedAt: conflict.syncOperation.clientCreatedAt?.toISOString() ?? null,
        receivedAt: conflict.syncOperation.receivedAt.toISOString(),
      },
    };
  }
}
