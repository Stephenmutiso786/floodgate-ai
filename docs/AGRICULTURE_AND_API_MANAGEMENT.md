# Agriculture, livestock and API management

## Farmer workflows

The public portal has Crop Disease Scanner, Livestock Health and Farm Predictions pages. They use the shared account and farm records, with owner-scoped API queries.

- A farmer can save a farm perimeter and private media, then choose **Monitor farm weather** to create a provider-forecast location at the farm's saved coordinates. This uses the normal location refresh and freshness path; county-map readings remain representative-point estimates.
- Crop scans accept JPEG, PNG or WebP images up to 5 MB and are limited to 10 submissions per account per day. Photos are stored privately in the database and can be deleted by their owner. With explicit consent, a configured image-capable model can provide a preliminary screen before its formal farmer-service validation is complete. The farmer can re-run a saved photo with a deliberate action; list refresh does not send an image to a provider. Responses remain possible visible conditions, not diagnoses, and include referral and safe-use guidance.
- Livestock records cover common farm species, symptom reports, optional photos, conservative red-flag triage, and vaccination or care history. Screening is limited to 10 reports per account per day. Medicines in care history are user-entered records, not FLOOD GATE prescriptions.
- Farm predictions use the farmer's farm details and up to 72 stored nearby weather forecast points when available. Up to eight consented, administrator-reviewed cases for the same task are supplied as contextual examples. Requests are limited to 20 per account per day. The platform stores no estimate when a reviewed model is unavailable.

Farmers can submit a correction or observed outcome for their crop, livestock or farm prediction record. This is a separate, optional training-data consent. A Super Admin must approve the case and add review notes before it is used. Approved cases are supplied as examples to future matching inference requests, and can be exported from **Super Admin Portal → Agriculture & livestock** for a provider-specific training process. This is retrieval of reviewed examples at inference time; it does not update a model's learned weights by itself. The export omits account IDs and exact coordinates, and applies basic redaction to matching account names, email addresses and phone numbers in text. This is not guaranteed anonymisation: free-text fields may still identify someone, and image exports contain the farmer's original photo, which may include identifying details or metadata. Super Admins must inspect text and photos before approval and export. The source photo can be opened in the audited admin review screen. Once downloaded, an export copy cannot be recalled by FLOOD GATE; withdrawing consent removes the case from future prompts and exports only.

All animal and crop model outputs are preliminary possible conditions. They do not establish a diagnosis. FLOOD GATE does not prescribe medicines or doses, calculate withdrawal periods, or replace an agricultural extension officer or veterinarian. Urgent animal red flags are handled as precautionary triage. A qualified veterinarian must make treatment decisions.

## Administrator API Management Centre

Super Admins manage the provider catalogue at **Super Admin Portal → API Management**. The catalogue is seeded by migration and reconciled when API management is opened. It supports encrypted credentials, endpoint and auth settings, enablement, monthly request caps, read-only connection checks where a safe health endpoint exists, usage summaries, API logs, and audit entries. Secret values are never returned to the browser or written to request logs.

Set `INTEGRATION_ENCRYPTION_KEY` to an independent random secret of at least 32 characters in production. Keep a backup of the key in the deployment secret manager. Replacing it without re-encrypting stored credentials makes those credentials unreadable.

The current connected adapters are:

- Open-Meteo forecast and Open-Meteo Flood API/GloFAS discharge, used by manual and scheduled refresh paths. The Flood API can use its public endpoint or a customer API key saved in the encrypted credentials field.
- Olympus OTS v3 Contacts API, using a bearer token and contact-group UID for a read-only connection check, plus outbound SMS using the configured sender ID. SMS is sent only to verified recipients who opted in; connection tests never send billable SMS.
- Meta WhatsApp Cloud API, after configuring its access token, phone number ID, approved template name and activation.
- Administrator-configured crop screening, livestock triage and farm prediction model endpoints. These require HTTPS and a credential where applicable. Crop photo screens require explicit consent and are always preliminary. Livestock triage and farm prediction outputs remain blocked until an administrator records the required qualified review.

AI model integrations support the documented FLOOD GATE task/input contract or an OpenAI-compatible chat-completions protocol. In OpenAI-compatible mode, enter the provider name, model ID, HTTPS base/chat-completions URL and bearer API key in the model's API Management form. The key is encrypted on the backend and never returned to the browser. This path requires chat completions, bearer auth, image URL data for image tasks, and JSON-object response formatting. Native provider APIs that do not implement that contract need their own adapter; a key alone does not create compatibility or train a model. Test uses the provider's read-only `/models` endpoint where available.

Connection tests use safe read-only requests. The Olympus check uses its contacts-in-group POST endpoint and does not create, update or delete contacts. FLOOD GATE does not send a billable test SMS or WhatsApp message. AI model inference is tested separately with synthetic input and may incur provider usage; it does not validate agricultural accuracy. Some providers do not expose a safe read-only test endpoint, so their configuration remains unverified until the connected module performs an authorized request.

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

When approved reviewed examples exist for the same task, FLOOD GATE adds up to eight cases in `input.reviewed_learning_examples`. They contain coarse task inputs, a prior output, a reviewed label, observed outcome and label source. They do not contain account IDs, farm names or exact coordinates. Treat them as context only; the current photo/observation and missing-input rules still apply.

The OpenAI-compatible mode sends the current task and JSON input as a user message (including `image_url` data for photos), asks for the same response shape as above, and requests a JSON object response. The selected provider/model handles inference. Provider-specific fine-tuning is not started by this request path. The Super Admin learning export is a reviewed dataset artifact that can be given to a compatible provider process after checking its data format, terms and costs.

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

- `POST /api/v1/agriculture/crop-scans`, `GET /api/v1/agriculture/crop-scans`, `POST /api/v1/agriculture/crop-scans/{id}/reanalyze` (body `{"consent_to_model":true}`), `DELETE /api/v1/agriculture/crop-scans/{id}`
- `GET/POST /api/v1/livestock/animals`, `DELETE /api/v1/livestock/animals/{id}`
- `POST /api/v1/livestock/assessments`, `GET /api/v1/livestock/assessments`
- `GET/POST /api/v1/livestock/animals/{id}/care-records`
- `GET /api/v1/agriculture/predictions/status`, `POST /api/v1/agriculture/predictions`, `GET /api/v1/agriculture/predictions`
- `POST /api/v1/agriculture/learning-feedback`, `DELETE /api/v1/agriculture/learning-feedback/{case_id}` (farmer-owned source record, explicit training consent and withdrawal)
- Super Admin only: `GET /api/v1/admin/agriculture/learning-cases`, `POST /api/v1/admin/agriculture/learning-cases/{id}/review`, `GET /api/v1/admin/agriculture/learning-export`
- Super Admin only: `GET /api/v1/admin/agriculture/learning-cases/{id}/source-image` (audited, consented case review)
- Super Admin only: `/api/v1/admin/api-integrations`, `/api/v1/admin/api-integrations/{key}`, `/test`, `/usage`, `/logs`, and `/custom`.

Apply the Alembic migration before deploying these routes. Configure an image-capable crop model in the Super Admin Centre for photo screening. A configured service can still fail because of provider credentials, quota, endpoint or image support; the scan is then stored as unavailable with no diagnosis. No livestock, market or yield service is assumed to be present in a fresh installation.
