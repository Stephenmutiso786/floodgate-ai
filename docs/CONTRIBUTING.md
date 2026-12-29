# Contributing

## Engineering changes

- Preserve the existing React/Vite, FastAPI and SQLAlchemy project stack unless a concrete change justifies a migration.
- Keep API authorization and tenant/owner checks in backend dependencies and queries; client visibility is not access control.
- Add Alembic migrations for schema changes and API tests for persistence, validation, denial paths and state changes.
- Never use fake provider records or invented labels as production data. Label community reports, forecasts, and research candidates by source and trust level.
- Keep provider credentials server-side and update `.env.example` without real secrets.
- Add source attribution, retrieval/valid timestamps and stale/error behavior to external data flows.
- Warning publication must remain separate from model training and requires authorized review.

## Pull request checks

Run backend compile/tests and frontend production build. Review deployment configuration, migration behavior, API docs and data retention for any feature that stores user or research data. State which behavior was tested with a mock and which was tested against a live provider. Document any operational dependency that needs an external credential or scientific review.
