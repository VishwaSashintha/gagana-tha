# Gagana Tharu Backend

NestJS 11 API and BullMQ worker for the Gagana Tharu Business Management System.

## Commands

- `pnpm install`
- `pnpm prisma generate`
- `pnpm prisma migrate dev`
- `pnpm prisma db seed`
- `pnpm start:dev`
- `pnpm start:worker`
- `pnpm build`
- `pnpm test`
- `pnpm test:e2e`
- `pnpm openapi:export`

The API listens on port 4000 by default and exposes Swagger at `/api/docs`, OpenAPI JSON at `/api/docs-json`, liveness at `/api/v1/health`, and readiness at `/api/v1/health/ready`.

Use `backend/.env.example` for the required environment variables. Never commit real secrets.

The seed System Administrator is created with Argon2id hashing. Its identity and credentials are protected from client-facing profile, password-reset, and staff-management changes; rotate them through local environment configuration and reseeding.
