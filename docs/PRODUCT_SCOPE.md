# Product scope and implementation status

FLOOD GATE is a Kenya-first, location-aware environmental monitoring and flood research platform.

## Working paths in this workspace

- User accounts, private locations and farms, user-requested GPS, manual/map coordinates and provider weather forecasts.
- Persisted hourly weather forecasts and daily GloFAS modelled river discharge with source/freshness display, plus user-submitted community observations.
- Human-authored warning draft/approval, in-app notifications, verified email and phone opt-ins, queued email/SMS/WhatsApp delivery, admin controls and audit records.
- Sourced research CSV registry, candidate training jobs, metrics, model registry and non-operational review states.

## Planned modules without a connected data/model workflow

- Public risk map and county boundary overlays.
- River stations, gauge readings and historical flood records.
- Satellite flood extent, vegetation indices, seasonal crop guidance and crop disease image screening.
- Automatic warning generation from a validated deployed model.
- SMS and WhatsApp delivery receipts and escalation policies.
- Dataset deletion/retention controls, production backups, external monitoring and end-to-end deployment acceptance.

The product must continue to distinguish device GPS from saved monitoring points, keep location lookups user initiated, and show provider/source/validity timestamps. Details are tracked in [development progress](../DEVELOPMENT_PROGRESS.md).
