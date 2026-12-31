# Development progress

## Imported project assessment

The supplied ZIP contained a React/Vite JavaScript frontend and a small FastAPI/SQLAlchemy backend. Existing farm and community-observation tables were useful. Authentication, role checks, migrations, user-owned monitoring locations, a real provider adapter, background workers, model evaluation, approval-gated alerts, and API tests were absent. The starter risk score was a heuristic and was removed from the operational flow.

## 29 December 2026 account and interface update

- [x] Added a required first-sign-in profile step for new accounts, with an international phone number, national ID number and front/back ID images.
- [x] Stored national ID values and ID images as Fernet ciphertext; image uploads are validated and re-encoded without EXIF metadata. Profile pictures use a separate private media table and owner-only endpoint.
- [x] Added administrator-only ID document review, verified/rejected decisions, rejection notes, and audit records for document access and decisions. Submission remains pending until an administrator reviews it.
- [x] Kept WhatsApp delivery tied to the submitted account phone only after SMS verification and explicit WhatsApp opt-in.
- [x] Added persistent light/dark theme controls, an enterprise design layer, retractable desktop navigation, and a mobile bottom module bar while retaining the module drawer.
- [x] Added guest location permission request when Explore starts, with a manual search/map fallback and no server-side persistence of guest coordinates.
- [x] Cropped and optimized the three user-supplied reference photographs for public field-context displays, with source credits and labels that they are illustrative rather than live station feeds.

## Implemented in the workspace

- [x] FastAPI settings, PostgreSQL/PostGIS Alembic foundation, health routes, OpenAPI documentation and Docker image.
- [x] Argon2id password hashes, short-lived JWT access, rotating/revocable hashed refresh sessions, email verification/reset paths, role checks, request rate limits and security headers.
- [x] Private monitored locations, user-requested GPS/manual/map coordinates, farm APIs, community observations with no risk score, audit logs and ownership checks.
- [x] Open-Meteo current/hourly weather forecasts and Open-Meteo Flood API/GloFAS daily modelled discharge, with retries, source/valid/retrieved metadata, database persistence, stale responses and Celery schedules.
- [x] Draft/admin-approved public alerts, per-user in-app notifications, verified-account email opt-in, expiring phone verification, SMS/WhatsApp opt-ins, Celery channel delivery jobs, delivery records and dedupe constraints.
- [x] Research CSV upload with size/provenance/hash checks, PostgreSQL storage, admin training queue, chronological/event/geography evaluation, candidate artifact storage, metrics and review records that cannot enable warnings.
- [x] Responsive React frontend for registration, sign-in, reset/verification links, monitoring, weather chart/table, farms, community reports, alert inbox/preferences including phone verification, research datasets and role-protected administration.
- [x] Screenshot-guided map-first monitoring command center with account-backed location markers, current provider conditions, approved warnings, hourly rainfall forecast and modelled discharge panels. Missing risk layers are labeled unavailable instead of showing inferred or sample risk values.
- [x] Role-routed Public, Operations and System Administration portal experiences with separate navigation, responsive mobile drawer, dark navigation and light data workspace. Operations and administration screens use API-backed counts and provider/model states; community reports show their human review state while remaining distinct from gauge data.
- [x] Farmer crop photo scan, livestock animal/health/care records and farm prediction pages with private owner-scoped endpoints, image validation, usage caps, model consent and conservative clinical safety language.
- [x] Super Admin API Management Centre with automatically seeded providers, encrypted credentials, enablement and monthly limits, read-only health tests, usage, logs and audited configuration changes. Open-Meteo, its Flood API, Mobile Sasa SMS, WhatsApp Cloud and configurable farmer-facing model endpoints have backend adapters; other catalogue entries remain clearly marked as pending adapter work.
- [x] Mobile Sasa SMS adapter for phone verification, identity-review updates, opted-in alert delivery and Super Admin custom/fixed batch messages to active accounts with verified phone numbers. API token and sender ID are configured in API Management; provider acceptance is recorded separately from handset delivery.
- [x] Public social Home with unique usernames, watermarked/compressed photo and video posts, stories, follows, likes, comments, blocking, private accounts, direct messages, community rules, content reports, account restrictions, appeals and deactivation. Live streaming is not included.
- [x] Human review queue for community flood observations with evidence notes, reviewer identity/time, status filters and audit entries. Review does not turn reports into gauge observations, risk scores or warning triggers.
- [x] Admin-managed county assignment for monitoring officers. The API scopes their report feed and draft-warning access to assigned counties; user role changes remove stale assignments.
- [x] Docker Compose and Railway multi-service deployment runbook; setup, data, database, API, security, deployment and testing documentation.

## Validation completed locally

- [x] December 31, 2026: 41 backend tests passed when excluding `tests/test_ml.py` (scikit-learn is unavailable in this environment); Python compilation passed.
- [x] December 31, 2026: fresh SQLite Alembic upgrade, downgrade to `0013_social_home_and_messaging` and re-upgrade through `0015_county_scoped_operations` completed.
- [x] December 31, 2026: focused community-review and county-scope API tests passed (5 tests), including cross-county and location mismatch rejection; Python compilation passed.
- [x] December 31, 2026: Vite production build completed with the community report review and county assignment UI.

- [x] Frontend production build completed with Vite after the river-discharge UI was added.
- [x] Frontend production build completed with Vite after the screenshot-guided command-center update.
- [x] Backend compilation and test suite: 25 tests passed, including mocked weather/GloFAS persistence, notification-provider request contracts, phone verification/attempt limits, opt-in and alert job queuing.
- [ ] The agriculture and API Management Centre changes in this update have not had the full backend test suite or browser acceptance run.
- [x] Alembic upgrade and downgrade through the GloFAS migration completed against a fresh SQLite database; PostGIS was not available for this check.
- [ ] Railway service configuration and live deployment have not been verified. Docker Compose remains the local development configuration.
- [x] One live read-only provider-adapter request returned a 44-day series for `-1.5, 40.0`; the model grid was near `-1.475, 40.025` and returned 0.00 m³/s throughout the sample. This is a single model-cell response, not evidence that a nearby river has no flow or that coverage is broadly accurate.
- [ ] Browser acceptance, real PostGIS, Redis/Celery/SMTP, live provider verification, deployment, backup/restore and emergency-performance testing remain outstanding.
- [x] Account identity/profile, core API, guest access, GloFAS and notification tests: 30 passed after adding the account verification flow.
- [x] Fresh SQLite Alembic upgrade completed through `0007_account_profile_identity`.
- [x] Frontend production build completed after adding profile setup, responsive shell, field imagery and theme support.
- [ ] Full pytest collection remains blocked in this environment because `scikit-learn` is not installed; `tests/test_ml.py` cannot import `sklearn`.

## Outstanding product and integration work

- No sourced, geographically representative flood-event dataset or independently validated operational model exists. The prediction API deliberately says no validated model is deployed.
- There is no checkout, order or payment-confirmation flow in this application, so no purchase-confirmation SMS event exists to connect. Mobile Sasa admin messages and identity/alert SMS are implemented independently.
- Weather and GloFAS modelled discharge are connected. Local rain/river gauges, water-stage observations, historical weather/event feeds and satellite products are not connected. GloFAS river selection and local representativeness need field/provider review.
- Text location search is optional and disabled until an operator deliberately enables/configures it. Public Nominatim use must follow its current application-wide policy.
- Public risk-map layers and public warning geometry are not implemented because there is no non-private spatial warning dataset.
- SMS and WhatsApp adapters read credentials from the Super Admin API centre. Mobile Sasa credentials and sender registration, live provider acceptance, webhook-based handset delivery receipts, approved WhatsApp template setup and escalation rules still require production configuration and acceptance checks.
- Crop disease, livestock and farm prediction model services require administrator-supplied endpoints and independent local evaluation. No such model, Kenyan disease dataset, verified veterinary knowledge base, expert network or specialist portal is shipped.
- There is no user-facing privacy export/retention policy workflow, managed backup/restore status, MFA, external monitoring, CSP policy, load test, penetration test or live Railway deployment.
- The API currently calls synchronous SQLAlchemy from async handlers, and scheduled weather refresh is sequential. Address these before high-volume use.

## Known constraints

- SMTP, Redis, PostGIS, Celery workers, the public frontend URL, the independent integration encryption key, and SMS/WhatsApp credentials still require deployment setup and live checks. SMTP/provider acceptance is not mailbox/handset delivery confirmation. The one GloFAS call does not establish broad coverage or accuracy.
- User reports are unverified and should not be treated as station measurements.
- A locally trained candidate and its metrics do not establish predictive skill or authorize emergency warnings.
- Production emergency use requires authoritative data, independent scientific validation, legal/privacy review, operator training and end-to-end alert acceptance.
