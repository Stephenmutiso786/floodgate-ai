# Agriculture, livestock and API management

## Farmer workflows

The public portal has Crop Disease Scanner, Livestock Health and Farm Predictions pages. They use the shared account and farm records, with owner-scoped API queries.

- Crop scans accept JPEG, PNG or WebP images up to 5 MB and are limited to 10 submissions per account per day. Photos are stored privately in the database and can be deleted by their owner. The model receives a photo only after the farmer checks the consent box and an approved model is available.
- Livestock records cover common farm species, symptom reports, optional photos, conservative red-flag triage, and vaccination or care history. Screening is limited to 10 reports per account per day. Medicines in care history are user-entered records, not FLOOD GATE prescriptions.
- Farm predictions use the farmer's farm details and up to 72 stored nearby weather forecast points when available. Requests are limited to 20 per account per day. The platform stores no estimate when a reviewed model is unavailable.

All animal and crop model outputs are preliminary possible conditions. They do not establish a diagnosis. FLOOD GATE does not prescribe medicines or doses, calculate withdrawal periods, or replace an agricultural extension officer or veterinarian. Urgent animal red flags are handled as precautionary triage. A qualified veterinarian must make treatment decisions.

## Administrator API Management Centre

Super Admins manage the provider catalogue at **Super Admin Portal → API Management**. The catalogue is seeded by migration and reconciled when API management is opened. It supports encrypted credentials, endpoint and auth settings, enablement, monthly request caps, read-only connection checks where a safe health endpoint exists, usage summaries, API logs, and audit entries. Secret values are never returned to the browser or written to request logs.

Set `INTEGRATION_ENCRYPTION_KEY` to an independent random secret of at least 32 characters in production. Keep a backup of the key in the deployment secret manager. Replacing it without re-encrypting stored credentials makes those credentials unreadable.

The current connected adapters are:

- Open-Meteo forecast and Open-Meteo Flood API/GloFAS discharge, used by manual and scheduled refresh paths. The Flood API can use its public endpoint or a customer API key saved in the encrypted credentials field.
- Africa's Talking SMS, after configuring its API key, username, optional sender ID and activation.
- Meta WhatsApp Cloud API, after configuring its access token, phone number ID, approved template name and activation.
- Administrator-configured crop screening, livestock triage and farm prediction model endpoints. These require HTTPS, a credential where applicable, farmer-data consent before sending, and a non-empty review reference before farmer-facing model output is enabled.

Connection tests only use safe GET requests; FLOOD GATE does not send a billable test SMS, WhatsApp message, or model inference request. Some providers do not expose a safe read-only test endpoint, so their configuration remains unverified until the connected module performs an authorized request.

Other catalogue entries such as OpenWeather, NASA Earthdata, Copernicus, Resend and MapTiler are discoverable and can be configured, but they cannot be enabled as active services until a module adapter is implemented. KALRO, FAO and WOAH are information-source entries, not claimed diagnostic APIs. Custom APIs can be registered and read-only checked but do not automatically become a module adapter. Catalogue presence, saved credentials and an enabled connector are distinct states.

## Model service contracts

The configured endpoint receives a JSON POST. Model service tokens are sent only by the backend. Crop and livestock images are encoded as base64 in `input.image_base64`, with `input.image_mime_type`.

Crop and livestock request shape:

```json
{
  "task": "crop_disease_scan",
  "input": {
    "crop_type": "Maize",
    "notes": "Spots on lower leaves",
    "country_code": "KE",
    "image_base64": "...",
    "image_mime_type": "image/jpeg"
  }
}
```

For `crop_disease_scan` and `livestock_health_triage`, return `possible_conditions` as an array. Each accepted item may contain `name`, `confidence` from 0 to 1, `severity` (`low`, `moderate`, `high`, or `unknown`), and `evidence`. FLOOD GATE limits this to three possible conditions and adds its own review and safety language. The model must not return a prescription; its treatment text is not displayed.

For `farm_prediction`, return a `prediction` object with any of these supported fields: `yield_estimate`, `yield_unit`, `yield_range`, `drought_risk`, `rainfall_outlook`, `planting_window`, `irrigation_guidance`, `disease_pressure`, `limitations`, and `data_sources`. Include `model_version` at the response root when available. These fields are displayed as model output and should include evidence and limitations from the configured model.

Example livestock response:

```json
{
  "model_version": "provider-version",
  "urgency": "review",
  "possible_conditions": [
    {
      "name": "Possible condition",
      "confidence": 0.61,
      "severity": "moderate",
      "evidence": "Observed signs supplied by the farmer"
    }
  ]
}
```

## API routes

- `POST /api/v1/agriculture/crop-scans`, `GET /api/v1/agriculture/crop-scans`, `DELETE /api/v1/agriculture/crop-scans/{id}`
- `GET/POST /api/v1/livestock/animals`, `DELETE /api/v1/livestock/animals/{id}`
- `POST /api/v1/livestock/assessments`, `GET /api/v1/livestock/assessments`
- `GET/POST /api/v1/livestock/animals/{id}/care-records`
- `GET /api/v1/agriculture/predictions/status`, `POST /api/v1/agriculture/predictions`, `GET /api/v1/agriculture/predictions`
- Super Admin only: `/api/v1/admin/api-integrations`, `/api/v1/admin/api-integrations/{key}`, `/test`, `/usage`, `/logs`, and `/custom`.

Apply the Alembic migration before deploying these routes. Configure the model and provider endpoints in the Super Admin Centre; no crop, livestock, market or yield service is assumed to be present in a fresh installation.
