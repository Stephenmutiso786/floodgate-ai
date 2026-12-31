# Product scope and implementation status

FLOOD GATE is a Kenya-first, location-aware environmental monitoring and flood research platform.

## Working paths in this workspace

- User accounts, private locations and farms, user-requested GPS, manual/map coordinates and provider weather forecasts.
- County-boundary map overlays showing cached provider forecast-model rainfall and temperature for all 47 Kenyan representative points, plus satellite browse imagery for visual context.
- Persisted hourly weather forecasts and daily GloFAS modelled river discharge with source/freshness display, plus user-submitted community observations.
- Private farm perimeter capture and farm photo/video records. A configured image-capable model can return a consented preliminary crop photo screen; it is not a diagnosis.
- Human-authored warning draft/approval, in-app notifications, verified email and phone opt-ins, queued email/SMS/WhatsApp delivery, admin controls and audit records.
- Mobile Sasa configuration, phone verification and identity-review SMS, opted-in warning SMS, and Super Admin custom/fixed batch messages to active users with verified numbers.
- Admin evidence review for community reports, county assignments for monitoring officers, and API enforcement of assigned-county report and draft-warning scope.
- Social Home with unique usernames, watermarked/compressed media posts, stories, follows, likes, comments, private profiles, blocking, username chats, community-guideline reports, moderation actions, appeals and account deactivation. Live streaming is excluded.
- Sourced research CSV registry, candidate training jobs, metrics, model registry and non-operational review states.

## Planned modules without a connected data/model workflow

- Public flood-risk polygons, gauge locations and authoritative warning geometry.
- River stations, gauge readings and historical flood records.
- Satellite-derived flood extent, vegetation indices and seasonal crop guidance.
- Automatic warning generation from a validated deployed model.
- Mobile Sasa delivery-receipt webhooks, WhatsApp delivery receipts and escalation policies.
- Dataset deletion/retention controls, production backups, external monitoring and end-to-end deployment acceptance.

The product must continue to distinguish device GPS from saved monitoring points, keep location lookups user initiated, and show provider/source/validity timestamps. Details are tracked in [development progress](../DEVELOPMENT_PROGRESS.md).
