# Runtime Validation Report

**Generated**: 2026-12-12  
**Target**: `C:\Users\Vishwa\Desktop\gagana tharu`

## Summary

| Step | Status | Exit Code | Details |
|---|---|---:|---|
| Startup | FAIL | 1 | Frontend was initially available and backend health returned 200 with DB/Redis `ok`; both services stopped during the longer Playwright run. Restart attempts were blocked by unavailable Docker, Redis connection refusals, and PostgreSQL credential failure. |
| Frontend typecheck | PASS | 0 | `pnpm typecheck` |
| Frontend lint | PASS | 0 | `pnpm exec eslint e2e/full-system-demo.spec.ts` |
| Targeted regression tests | PASS | 0 | 5 files, 12 tests passed |
| Playwright E2E | FAIL | 1 | 7 tests: 4 passed, 3 failed in the last full run. Failures were in the inventory/courier lifecycle, offline customer/order sync, and POS flows. A later focused run could not connect to `localhost:3000`. |

**Overall**: FAIL — E2E requirements were not fully verified, and the live services could not be restored because the Docker Desktop Linux engine was unavailable.

## Environment and Coverage

- Node.js and Playwright/Chromium are installed.
- Docker availability check: `docker info --format '{{.ServerVersion}}'` failed because `npipe:////./pipe/dockerDesktopLinuxEngine` was missing; `docker compose ps` failed for the same reason.
- Browser-tested successfully in passing runs: customer-picker lookup, dashboard/navigation/global search/date presets, sales/P&L report pages and CSV/PDF exports, and packaging expense creation/read-back.
- Additional attempted flows: product creation/stock adjustment/movements, customer notes/flags/profile tabs, courier order/booking/label/return, COD settlement, bank-transfer verification, POS shift/sale/offline queue, and offline customer/order synchronization. They did not all complete; no passing result is claimed for these flows.
- Not covered to acceptance: all sidebar pages/buttons, all settings writes, staff/roles permission workflows, lead/GRN/shift-movement/manual-dispatch offline synchronization, conflict/failure and 72-hour lock, all SRS §29.1–29.13 multi-role and authorization checks, and complete financial/courier assertions.

## Regression Fixes and Test Changes

- Fixed BullMQ booking/retry job IDs to avoid unsupported colon characters.
- Corrected courier-city capability gating and customer-history relation rendering.
- Corrected expense list sorting to match the backend contract.
- Added offline customer queueing and pagination metadata handling.
- Corrected dashboard courier relation rendering.
- Expanded the Playwright audit around inventory, customers, courier orders, COD, payments, returns, POS, offline synchronization, reports, and expenses.

## Blockers and Required Follow-up

1. Start Docker Desktop and verify `docker info` succeeds. Start PostgreSQL and Redis from `backend/docker-compose.yml`; check `.env` database credentials against the compose configuration.
2. Run migrations and seed data. Start the backend, worker, and frontend in separate terminals; wait for frontend and backend health checks before replaying browser tests.
3. Re-run `pnpm exec playwright test e2e/full-system-demo.spec.ts --project=chromium --workers=1` from `frontend`; capture the final exit code and resolve remaining failures.
4. Add and execute the missing multi-role, direct URL/API bypass, settings/staff/roles, offline-operation, and 72-hour-lock acceptance coverage.

## Verdict

```text
environment:
  docker: UNAVAILABLE — docker info failed: Docker Desktop Linux engine pipe //./pipe/dockerDesktopLinuxEngine does not exist
  node: AVAILABLE — Node.js v24.16.0
  playwright: AVAILABLE — Playwright 1.65.2 with Chromium installed
  infra-tier: PRIMARY(Docker-based) attempted; BLOCKED — Docker daemon unavailable
  browser-tier: PRIMARY(Playwright) attempted; FAIL — final full suite exit_code: 1
startup: FAIL — backend/frontend initially responded, then stopped; restart blocked by unavailable Docker and dependent services
integration: UNVERIFIED — no current integration run; targeted frontend unit tests passed (exit_code: 0, 12 passed)
e2e: FAIL — exit_code: 1, last full run 4 passed / 3 failed; core areas passed as listed above; remaining journey and authorization coverage unverified
overall: FAIL — live environment unavailable and requested acceptance suite is incomplete
```
