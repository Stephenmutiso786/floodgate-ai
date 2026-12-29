# Database design

PostgreSQL is the production database. Alembic runs the initial metadata migration and enables PostGIS for monitored-location points with a geometry column and GIST index. SQLite is used only by isolated API tests.

## Core entities

| Table | Purpose and main relationships |
| --- | --- |
| `users` | Account identity, password hash, role, verification, active state, and email/SMS/WhatsApp warning opt-ins. |
| `refresh_sessions` | Rotating opaque sessions; stores token hashes, expiry, revoke time, client metadata. |
| `email_action_tokens` | Single-use, hashed email verification and password reset tokens. |
| `phone_verifications` | Short-lived phone ownership challenges, HMAC code hashes, attempts, expiry, and consumption state. |
| `monitored_locations` | Account-owned named coordinates, locality fields, active flag, point geometry, and coordinate indexes. |
| `weather_snapshots` | Provider response current conditions, attribution, product kind, valid time, retrieval time, metadata. |
| `weather_forecasts` | Unique location/provider/valid-time forecast rows with hourly variables and provider payload marker. |
| `river_discharge_forecasts` | Daily location/provider rows for modelled GloFAS discharge, including retrieval time and selected model grid coordinates. |
| `farms` | Account-owned agricultural points and basic crop/area metadata. |
| `observations` | Community reports with source, coordinates, reported values, and observed time. Risk fields remain null unless a future validated workflow writes them. |
| `flood_predictions` | Reserved model-output history, version, horizon, factors, status, and data timestamp. No operational model currently writes rows. |
| `alerts` | Draft and approved warnings with area, severity, source, approval identities, validity window, and dedupe key. |
| `in_app_notifications` | Per-user warning inbox and read timestamp, unique by alert/user. |
| `notification_deliveries` | Channel status, attempts, provider reference and last error, unique by alert/user/channel. |
| `audit_logs` | Actor, action, resource, structured detail and timestamp. |
| `provider_states` | Last successful/failed ingest metadata and sanitized failure state by provider. |
| `research_datasets` | Uploaded CSV bytes, SHA-256, uploader, size, status, and required provenance. |
| `model_versions` | Research candidate version, feature schema, metrics, dataset fingerprint, and serialized artifact bytes. |
| `model_training_jobs` | Dataset reference, requester, queue/run status, result, failure and timestamps. |
| `model_evaluations` | Candidate metric snapshots and review records. |

Roles are stored on the user record and enforced by FastAPI dependencies. This keeps the current fixed role set simple; a future multi-tenant or configurable permission system should normalize roles and permissions separately.

## Constraints and indexes

- User email, research dataset fingerprint, and model version are unique.
- One account cannot create a duplicate monitored location with the same name and coordinates.
- A forecast is unique for location/provider/valid time.
- A warning dedupe key prevents duplicate same-day drafts for the same area/severity/title.
- Each alert/user has at most one in-app notification and one delivery record per channel.
- Frequently queried owner, role, state, time, county and coordinate fields are indexed.
- PostGIS geometry is synchronized from latitude/longitude by a database trigger.

## Data retention and size

Uploaded CSVs are capped at 20 MiB by the API and stored as PostgreSQL binary values so workers can read them without a shared filesystem. Model artifacts are stored the same way. This simplifies the current deployment topology but uses database storage for binary research material; operators must monitor database size and configure backups before accepting large or sensitive datasets. No deletion/retention policy UI exists yet.

River stations, satellite scenes and historical flood events are not modeled as connected data flows yet. Provider secrets remain in service environment configuration, not the database. Delivery receipt webhooks are not connected.
