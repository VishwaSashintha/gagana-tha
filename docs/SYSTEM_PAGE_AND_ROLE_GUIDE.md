# Gagana Tharu ERP — System, Pages, and Roles

## System overview

- **Frontend:** Next.js App Router, React, TanStack Query, and the shared Tailwind/Radix UI components in `frontend/src`.
- **Backend:** NestJS modules expose authenticated controllers and services; Prisma models and migrations define the PostgreSQL data layer. Redis is used for permission caching and background work. File uploads use the configured S3-compatible storage.
- **Authentication and authorization:** The API reads the `gt_at` cookie, resolves the active user and role, and loads permissions through `AuthGuard`. Controller permission decorators and service checks enforce API access. The system `Administrator` role is treated as full access. Sidebar links are filtered by permission; hidden navigation is not a substitute for API authorization.
- **Database:** Prisma schema is `backend/prisma/schema.prisma`; migrations are under `backend/prisma/migrations`. The inspected local database is the `gagana_tharu` PostgreSQL database owned by the `backend` Docker Compose project.

The database contains seven system roles: Administrator, Manager, Order Checker, Data Entry, Product Manager, Order Manager, and POS User. The two active administrator accounts are named “Super Admin” and “Administrator”; **Super Admin is an account name, not a separate role**.

## Navigation hierarchy

- **Dashboard** — business KPIs, sales/order trends, summaries, and operational activity.
- **Orders**
  - All Orders — search, filter, create, update, and follow order workflows.
  - Leads / Follow-Ups — create and work the unconfirmed-order follow-up queue.
- **Customers** — customer directory, registration, contact details, history, and risk information.
- **Store Sales**
  - Sales History — inspect permitted store transactions and receipts.
  - POS Terminal — browse POS products, manage the cart, accept payment, and print receipts.
  - Register Shifts — open, close, review, and inspect permitted cashier shifts.
  - Credit Accounts — permitted customer-credit accounts and balances.
  - Store Visits — record and review walk-in visits.
- **Delivery Management**
  - Shipments — dispatch, track, and inspect deliveries.
  - Courier Sync & Print — courier synchronization and label/dispatch work.
  - Batch Labels — select shipments and print courier labels.
- **Returns Management** — record returns and follow inspection, refund, and restocking work.
- **Products & Inventory**
  - Products — maintain product and variant records.
  - Barcode Labels — select variants and print labels.
  - Stock Levels — review available and reserved stock, with valuation only when permitted.
  - Stock Movements — filter movement history.
  - Adjustments — request and review stock adjustments.
- **Purchasing**
  - Suppliers — maintain supplier records.
  - Purchase Orders — create and follow purchase orders.
  - GRNs — receive goods against purchase orders.
  - Supplier Returns — record returned goods.
  - Supplier Payments — record and inspect supplier payments.
  - Payables Aging — inspect outstanding supplier balances.
- **Accounts & Expenses**
  - Expenses — record and review expenses.
  - Payments & Transfers — review and verify payment records.
  - COD Reconciliation — reconcile courier COD collections.
  - Cash Summary — review drawer reconciliation.
  - Financial Periods — review or manage period locks.
- **Reports & Analytics** — available reports are filtered by report permission.
- **Staff Management**
  - Staff Directory — create and manage staff accounts.
  - Roles & Permissions — inspect and manage system roles when allowed.
- **System Settings**
  - General & Lists — business settings and reference lists.
  - Couriers — courier configuration.
  - Sticker Batches — allocate courier sticker-number ranges.
  - Bulk Imports — upload, validate, and commit supported CSV/XLSX imports.
  - Backups — manage database/file backup jobs.
- **Tasks** — assigned operational tasks.
- **Sync Queue** — offline synchronization status and permitted conflict resolution.
- **Activity Logs**
  - Audit Logs — review recorded changes.
  - Daily Summary — review employee activity by date.
  - Login History — review successful/failed login and session events.

Tasks and Sync Queue currently have no explicit `anyOf` filter in `APP_NAV_ITEMS`; their controllers and page-level checks remain the actual access controls.

## Page inventory

The table lists every `page.tsx` route in the inspected App Router tree. `:id`, `:customerId`, `:key`, and `:section` are dynamic route parameters; a valid record/key is required where noted.

| Page | Route | Purpose, displayed data, and available actions |
|---|---|---|
| Dashboard | `/` | Reads the dashboard API for permitted KPIs, chart series, and operational summaries; offers date filters and quick links. |
| Cash Summary | `/accounts/cash-summary` | Reads cash movements, sales, refunds, expenses, and shifts for drawer reconciliation. |
| COD Reconciliation | `/accounts/cod` | Reads courier COD records/settlements; filters, imports supported reconciliation data, and performs authorized reconciliation. |
| Expenses | `/accounts/expenses` | Lists and filters expenses; permitted users create, edit, approve, archive, and export records. |
| Payments & Transfers | `/accounts/payments` | Lists payments and pending bank transfers; authorized users confirm/reject transfers. |
| Financial Periods | `/accounts/periods` | Lists daily/monthly financial locks; permitted users close or reopen periods. |
| Activity Log | `/activity` | Searches audit events by date, entity, action, and text. |
| Daily Activity Summary | `/activity/daily-summary` | Reads staff activity for a selected date. |
| Login History | `/activity/login-history` | Filters authentication and session events by date/result/user. |
| Customers | `/customers` | Searches/filters customer records, exports CSV/XLSX, opens details, and creates a customer. |
| Register Customer | `/customers/new` | Creates a customer with required name and primary phone plus optional contact/address details. |
| Customer Details | `/customers/:id` | Reads profile, addresses, order/return history, and risk information; authorized users edit/archive or manage risk. |
| Deliveries | `/deliveries` | Lists dispatches and tracking/COD status; filters and opens shipment details or labels. |
| Batch Delivery Labels | `/deliveries/labels` | Filters shipments, selects eligible rows, and downloads merged labels. |
| Courier Sync & Print | `/deliveries/sync` | Reads eligible orders and courier state; authorized users sync/book, print, and record manual dispatch/status. |
| Delivery Details | `/deliveries/:id` | Reads a shipment, tracking events, and courier data; offers authorized shipment actions. A valid shipment ID is required. |
| Stock Levels | `/inventory` | Reads stock, reserved/available quantity, and permitted valuation; supports search/category/low-stock filters. |
| Stock Adjustments | `/inventory/adjustments` | Lists adjustment requests by status and date; permitted users create, approve, or reject adjustments. |
| Stock Movements | `/inventory/movements` | Filters stock ledger entries by variant, movement/reference, and date. |
| Leads / Follow-Ups | `/leads` | Filters the unconfirmed lead queue by status, due date, source, and priority; authorized actions include calls, confirmations, updates, and reassignment. |
| New Lead | `/leads/new` | Creates an unconfirmed lead using an existing customer or entered customer details. |
| Notifications | `/notifications` | Reads account notifications and supports read/unread filtering and mark-read actions. |
| Courier Orders | `/orders` | Searches/filters orders, exports CSV/XLSX, opens details, and starts an order. |
| New Order | `/orders/new` | Creates a courier order or lead with customer, items, courier, payment, delivery, priority, and assignment inputs. |
| Order Details | `/orders/:id` | Reads the order, verification, payment, delivery, and history panels; actions are permission/state dependent. |
| Edit Order | `/orders/:id/edit` | Edits a permitted order and saves a draft/submission through the order workflow. |
| Products | `/products` | Searches/filters product records, exports, opens details, starts a product, and links to imports. |
| Barcode Labels | `/products/labels` | Selects variants and a label template to generate a print sheet. |
| New Product | `/products/new` | Creates a simple or variable product and its variants, prices, and opening stock. |
| Product Details | `/products/:id` | Reads product and variant details; edit/archive/price/stock controls depend on permission. A valid product ID is required. |
| Profile | `/profile` | Reads the current account and supports profile/security actions allowed by the identity workflow. The system-admin identity may be environment-managed. |
| Goods Received Notes | `/purchasing/grns` | Lists and filters GRNs; opens details or starts a GRN where system settings permit it. |
| New GRN | `/purchasing/grns/new` | Creates a GRN from a purchase order when direct GRNs are enabled; current settings may disable direct creation. |
| GRN Details | `/purchasing/grns/:id` | Reads receipt lines, quantities, costs, and posting/reversal state; actions are permission/state dependent. |
| Purchase Orders | `/purchasing/orders` | Lists and filters purchase orders by supplier/status; opens or creates a PO. |
| New Purchase Order | `/purchasing/orders/new` | Creates a purchase order when an active supplier is configured. |
| Purchase Order Details | `/purchasing/orders/:id` | Reads PO lines, approvals, and receipt state; permitted users edit, approve, or submit it. |
| Supplier Payables | `/purchasing/payables` | Reads outstanding balances and aging buckets, with supplier/overdue filters. |
| Supplier Payments | `/purchasing/payments` | Lists payments and supports authorized payment creation and filtering. |
| Supplier Returns | `/purchasing/returns` | Lists supplier returns and starts an authorized return. |
| Suppliers | `/purchasing/suppliers` | Searches/filters suppliers and starts supplier creation. |
| Supplier Details | `/purchasing/suppliers/:id` | Reads supplier contact, bank, purchase, and ledger data according to permission; supports permitted edits. |
| Reports | `/reports` | Lists reports available to the current role, grouped by operational/financial subject. |
| Report Details | `/reports/:key` | Selects report parameters, displays results, and exports where allowed. Keys are defined in `REPORT_KEYS`. |
| Returns | `/returns` | Lists return/inspection/refund status and exports or starts a return where permitted. |
| New Return | `/returns/new` | Selects the original order/store sale and the quantities/reasons to return. |
| Return Details | `/returns/:id` | Reads return items, inspection, refund, and restocking state; permitted users perform the next workflow action. |
| System Settings | `/settings` | Reads and updates configured business behavior and reference lists, as authorized. |
| Backups | `/settings/backups` | Lists backup runs; authorized users queue database/files/full backups, download successful artifacts, and record restore-test notes. |
| Couriers | `/settings/couriers` | Lists courier configurations and starts an authorized courier configuration. |
| Courier Details | `/settings/couriers/:id` | Reads general, credential, status-mapping, label, test, and notes sections; editing depends on courier permissions. |
| Bulk Imports | `/settings/imports` | Downloads templates, uploads CSV/XLSX files, reviews row validation, and commits valid rows. |
| Courier Sticker Batches | `/settings/sticker-batches` | Allocates and manages courier sticker-number ranges. |
| Settings Section Fallback | `/settings/:section` | Dynamic fallback for named sections; unknown sections display “Settings section not found.” The inspected `/settings/general` slug is not a valid configured section. |
| Staff | `/staff` | Searches staff and filters by role; permitted administrators create, update, deactivate, or inspect accounts. |
| Add Staff Member | `/staff/new` | Creates a staff account and assigns a configured role. |
| Roles | `/staff/roles` | Lists role permissions and opens role details for permitted administrators. |
| Role Permissions | `/staff/roles/:id` | Reads the role permission matrix; system-role edits and self-role changes may be restricted. |
| Staff Details | `/staff/:id` | Reads an account and authorized account-management actions. |
| Sales History | `/store-sales` | Lists permitted store sales and provides filtering/detail/receipt links. |
| Credit Accounts | `/store-sales/credit` | Lists customer credit accounts and balances for users with credit access. |
| Customer Credit Details | `/store-sales/credit/:customerId` | Reads an individual customer credit ledger/account and available authorized actions. |
| POS Terminal | `/store-sales/new` | Browses active POS products, scans/searches, manages cart/customer/payment/discounts, holds carts locally, records sales, and prints receipts. Opening/closing shifts is permission-controlled. |
| Register Shifts | `/store-sales/shifts` | Lists shifts and supports permitted opening, closing, discrepancy review, and detail navigation. |
| Shift Details | `/store-sales/shifts/:id` | Reads one shift, movements, and cash reconciliation; access is scoped by role. |
| Store Visits | `/store-sales/visits` | Lists and records walk-in visit information for authorized users. |
| Store Sale Details | `/store-sales/:id` | Reads a sale, line items, payments, and receipt actions; POS User access is limited to their own sales. |
| Sync Queue | `/sync` | Reads pending offline operations and exposes conflict resolution only where permitted. |
| Tasks | `/tasks` | Reads assigned tasks and provides status/update actions. Assignment requires the appropriate permission. |
| Login | `/login` | Authenticates staff and redirects according to role/required-password-change state. |

When no underlying record exists, a detail route shows a not-found/error state; that is not proof that the corresponding create/detail workflow has been fully exercised.

## Role and permission matrix

Role definitions below are from `backend/prisma/seed-data/roles.ts` and the permission catalog in `backend/src/common/constants/permissions.ts`. API authorization still applies even when a page is reachable directly.

| Role | Intended page/action scope | Data visibility | Financial access | Staff/settings |
|---|---|---|---|---|
| Administrator | All modules and actions (all 147 catalog permissions). | All authorized business records. | Full financial, cost, cash, payment, and report access. | Full staff, roles, settings, audit, and backup access. |
| Manager | Broad operational supervision: customers/leads/orders, store sales, shifts, delivery, returns, products/stock, purchasing, expenses, payments/COD, staff view, and operational reports. | Operational records across staff where the permissions allow it. | Limited transaction and expense/payment/COD views; no general financial-period or full financial-report permission. | Staff view; no role-management/settings-management permission by default. |
| Order Checker | Dashboard, customers/risk review, leads, orders/verification, product, delivery, and return views. | Orders with `orders.view_all`; no create/edit or financial ledger module. | No explicit finance/accounting/report permissions; order-level amounts may be part of an order view. | No staff administration or settings. |
| Data Entry | Customers, leads, order creation/update/submission, store sales, POS shift/cash operations, product view/barcode, delivery view, return creation, and draft GRN receipt. | Order access is limited by the order service unless another permission grants wider scope; store-sales access is role-specific. | Can see values needed for permitted orders/store sales; no financial reports, COD, payment management, or expense management. | No staff administration or settings. |
| Product Manager | Product catalog, prices, imports/exports, barcodes, stock adjustments, supplier/purchasing views, and inventory/stock-movement reports. | Product and stock data; product-cost access is not granted by the seeded role. | No financial reports, supplier-payment, or account access by default. | No staff administration or settings. |
| Order Manager | Customers/leads/orders, courier booking/dispatch, deliveries, returns, and operational order/customer/delivery reports. | Operational order/customer/delivery data permitted by the relevant service. | No accounting, expense, supplier-payment, or financial-report access by default. | No staff administration or settings. |
| POS User | Customer lookup/creation, POS sale creation/receipt, and own register-shift operations. Intended to land on the POS Terminal. | POS service scopes sales to the cashier who created them and shifts to the cashier who opened them; visit listing must also be scoped to the cashier. | Sale totals and own-shift cash figures needed to operate the register; no accounting/financial-report module. | No staff administration or settings; only own profile/password actions. |

### POS User restrictions and verification notes

- Login redirects POS User to `/store-sales/new`; the POS shell omits the administrator sidebar.
- POS operations use the existing product, customer, payment-method, shift, and receipt APIs. Product browsing remains empty until the client adds products/variants.
- Sale list/detail and shifts are intended to be restricted to the logged-in cashier. Store-visit listing must enforce the same cashier scope server-side.
- The frontend must allow only POS, permitted own-shift/sales-history details, and profile routes; a broad `/store-sales/*` allowance is not sufficient.
- The source role seed defines eight POS permissions. The live POS User mapping has been reconciled to exactly `customers.create`, `customers.view`, `pos.cash_movement`, `pos.close_shift`, `pos.open_shift`, `store_sales.create`, `store_sales.print`, and `store_sales.view`. This was a targeted role-permission update; administrator credentials were not reseeded or reset.
- No POS User test account was created; authorization is to be tested with isolated unit/API test contexts, not a live business account.

## Database baseline and clean-start result

Before the fresh-start operation, the verified local database contained 87 customers, 87 orders, 87 COD records, and two committed `HISTORICAL` import jobs (88 rows: 86 valid/2 errors; and 1 row: 1 valid). There were no store sales, products, variants, stock movements, shipments, returns, payments, expenses, purchases, supplier records, store visits, or shifts. It also contained two active Administrator-role users and seeded roles/permissions/reference data.

The approved cleanup was completed against the local `backend` Docker Compose PostgreSQL database `gagana_tharu`, after a full custom-format backup was validated with `pg_restore --list` (325,944 bytes). Customers, orders, COD records, import jobs, login history, and sessions are now empty; all 12 number sequences were reset. Sales, visits, products, variants, stock movements, shifts, returns, shipments, payments, expenses, purchase orders, and suppliers remain at zero. The two users, seven roles, 147 permissions, 50 system settings, four Prisma migration records, branding, and reference configuration remain. One failed database-backup history row and two unread `BACKUP_FAILED` notifications are retained for audit; no file was created. The failure was caused by a PostgreSQL 15 client against the PostgreSQL 16 server; the API image now uses PostgreSQL 16, and a new local backup archive was successfully validated. No remote object-store contents were deleted. The full pre-cleanup backup is stored outside the repository in the session's private `files\\database-backup` directory.

