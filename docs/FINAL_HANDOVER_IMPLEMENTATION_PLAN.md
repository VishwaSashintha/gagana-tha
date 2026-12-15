# Final Handover Implementation Plan

## Current status

The existing dashboard redesign, global pointer-cursor work, and POS terminal redesign are preserved. The frontend and backend already have working modules for orders, customers, products/inventory, purchasing, sales/POS, deliveries, returns, finance, staff, reports, settings, imports, and backups. Prisma migrations and seeded reference data are present.

Before cleanup, all 70 App Router page files were visited in the shared browser at the requested 10 viewport sizes. The pre-change evidence is stored outside the repository in the session `responsive-audit\before` folder: 700 viewport screenshots (plus one separate POS full-page capture), about 35 MiB. No navigation or screenshot capture failed. Dynamic detail routes without data were captured as their not-found state. This is rendered evidence, not proof of every workflow.

The verified database target is the local `backend` Docker Compose PostgreSQL database `gagana_tharu`. Initial counts include 87 customers, 87 orders, 87 COD records, and two committed historical-import jobs. The only active users are the two Administrator-role accounts; both must be retained. No schema reset is planned.

The approved local cleanup is complete. A 325,944-byte custom-format PostgreSQL dump was validated with `pg_restore --list` before deletion. The API and worker were stopped; customers, orders, COD records, import jobs, sessions, and login history were cleared in one transaction; the 12 number sequences were reset; and the POS User permission set was reconciled. The two users, seven roles, 147 permissions, 50 system settings, four migration records, branding, and reference configuration remain. User token versions were incremented to invalidate old sessions, so users must sign in again. No remote object-store contents were deleted. One failed `backup_runs` metadata row and two unread `BACKUP_FAILED` notifications are retained for audit; no backup artifact was created, and the PostgreSQL 15/16 client mismatch that caused the failure is now fixed.

## Completed work that must be preserved

- Dashboard components and real-data API integration; preserve zero-state behavior after operational records are removed.
- Global hand-pointer styling with disabled controls retaining a disabled cursor.
- POS product-card browsing, category/search/barcode workflow, cart/payment/receipt behavior, and POS-only shell.
- Existing Prisma schema/migrations, business settings, logo, system role definitions, users, courier/payment methods, registers, reference data, and account creation workflow.
- Existing CSV/XLSX template, validation, row-level issue reporting, and explicit commit flow.

## Findings and implementation actions

| Priority | Affected page/area | Verified problem | Correction | Relevant files | Verification |
|---|---|---|---|---|---|
| P0 | Local database | 87 imported orders, 87 customers, 87 COD records, and two committed historical-import jobs were present. | **Completed:** validated a full local custom-format dump; stopped API/worker writers; transactionally cleared business/import/session history; preserved configuration and migrations; reset number sequences. | Local database only; backup is stored outside the repository in session-state files. | Backup archive validated with `pg_restore --list` (325,944 bytes). Post-cleanup counts are zero for customers, orders, COD, imports, sales, visits, products/variants, stock movements, shifts, returns, shipments, payments, expenses, purchase orders, and suppliers. Two users, seven roles, 147 permissions, 50 settings, and four migrations remain. |
| P0 | POS User role | Live database had 15 permissions while current source defines 8. | **Completed:** replaced the live POS User mapping with the exact eight source-defined keys without reseeding or changing admin passwords. | Database; source of truth: `backend/prisma/seed-data/roles.ts` | Verified exact eight permissions; both users remain. |
| P0 | Store Visits API | `GET /store-visits` was authorized by `store_sales.view` but did not receive actor context or filter by creator. | **Completed:** pass the authenticated actor through controller/service and scope POS User results/counts to `createdBy`. | `backend/src/modules/store-sales/store-sales.controller.ts`, `store-sales.service.ts`, `store-sales.service.spec.ts` | Focused tests passed (4 tests); full backend suite passed (221 tests). |
| P1 | POS Terminal | “Last closed shift” request sent `sort=-closedAt`; backend `parseSort` accepts `closedAt:desc`, causing a 400. | **Completed:** use the supported sort syntax. | `frontend/src/features/storeSales/PosPage.tsx` | Frontend typecheck, tests, and production build passed. |
| P1 | POS User route guard | The shell allowed every `/store-sales/*` subpath, including credit and visits. | **Completed:** narrow the allowlist to POS, profile, allowed sales-history/detail, and own-shift paths. | `frontend/src/components/layout/AppShell.tsx`, `Layout.spec.tsx` | Route allowlist tests passed; all 53 frontend tests passed. |
| P1 | Customers, 320×640 | Mobile customer cards exceeded the content width and caused page-level horizontal scroll. | **Implemented:** constrain card/grid children and long text to the mobile content width. | `frontend/src/features/customers/CustomersPage.tsx` | Frontend checks passed. Post-change authenticated viewport/screenshot verification remains blocked because the shared browser redirects to `/login`. |
| P1 | Inventory / Stock Movements, 320×640 | Movement/reference selects and date filters exceeded the narrow content column. | **Implemented:** constrain filter controls and wrap date filters. | `frontend/src/features/inventory/InventoryPage.tsx` | Frontend checks passed. Post-change authenticated viewport/screenshot verification remains blocked because the shared browser redirects to `/login`. |
| P1 | New Lead and New Order, 320×640 | The form grid and summary aside retained a minimum width larger than the mobile content area. | **Implemented:** set a one-column, min-width-zero mobile grid and constrain its children. | `frontend/src/features/orders/OrderFormPage.tsx` | Frontend checks passed. Post-change authenticated viewport/screenshot verification remains blocked because the shared browser redirects to `/login`. |
| P1 | POS Terminal, 1024×768 | Payment row’s Remove control extended past the checkout panel. | **Implemented:** keep payment inputs stacked until the panel has adequate width. | `frontend/src/features/storeSales/PosPage.tsx` | Frontend checks passed. Post-change authenticated viewport/screenshot verification remains blocked because the shared browser redirects to `/login`. |
| P2 | Roles & Permissions | The very wide permission matrix has internal horizontal scrolling; page itself does not overflow. | Preserve the independently scrollable matrix; verify controls remain reachable by horizontal scrolling and keyboard. | Existing role page/shared table | Browser keyboard/scroll check; no page-level horizontal scroll. |
| P2 | CSV import | UI supports Products, Variants, Customers, and Historical Orders, but the prior developer import created legacy `HISTORICAL` jobs that do not match the UI’s `HISTORICAL_ORDERS` type. | **Completed:** removed the two legacy jobs as part of the approved cleanup and documented the developer-only importer separately. | `backend/prisma/import-historical.ts`, `frontend/src/features/settings/BackupImportPages.tsx`, `docs/CSV_IMPORT_GUIDE.md` | Import UI remains explicit upload/validation/commit; no import fixtures were added to the live database. |

## Responsive audit scope

The ten requested viewports were used: 1920×1080, 1600×900, 1366×768, 1280×720, 1024×768, 768×1024, 430×932, 390×844, 375×812, and 320×640. The tested route set corresponds to all 70 App Router page files. For data-dependent detail routes without a corresponding live record, only the not-found state was inspectable. The role table uses an internal scroller and was not classified as unwanted page overflow.

The dashboard and POS visual designs are approved. Fix only measurable clipping, narrow-panel overflow, or inaccessible controls; do not change their business logic or restyle them.

## Fresh database cleanup result

The cleanup was performed only against the verified local Compose project and `gagana_tharu` database. The custom-format backup lives outside the repository in the session’s private `files\database-backup` directory. It was validated by copying the archive into the PostgreSQL container, running `pg_restore --list` against a real file path, and removing the staged copy. No `prisma migrate reset`, remote database operation, or R2 object deletion was performed.

One transaction deleted the operational/import/session history in child-before-parent order and reset all 12 number sequences after the transaction records were removed. The two users, seven roles, 147 permissions, 50 settings, four migration rows, branding, and reference configuration were preserved. The POS User mapping was reconciled to eight permissions within that same transaction. The post-cleanup counts listed above were verified after the transaction.

## CSV import readiness

The UI already exposes CSV/XLSX templates, a 10 MiB upload limit, validation counts, row-level issues, duplicate checks, and an explicit commit step. Invalid rows block the commit unless the user explicitly enables “Skip invalid rows”; the import is committed transactionally. Customers need `customers.update`; other import types need `products.import`. The client should use this explicit UI flow and should not run the developer historical import script automatically.

## Final verification and remaining limitations

- **Frontend:** typecheck, lint, all 53 tests, and production build passed. Lint/build report one existing `<img>` optimization warning in `VariantPicker.tsx`; Vite also reports a config-loader notice.
- **Backend:** typecheck, lint without autofix, all 221 unit tests, seven API e2e tests, and build passed. The e2e test module now provides a focused `StickerBatchesService` mock; its module-compilation hook needs an extended timeout in this environment. A backup-service unit test logs its expected simulated `pg_dump` connection-refused failure while the suite passes.
- **Services:** API and worker images rebuilt and started; `/api/v1/health` and `/api/v1/health/ready` return HTTP 200 with database and Redis ready.
- **Backup compatibility:** replaced the runner image's PostgreSQL 15 client with the official PostgreSQL 16 client. Verified `pg_dump 16.16`, created a temporary custom-format dump from the local database, validated it with `pg_restore --list`, and removed the temporary file. The failed historical run metadata remains visible for audit.
- **Database:** checked after tests; business-operational tables remain empty and two users, seven roles, 147 permissions, 50 settings, and four migration records remain. The only extra operational records are the failed backup-history row and its two unread alerts, retained for transparency. No test business transactions were created.
- **Responsive browser re-check:** incomplete. The shared browser session redirected every route to `/login`; no credentials were requested or used. The existing pre-change evidence covers all 70 routes at ten viewports, but the post-change authenticated viewport screenshots, interactive navigation/dropdown checks, and visual zero-state review could not be completed.
- The four handover documents were reviewed and updated with the cleanup and validation results. No placeholder business records were created.

