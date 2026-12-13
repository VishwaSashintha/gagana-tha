# Gagana Tharu BMS — ARCHITECTURE (v1.1 SRS aligned)
Read order for coding agent: ARCHITECTURE → DATABASE → API_SPEC → UI_UX_DESIGN → TASKS. Execute TASKS.md strictly in order; update each task's status in place. Never invent endpoints/fields: if missing, add to the relevant doc first.

## 1. Locked decisions
| # | Decision | Rationale |
|---|---|---|
| 1 | Monorepo: `/backend` (NestJS), `/frontend` (Next.js), `/docs` | Strict separation; own build/deploy each |
| 2 | Backend = NestJS 11 + TypeScript + Prisma ORM + PostgreSQL 16 | Relational integrity, transactions, partial unique indexes |
| 3 | Redis 7 + BullMQ | Courier booking retries, tracking polling, backups, notifications, reservation expiry |
| 4 | Frontend = Next.js 15 App Router, TS, Tailwind CSS 4, shadcn/ui (Radix), lucide-react | Per user preference |
| 5 | Frontend has NO business logic; all calculations authoritative on server (UI may preview via ORD-20) | Single source of truth |
| 6 | Next.js `rewrites()` proxies `/api/v1/:path*` → `BACKEND_INTERNAL_URL/api/v1/:path*` | Same-origin → httpOnly cookies, no CORS |
| 7 | Auth: JWT access (15 min) + rotating refresh (7 d), both httpOnly Secure SameSite=Lax cookies; CSRF double-submit | SRS 23 |
| 8 | RBAC: permission keys (`module.action`), roles = sets of keys, enforced by backend guard on every route | SRS 3.7, 23.2 |
| 9 | Money = `numeric(14,2)` in DB, JSON **string** `"450.00"`; qty = `numeric(12,3)`, JSON number; currency LKR only | Avoid float errors |
| 10 | Time: `timestamptz` UTC in DB; business TZ `Asia/Colombo` for date bucketing/reports; `date` columns for business dates | |
| 11 | Every sellable item = `product_variants` row (SIMPLE product has exactly 1 variant) | Uniform stock/orders/GRN |
| 12 | Costing = Weighted Average Cost (setting `inventory.costing_method`, default WEIGHTED_AVERAGE; FIFO not implemented in v1) | SRS 15.8; owner confirms item 4 |
| 13 | Offline = PWA (Serwist service worker) + IndexedDB (Dexie) + idempotent sync queue (`/sync/push`) | SRS 11 |
| 14 | Courier integrations = pluggable connectors behind one interface; Royal Express default; `mock` connector for dev/test; manual couriers have no connector | SRS 10.11 |
| 15 | Royal Express connector endpoints/auth NOT assumed. Task must obtain official API docs first (SRS 10.9). Until then use `mock` | |
| 16 | PDFs: `pdfkit` (+`pdf-lib` merge) with embedded Noto Sans / Sinhala / Tamil fonts; barcodes: `bwip-js` | |
| 17 | Files: S3-compatible (Cloudflare R2), private bucket, signed URLs, max 4 MB, mime allow-list | |
| 18 | Soft delete everywhere business-critical; hard delete only via admin script, audited | SRS 22.2 |
| 19 | All number sequences from `number_sequences` row-lock inside the creating transaction | No duplicates |
| 20 | Language: English shipped; all UI strings externalized in `next-intl` (`en`, `si`, `ta` files) so Sinhala/Tamil can be added (owner item 11) | |

## 2. Stack & libraries
**Backend:** `@nestjs/{common,core,config,swagger,throttler,schedule,bullmq,jwt,passport?(no: custom guard)}`, `prisma`, `@prisma/client`, `argon2`, `class-validator`, `class-transformer`, `helmet`, `cookie-parser`, `bullmq`, `ioredis`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `pdfkit`, `pdf-lib`, `bwip-js`, `exceljs`, `fast-csv`, `nodemailer`, `file-type`, `pino`+`nestjs-pino`, `zod`(env), `date-fns`, `date-fns-tz`, `jest`, `supertest`.
**Frontend:** `next`, `react`, `typescript`, `tailwindcss`, `@tanstack/react-query`, `@tanstack/react-table`, `react-hook-form`, `zod`, `@hookform/resolvers`, `zustand`, `dexie`, `dexie-react-hooks`, `@serwist/next`, `serwist`, `next-intl`, `sonner`, `recharts`, `date-fns`, `lucide-react`, `@zxing/browser` (camera scan), `openapi-typescript`, `clsx`, `tailwind-merge`, `class-variance-authority`, `@playwright/test`, `vitest`, `@testing-library/react`, `msw`(tests only).
**Fonts:** next/font: Bricolage Grotesque (display), Manrope (body), JetBrains Mono (codes), Noto Sans Sinhala, Noto Sans Tamil (fallback).

## 3. Repository tree
```
/
├─ docs/ ARCHITECTURE.md DATABASE.md API_SPEC.md UI_UX_DESIGN.md TASKS.md USER_MANUAL.md
├─ .gitignore  README.md  .github/workflows/ci.yml
├─ backend/
│  ├─ package.json tsconfig.json tsconfig.build.json nest-cli.json .env.example Dockerfile docker-compose.yml(postgres+redis dev) .eslintrc.cjs .prettierrc
│  ├─ assets/fonts/ NotoSans-Regular.ttf NotoSans-Bold.ttf NotoSansSinhala-Regular.ttf NotoSansTamil-Regular.ttf
│  ├─ prisma/ schema.prisma  seed.ts  seed-data/{permissions,roles,settings,lookups,couriers,templates}.ts
│  │   └─ migrations/ (generated) + sql/{001_triggers.sql,002_partial_indexes.sql,003_extensions.sql}
│  ├─ src/
│  │  ├─ main.ts            (API bootstrap: helmet, cookie-parser, CSRF, global prefix /api/v1, ValidationPipe, Swagger at /api/docs)
│  │  ├─ worker.ts          (BullMQ worker bootstrap, same AppModule with WORKER=true)
│  │  ├─ app.module.ts
│  │  ├─ config/ env.schema.ts configuration.ts
│  │  ├─ prisma/ prisma.module.ts prisma.service.ts
│  │  ├─ common/
│  │  │   ├─ decorators/ permissions.decorator.ts public.decorator.ts current-user.decorator.ts idempotent.decorator.ts
│  │  │   ├─ guards/ auth.guard.ts permissions.guard.ts csrf.guard.ts
│  │  │   ├─ interceptors/ response-envelope.interceptor.ts audit.interceptor.ts field-filter.interceptor.ts
│  │  │   ├─ filters/ all-exceptions.filter.ts
│  │  │   ├─ pipes/ parse-uuid.pipe.ts
│  │  │   ├─ dto/ pagination.dto.ts date-range.dto.ts
│  │  │   ├─ errors/ app-error.ts error-codes.ts
│  │  │   ├─ utils/ money.ts phone.ts crypto.ts sequence.service.ts period-guard.service.ts time.ts csv.ts pdf-base.ts
│  │  │   └─ constants/ permissions.ts sl-districts.ts order-status.ts enums.ts
│  │  ├─ modules/
│  │  │   ├─ auth/ users/ roles/ settings/ audit/ files/ notifications/ search/ health/
│  │  │   ├─ customers/ risk/
│  │  │   ├─ orders/ (orders, leads, order-pricing, order-state-machine, order-stock.service.ts)
│  │  │   ├─ payments/ cod/
│  │  │   ├─ store-sales/ pos/ (registers, shifts, cash-movements) credit/
│  │  │   ├─ couriers/ (couriers.*, connectors/{connector.interface.ts, registry.ts, royal-express/, mock/}, status-mapping.service.ts)
│  │  │   ├─ deliveries/ (shipments, booking.processor.ts, tracking.processor.ts, labels.service.ts, webhooks.controller.ts)
│  │  │   ├─ returns/
│  │  │   ├─ products/ (products, variants, attributes-link, variant-generator.service.ts) barcodes/ inventory/ (stock.service.ts, costing.service.ts, adjustments)
│  │  │   ├─ suppliers/ purchase-orders/ grns/ supplier-returns/ supplier-payments/
│  │  │   ├─ expenses/ periods/ reports/ (report-registry.ts, definitions/*.ts, exporters/{pdf,xlsx,csv}.ts) dashboard/
│  │  │   ├─ sync/ imports/ backups/ tasks/ saved-filters/
│  │  │   └─ jobs/ (queues.ts, schedulers.ts)
│  └─ test/ unit/ e2e/ fixtures/
├─ frontend/
│  ├─ package.json tsconfig.json next.config.ts postcss.config.mjs .env.example eslint.config.mjs playwright.config.ts components.json
│  ├─ public/ icons/ manifest.webmanifest sounds/{scan-ok.mp3,scan-fail.mp3} sw.js(generated)
│  ├─ messages/ en.json si.json ta.json
│  ├─ scripts/ gen-api-types.mjs
│  └─ src/
│     ├─ middleware.ts                 (redirect to /login if no session cookie; cosmetic only)
│     ├─ app/
│     │  ├─ layout.tsx globals.css (tokens via @theme) error.tsx not-found.tsx
│     │  ├─ (auth)/login/page.tsx forgot-password/page.tsx reset-password/page.tsx
│     │  └─ (app)/ layout.tsx(AppShell) page.tsx(dashboard)
│     │      ├─ leads/{page,new/page}.tsx
│     │      ├─ orders/{page.tsx,new/page.tsx,[id]/page.tsx,[id]/edit/page.tsx}
│     │      ├─ customers/{page.tsx,new/page.tsx,[id]/page.tsx}
│     │      ├─ store-sales/{page.tsx,new/page.tsx,[id]/page.tsx,shifts/page.tsx,shifts/[id]/page.tsx,credit/page.tsx,credit/[customerId]/page.tsx,visits/page.tsx}
│     │      ├─ deliveries/{page.tsx,[id]/page.tsx,labels/page.tsx}
│     │      ├─ returns/{page.tsx,new/page.tsx,[id]/page.tsx}
│     │      ├─ products/{page.tsx,new/page.tsx,[id]/page.tsx,labels/page.tsx}
│     │      ├─ inventory/{page.tsx,movements/page.tsx,adjustments/page.tsx}
│     │      ├─ purchasing/{suppliers/page.tsx,suppliers/[id]/page.tsx,orders/page.tsx,orders/new/page.tsx,orders/[id]/page.tsx,grns/page.tsx,grns/new/page.tsx,grns/[id]/page.tsx,returns/page.tsx,payments/page.tsx,payables/page.tsx}
│     │      ├─ accounts/{expenses/page.tsx,payments/page.tsx,cod/page.tsx,periods/page.tsx,cash-summary/page.tsx}
│     │      ├─ reports/{page.tsx,[key]/page.tsx}
│     │      ├─ staff/{page.tsx,new/page.tsx,[id]/page.tsx,roles/page.tsx,roles/[id]/page.tsx}
│     │      ├─ settings/{page.tsx,[section]/page.tsx,couriers/page.tsx,couriers/[id]/page.tsx,backups/page.tsx,imports/page.tsx}
│     │      ├─ activity/{page.tsx,daily-summary/page.tsx,login-history/page.tsx}
│     │      ├─ notifications/page.tsx  tasks/page.tsx  sync/page.tsx  profile/page.tsx
│     ├─ components/ ui/(shadcn) layout/ data/ forms/ pickers/ badges/ feedback/ pos/ print/ offline/
│     ├─ features/<module>/{api.ts (React Query hooks), schemas.ts (zod), types.ts, components/}
│     ├─ lib/ api/{client.ts,csrf.ts,errors.ts,query-keys.ts} auth/{session.tsx,permissions.ts} offline/{db.ts,syncEngine.ts,queue.ts,bootstrap.ts,tempIds.ts} format/{money.ts,date.ts,phone.ts} constants/{districts.ts,status.ts} scan/{keyboardWedge.ts,camera.ts} utils.ts
│     ├─ stores/ ui.store.ts offline.store.ts
│     ├─ hooks/ usePermission.ts useOnline.ts useDebounce.ts useBarcodeScanner.ts useHotkeys.ts
│     ├─ i18n/ request.ts config.ts
│     └─ types/ api.generated.ts (from OpenAPI) index.ts
```

## 4. Authentication flow
1. `POST /auth/login` (AUTH-01): validate → argon2id verify → on fail increment `failed_login_count`; 5 fails → `locked_until = now+15m`; log `login_history`. Success: create `sessions` row (refresh token random 64B, stored SHA-256), set cookies `gt_at` (access JWT 15m, path `/`), `gt_rt` (refresh, 7d, path `/api/v1/auth`), `gt_csrf` (readable, random, 7d). Return user+permissions.
2. Every mutating request must send header `X-CSRF-Token` equal to cookie `gt_csrf` (CsrfGuard; GET/HEAD exempt; `/webhooks/*` & `/auth/login` exempt).
3. On 401 `TOKEN_EXPIRED` frontend calls `POST /auth/refresh` once (single-flight), retries original request; refresh rotates token (old marked `replaced_by`; reuse of revoked token revokes whole family).
4. Idle logout: frontend timer (`session.idle_timeout_minutes`, default 30) calls logout; backend also rejects refresh if `last_used_at` older than idle limit.
5. Password reset: `forgot-password` emails single-use token (SHA-256 stored, 60 min). `must_change_password` forces change screen after login.
6. Offline auth: after successful login frontend stores `{user, permissions, lastAuthAt}` in IndexedDB; offline use allowed up to `NEXT_PUBLIC_OFFLINE_MAX_HOURS` (72); on reconnect refresh runs; if refresh fails user must log in again, queued ops stay (tagged `userId`) and replay after same user logs in.

## 5. Authorization
- JWT payload: `{sub, roleId, v}` (v = user.tokenVersion; bumped on role/permission change or deactivate → forces refresh).
- `PermissionsGuard` loads effective permission set (Redis cache 60s, key `perm:{roleId}`), compares with `@RequirePermissions('orders.create', ...)` (ALL required) or `@RequireAnyPermission(...)`. Administrator role (`is_system=true, name='Administrator'`) has every key, and new keys are auto-granted at seed/migration.
- **Scope rules** (service layer): `orders.view` without `orders.view_all` ⇒ only orders where `created_by=me OR assigned_to=me`. Same for leads. Financial fields (cost_price, profit, margins, supplier cost/balances, expenses) are stripped by `FieldFilterInterceptor` using per-DTO metadata `@Financial('products.view_cost')`.
- Export endpoints require BOTH `<module>.export` (or `reports.export`) AND the underlying view permission (SRS 19.3). A financial report additionally requires `accounts.financial`.
- Self-approval: verifying/confirming an order the actor created requires `orders.self_approve`.
- Period lock: `PeriodGuardService.assertOpen(date, actor)` called by every financial write; closed ⇒ 423 `PERIOD_CLOSED` unless actor has `accounts.reopen_period` AND sends `periodOverrideReason` (audited).

## 6. Backend request pipeline
helmet → cookie-parser → request-id → pino → throttler (global 100/min/IP; login 10/min/IP; webhooks 300/min) → AuthGuard → CsrfGuard → PermissionsGuard → ValidationPipe(whitelist, forbidNonWhitelisted, transform) → controller → service (Prisma `$transaction` for multi-write) → AuditInterceptor (writes `audit_logs` for mutating routes using `@Audit({action, entity})` metadata + service-provided before/after) → ResponseEnvelopeInterceptor → AllExceptionsFilter (maps AppError/Prisma errors → error envelope).
Idempotency: routes marked `@Idempotent()` accept `Idempotency-Key` header (UUID); stored in `sync_operations`-like table `idempotency_keys`(see DATABASE) — replay returns original response.
Optimistic concurrency: entities with `version`; PATCH must include `version`; mismatch → 409 `VERSION_CONFLICT` with current entity.

## 7. Frontend architecture
- Server state: TanStack Query (keys in `lib/api/query-keys.ts`); client UI state: Zustand; forms: RHF + Zod (schemas mirror API DTOs).
- API client `lib/api/client.ts`: `fetch('/api/v1'+path, {credentials:'include'})`, attaches `X-CSRF-Token`, parses envelope, throws `ApiError{code,status,details}`, single-flight refresh. For queueable operations uses `queuedMutation()` (see §8.3).
- Types: `npm run gen:api` → `openapi-typescript http://localhost:4000/api/docs-json -o src/types/api.generated.ts`.
- `PermissionGate`/`usePermission('orders.verify')` hide UI only; backend is the enforcer. Nav built from permission map.
- PWA: Serwist precaches app shell + static assets; runtime cache for `/api/v1/sync/bootstrap` & `GET` reference data (StaleWhileRevalidate). API mutations never cached by SW.
- Global components mounted in AppShell: `OfflineBanner`, `SyncPill`, `NotificationBell` (poll `NTF-02` every 30 s), `GlobalSearch` (Ctrl/Cmd+K, SRCH-01), `ToastProvider`.

## 8. Data flows
### 8.1 Standard request
UI event → RHF/Zod validation → hook `useMutation` → `api.post` → Next rewrite → NestJS pipeline → service tx → audit → envelope → React Query invalidation → UI toast.
### 8.2 Courier booking (API courier)
UI `DEL-03` → server validates (status, gate, risk, courier active, no active shipment) → inserts `shipments`(QUEUED, idempotency_key) → enqueues BullMQ `courier-booking` → HTTP 202. Worker: calls connector.`findShipmentByReference(order_number)` if attempt>1 (dup prevention) else `createShipment`; logs `shipment_booking_requests`; success → set waybill (`API_CONFIRMED`), `CONFIRMED`, order→`DISPATCHED`, fetch label PDF → S3, notify; transient failure → retry backoff 1m,5m,15m,1h,6h (max 5), then `FAILED` + notification; 4xx validation failure → `FAILED` immediately. UI polls DEL-02 every 3 s while `QUEUED|SUBMITTED`.
### 8.3 Offline flow
Online check = `navigator.onLine` + `GET /health` ping every 15 s. When offline, `queuedMutation(opType, payload)` writes to Dexie `syncQueue` (`clientUuid`, `opType`, payload, `dependsOn`, `createdAt`, `status`) and applies optimistic row into local tables with temp ids `tmp:<uuid>` and display refs `OFF-XXXXXXXX`. On `online` event / 30 s timer: `syncEngine` POSTs queue (batches ≤ 50, ordered) to `SYNC-03`; server returns per-op result `{clientUuid,status,result:{entityId,number},tempIdMap}`; engine replaces temp ids/numbers, marks SUCCESS, removes from queue after 24 h; FAILED/CONFLICT shown in `/sync` page (never auto-deleted). Queued courier bookings sync as `ORDER_BOOKING_REQUEST` and are processed only after central risk check + gate; they result in `QUEUED` shipments, never `CONFIRMED`.
### 8.4 Tracking
Preferred webhook `WH-01`; fallback BullMQ repeatable `tracking-poll` every 15 min for active shipments of API couriers. Connector returns events → `StatusMappingService` maps courier status→GT status (unmapped stored with `is_mapped=false`, flagged to admin) → insert `tracking_entries` (source API, dedupe by external_event_id) → update shipment/order status through state machine (forward-only for API; never overridden by MANUAL).

## 9. Integrations
**Courier connector interface (`connector.interface.ts`):**
```ts
interface CourierConnector {
  key: string;
  capabilities: { booking:boolean; label:boolean; tracking:boolean; webhook:boolean; codSettlement:boolean; cities:boolean; cancel:boolean };
  testConnection(c: Creds): Promise<{ok:boolean; message:string}>;
  createShipment(c: Creds, r: ShipmentRequest): Promise<{courierShipmentId:string; waybill:string; labelUrl?:string; charge?:string; raw:unknown}>;
  findShipmentByReference(c: Creds, merchantRef:string): Promise<{courierShipmentId:string; waybill:string}|null>;
  getLabel(c: Creds, waybill:string): Promise<Buffer>;           // PDF
  getTracking(c: Creds, waybill:string): Promise<TrackingEvent[]>;
  parseWebhook(headers:Record<string,string>, rawBody:Buffer, secret:string): TrackingEvent[];
  getCodSettlements(c: Creds, since:Date): Promise<CodSettlementRow[]>;
  listCities(c: Creds): Promise<{id:string;name:string;district?:string}[]>;
  cancelShipment(c: Creds, waybill:string): Promise<void>;
}
type ShipmentRequest = { merchantRef:string; recipientName:string; phone1:string; phone2?:string; address:string; city:string; district?:string; description:string; parcelCount:number; codAmount:string; instructions?:string; sender:{name:string;phone:string;address:string}; };
type TrackingEvent = { externalEventId:string; rawStatus:string; occurredAt:Date; location?:string; note?:string };
type CodSettlementRow = { waybill:string; collected:string; settled:string; settlementRef:string; settlementDate:string };
```
Registry maps `couriers.connector_key` → implementation. `royal_express` implementation is written after official docs obtained; `mock` simulates booking/tracking with deterministic waybills `MOCK-<8 digits>`. Domex/Koombiyo/CityPak: keys `domex`,`koombiyo`,`citypak` reserved; couriers seeded as inactive MANUAL until API access confirmed (then set `integration_type=API`, `connector_key`, implement connector). Credentials: JSON encrypted AES-256-GCM (`ENCRYPTION_KEY`) in `couriers.credentials_enc`, write-only via CRR-08, never returned, never logged.
**Storage:** S3 API (R2). **Email:** SMTP via nodemailer (password reset only). **Queue:** BullMQ. **Monitoring:** optional Sentry.
**Labels & POS visibility:** Products and variants each have a `show_in_pos` flag; POS search and server-side sale validation require both to be enabled. Courier sticker batches allocate sequential numbers transactionally and retain assignments. API-courier A4/A6 labels use the carrier PDF; an explicitly requested 100×150 mm thermal label is an internal Gagana Tharu label, not a carrier-issued waybill.

## 10. Cross-cutting rules
- Never trust client totals; recompute on server. Snapshots (names, SKU, price, cost, delivery charge) stored on documents.
- Config changes never rewrite history; `settings_history` row per change.
- Immutable tables (DB triggers block UPDATE/DELETE): `audit_logs, call_attempts, order_status_history, stock_movements, tracking_entries, supplier_ledger, credit_ledger, cost_history, shipment_booking_requests`.
- Offline-created numbers: client shows `OFF-XXXXXXXX`; server assigns real number on sync.
- All list endpoints: `page`, `limit`(≤100), `sort`, `q`. All date filters: `from`,`to` (ISO date, inclusive, Asia/Colombo).
- Phone normalization (backend `utils/phone.ts`, mirrored in frontend `lib/format/phone.ts`): strip spaces/`-`/`()`; mobile `^(?:\+94|0094|94|0)?(7\d{8})$`→`+94$1`; landline `^(?:\+94|0094|94|0)?([1-9]\d{8})$` (first digit≠7)→`+94$1`; else `INVALID_PHONE`. Display as `07X XXX XXXX`.
- Protected business settings: changes to the administrator-protected identity/contact fields and website require a timing-safe match to `SUPER_ADMIN_PASSCODE`; this does not change the seeded administrator's login credentials. The passcode is write-only and is never returned by settings APIs.

## 11. Background jobs (BullMQ queues)
| Queue/Job | Trigger | Action |
|---|---|---|
| `courier-booking` | DEL-03/09/13, sync | Book shipment (see 8.2) |
| `tracking-poll` | cron `COURIER_TRACKING_POLL_CRON` (*/15) | For shipments `CONFIRMED` & not final, API couriers w/ tracking capability → getTracking |
| `cod-sync` | cron daily 06:00 + COD-06 | connector.getCodSettlements → reconcile |
| `reservation-expiry` | every 10 min | Expire `stock_reservations` past `expires_at` |
| `lead-reminders` | every 5 min | Create notifications: callback due/overdue, hold review due, attempt-limit exceeded |
| `lead-autoclose` | daily 02:00 | Warn then close stale leads per settings |
| `shift-watch` | hourly | Notify shifts open > 16 h |
| `backup-db` | cron `BACKUP_CRON` (02:30) | pg_dump → gzip → S3 `backups/db/…`; prune per retention |
| `backup-files` | weekly | S3 → S3 copy to `backups/files/` (or bucket versioning) |
| `po-overdue` | daily 07:00 | Notify overdue POs & supplier payments due |
| `email` | event | Send reset emails |

## 12. Environment variables
### /backend/.env
| Name | Description |
|---|---|
| NODE_ENV | development/production |
| PORT | API port (4000) |
| TZ | `Asia/Colombo` |
| APP_URL | Public frontend URL (links in emails) |
| DATABASE_URL | Postgres connection string |
| REDIS_URL | Redis connection string |
| JWT_ACCESS_SECRET / JWT_REFRESH_SECRET | ≥48-char random |
| ACCESS_TOKEN_TTL / REFRESH_TOKEN_TTL | `15m` / `7d` |
| CSRF_SECRET | random 32+ chars |
| ENCRYPTION_KEY | base64 32 bytes (AES-256-GCM for courier creds, bank account no.) |
| COOKIE_SECURE | `true` in prod |
| S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_FORCE_PATH_STYLE | File storage (R2) |
| SIGNED_URL_TTL_SECONDS | default 300 |
| UPLOAD_MAX_BYTES | 4194304 |
| SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM | Email |
| THROTTLE_LIMIT, THROTTLE_TTL | defaults 100 / 60 |
| COURIER_TRACKING_POLL_CRON | default `*/15 * * * *` |
| BACKUP_CRON | default `30 2 * * *` |
| BACKUP_RETENTION_DAILY / BACKUP_RETENTION_MONTHLY | 30 / 12 |
| PG_DUMP_PATH | path to pg_dump binary |
| SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD, SEED_ADMIN_NAME | First admin (change on first login) |
| LOG_LEVEL | info |
| SENTRY_DSN | optional |
| WORKER | `true` for worker process |
### /frontend/.env.local
| Name | Description |
|---|---|
| BACKEND_INTERNAL_URL | Server-side only; backend base URL used by rewrites (e.g. http://localhost:4000) |
| NEXT_PUBLIC_APP_NAME | `Gagana Tharu` |
| NEXT_PUBLIC_DEFAULT_LOCALE | `en` |
| NEXT_PUBLIC_OFFLINE_MAX_HOURS | 72 |
| NEXT_PUBLIC_SYNC_INTERVAL_SECONDS | 30 |
| NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES | fallback 30 (server setting overrides via /auth/me) |
| NEXT_PUBLIC_SENTRY_DSN | optional |