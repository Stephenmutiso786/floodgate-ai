# API documentation

FastAPI publishes interactive OpenAPI documentation at `/docs` and the schema at `/openapi.json`. JSON validation errors use FastAPI's standard `detail` format. Authenticated routes take `Authorization: Bearer <access-token>`; the browser also sends `X-FG-Request: web`. Cookie-based refresh/logout require that browser header and an allowlisted origin when an Origin header is present.

## Route groups

| Prefix | Main operations |
| --- | --- |
| `/api/v1/health` | Liveness and database/provider readiness. Readiness explicitly does not assert flood prediction availability. |
| `/api/v1/auth` | Register, login, rotate refresh, logout, current user, verify/resend email, reset password, phone verification, and get/update warning preferences. |
| `/api/v1/locations` | List/create/delete private monitoring locations, optional text search, refresh provider forecast, retrieve stored forecast, inspect prediction availability. |
| `GET /api/v1/weather/counties` | Read saved forecast-model readings for representative points in all 47 Kenyan counties. A stale or missing county batch is refreshed from the provider. Requires an authenticated account. |
| `GET /api/v1/locations/{id}/river-discharge`, `POST /api/v1/locations/{id}/river-discharge/refresh` | Retrieve or refresh the location-scoped daily GloFAS modelled discharge series; values are not gauge observations. |
| `/api/v1/farms` | List/create/delete private farm records. |
| `/api/v1/agriculture/crop-scans` | Upload, list and delete owner-scoped crop photo screening records. Model transmission requires explicit consent and a reviewed integration. |
| `/api/v1/agriculture/predictions` | Check reviewed model availability, request farm estimates and list the owner's prediction history. |
| `/api/v1/livestock` | Manage owner-scoped animal records, symptom screening submissions, and vaccination/care history. |
| `/api/v1/observations` | Submit and list account-visible community observations. Admin/monitoring/research roles can inspect broader records. |
| `/api/v1/alerts` | List current administrator-approved public alerts. |
| `/api/v1/notifications` | List account inbox and mark an item read. |
| `/api/v1/auth/phone-verification/*` | Request an expiring SMS code and confirm phone ownership. |
| `/api/v1/auth/notification-preferences` | Read or update email, SMS and WhatsApp opt-ins with current provider availability. |
| `/api/v1/admin` | Overview, user/role management, alert drafts/approval, provider and model status, agriculture governance, API Management Centre, training jobs, delivery records, audit logs, model reviews. |
| `/api/v1/research` | CSV observation export and provenance-backed research dataset registration/listing. |

## Important request examples

Create a location:

```json
{
  "name": "Hola monitoring point",
  "country_code": "KE",
  "county": "Tana River",
  "locality": "Hola",
  "latitude": -1.49,
  "longitude": 40.03
}
```

Create a warning draft (monitoring officer/admin):

```json
{
  "area_label": "Hola, Tana River",
  "severity": "HIGH",
  "title": "Sourced warning title",
  "message": "Information describing the observed conditions.",
  "safety_action": "Follow county emergency instructions and avoid river crossings.",
  "information_source": "Named source and reference"
}
```

Register a research dataset with multipart fields `file` and `provenance`. `provenance` is JSON containing non-empty `source_name`, `source_url`, `license`, `geography`, `period`, `label_definition`, `sampling_method`, and `known_limitations` strings. Only researcher/admin roles can register; an administrator queues training.

Request phone verification with `POST /api/v1/auth/phone-verification/request` and `{"phone_number":"+254712345678"}`. Phone values must be E.164. Confirm the six-digit code with `POST /api/v1/auth/phone-verification/confirm` and `{"code":"123456"}`. Codes expire after ten minutes and allow five attempts. Email, SMS, and WhatsApp preferences can then be updated independently; enabling a channel requires an enabled configured provider in API Management and the relevant verified account address/phone. External delivery records remain `accepted` until a provider delivery-receipt integration exists.

Crop scans and livestock assessments use multipart form fields; uploads are capped at 5 MiB and checked against JPEG, PNG or WebP signatures. Farmers can submit at most 10 crop scans and 10 livestock reports per account each day. `POST /api/v1/agriculture/crop-scans/{id}/reanalyze` accepts `{"consent_to_model":true}` to deliberately send a previously saved photo to the configured vision service again; refreshing the history does not send the photo. Farm predictions are capped at 20 per account each day. See [the agriculture and API management guide](AGRICULTURE_AND_API_MANAGEMENT.md) for model response contracts and safety constraints.

## Limits and authorization

- Register/login, password-reset, verification resend, location-search and community-report operations are rate limited. Production limits use Redis.
- Accounts can own at most 50 active monitoring locations and 100 farm profiles.
- Research CSV upload is limited to 20 MiB and UTF-8 CSV.
- Admin paths require their documented role. Only a super administrator may grant the super administrator role or record research model review decisions.
- `GET /locations/{id}/predictions` currently returns `no_validated_model_deployed` with no operational prediction.
- Text geocoding is disabled unless the operator explicitly configures it.

Use the OpenAPI schema for complete current request/response definitions; this document summarizes the route surface and key trust boundaries.
