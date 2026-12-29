# Deployment runbook

## Local Docker Compose

1. Copy `.env.example` to `.env` and replace development-only secrets if the app will be reachable by other machines.
2. Run `docker compose up --build` from the project root.
3. Confirm `/api/v1/health/live`, `/api/v1/health/ready`, frontend load, API docs, database migration completion, Redis health, worker logs and scheduler logs.
4. Register and verify an operator account, then run the first-super-admin CLI command inside a backend environment that uses the same `DATABASE_URL`.
5. Configure SMTP if verification, reset or email warnings are to be used.

## Render Blueprint

`render.yaml` declares a Docker API, Celery worker, Celery Beat worker, Vite static site, internal Key Value, and PostgreSQL. The Dockerfile and commands are relative to each service's `rootDir`. The API image runs `alembic upgrade head` before Uvicorn on service start.

When creating the Blueprint, provide:

- `CORS_ORIGINS`: exact HTTPS static-site origin, no wildcard.
- `FRONTEND_BASE_URL`: exact public frontend URL used in email links.
- `VITE_API_BASE_URL`: public API origin.
- `SMTP_HOST`, `SMTP_USERNAME` when needed, `SMTP_PASSWORD`, `SMTP_FROM`; email verification is enabled and fails startup if required SMTP host/from are missing.
- `OPEN_METEO_USER_AGENT`: deployed product name plus an operator contact.
- Optional `GEOCODER_USER_AGENT` if the operator separately changes `GEOCODER_PROVIDER` from `none` to `nominatim`.

The Blueprint sets access-limited Redis and generated JWT secret values. Worker references supply SMTP and forecast User-Agent configuration required for jobs. Confirm the database plan/region and retention/backup options in the Render dashboard before accepting user data.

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

This workspace has not been deployed to Render. A Blueprint declaration is not evidence of live service health, delivery, backup recovery, or flood prediction performance.
