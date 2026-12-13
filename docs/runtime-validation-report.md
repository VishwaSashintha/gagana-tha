# Runtime Validation Report

**Generated**: 2026-12-14T02:33:08+05:30  
**Target**: `C:\Users\Vishwa\Desktop\gagana tharu`

## Summary

| Step | Status | Exit Code | Details |
|---|---|---:|---|
| Startup | PASS | 0 | Frontend `http://localhost:3000` and API `http://localhost:4000` were running; readiness endpoints returned HTTP 200. |
| Environment | PASS | 0 | Docker available; Node.js v24.16.0; Playwright 1.65.2 with Chromium launched successfully. |
| Focused backend tests | PASS | 0 | Five Jest suites and 14 tests passed for sticker batches, labels, products, variants, and store sales. These suites are unit tests, not integration tests. |
| Focused browser regressions | PASS | 0 | POS visibility persistence/search filtering and courier thermal-label/sticker-print recording passed as separate authenticated Playwright flows. |
| Broad demo lifecycle | FAIL | 1 | The existing product/customer/order workflow reached courier sync, where requests returned HTTP 429; the remaining workflow did not complete. |

**Overall**: FAIL — focused feature regressions pass, but the broad E2E flow exited non-zero and there is no waiver artifact. Full SRS acceptance is not established.

## Environment and Coverage

- Docker: AVAILABLE; `docker info` succeeded. Docker-backed local services were already running.
- Browser tier: Playwright against the running frontend; no install fallback was used.
- No approved testing-strategy artifact was found under `.github/modernize`; this report records executed scope and gaps rather than claiming strategy conformance.
- Verified: product POS visibility can be disabled/re-enabled and the `forPos=true` variant search reflects each saved state; courier thermal label opening assigns a sticker and records label-open metadata.
- A previous full Playwright run (2026-12-12) had 4 passed and 3 failed tests. The latest broad lifecycle attempt also failed on 429 rate limiting. The complete Playwright suite was not run in this segment.
- Not covered to acceptance: all sidebar pages/buttons, all settings writes, staff/roles permission workflows, complete offline-operation and 72-hour-lock flows, multi-role/API authorization checks, and full SRS §29.1–29.13.

## Regression Fixes and Test Changes

- Added `frontend/e2e/sticker-pos-regression.spec.ts` for POS visibility persistence/filtering and sticker/thermal label printing.
- Stabilized the POS visibility regression by waiting for the saved checkbox state before submitting a second update.
- Earlier fixes recorded in the prior report: BullMQ booking/retry job IDs, courier-city capability gating, customer-history relation rendering, expense list sorting, offline customer queueing/pagination metadata, and dashboard courier relation rendering.
- Updated Architecture, Database, API, UI/UX, and User Manual documentation for POS visibility, sticker ranges, label formats, protected business settings, and Royal Express prerequisites.

## Blockers and Required Follow-up

1. The broad demo flow exceeded the local API rate limit (HTTP 429); rate limiting was not weakened. Re-run the remaining lifecycle and full browser suite after controlling request volume or using an approved local test configuration.
2. Complete missing multi-role, direct URL/API bypass, settings/staff/roles, offline-operation, and 72-hour-lock acceptance coverage.
3. Keep `TASK-158` and `TASK-159` in progress until their full acceptance requirements are verified.
4. Royal Express live integration remains blocked pending official documentation, sandbox access, and credentials; the Mock connector is used for local verification.

## Verdict

```text
environment:
  docker: AVAILABLE — docker info succeeded
  node: AVAILABLE — Node.js v24.16.0
  playwright: AVAILABLE — Playwright 1.65.2; Chromium launch succeeded
  infra-tier: PRIMARY(Docker-based) — local services already running
  browser-tier: PRIMARY(Playwright) — focused browser regressions executed
startup: PASS — services already running; frontend and backend health returned HTTP 200
integration: UNVERIFIED — exit_code: 0 for five focused unit suites (14 passed); no integration suite executed
e2e: FAIL — broad lifecycle exit_code: 1 due HTTP 429; focused POS and thermal-label E2E flows each exit_code: 0; full SRS scope unverified
overall: FAIL — broad E2E remains incomplete with no waiver
```
