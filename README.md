# Gagana Tharu Business Management System

An authenticated business operations system for courier orders and leads, customer risk, POS sales and shifts, delivery tracking, returns, products, inventory, purchasing, expenses, payments, and reporting.

## Architecture

- `backend/`: NestJS 11, TypeScript, Prisma, PostgreSQL 16, Redis 7, and BullMQ. The API listens on port 4000; `src/worker.ts` runs background jobs.
- `frontend/`: Next.js 15 App Router, TypeScript, Tailwind CSS 4, shadcn/ui, React Query, Serwist, and Dexie.js for offline queueing.
- Authentication uses Argon2id password hashes, short-lived JWT access tokens, rotating refresh sessions in httpOnly cookies, CSRF double-submit protection, and backend-enforced role permissions.
- Money and stock calculations are authoritative on the backend. Courier operations use pluggable connectors; Mock is for local testing.

## Requirements

- Node.js 24 LTS and pnpm 12
- Docker Desktop with the Linux container engine
- A modern Chromium-based browser for browser tests

Confirm Docker is running with `docker info`, not only `docker --version`.

## Local setup

1. Copy `backend/.env.example` to `backend/.env` and `frontend/.env.example` to `frontend/.env.local`.
2. Set every required backend secret and administrator value before starting. Generate secrets with a trusted local tool or password manager; do not use example placeholders:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64'))"
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64'))"
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64'))"
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

   Use the first three values for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `CSRF_SECRET`; use the 32-byte value for `ENCRYPTION_KEY`. Set `SUPER_ADMIN_PASSCODE` to a separate, strong value. Keep all values in ignored environment files or a secret manager, never in source control or chat.
3. Configure `SEED_SUPER_ADMIN_EMAIL`, `SEED_SUPER_ADMIN_PASSWORD`, and `SEED_SUPER_ADMIN_NAME`, plus `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, and `SEED_ADMIN_NAME`. Seed refuses to run when either account's email or password is missing. Passwords are hashed with Argon2id.
4. Configure `frontend/.env.local` with `BACKEND_INTERNAL_URL=http://localhost:4000`.
5. From `backend/`, start PostgreSQL and Redis and install dependencies:

   ```powershell
   docker compose up -d
   pnpm install
   pnpm prisma migrate deploy
   pnpm prisma db seed
   ```

6. Run the backend API, worker, and frontend in separate terminals:

   ```powershell
   # backend/
   pnpm start:dev
   ```

   ```powershell
   # backend/
   pnpm start:worker
   ```

   ```powershell
   # frontend/
   pnpm install
   pnpm dev
   ```

Open `http://localhost:3000`. Sign in with the administrator values configured in `backend/.env`. The application opens at `/login`; public self-registration is not provided. Protected routes and APIs remain authenticated, including during tests.

## Docker Compose setup

From `backend/`, configure `backend/.env` as described above, then start PostgreSQL, Redis, the API, and the background worker:

```powershell
docker compose up -d --build
docker compose ps
```

The API is available at `http://localhost:4000`; PostgreSQL and Redis are available on their local development ports. The API container applies pending migrations at startup. Prisma 7 does not automatically seed after `migrate reset`, so seed explicitly when needed:

```powershell
docker compose exec api pnpm prisma:seed
```

Run the frontend separately from `frontend/` with `pnpm dev`. Stop the containers with `docker compose down`; do not add `-v` unless you intentionally want to delete the local database and Redis volumes.

## Environment variables

Backend variables are documented in `backend/.env.example`. The important groups are:

- Database/queue: `DATABASE_URL`, `REDIS_URL`
- Authentication and encryption: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CSRF_SECRET`, `ENCRYPTION_KEY`, `COOKIE_SECURE`, `SUPER_ADMIN_PASSCODE`
- Seed accounts: `SEED_SUPER_ADMIN_EMAIL`, `SEED_SUPER_ADMIN_PASSWORD`, `SEED_SUPER_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`
- Public app: `APP_URL`
- Private file storage: `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`
- Jobs and operations: `THROTTLE_LIMIT`, `THROTTLE_TTL`, `BACKUP_CRON`, retention values, `PG_DUMP_PATH`, `LOG_LEVEL`, optional `SENTRY_DSN`

Frontend variables are in `frontend/.env.example`. Only `NEXT_PUBLIC_*` values are sent to the browser. Never place secrets in a `NEXT_PUBLIC_*` variable.

The complete variable-name inventory (values intentionally omitted) is:

- Backend: `NODE_ENV`, `PORT`, `TZ`, `APP_URL`, `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`, `CSRF_SECRET`, `SUPER_ADMIN_PASSCODE`, `ENCRYPTION_KEY`, `COOKIE_SECURE`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, `SIGNED_URL_TTL_SECONDS`, `UPLOAD_MAX_BYTES`, `THROTTLE_LIMIT`, `THROTTLE_TTL`, `COURIER_TRACKING_POLL_CRON`, `COD_SYNC_CRON`, `RESERVATION_EXPIRY_CRON`, `LEAD_REMINDERS_CRON`, `LEAD_AUTOCLOSE_CRON`, `SHIFT_WATCH_CRON`, `BACKUP_CRON`, `BACKUP_FILES_CRON`, `BACKUP_RETENTION_DAILY`, `BACKUP_RETENTION_MONTHLY`, `PO_OVERDUE_CRON`, `PG_DUMP_PATH`, `SEED_SUPER_ADMIN_EMAIL`, `SEED_SUPER_ADMIN_PASSWORD`, `SEED_SUPER_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`, `LOG_LEVEL`, `SENTRY_DSN`, `WORKER`, `MOCK_COURIER_FAIL_MODE`, `MOCK_COURIER_FAIL_ATTEMPTS`.
- Frontend: `BACKEND_INTERNAL_URL`, `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_DEFAULT_LOCALE`, `NEXT_PUBLIC_OFFLINE_MAX_HOURS`, `NEXT_PUBLIC_SYNC_INTERVAL_SECONDS`, `NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES`, `NEXT_PUBLIC_SENTRY_DSN`, `CI`, `PLAYWRIGHT_BASE_URL`, `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`.

The standard rate limit is 100 requests per 60 seconds. For a local automated browser run only, it may be raised in ignored `backend/.env` (for example `THROTTLE_LIMIT=1000`) and the API container restarted. Keep a deliberate, production-appropriate limit in production; do not disable throttling or bypass authentication/CSRF.

## Login, roles, and administrator protection

| Role | Intended access |
|---|---|
| Administrator | Full system access, including staff, security, and settings; protect the seeded administrator account. |
| Manager | Operational supervision; financial reports and administrator security are not granted by default. |
| Order Checker | Reviews customer risk and verifies submitted orders. |
| Data Entry | Creates customers, leads, orders, and store sales, with limited operational access. |
| Product Manager | Manages the product catalog, pricing, inventory, and purchasing. |
| Order Manager | Manages customer orders, courier bookings, deliveries, and returns. |
| POS User | Operates store sales and register shifts. |

The seed creates all seven system roles listed above. Administrators can create additional roles from Staff Management. Permissions are enforced by the API, not only hidden in the interface.

The seeded administrator identity is protected from ordinary profile/staff changes. `SUPER_ADMIN_PASSCODE` is required for designated protected business-profile changes; it is not a login password and is never returned by settings APIs. Updating seed credentials requires updating the local secret configuration and reseeding deliberately.

## Testing and builds

```powershell
# backend/
pnpm build
pnpm test -- --runInBand
pnpm test:e2e
```

```powershell
# frontend/
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```

Authenticated Playwright runs require `E2E_ADMIN_EMAIL` and `E2E_ADMIN_PASSWORD`, or the corresponding `SEED_ADMIN_*` values in the local backend environment. Screenshots, Playwright reports, and local auth state are ignored by `.gitignore`.
`PLAYWRIGHT_BASE_URL` optionally selects the frontend URL for browser tests; `E2E_DEMO_RUN_ID` optionally sets a stable identifier for generated test records.

## Royal Express integration

> **Deferred:** Royal Express API integration is intentionally excluded from the current development phase. Do not configure API credentials or enable API integration now. Preserve the existing courier architecture and use Mock/manual courier flows until a future phase implements and verifies the official API contract.

### Publicly verified information

Royal Express publicly advertises e-commerce cash-on-delivery, domestic courier, courier-on-call, next-day delivery, nationwide coverage, and shipment tracking. Its public site lists:

- Website: <https://www.royalexpress.lk>
- Merchant portal: <https://royalexpress.merchant.curfox.com>
- Contact: `info@royalexpress.lk`, `+94 11 2 417 417`
- Office: No. 69, Subadrarama Road, Kattiya Junction, Nugegoda

The public pages reviewed do not publish a developer API specification, API base URL, authentication scheme, request/response field definitions, webhook signature rules, COD settlement API, or sandbox instructions. Do not infer or fabricate these details from the merchant portal.

### Manual onboarding and safe enablement

1. Contact Royal Express using the official contact information above and request the current merchant API documentation, sandbox/test account, credentials, base URL(s), authentication and token rotation procedure, rate limits, booking/cancellation contract, waybill and label retrieval, tracking polling/webhook contract and signature verification, COD settlement/export contract, and support contact.
2. Ask Royal Express to confirm exact request/response examples, required fields, optional fields, status values, error codes, idempotency behavior, retry rules, and any IP allow-listing or callback URL requirements. Obtain written confirmation for production enablement.
3. Keep credentials in the password manager until the connector has been implemented and tested against the official sandbox. Do not paste credentials into source code, README, test fixtures, logs, or chat.
4. The application stores courier credentials encrypted (AES-256-GCM using `ENCRYPTION_KEY`) and exposes them as write-only through Settings > Couriers. Add credentials there only after the verified connector is available; run Test Connection and contract tests before activation.
5. Until that work is complete, use Mock for local flows or configure a courier as Manual and record tracking references/statuses using the manual workflow.

### Exact manual configuration after the official contract exists

1. In the password manager, keep the official Royal Express API credential values and webhook secret separate. Do not paste them into source, logs, chat, or this README.
2. In Settings > Couriers, edit the existing Royal Express courier or create it only after the verified connector is registered. Set Integration type to `API` and Connector to the internal key `royal_express`; save the general settings.
3. Open Credentials. For each credential required by the official contract, enter the exact credential name and secret value, then Add. The UI stores the credential object encrypted with `ENCRYPTION_KEY`; existing values cannot be viewed.
4. Enter the official webhook secret in the Webhook secret field and save credentials. Saving replaces the complete credential set, so re-enter every required credential.
5. Run Test Connection. Do not activate the courier until the official contract test succeeds and the connection result is recorded.
6. Activate the courier only after the test succeeds. Configure the official callback URL and signature verification only from Royal Express's supplied contract; do not infer endpoint paths or field names.
7. Verify booking, label retrieval, tracking, webhook, and COD settlement in the sandbox before production. Until then keep the courier inactive and use Manual courier flows.

The internal connector contract currently expects a shipment request containing merchant reference, recipient name and phone(s), address, city/district, parcel description/count, COD amount, instructions, and sender details. It returns courier shipment ID, waybill, optional label URL, charge, and raw response. Other internal methods cover reference lookup, label PDF retrieval, tracking events, webhook parsing, COD settlements, cities, and cancellation. These are **our adapter requirements, not Royal Express API field names or endpoints**. Implement/enable only after mapping the official specification.

## Client handoff checklist

- Replace all local values with unique production secrets. Use a password manager or secret manager. Generate `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CSRF_SECRET`, and `ENCRYPTION_KEY` once with the Node crypto commands above. Back up `ENCRYPTION_KEY` securely and never change it after data exists because changing it makes encrypted courier/bank data unreadable.
- Provision managed or private PostgreSQL and Redis with strong passwords and no public database/Redis ports. Use `rediss://` for Redis TLS. Provision private S3-compatible/R2 storage, SMTP, a production domain, and separate API and worker processes. Set `APP_URL` to the public frontend origin and `COOKIE_SECURE=true`.
- Keep the production `THROTTLE_LIMIT` at the deliberate default of 100 requests per 60 seconds unless the business has documented a higher limit. Keep `SUPER_ADMIN_PASSCODE` separate from login passwords and store it in a secret manager.
- Create and verify production administrator credentials, then create staff accounts and review Manager, Order Checker, Data Entry, and POS permissions. Test API authorization for each role.
- Obtain official courier API documents and sandbox access; complete the Royal Express connector and sandbox verification before enabling it. Until then use Mock/manual courier processes.
- Configure and verify backup retention, download a backup, and perform a restore test before entering business data. Store backup encryption/access credentials separately from the application.
- Configure business profile, delivery charges, payment methods, numbering, registers, printer templates, inventory opening balances, and any required import data.
- Verify printer/scanner hardware, COD reconciliation, payment verification, return inspection, report exports, offline queue conflict handling, and staff training with the business owner.
- Review logs/monitoring, privacy/retention, accessibility, load/performance, and disaster-recovery readiness before go-live.

## Fresh local database

`pnpm exec prisma migrate reset --force` is destructive: it drops local data and reapplies migrations. Prisma 7 does not automatically run the seed after reset; run `pnpm prisma:seed` explicitly afterward to restore baseline roles, permissions, settings, and the configured administrator. Use these commands only after confirming `DATABASE_URL` points to the intended local development database. The seed does not create customer/order/sales demo records. Never run reset against a production or shared database.
