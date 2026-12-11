# Production Environment Checklist

## Backend

- Set `NODE_ENV=production`, `PORT=4000`, `TZ=Asia/Colombo`, and the public HTTPS `APP_URL`.
- Set `DATABASE_URL` and `REDIS_URL` for the production PostgreSQL 16 and Redis 7 services.
- Set unique 48-character-or-longer access and refresh secrets.
- Set a valid 32-byte base64 `ENCRYPTION_KEY`; back up this value outside the repository.
- Set `COOKIE_SECURE=true`, because production must use HTTPS.
- Configure S3/R2, SMTP, and optional Sentry variables.
- Set a strong one-time `SEED_ADMIN_PASSWORD`, change it immediately after first login, and remove or rotate it from deployment configuration after seeding.
- Run `pnpm prisma migrate deploy` before starting the API.
- Start the API with `node dist/main.js` and the worker with `WORKER=true node dist/worker.js`.
- Configure liveness `/api/v1/health` and readiness `/api/v1/health/ready` probes.

## Frontend

- Set `BACKEND_INTERNAL_URL` to the private or public backend origin.
- Set `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_DEFAULT_LOCALE`, offline window, sync interval, and idle timeout.
- Enable HTTPS and verify the CSP, frame, referrer, and permissions headers.
- Verify same-origin cookies are reachable through the Next.js `/api/v1/:path*` rewrite.

## Database and worker

- Use one API deployment and one worker deployment against the same database and Redis.
- Keep migrations in the API release step so a worker does not run migrations concurrently.
- Configure backup, courier tracking, COD, reservation, lead, shift, and PO recurring jobs on the worker.
