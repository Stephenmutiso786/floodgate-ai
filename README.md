# FLOOD GATE

FLOOD GATE is a national flood, agriculture and livestock intelligence platform built with React, FastAPI, PostgreSQL/PostGIS, Redis, and Celery. It stores user monitoring locations and farms, retrieves and persists weather model forecasts, records community observations, manages approval-gated public warnings, and provides provenance-gated flood research plus farmer crop, livestock and prediction workflows.

The workspace contains account, location, weather, farm, crop scan, livestock health record, farm prediction, observation, alert, notification, administration, API management, and research paths. A configured vision model can provide consented preliminary crop-photo screening; the output is not a diagnosis and still requires extension-officer review. Livestock screening and farm estimates stay behind their model-review gate. FLOOD GATE does not prescribe animal medicine or doses, or generate unsupported yield estimates. It is not ready to issue AI flood predictions: no sourced flood-event training dataset, river station feed, or independently validated model has been supplied.

## Run locally

Requirements: Docker with Compose, or Python 3.12+ and Node.js 20+.

```bash
cp .env.example .env
docker compose up --build
```

The local stack starts PostGIS, Redis, an Alembic migration service, the FastAPI API, a Celery worker and scheduler, and the Vite frontend.

- Web app: <http://localhost:5173>
- API: <http://localhost:8000>
- OpenAPI UI: <http://localhost:8000/docs>
- OpenAPI schema: <http://localhost:8000/openapi.json>

The compose database password and JWT fallback values are for local development only. Change them before exposing any service outside the local machine. For API-only development, install `backend/requirements.txt` and run `uvicorn app.main:app --reload --port 8000` from `backend/`. For frontend-only development, run `npm ci && npm run dev` from `frontend/`.

## First administrator

Register an account, verify its email if verification is enabled, then run this operator-only command from `backend/` against the configured database:

```bash
python -m app.cli bootstrap-super-admin --email admin@example.org
```

The command only works when no super administrator exists and the target account is active and verified. Subsequent role changes use the protected administration API.

## Implemented workflows

- Short-lived bearer access tokens with rotating, hashed, HTTP-only refresh sessions; account verification and password reset through configured SMTP.
- Private monitoring locations with manual coordinates, map selection, user-requested browser GPS, optional explicit-submit place search, and a 50-location account limit.
- Open-Meteo current/hourly weather forecasts, stored readings for representative points in all 47 Kenyan counties, and daily GloFAS modelled river discharge, with provenance, stale-data responses, and scheduled refresh jobs.
- Private farm records and account-scoped community observations. Community values remain unverified and receive no fabricated risk score.
- Consent-based preliminary crop photo screening when an image-capable provider is configured, conservative livestock symptom triage, private animal and care records, and farm prediction request/history pages. Crop screening is not a diagnosis; livestock and farm prediction model output requires review.
- Draft and administrator-approved warning lifecycle, in-app notifications, opt-in email/SMS/WhatsApp delivery for verified accounts, delivery records, retry handling, and audit entries.
- Research CSV registration with a SHA-256 fingerprint and required provenance, asynchronous Random Forest/Gradient Boosting candidate evaluation, stored artifacts, and administrative review records.
- Three role-routed responsive portals: public users/researchers, monitoring officers, and administrators/super administrators. Each has separate navigation and a tailored dashboard over the shared API; workspaces support light and dark themes, collapsible desktop navigation, and a mobile bottom module bar.
- Optional guest Explore mode for published public information. It requests browser location only when the visitor starts Explore; the browser can deny permission, and coordinates remain client-side unless a signed-in user saves a location.
- New accounts must complete a first-sign-in profile with an international-format phone number and front/back national-ID images. Identity submissions remain pending for an authorized admin review; document bytes and ID numbers are encrypted with `INTEGRATION_ENCRYPTION_KEY`. Profile pictures are kept in a separate private media table and served only to the signed-in account.
- Interactive maps, provider-backed forecast charts, user warning preferences, and backend role checks for administrative APIs.
- A Super Admin API Management Centre with the seeded provider catalogue, encrypted credentials, enablement and usage controls, safe health checks, API logs, and audit records. Active module adapters are identified separately from catalogue-only providers.

## Configure integrations

Set `DATABASE_URL`, `JWT_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, explicit `CORS_ORIGINS`, `FRONTEND_BASE_URL`, `COOKIE_SECURE=true`, and `REDIS_URL` for production. Email verification and password reset require `SMTP_HOST` and `SMTP_FROM`; provide SMTP credentials if the server requires them. Open-Meteo does not need a key for its public forecast endpoint, but set `OPEN_METEO_USER_AGENT` to identify the deployed application and an operator contact. In local development, the browser calls the same-origin `/api` path and Vite proxies it to the backend. In production, route `/api` through the web host to the API or set the frontend build variable `VITE_API_BASE_URL` to the public API origin; the API must list the actual browser origin in `CORS_ORIGINS`. Keep the web and API on the same site when possible so the secure HTTP-only refresh cookie can be renewed reliably. The deployment runbook is for Railway and lists the API, worker, scheduler, web, PostgreSQL and Redis service setup. Super Admins configure supported weather, SMS, WhatsApp and farmer-facing model adapters in API Management. See [Agriculture and API management](docs/AGRICULTURE_AND_API_MANAGEMENT.md) for contracts and current adapter limits.

The daily GloFAS series uses the Open-Meteo Flood API and is modelled discharge, not river stage or gauge data. The default endpoint is intended for non-commercial use; review the provider's current terms and set `FLOOD_API_KEY` for a commercial customer endpoint when needed.

Text location search is disabled by default. `GEOCODER_PROVIDER=nominatim` enables user-submitted searches only after the operator sets a descriptive `GEOCODER_USER_AGENT` with contact details. The adapter caches results and coordinates application-wide request throttling. Review the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) before enabling it; use a contracted or self-hosted provider if its public service limits do not fit the deployment.

## Scientific and operational limits

- Open-Meteo values are forecast model output. They are not observations from a local rain gauge or river station. GloFAS discharge is modeled from an approximate river grid cell, not measured river stage.
- No river stage/gauge, government station, historical flood-event, satellite-derived flood extent, or vegetation product is connected by default. Maps can show public NASA browse imagery for visual context; this is not a live video stream or local farm measurement.
- Model training requires at least 100 sourced, labeled rows, both classes, event/time/geography identifiers, and a provenance sidecar. A trained artifact remains a research candidate. No model approval path enables operational warning generation.
- Public warnings are manually drafted by authorized monitoring staff and approved by an administrator. Alerts are not automatically generated by the current prediction engine.
- Email delivery requires SMTP and opt-in. SMS and WhatsApp require provider credentials, phone verification by SMS, and channel opt-in. Provider acceptance is recorded as `accepted`; it does not prove inbox or handset delivery. No delivery-receipt webhook is configured. Live provider acceptance and delivery checks remain outstanding.
- WhatsApp alerts use the account phone number only after SMS phone verification and explicit WhatsApp opt-in. Identity document submission does not automatically mark a person verified; administrators must review and record the decision.
- PostgreSQL data is the shared storage for datasets and model artifacts. Size limits are applied to uploads; production operators still need database capacity planning and backups.
- This workspace has not been deployed, load-tested, penetration-tested, or accepted against a live upstream provider and real emergency workflow.

## Checks

```bash
cd backend
python -m compileall -q app tests alembic
python -m pytest -q
cd ../frontend
npm ci
npm run build
```

The tests use temporary SQLite and mocked provider responses. A one-off GloFAS read-only request succeeded for one coordinate; it does not establish regional coverage or reliability. Live weather/provider acceptance, SMTP/SMS/WhatsApp delivery, PostGIS deployment, and emergency warning performance remain unverified.

## Documentation

- [System architecture](docs/SYSTEM_ARCHITECTURE.md)
- [Database design](docs/DATABASE_DESIGN.md)
- [API documentation](docs/API_DOCUMENTATION.md)
- [AI model and evaluation workflow](docs/AI_MODEL_DOCUMENTATION.md)
- [Data sources and provenance](docs/DATA_SOURCES.md)
- [Security and privacy](docs/SECURITY.md)
- [Portal roles and current scope](docs/PORTALS.md)
- [Agriculture, livestock and API management](docs/AGRICULTURE_AND_API_MANAGEMENT.md)
- [Deployment runbook](docs/DEPLOYMENT.md)
- [Testing](docs/TESTING.md)
- [Contributing](docs/CONTRIBUTING.md)
- [Development progress and remaining work](DEVELOPMENT_PROGRESS.md)
