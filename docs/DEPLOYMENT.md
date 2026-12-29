# Deployment runbook

## Local Docker Compose

1. Copy `.env.example` to `.env` and replace development-only secrets if the app will be reachable by other machines.
2. Run `docker compose up --build` from the project root.
3. Confirm `/api/v1/health/live`, `/api/v1/health/ready`, frontend load, API docs, database migration completion, Redis health, worker logs and scheduler logs.
4. Register and verify an operator account, then run the first-super-admin CLI command inside a backend environment that uses the same `DATABASE_URL`.
5. Configure SMTP if verification, reset or email warnings are to be used.

## Railway deployment

Deploy the monorepo as separate Railway services. Railway supports a root directory per service; use empty services first, then set each service's root directory and variables before its first deploy.

Create these services in one Railway project/environment:

| Service | Source root | Build | Start |
| --- | --- | --- | --- |
| `flood-gate-api` | `/backend` | Dockerfile | The image runs `alembic upgrade head` and then Uvicorn. Set the Railway `PORT` variable as usual. |
| `flood-gate-worker` | `/backend` | Same backend Dockerfile | `celery -A app.celery_app:celery_app worker --loglevel=INFO --concurrency=2` |
| `flood-gate-scheduler` | `/backend` | Same backend Dockerfile | `celery -A app.celery_app:celery_app beat --loglevel=INFO` |
| `flood-gate-web` | `/frontend` | `frontend/Dockerfile` | Nginx serves the built SPA on port `8080`; set `PORT=8080`. |
| PostgreSQL | Railway database service | Managed database | Must allow the `postgis` extension used by the initial migration. Verify extension support before the first API deploy. |
| Redis | Railway Redis-compatible service | Managed or approved service | Provide its private connection URL to the API, worker and scheduler. |

The web image needs `VITE_API_BASE_URL` at build time. Set the public HTTPS API origin in the web service variables; the frontend Dockerfile declares it as a build argument. Set `CORS_ORIGINS` to the exact HTTPS web origin and `FRONTEND_BASE_URL` to that same public URL. Do not use a wildcard for credentialed browser requests.

Set these production values through Railway's service variables and shared/reference variables:

- API: `APP_ENV=production`, `DATABASE_URL`, a long random `JWT_SECRET`, a separate random `INTEGRATION_ENCRYPTION_KEY` (at least 32 characters), `CORS_ORIGINS`, `FRONTEND_BASE_URL`, `COOKIE_SECURE=true`, `COOKIE_SAMESITE=none`, `REDIS_URL`, and `CELERY_BROKER_URL`.
- Worker: the same `DATABASE_URL`, `INTEGRATION_ENCRYPTION_KEY`, `REDIS_URL` and `CELERY_BROKER_URL`. Add SMTP, SMS, WhatsApp and forecast settings needed by its tasks.
- Scheduler: `REDIS_URL` and `CELERY_BROKER_URL`.
- Email: `SMTP_HOST`, `SMTP_FROM`, and provider credentials/settings. Email verification is enabled in production and needs valid mail configuration.
- Forecast: `OPEN_METEO_USER_AGENT` should identify the deployed service and provide an operator contact. Configure `FLOOD_API_KEY` only if required by the selected provider plan.
- Geocoding: keep `GEOCODER_PROVIDER=none` unless an operator configures a provider and its contact User-Agent.

Use `/api/v1/health/ready` as the API healthcheck path. Set `CORS_ORIGINS`, `FRONTEND_BASE_URL`, and `VITE_API_BASE_URL` only after Railway assigns the public service domains. Keep the integration encryption key stable and shared with the worker; replacing it without re-encrypting stored credentials makes them unreadable. Set up PostgreSQL backups and retention in Railway before accepting user data.

Only the API service should run Alembic at startup. The worker and scheduler use the same backend image but override its start command, so they do not race migrations.

## Post-deploy acceptance checks

- Run Alembic status/migrations and verify the database is PostGIS-enabled.
- Check API readiness and browser CORS/cookie behavior on actual public domains.
- Verify email link domain, delivery, link expiry and password reset.
- Configure SMS and/or WhatsApp only after storing provider credentials as service secrets; test phone verification, approved WhatsApp template variables, user opt-in, provider acceptance, and delivery records. An `accepted` response is not a delivery receipt.
- Create two separate accounts and confirm location/farm/observation ownership denial.
- Refresh one location from Open-Meteo and verify recorded source, valid time and stale handling.
- Approve a sourced warning in a test area; check public visibility, in-app recipient scope, SMTP consent, and delivery records.
- Register a real sourced dataset, run a worker training job, review candidate metrics and ensure no operational prediction is returned.
- Test worker restart, job failure, Redis outage handling, Postgres backups and restore.

This repository has not been verified against a live Railway deployment. Local Docker/build checks do not prove service health, provider delivery, backup recovery, or flood prediction performance.
