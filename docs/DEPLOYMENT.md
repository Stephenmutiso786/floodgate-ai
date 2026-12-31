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
| `flood-gate-api` (private domain `floodgate-ai.railway.internal`) | `/backend` | Dockerfile | The image runs `alembic upgrade head` and then Uvicorn. It defaults to `PORT=8080`; if enabling an API public domain, target port `8080`. |
| `flood-gate-worker` | `/backend` | Same backend Dockerfile | `celery -A app.celery_app:celery_app worker --loglevel=INFO --concurrency=2` |
| `flood-gate-scheduler` | `/backend` | Same backend Dockerfile | `celery -A app.celery_app:celery_app beat --loglevel=INFO` |
| `flood-gate-web` | `/frontend` | `frontend/Dockerfile` | Nginx serves the built SPA on port `8080`; set `PORT=8080`. |
| PostgreSQL | Railway database service | Managed database | Must allow the `postgis` extension used by the initial migration. Verify extension support before the first API deploy. |
| Redis | Railway Redis-compatible service | Managed or approved service | Provide its private connection URL to the API, worker and scheduler. |

The web image proxies same-origin `/api/` requests to the API service. Keep both services in the same Railway project and environment. The Nginx template uses the DNS resolver supplied in the container's `/etc/resolv.conf` and defaults to `floodgate-ai.railway.internal:8080`. If the API service has a different private domain or listening port, set the web service's runtime variable `API_PROXY_UPSTREAM` to `${{flood-gate-api.RAILWAY_PRIVATE_DOMAIN}}:8080`, adjusted to the actual service reference and listening port. An empty or hostless `API_PROXY_UPSTREAM` falls back to the default target rather than producing an invalid upstream. Production browser requests use this same-origin proxy; do not set a public `VITE_API_BASE_URL` for the web build. Set `CORS_ORIGINS` to the exact HTTPS web origin and `FRONTEND_BASE_URL` to that same public URL. Do not use a wildcard for credentialed browser requests.

### Keep saved API keys across deployments

API credentials are rows in PostgreSQL, encrypted with `INTEGRATION_ENCRYPTION_KEY`. The API container filesystem is disposable and must never be the production database. The backend image now defaults to `APP_ENV=production` and validates production settings before running migrations, so a missing `DATABASE_URL` or a SQLite URL stops startup instead of silently creating a fresh in-container database.

For every deployment, keep all of these values stable:

- Keep the same PostgreSQL service and its attached persistent volume. Do not replace the database service or detach/swap its volume when deploying the API.
- Set the API `DATABASE_URL` to a Railway reference to that PostgreSQL service's connection URL. Use Railway's reference-variable picker so the service name and variable are correct. Point the worker to the same database.
- Store one `INTEGRATION_ENCRYPTION_KEY` as a Railway shared variable and reference that exact value from the API and worker. Never generate a new key as part of a release or set a different key on a replacement API service.
- Keep regular database backups and a protected backup of `INTEGRATION_ENCRYPTION_KEY` together. A database backup without its encryption key cannot restore saved API credentials or identity records.

The API checks an existing encrypted record at startup. If the configured key changed, it refuses to serve traffic and tells the operator to restore the original key; it does not erase those rows. If the API starts but API Management is empty after a deployment, verify that the API still references the original PostgreSQL service and its volume. Reconnect to the old database or restore its backup. If records exist but fail decryption, restore the original encryption key. Re-entering credentials is only necessary if both the original ciphertext and its matching encryption key are unavailable.

Set these production values through Railway's service variables and shared/reference variables. Railway variables are scoped to services unless shared or referenced, so explicitly use the same database and encryption-key references for the API and worker:

- API: `APP_ENV=production`, `DATABASE_URL`, a long random `JWT_SECRET`, a separate random `INTEGRATION_ENCRYPTION_KEY` (at least 32 characters), `CORS_ORIGINS`, `FRONTEND_BASE_URL`, `COOKIE_SECURE=true`, `COOKIE_SAMESITE=none`, `REDIS_URL`, and `CELERY_BROKER_URL`.
- Worker: the same `DATABASE_URL`, `INTEGRATION_ENCRYPTION_KEY`, `REDIS_URL` and `CELERY_BROKER_URL`. Add SMTP, SMS, WhatsApp and forecast settings needed by its tasks.
- Scheduler: `REDIS_URL` and `CELERY_BROKER_URL`.
- Email: `SMTP_HOST`, `SMTP_FROM`, and provider credentials/settings. Email verification is enabled in production and needs valid mail configuration.
- Forecast: `OPEN_METEO_USER_AGENT` should identify the deployed service and provide an operator contact. Configure `FLOOD_API_KEY` only if required by the selected provider plan.
- Geocoding: keep `GEOCODER_PROVIDER=none` unless an operator configures a provider and its contact User-Agent.

Use `/api/v1/health/ready` as the API healthcheck path. Set `CORS_ORIGINS` and `FRONTEND_BASE_URL` after Railway assigns the public service domains. The web service serves an installable PWA and caches its frontend shell and static assets; authenticated API responses and uploaded post media are never placed in the service-worker cache. Keep the integration encryption key stable and shared with the worker; replacing it without re-encrypting stored credentials makes them unreadable. Set up PostgreSQL backups and retention in Railway before accepting user data.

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
