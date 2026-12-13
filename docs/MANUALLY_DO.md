# Manual follow-up

## TASK-095 — Royal Express connector

Blocked because implementation requires the official Royal Express API documentation and credentials, which are not present in the repository.

1. Obtain the current official API documentation from the Royal Express account owner or support.
2. Obtain sandbox credentials and the sandbox base URL; do not commit credentials.
3. Configure the credentials locally using the project's documented secret/environment mechanism.
4. Implement and contract-test the connector capabilities supported by the official documentation; explicitly disable unsupported capabilities.
5. Update the Royal Express limitations in `docs/API_SPEC.md` §8 and run the connector tests.

## TASK-140 — Full accessibility and UI-state audit

Automated browser testing is available, but a full human keyboard and screen-reader signoff requires an accessibility tester and assistive technology.

1. Use test accounts covering permitted and forbidden roles to visit every page at desktop and mobile widths; verify loading, empty, error, forbidden, and offline states.
2. Use keyboard-only navigation (Tab and Shift+Tab) through forms, dialogs, tables, tabs, and menus; confirm visible focus and logical order.
3. Repeat key flows with NVDA or another screen reader, checking page headings, field labels, live updates, status changes, and dialog focus/return behavior.
4. Run an accessibility checker (for example axe DevTools) on representative pages, fix any serious/critical findings, then rerun the frontend lint, typecheck, tests, and build.

## TASK-161 — Performance load verification

Blocked because the required 50k-order dataset and load measurements are not available.

1. Use the already-running local PostgreSQL/Redis stack and ensure migrations/seed are current.
2. Add at least 50,000 orders plus representative customers, variants, deliveries, and payments.
3. Run an approved k6/Autocannon/Playwright load test for customer search, order create, and dashboard.
4. Verify p95 targets: customer search <300 ms, order create <500 ms, dashboard <1.5 s.
5. Add or confirm indexes and record environment, dataset, command, samples, p95/p99, and conclusions in `docs/PERFORMANCE.md`.

## TASK-162 — Backup and restore verification

Blocked because S3/R2 credentials, a production-like backup target, and a clean restore database are unavailable.

1. Obtain approved S3/R2 credentials and configure production-like database, Redis, and backup environment variables.
2. Use the running worker to trigger the backup job or scheduled BKP-01 job.
3. Confirm a gzip-compressed database dump and file backup appear in R2.
4. Provision a clean PostgreSQL database and restore using the written procedure.
5. Run authentication and smoke tests for orders, inventory, and reports.
6. Record the BKP-04 restore result and the exact restore commands in `backend/RESTORE.md`.
