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

Blocked after attempting the live Playwright audit: Docker reports `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine` because the Docker Desktop Linux engine pipe is absent. The frontend/backend processes stopped during the longer audit; the backend also reported Redis connection refusals and PostgreSQL authentication failure while Docker was down. Targeted Playwright flows did not complete, so no offline-sync acceptance result is claimed.

1. Start Docker Desktop and wait for its Linux engine to finish starting. Verify `docker info` succeeds from PowerShell.
2. From `backend`, run `docker compose up -d`, then verify PostgreSQL and Redis are healthy with `docker compose ps`.
3. Check `backend/.env` matches the compose Postgres credentials and `DATABASE_URL`; run backend migrations and seed the administrator/test data.
4. Start `pnpm start:dev`, `pnpm start:worker`, and `pnpm dev` in separate terminals. Wait for backend `http://localhost:4000/api/v1/health/ready` and frontend `http://localhost:3000` to return 200 before the audit.
5. Run `pnpm exec playwright test e2e/full-system-demo.spec.ts --project=chromium --workers=1` from `frontend`; capture the command exit code and fix/re-run failures.
6. Complete offline creation for customer, lead, draft order, scanned POS sale, shift movement, GRN draft, and manual dispatch; verify reconnect reconciliation, no duplicates/double stock/courier booking, queued booking status, conflict/failure display, and 72-hour lock.

## TASK-159 — SRS Playwright acceptance suites

Blocked after the live browser audit exited with code 1 and the local infrastructure stopped. Some navigation, report/export, expense, customer-picker, and offline scenarios were exercised, but the complete §29.1–29.13 coverage, multi-role permissions, direct URL/API bypass attempts, and end-to-end courier/POS/financial acceptance remain unverified.

1. Start Docker Desktop's Linux engine and verify `docker info`; start and health-check PostgreSQL/Redis using `backend/docker-compose.yml`.
2. Verify local database credentials, run migrations/seeds, and start backend, worker, and frontend in separate terminals.
3. Create and verify Administrator, Manager, Data Entry, and Store Staff accounts with their intended role permissions.
4. Run `pnpm exec playwright test --project=chromium --workers=1` from `frontend`, including the audit spec, and add/execute scenarios for uncovered §29.1–29.13 requirements.
5. Verify UI permission hiding plus direct URL/API bypass rejection per role; review test artifacts and require exit code 0 before marking DONE.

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
