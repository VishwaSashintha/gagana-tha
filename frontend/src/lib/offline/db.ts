import Dexie, { type Table } from 'dexie';
import type {
  BootstrapCustomerRef,
  BootstrapVariantRef,
  ReferenceDataPayload,
} from '@/features/reference/api';

export type OfflineCustomerRecord = BootstrapCustomerRef & {
  pendingSync?: boolean;
};

export type OfflineVariantRecord = BootstrapVariantRef;

export interface OfflineReferenceRow {
  key: 'bootstrap' | 'cursor';
  payload?: ReferenceDataPayload;
  value?: string;
  updatedAt: string;
}

export type SyncQueueItemStatus =
  | 'PENDING'
  | 'SYNCING'
  | 'SUCCESS'
  | 'FAILED'
  | 'CONFLICT';

export interface SyncQueueRecord {
  clientUuid: string;
  userId: string;
  opType: string;
  payload: Record<string, unknown>;
  dependsOn?: string[];
  baseVersion?: number;
  clientCreatedAt: string;
  tempIds?: Record<string, string>;
  displayRef?: string;
  label?: string;
  status: SyncQueueItemStatus;
  retryCount: number;
  nextRetryAt?: number;
  errorCode?: string;
  errorMessage?: string;
  result?: {
    entityId?: string;
    number?: string;
    idMap?: Record<string, string>;
  };
  createdAt: number;
  updatedAt: number;
  syncedAt?: number;
  syncLeaseOwner?: string;
  syncLeaseExpiresAt?: number;
}

export interface OfflineDraftRecord {
  id: string;
  kind: 'order' | 'lead' | 'grn' | 'store-sale' | 'customer';
  userId: string;
  title?: string;
  data: Record<string, unknown>;
  updatedAt: number;
}

export interface OfflineHeldCartRecord {
  id: string;
  registerId?: string;
  userId: string;
  label: string;
  items: Array<Record<string, unknown>>;
  customerId?: string;
  customerName?: string;
  notes?: string;
  totalEstimate: string;
  createdAt: number;
}

export interface OfflineLeadRecord extends Record<string, unknown> {
  orderId: string;
  userId: string;
  cachedAt: number;
}

export interface OfflineOrderRecord {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  customerName: string;
  phonePrimary: string;
  total: string;
  version: number;
  updatedAt: string;
  pendingSync?: boolean;
}

export interface OfflineStoreSaleRecord {
  id: string;
  invoiceNumber: string;
  status: string;
  paymentStatus: string;
  total: string;
  version: number;
  updatedAt: string;
  pendingSync?: boolean;
}

export interface OfflineSessionRecord {
  key: string;
  userId: string;
  user: Record<string, unknown>;
  permissions: string[];
  settings: { idleTimeoutMinutes: number; offlineMaxHours: number };
  lastAuthAt: number;
}

export class GaganaTharuOfflineDb extends Dexie {
  customers!: Table<OfflineCustomerRecord, string>;
  variants!: Table<OfflineVariantRecord, string>;
  reference!: Table<OfflineReferenceRow, string>;
  syncQueue!: Table<SyncQueueRecord, string>;
  drafts!: Table<OfflineDraftRecord, string>;
  heldCarts!: Table<OfflineHeldCartRecord, string>;
  leads!: Table<OfflineLeadRecord, string>;
  orders!: Table<OfflineOrderRecord, string>;
  storeSales!: Table<OfflineStoreSaleRecord, string>;
  session!: Table<OfflineSessionRecord, string>;

  constructor(name = 'gagana_tharu_offline_v1') {
    super(name);
    this.version(1).stores({
      customers: 'id, code, name, phone1, phone2, version',
      variants: 'id, productId, sku, barcode, categoryId, version',
      reference: 'key',
      syncQueue: 'clientUuid, userId, opType, status, createdAt, updatedAt, syncedAt',
      drafts: 'id, kind, userId, updatedAt',
      heldCarts: 'id, registerId, userId, createdAt',
      session: 'key, userId',
    });
    this.version(2).stores({
      customers: 'id, code, name, phone1, phone2, version',
      variants: 'id, productId, sku, barcode, categoryId, version',
      reference: 'key',
      syncQueue: 'clientUuid, userId, opType, status, createdAt, updatedAt, syncedAt',
      drafts: 'id, kind, userId, updatedAt',
      heldCarts: 'id, registerId, userId, createdAt',
      leads: 'orderId, userId, cachedAt',
      session: 'key, userId',
    });
    this.version(3).stores({
      customers: 'id, code, name, phone1, phone2, version',
      variants: 'id, productId, sku, barcode, categoryId, version',
      reference: 'key',
      syncQueue: 'clientUuid, userId, opType, status, createdAt, updatedAt, syncedAt',
      drafts: 'id, kind, userId, updatedAt',
      heldCarts: 'id, registerId, userId, createdAt',
      leads: 'orderId, userId, cachedAt',
      orders: 'id, orderNumber, status, paymentStatus, updatedAt, version',
      storeSales: 'id, invoiceNumber, status, paymentStatus, updatedAt, version',
      session: 'key, userId',
    });
  }
}

let dbInstance: GaganaTharuOfflineDb | null = null;

export function getOfflineDb(): GaganaTharuOfflineDb | null {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return null;
  }
  if (!dbInstance) {
    dbInstance = new GaganaTharuOfflineDb();
  }
  return dbInstance;
}
