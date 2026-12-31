# FLOOD GATE portals

FLOOD GATE now presents role-specific portal experiences in one responsive React application. The portals share the FastAPI backend, account system, database, provider integrations and notification services. Role selection happens from the authenticated account; users do not choose a privileged portal from a public menu.

## Public Portal

Residents use the public portal after signing in. Researchers use the same public-facing shell with the research workspace added to navigation. Visitors can open the public sign-in page and view currently approved warnings without an account.

Available user workflows include personal monitoring locations, provider weather forecasts, modelled discharge context, community report submission, public warnings and notification preferences. The farmer-facing navigation also includes crop photo screening, livestock health records and care history, and farm prediction requests. Public and resident screens distinguish user reports, model forecasts and approved warnings.

## Operations Portal

`MONITORING_OFFICER` accounts enter the Operations Portal. Its command centre shows recent community reports on a map, provider status, active approved warnings and the prediction-engine status. Report markers remain labeled as community submissions, with human review status tracked separately. The operations console supports drafting warnings; approval remains restricted to administrators.

Administrators can assign monitoring officers to one or more of Kenya's 47 counties. The API filters their community report feed and draft-warning queue, and rejects warning drafts outside the assigned counties. Published warnings remain visible across regions as public safety information. An officer with no assigned county sees no private draft queue and cannot draft warnings.

## Administration and Super Admin Portal

`ADMIN` and `SUPER_ADMIN` accounts enter the system administration experience. It shows backend-reported user, location, warning, provider and model status. The highest role is labeled Super Admin and has additional backend authority. Only `SUPER_ADMIN` can grant or change a `SUPER_ADMIN` account; other administrative APIs continue to enforce their own role requirements.

The Super Admin also has an API Management Centre for the provider catalogue, encrypted credentials, supported adapters, health checks, usage and logs. Catalogue-only providers cannot be switched on until a module adapter exists. API keys and provider permissions still have to be supplied by the platform operator.

## Current limits

- The public page exposes approved warnings and safety information without login, but no public flood-risk map is available because no validated spatial risk layer is connected.
- Monitored-location totals are account subscriptions, not sensor-station counts. No station registry or station-online metric exists yet.
- Community reports now have an admin review queue with evidence notes and an audited verified/rejected disposition. Review documents a human assessment only; reports remain community submissions and are not turned into gauge measurements, flood predictions or automatic warnings.
- No validated operational flood-prediction model is deployed. Research model candidates cannot create public warnings.
- Crop, livestock and farm prediction pages are implemented, but no disease model or yield model is shipped. Farmer-facing inference stays disabled until an administrator configures and reviews a suitable model. Model output is preliminary; animal treatment and medicine decisions require a qualified veterinarian.
- Farmer and veterinary specialist roles, county agricultural officer assignment, national disease outbreak review, expert directory and verified knowledge base are not implemented yet.
- API/database readiness is available at the health endpoint, but managed backup status, MFA enrollment and several deployment configuration controls are not exposed in the portal.

## Permission enforcement

Frontend navigation is filtered by role for usability. The FastAPI route dependencies remain the authority for protected operations, including user management, alert approval, model review and audit access. Hiding a navigation item is not treated as an authorization control.
