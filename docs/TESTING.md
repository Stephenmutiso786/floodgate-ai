# Testing

## Backend

From `backend/`:

```bash
python -m compileall -q app tests alembic
python -m pytest -q
```

The test fixture uses a temporary SQLite database and ASGI transport. API tests cover account/session rotation and replay, authorization, owner isolation, farm persistence, warning approval/in-app notification creation, email opt-in gating, phone verification and attempt limits, mocked SMS opt-in and queued delivery, disabled-geocoder behavior, mocked weather and GloFAS persistence, research dataset access, and queued training. Provider-contract tests cover the disabled Olympus SMS-send path, Meta WhatsApp and GloFAS response/request handling. ML tests cover metric calculations and provenance/input rejection. A one-off live GloFAS read-only request succeeded for one coordinate; broad provider, coverage and delivery acceptance are still outstanding.

The local test fixture replaces FastAPI's threadpool bridge with Python's native asyncio executor to work around this restricted runtime. Production uses FastAPI/AnyIO defaults. Tests do not exercise live PostgreSQL/PostGIS, Redis concurrency, real SMTP, Celery worker delivery, browser GPS permission prompts, public provider availability, or two-role production browser acceptance.

## Frontend

From `frontend/`:

```bash
npm ci
npm run build
```

The repository currently has no component or browser end-to-end suite. The production bundle has been built locally; manual browser acceptance is still needed for registration, reset/verification links, location map interaction, weather chart rendering, mobile layout, dashboard authorization and admin actions.

## Scientific evaluation

Do not generate synthetic flood events to claim predictive performance. Use a real licensed dataset with documented labels, geography, time, event-group splits and external holdout. Report confusion matrix and false negatives, compare chronological and geographic generalization, and retain provenance and dataset fingerprint. A successful training job creates only a research candidate.
