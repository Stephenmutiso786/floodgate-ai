# Roadmap

## Implemented foundations

- [x] Account registration/login, rotating refresh sessions, verification/reset email paths and role checks.
- [x] Alembic/PostGIS foundation, private monitoring locations, farms, community report and audit persistence.
- [x] Open-Meteo forecast retrieval, stored snapshots/hourly data, freshness labels and scheduled Celery refresh.
- [x] Human-drafted, approval-gated alerts, in-app delivery records, verified-account email opt-in and SMS/WhatsApp provider adapters with phone verification.
- [x] Mobile Sasa API Management setup and admin messages, identity-review SMS, opted-in alert SMS, and audited community-report review plus county-scoped monitoring operations.
- [x] Social Home with posts, stories, follows, direct messages, account privacy/restrictions/appeals, and watermarked media; live streaming is out of scope for this phase.
- [x] Research provenance registration, asynchronous candidate training/evaluation and model review records.
- [x] Responsive React dashboard with account, weather, locations, farms, report, warning, research and admin views.
- [x] Docker Compose and Railway multi-service deployment runbook.

## Required before production flood operations

- [ ] Supply and independently validate geographically representative historical flood labels.
- [ ] Connect authoritative river/rain gauges, historical weather/event sources and establish provider agreements/rate limits.
- [ ] Add calibrated prospective model evaluation, deployment approval, inference service and monitored prediction lifecycle.
- [ ] Add public risk map data and verified public-warning geometry without disclosing private coordinates.
- [ ] Add Mobile Sasa delivery-receipt webhooks and operator escalation rules; run live provider acceptance/delivery checks for email, SMS and approved WhatsApp templates.
- [ ] Add privacy export/deletion, data retention, database backup/restore and external error/metrics monitoring.
- [ ] Migrate synchronous ORM request paths to nonblocking access and scale scheduled ingestion by bounded jobs.
- [ ] Add browser component/E2E tests and live PostgreSQL/PostGIS/Redis/SMTP/SMS/WhatsApp provider acceptance.
- [ ] Complete independent security review, performance/load tests and emergency communication acceptance.
