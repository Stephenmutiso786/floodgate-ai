# System architecture

## Services

```text
React/Vite static app ── HTTPS/JSON ── FastAPI API ── PostgreSQL + PostGIS
                                             │
                                             ├── Redis rate limits/cache/Celery broker
                                             ├── Open-Meteo forecast provider
                                             └── SMTP account and opted-in alert email

Celery worker ── PostgreSQL dataset/artifact storage ── research training
Celery Beat ── scheduled monitored-location weather refresh
```

The browser keeps the short-lived access token in React state and uses an HTTP-only refresh cookie. The API owns authentication, role checks, validation, provider calls, persistence, warning approval, and audit records. The worker retrieves the same PostgreSQL records as the API, so registered CSV data and research artifacts do not depend on a shared container filesystem.

## Main request flows

1. **Account:** register or sign in; the API returns a bearer access token and rotates an opaque refresh session stored as a hash. When verification is enabled, email links go through SMTP.
2. **Monitoring:** a user submits a place search, selects a map point, uses GPS after a button press, or enters coordinates. A saved location is owned by that account. Weather refresh calls Open-Meteo and stores a snapshot and hourly rows with retrieval and validity timestamps.
3. **Community report:** the API stores user-submitted rainfall/river observations with a source label and no model risk score. Administrators can record a reviewed/rejected decision with evidence notes; the reviewed report stays distinct from instrument data and forecast output. Monitoring officers see only assigned-county reports and can draft warnings only within their assigned area.
4. **Warning:** a monitoring officer or administrator saves a draft. An administrator approves it; the API publishes it, creates recipient in-app notifications and delivery records, and queues email for verified users who opted in. Notifications are not derived from an unvalidated model.
5. **Research:** a researcher uploads a CSV and provenance metadata. An administrator queues a Celery job. The worker evaluates labeled data and stores an artifact and metrics as a research candidate. A super administrator can record external-review or rejection decisions. Neither decision activates predictions.

## Data trust labels

- `forecast_model`: upstream numerical weather prediction, not a local gauge.
- `community_report`: user-submitted data, not independently verified.
- `research_candidate`: model output and metrics for review, never an operational prediction.
- `active` alert: a manually authored warning approved by an administrator.

## Runtime and scaling notes

The database engine currently uses synchronous SQLAlchemy sessions from asynchronous FastAPI route functions. This is functionally covered by local API tests, but it can block the event loop under concurrent I/O. Before high-volume public operation, migrate these routes to `AsyncSession` or consistently use FastAPI's thread pool, then run concurrency and load tests. The scheduled weather refresh currently processes monitored locations sequentially in one Celery task. Split it into bounded batches or per-location jobs and respect provider quotas before scaling to a large subscriber base.

Redis is required in production for shared rate limits and job delivery. If shared request protection cannot reach Redis, protected rate-limited operations fail closed. No object store, river observation feed, satellite ingestion service, model-serving service, or mobile notification provider is configured.
