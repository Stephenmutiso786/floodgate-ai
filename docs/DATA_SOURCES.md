# Data sources and provenance

## Implemented

### Open-Meteo forecast API

The backend requests current and hourly precipitation, precipitation probability, temperature, humidity, wind, and related weather fields from the [Open-Meteo forecast API](https://open-meteo.com/en/docs). Provider responses are persisted with provider name, retrieval time, valid time, model metadata, and attribution. API and UI copy identifies values as weather forecast model output, not local gauge observations or flood warnings. Requests have timeouts and bounded retry for transport, rate-limit and upstream server failures. No live provider acceptance test has been performed in this workspace.

### Open-Meteo Flood API / GloFAS

For each saved location, the backend can fetch a daily modelled river-discharge series from the [Open-Meteo Flood API](https://open-meteo.com/en/docs/flood-api), currently using the provider's default GloFAS v4 seamless product. The response covers 14 past days and 30 forecast days, is persisted by location/date with retrieval time and returned model-grid coordinates, and refreshes daily through Celery. Open-Meteo states that the endpoint selects the largest river in an approximately 5 km area and cautions that the closest river may be selected incorrectly. The UI therefore labels these values as modelled discharge in m³/s, never water level or a local gauge observation. A non-commercial default endpoint is used without a key; operators must check Open-Meteo's current [licence and commercial terms](https://open-meteo.com/en/pricing) and configure `FLOOD_API_KEY` for a commercial customer endpoint where required. One live read-only adapter request returned a 44-day series for a sample coordinate, but this does not establish regional coverage, accuracy, or service reliability.

### Esri imagery, NASA browse imagery and OpenStreetMap street tiles

The interactive maps can use Esri World Imagery, OpenStreetMap street tiles, and the NASA GIBS Suomi NPP VIIRS corrected-reflectance browse layer. NASA browse imagery is the latest available product from that layer and may be delayed or obscured by clouds; it is not live video, a farm boundary survey, or a crop diagnosis. NASA Worldview describes many browse products as daily and near-real-time, with availability dependent on product and observation coverage ([NASA Worldview](https://worldview.earthdata.nasa.gov/)). NASA imagery is visual context only; no satellite scene is ingested as a flood extent measurement or used by an operational model.

OpenStreetMap tiles are attributed in the map and their use must follow the [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

GPS and map-point reverse lookup fill county, sub-county and locality details when the geocoder returns them. In local development, reverse lookup uses Nominatim automatically. Production deployments must set `GEOCODER_PROVIDER=nominatim` and a descriptive `GEOCODER_USER_AGENT` with operator contact information. Text search remains disabled until the operator configures that provider; it uses explicit user-submitted searches (not autocomplete), caches results, throttles uncached requests application-wide and returns OpenStreetMap attribution. Operators must review the current [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/). A commercial or self-hosted provider can be configured by changing the adapter.

### Optional notification providers

Olympus OTS v3 uses a bearer token, a configured sender ID, and the documented `/api/v3/sms/send` JSON request for outbound SMS. The Contacts API health check is read-only and never sends a billable test message. SMS delivery is enabled only for verified recipients who opted in. WhatsApp uses the [Meta Cloud API template message endpoint](https://www.postman.com/meta/whatsapp-business-platform/request/o65u5m5/send-message-template-text) and requires an operator-provided approved template with six body text parameters. Secrets are read by the API/worker processes and are not sent to the browser.

## Not connected

- Rain-gauge or weather-station observations.
- River stage/flow gauges or water-level stations.
- Historical flood-event labels and official event registries.
- Satellite-derived flood extent maps, vegetation products, or crop disease datasets.
- Government or county emergency warning feeds.
- Historical weather reanalysis ingestion. The Open-Meteo historical/reanalysis endpoint is not wired into this app.

Do not infer missing station or satellite data from the available forecast endpoint. Dataset uploads for research require separate source, license, geography, period, label definition, sampling method and limitation declarations.
