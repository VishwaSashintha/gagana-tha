import { PrismaClient } from '@prisma/client';
import { ALL_PERMISSION_KEYS } from '../../src/common/constants/permissions';

export interface RoleSeed {
  name: string;
  description: string;
  isSystem: boolean;
  sortOrder: number;
  permissions: string[];
}

const MANAGER_PERMISSIONS: string[] = [
  'dashboard.view',
  'customers.view',
  'customers.create',
  'customers.update',
  'customers.flag',
  'customers.risk_review',
  'customers.export',
  'leads.view',
  'leads.create',
  'leads.update',
  'leads.log_call',
  'leads.reassign',
  'orders.view',
  'orders.view_all',
  'orders.create',
  'orders.update',
  'orders.duplicate',
  'orders.submit',
  'orders.verify',
  'orders.confirm',
  'orders.cancel',
  'orders.assign',
  'orders.export',
  'orders.print',
  'store_sales.view',
  'store_sales.create',
  'store_sales.print',
  'store_sales.export',
  'pos.open_shift',
  'pos.close_shift',
  'pos.cash_movement',
  'pos.review_discrepancy',
  'pos.view_discrepancies',
  'deliveries.view',
  'deliveries.book',
  'deliveries.manual_dispatch',
  'deliveries.manual_status',
  'deliveries.print_label',
  'deliveries.sync',
  'deliveries.export',
  'couriers.view',
  'returns.view',
  'returns.create',
  'returns.inspect',
  'returns.export',
  'products.view',
  'products.create',
  'products.update',
  'products.print_barcode',
  'products.export',
  'inventory.view',
  'inventory.adjust',
  'suppliers.view',
  'purchasing.view',
  'purchasing.create_po',
  'purchasing.receive_grn',
  'payments.view',
  'cod.view',
  'expenses.view',
  'expenses.create',
  'reports.view',
  'reports.orders',
  'reports.customers',
  'reports.suspicious_customers',
  'reports.deliveries',
  'reports.returns',
  'reports.store_sales',
  'reports.leads',
  'reports.courier_performance',
  'reports.staff_activity',
  'reports.shifts',
  'reports.stock_movements',
  'reports.inventory',
  'staff.view',
  'audit.view',
  'sync.resolve',
  'tasks.assign',
];

const ORDER_CHECKER_PERMISSIONS: string[] = [
  'dashboard.view',
  'customers.view',
  'customers.risk_review',
  'leads.view',
  'orders.view',
  'orders.view_all',
  'orders.verify',
  'orders.print',
  'products.view',
  'deliveries.view',
  'returns.view',
];

const DATA_ENTRY_PERMISSIONS: string[] = [
  'dashboard.view',
  'customers.view',
  'customers.create',
  'customers.update',
  'customers.flag',
  'leads.view',
  'leads.create',
  'leads.update',
  'leads.log_call',
  'orders.view',
  'orders.create',
  'orders.update',
  'orders.duplicate',
  'orders.submit',
  'store_sales.view',
  'store_sales.create',
  'store_sales.print',
  'pos.open_shift',
  'pos.close_shift',
  'pos.cash_movement',
  'products.view',
  'products.print_barcode',
  'deliveries.view',
  'returns.create',
  'purchasing.receive_grn',
];

const PRODUCT_MANAGER_PERMISSIONS: string[] = [
  'dashboard.view',
  'products.view',
  'products.create',
  'products.update',
  'products.update_price',
  'products.archive',
  'products.import',
  'products.export',
  'products.print_barcode',
  'products.convert',
  'inventory.view',
  'inventory.adjust',
  'suppliers.view',
  'purchasing.view',
  'purchasing.create_po',
  'purchasing.receive_grn',
  'reports.inventory',
  'reports.stock_movements',
];

const ORDER_MANAGER_PERMISSIONS: string[] = [
  'dashboard.view',
  'customers.view',
  'customers.create',
  'customers.update',
  'customers.flag',
  'customers.risk_review',
  'leads.view',
  'leads.create',
  'leads.update',
  'leads.log_call',
  'leads.reassign',
  'orders.view',
  'orders.view_all',
  'orders.create',
  'orders.update',
  'orders.duplicate',
  'orders.submit',
  'orders.verify',
  'orders.confirm',
  'orders.cancel',
  'orders.assign',
  'orders.export',
  'orders.print',
  'orders.invoice',
  'deliveries.view',
  'deliveries.book',
  'deliveries.manual_dispatch',
  'deliveries.manual_status',
  'deliveries.print_label',
  'deliveries.sync',
  'deliveries.cancel_booking',
  'deliveries.export',
  'couriers.view',
  'returns.view',
  'returns.create',
  'returns.inspect',
  'returns.export',
  'reports.orders',
  'reports.customers',
  'reports.deliveries',
  'reports.returns',
  'reports.courier_performance',
];

const POS_USER_PERMISSIONS: string[] = [
  'customers.view',
  'store_sales.view',
  'store_sales.create',
  'store_sales.print',
  'pos.open_shift',
  'pos.close_shift',
  'pos.cash_movement',
];

const SUPER_ADMIN_ONLY_PERMISSIONS = new Set([
  'couriers.credentials',
  'couriers.mappings',
  'settings.manage',
  'audit.view',
  'backups.manage',
  'sync.resolve',
  'accounts.reopen_period',
]);

const ADMINISTRATOR_PERMISSIONS: string[] = ALL_PERMISSION_KEYS.filter(
  (permissionKey) => !SUPER_ADMIN_ONLY_PERMISSIONS.has(permissionKey),
);

export const ROLE_SEEDS: RoleSeed[] = [
  {
    name: 'Super Admin',
    description: 'Unrestricted system control',
    isSystem: true,
    sortOrder: 1,
    permissions: ALL_PERMISSION_KEYS,
  },
  {
    name: 'Administrator',
    description: 'Broad operational administration without Super Admin system privileges',
    isSystem: true,
    sortOrder: 2,
    permissions: ADMINISTRATOR_PERMISSIONS,
  },
  {
    name: 'Manager',
    description: 'Operational supervisor without financial reports or admin security by default',
    isSystem: true,
    sortOrder: 3,
    permissions: MANAGER_PERMISSIONS,
  },
  {
    name: 'Order Checker',
    description: 'Verifies submitted orders and reviews customer risk',
    isSystem: true,
    sortOrder: 4,
    permissions: ORDER_CHECKER_PERMISSIONS,
  },
  {
    name: 'Data Entry',
    description: 'Creates leads, orders, store sales, and draft GRNs',
    isSystem: true,
    sortOrder: 5,
    permissions: DATA_ENTRY_PERMISSIONS,
  },
  {
    name: 'Product Manager',
    description: 'Manages product catalog, pricing, inventory, and purchasing',
    isSystem: true,
    sortOrder: 6,
    permissions: PRODUCT_MANAGER_PERMISSIONS,
  },
  {
    name: 'Order Manager',
    description: 'Manages customers, orders, couriers, deliveries, and returns',
    isSystem: true,
    sortOrder: 7,
    permissions: ORDER_MANAGER_PERMISSIONS,
  },
  {
    name: 'POS User',
    description: 'Operates store sales and register shifts',
    isSystem: true,
    sortOrder: 8,
    permissions: POS_USER_PERMISSIONS,
  },
];

export async function seedRoles(prisma: PrismaClient): Promise<Map<string, string>> {
  const roleMap = new Map<string, string>();

  for (const roleSeed of ROLE_SEEDS) {
    const existing = await prisma.role.findUnique({ where: { name: roleSeed.name } });
    const role = existing
      ? await prisma.role.update({
          where: { id: existing.id },
          data: {
            description: roleSeed.description,
            isSystem: roleSeed.isSystem,
            sortOrder: roleSeed.sortOrder,
          },
        })
      : await prisma.role.create({
          data: {
            name: roleSeed.name,
            description: roleSeed.description,
            isSystem: roleSeed.isSystem,
            sortOrder: roleSeed.sortOrder,
          },
        });

    roleMap.set(role.name, role.id);

    if (
      role.name === 'Super Admin' ||
      role.name === 'Administrator' ||
      role.name === 'POS User' ||
      !existing
    ) {
      if (
        role.name === 'Super Admin' ||
        role.name === 'Administrator' ||
        role.name === 'POS User'
      ) {
        await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
      }
      await prisma.rolePermission.createMany({
        data: roleSeed.permissions.map((permissionKey) => ({
          roleId: role.id,
          permissionKey,
        })),
        skipDuplicates: true,
      });
    }
  }

  return roleMap;
}
