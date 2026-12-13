# USER MANUAL — everything you (the human) must do outside the code
Tick each box. Never paste real secrets into chat, Git, or the `/docs` files.

## 0. Decisions to make first (SRS §33) — give answers to your AI agent before the related tasks
| # | Decision | Needed before | Recommended default |
|---|---|---|---|
| 1 | Order/invoice number formats | TASK-026 | `GT-ORD-000125`, `GT-INV-000125` |
| 2 | Customer invoice for courier orders? | TASK-065 | No (setting `invoicing.courier_invoice_enabled=false`) |
| 3 | Royal Express + other couriers' API availability | TASK-095 | Royal Express API, others manual until confirmed |
| 4 | Costing method | TASK-053 | Weighted average |
| 5 | Verification/dispatch permissions | TASK-025 | As seeded roles |
| 6 | Hosting | §7 below | Vercel + Railway + Cloudflare R2 |
| 7 | Backup frequency/retention | TASK-090 | Daily, keep 30 daily + 12 monthly |
| 8 | Multiple branches now? | – | No (reserved) |
| 9 | Report layouts/financial rules | TASK-083 | As in API_SPEC §14 |
| 10 | Printer models & label sizes | TASK-052 | See §9 |
| 11 | Interface languages | TASK-099 | English now; Sinhala/Tamil later |
| 12 | Tax/VAT | TASK-061 | Off |
| 13 | Data retention/privacy | – | Keep all, restrict access |
| 14 | Performance targets | TASK-161 | As in task |
| 15–26 (v1.1) | Couriers needed, label sizes, lead rules, variants attributes, scanners/printers, register rules, credit sales, PO/GRN formats, receipt format | Related modules | Ask your developer/AI to propose; confirm in writing |

## 1. Accounts to create & credentials to get
1. **GitHub** — https://github.com → create a **private** repository `gagana-tharu-bms` (no README).
2. **Cloudflare** (file storage R2) — https://dash.cloudflare.com → R2 → create bucket `gagana-tharu-files` (private) → *Manage R2 API Tokens* → create token with Object Read & Write → copy **Access Key ID**, **Secret Access Key**, and the S3 endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` → `S3_*` variables.
3. **Railway** (backend, Postgres, Redis) — https://railway.com → new project → add **PostgreSQL**, **Redis**, and a service for `/backend` (API) + a second service from the same repo for the worker (`WORKER=true`, start command `node dist/worker.js`). Copy `DATABASE_URL`, `REDIS_URL` from the plugin variables. Choose a region close to Sri Lanka (Singapore/Mumbai).
4. **Vercel** (frontend) — https://vercel.com → import the GitHub repo → Root Directory `frontend`.
5. **Email (SMTP) for password reset** — e.g. Brevo https://www.brevo.com → SMTP & API → generate SMTP key → `SMTP_HOST/PORT/USER/PASS`; verify a sender address for `SMTP_FROM`.
6. **Royal Express API access** — contact Royal Express (https://www.royalexpress.lk; merchant portal https://royalexpress.merchant.curfox.com) and ask for: official **merchant API documentation**, API credentials, sandbox/test environment, tracking webhook or polling method, COD settlement report/API, rate limits and charges. **Send the documents to your AI agent before TASK-095.** Until then the app uses the Mock courier. Do the same for Domex, Koombiyo, CityPak (if no API → they stay manual couriers).
7. **Optional:** Sentry (https://sentry.io) for error monitoring → `SENTRY_DSN`. A domain name (Cloudflare Registrar / .lk registrar) for production.

## 2. Install tools on your computer
- Node.js LTS (https://nodejs.org), then `corepack enable` and `npm i -g pnpm`.
- Git (https://git-scm.com), Docker Desktop (https://www.docker.com/products/docker-desktop) for local Postgres/Redis.
- VS Code or Google Antigravity.

## 3. Generate secrets (run in terminal; save outputs in a password manager)
```
openssl rand -base64 48   # run 3×: JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, CSRF_SECRET
openssl rand -base64 32   # ENCRYPTION_KEY (losing it = lose stored courier credentials; back it up!)
```
(Windows without openssl: use Git Bash, which includes it.)

## 4. Environment files
1. `cp /backend/.env.example /backend/.env` and fill: `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/gagana_tharu`, `REDIS_URL=redis://localhost:6379`, secrets from §3, `APP_URL=http://localhost:3000`, `S3_*` from §1.2, `SMTP_*` from §1.5, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SUPER_ADMIN_PASSCODE`, `TZ=Asia/Colombo`. Keep credentials and secrets only in ignored environment files or a password manager. The seed administrator identity is protected from client-side profile, password-reset, and staff-management changes; update it locally and reseed when rotating credentials. The business-settings passcode only authorizes protected business identity/contact edits; it does not change login credentials.
2. `cp /frontend/.env.example /frontend/.env.local` and set `BACKEND_INTERNAL_URL=http://localhost:4000`, `NEXT_PUBLIC_APP_NAME=Gagana Tharu`.
3. `.env*` files are in `.gitignore` — never commit them. Production values go in Railway/Vercel dashboards (§7).

## 5. Git & GitHub (first time)
```
cd <project-root>
git init
git add .
git commit -m "chore: initial project structure and docs"
git branch -M main
git remote add origin https://github.com/<your-user>/gagana-tharu-bms.git
git push -u origin main
```
Daily workflow (safe): `git status` → `git pull --rebase origin main` → `git add -A` → `git commit -m "feat(orders): short description"` → `git push`. Work on branches for big changes: `git checkout -b feature/pos-shifts` → push → open Pull Request on GitHub → merge. Never commit `.env`. If you pushed a secret by mistake: rotate it immediately (generate a new one), then clean history.

## 6. Run locally
```
# Terminal 1 – databases
cd backend && docker compose up -d
pnpm install && pnpm prisma migrate dev && pnpm prisma db seed
pnpm start:dev                 # API http://localhost:4000/api/docs
# Terminal 2 – background worker (courier jobs, backups, reminders)
cd backend && pnpm start:worker
# Terminal 3 – frontend
cd frontend && pnpm install && pnpm gen:api && pnpm dev   # http://localhost:3000
```
Log in with `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` → open Settings and review business info, delivery charges, couriers. For local demos, `SEED_ADMIN_EMAIL` may be a login username; the seed administrator's identity and credentials are managed locally rather than through the UI.

## 7. Give instructions to your AI coding agent (Antigravity)
Paste: *"Read all files in /docs. Execute /docs/TASKS.md strictly in order, one task at a time. After each task, update its status in TASKS.md, run tests/lint, and commit with a clear message. If something is ambiguous or blocked (e.g. Royal Express API docs), stop and ask me."* Review each phase before approving the next (run the app, click through the screens).

## 8. Deploy (production)
1. **Railway:** set all backend variables (ARCHITECTURE §12) with production values (`NODE_ENV=production`, `COOKIE_SECURE=true`, `APP_URL=https://<your-frontend-domain>`). Deploy API service (build `pnpm build`, start `pnpm prisma migrate deploy && node dist/main.js`) and worker service. Run seed once: `pnpm prisma db seed`.
2. **Vercel:** set `BACKEND_INTERNAL_URL=https://<railway-api-domain>`, other frontend vars; deploy; add your domain (DNS CNAME to Vercel).
3. Open `https://<api-domain>/api/v1/health` → must return ok. Log in on the frontend, change admin password, create staff accounts and roles.
4. Enable Railway **automatic backups** for Postgres in addition to the app's own backup job; verify backup files appear in R2.
5. Do a **restore test** (TASK-162) before real data entry; mark it in Settings → Backups.

## 9. Hardware & printing
- **Barcode scanner:** buy a USB/Bluetooth scanner in *keyboard (HID) mode*; test by scanning into any text box — it must type the code + Enter.
- **Product label printer:** thermal label printer (e.g. 50×25 mm roll) or use A4 sticker sheets (e.g. 3×8). Install the printer driver, set paper size, then print a test from `/products/labels` and adjust the template in Settings → Label templates.
- **Courier waybills:** official API-courier label PDFs are carrier-provided; print them in their supported sizes. The explicit 100×150 mm thermal option generates an internal Gagana Tharu label and is not an official carrier waybill. Manual courier labels use Settings → Label templates (A4/A5/A6/thermal).
- **Courier sticker ranges:** in Courier Settings, configure a sequential sticker range before assigning shipment stickers. Deactivating a range retains numbers already assigned; do not assume an internal sticker number is a carrier tracking number.
- **Receipt printer:** 80 mm thermal receipt printer; in browser print dialog choose the printer, margins "None".
- Use Chrome/Edge; allow pop-ups for the app domain (PDF tabs).

## 10. Go-live checklist
- [ ] Owner decisions (§0) recorded and approved in the SRS §35 form.
- [ ] Production env vars set; secrets stored in a password manager; `ENCRYPTION_KEY` backed up.
- [ ] Admin password changed; staff accounts + roles created; test with each role (Order Checker/Data Entry must not see finances).
- [ ] Opening data loaded via Settings → Imports (products, customers) and opening stock verified.
- [ ] Courier credentials entered (Settings → Couriers), **Test connection** green, status mapping reviewed.
- [ ] Printers/scanners tested; first shift opened with correct opening cash.
- [ ] Backup + restore test completed and marked.
- [ ] Staff trained using the guides in `/docs/guides/`; UAT sign-off.
- [ ] Monitoring: check Activity Logs, Sync center, and Notifications daily for the first two weeks.

## 11. Troubleshooting quick list
| Symptom | Fix |
|---|---|
| Frontend shows 502/network error | `BACKEND_INTERNAL_URL` wrong or API down → check `/api/v1/health` |
| Login loops | Cookies blocked: ensure frontend calls `/api/v1/...` (rewrite) and `COOKIE_SECURE` matches https |
| Courier booking stuck "Queued" | Worker not running → start worker service; check Redis URL |
| Uploads fail | Check R2 keys/bucket and 4 MB limit |
| Records stuck "Pending sync" | Open `/sync` → retry failed items; check internet; contact developer for conflicts |