# Manual follow-up

## TASK-095 — Royal Express connector

Blocked because implementation requires the official Royal Express API documentation and credentials, which are not present in the repository.

1. Obtain the current official API documentation from the Royal Express account owner or support.
2. Obtain sandbox credentials and the sandbox base URL; do not commit credentials.
3. Configure the credentials locally using the project's documented secret/environment mechanism.
4. Implement and contract-test the connector capabilities supported by the official documentation; explicitly disable unsupported capabilities.
5. Update the Royal Express limitations in `docs/API_SPEC.md` §8 and run the connector tests.

## TASK-140 — Full accessibility and UI-state audit

The source-level pass added live announcements for task/sync status, pressed states for filter controls, an accessible current-page marker for mobile navigation, and higher-contrast missing palette shades. Authenticated browser workflows are now available and have been exercised; the remaining blocker is the comprehensive human keyboard and screen-reader audit.

1. Use test accounts covering permitted and forbidden roles to visit every page at desktop and mobile widths; verify loading, empty, error, forbidden, and offline states.
2. Use keyboard-only navigation (Tab and Shift+Tab) through forms, dialogs, tables, tabs, and menus; confirm visible focus and logical order.
3. Repeat key flows with NVDA or another screen reader, checking page headings, field labels, live updates, status changes, and dialog focus/return behavior.
4. Run an accessibility checker (for example axe DevTools) on representative pages, fix any serious/critical findings, then rerun the frontend lint, typecheck, tests, and build.

## TASK-158 — Offline end-to-end Playwright tests

Blocked because the frontend and backend servers required for browser acceptance tests are not running.

1. Start Docker/Postgres/Redis from `backend/docker-compose.yml`.
2. Install backend dependencies and run migrations/seed data.
3. Start the backend on `http://localhost:4000` and the frontend on `http://localhost:3000`.
4. Use test accounts with permission to create customers, leads, orders, POS sales, shift movements, GRNs, and manual deliveries.
5. Run `cd frontend && pnpm test:e2e` or the offline acceptance suite once it is added under `frontend/e2e`.
6. Verify reconnect reconciliation, duplicate prevention, stock/courier deduplication, pending queued bookings, conflict/failure display, and the 72-hour offline lock.

## TASK-159 — SRS Playwright acceptance suites

Blocked because the application is not running and Playwright acceptance coverage requires live multi-role workflows.

1. Start Docker/Postgres/Redis, migrate and seed the database, then run the backend, worker, and frontend.
2. Create test users for Administrator, Manager, Data Entry, and Store Staff roles.
3. Add the Playwright SRS suites under `frontend/e2e` or run an approved external test suite.
4. Execute `cd frontend && pnpm test:e2e` with `PLAYWRIGHT_BASE_URL=http://localhost:3000`.
5. Review the acceptance evidence for §29.1–29.13 and correct all failures before go-live.

## TASK-161 — Performance load verification

Blocked because there is no running PostgreSQL/Redis stack or 50k-order seeded dataset.

1. Start Docker/Postgres/Redis and run migrations and seed data.
2. Add at least 50,000 orders plus representative customers, variants, deliveries, and payments.
3. Run an approved k6/Autocannon/Playwright load test for customer search, order create, and dashboard.
4. Verify p95 targets: customer search <300 ms, order create <500 ms, dashboard <1.5 s.
5. Add or confirm indexes and record environment, dataset, command, samples, p95/p99, and conclusions in `docs/PERFORMANCE.md`.

## TASK-162 — Backup and restore verification

Blocked because live PostgreSQL, S3/R2 credentials, the backup worker, and a clean restore database are unavailable.

1. Configure production-like `DATABASE_URL`, `REDIS_URL`, S3/R2 credentials, and the backup environment variables.
2. Start the worker and trigger the backup job or scheduled BKP-01 job.
3. Confirm a gzip-compressed database dump and file backup appear in R2.
4. Provision a clean PostgreSQL database and restore using the written procedure.
5. Run authentication and smoke tests for orders, inventory, and reports.
6. Record the BKP-04 restore result and the exact restore commands in `backend/RESTORE.md`.
