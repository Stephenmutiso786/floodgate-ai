# Flood model data sources and readiness

Reviewed 30 December 2026. This note separates provider access, external forecasts, satellite observations, and a locally trained FLOOD GATE model.

## What the running code has

- Kenya county weather is retrieved from Open-Meteo and stored as provider forecast output. It is refreshed every 15 minutes. It is not a rain-gauge observation.
- River discharge is retrieved from Open-Meteo's Flood API, which defaults to GloFAS v4 seamless data. The current worker refreshes subscribed/monitored locations daily. The value is modelled discharge for the selected river cell, not a measured river level and not a local inundation probability.
- FLOOD GATE has a provenance-gated training pipeline for research candidates. No flood dataset or trained model version is currently registered in the local database. A provider key does not create model weights, event labels, or validation evidence.
- The provider adapters named `crop_disease_ai`, `livestock_triage_ai`, and `farm_prediction_ai` are separate from flood forecasting. Connecting a general AI API can make a configured inference endpoint reachable; it does not validate that endpoint's diagnoses or create a hydrological flood model.

## Data sources to assemble

| Data needed | Candidate source | Use and limits |
| --- | --- | --- |
| Recent rainfall estimates | NASA GPM IMERG | Half-hourly global satellite precipitation estimates at 0.1-degree grid spacing; use quality/run metadata and compare against gauges before local thresholds. |
| Operational river-flow forecast | Copernicus GloFAS | Daily probabilistic river forecasts and related products. GloFAS v5 became operational on 9 December 2026; v5 reanalysis covers 1980–2025 and is available through the Early Warning Data Store. The app's current Open-Meteo adapter is explicitly GloFAS v4 seamless, so do not label it v5. |
| Historical flood footprints | Global Flood Database v1 | 913 mapped global events from 2000–2018 derived from MODIS; use the flood, permanent-water, and clear-view bands. It is not a Kenya-only catalogue and is too old to serve as current monitoring. |
| Current satellite-observed flooding | NASA LANCE VIIRS NRT flood product | Daily optical flood extent at about 375 m. Clouds, brief timing, narrow channels, and small flood extent can hide real floods; absence of a mapped pixel is not a reliable negative label. NASA GIBS layers are browse imagery, not a substitute for checked event records. |
| Local observations and validation | Kenya Water Resources Authority (WRA) and Kenya Meteorological Department (KMD) | WRA reports real-time station upgrades and monitoring activity; KMD manages national climate observations and provides climate-data services. Obtain authorized, quality-controlled gauge/rainfall series and station metadata from the agencies before training or operational thresholds. Do not assume all station data are public or free. |
| Event context | NDMA, county disaster offices, official situation reports, and field-verified reports | Geocode incident time and location, record source and confidence, and retain the original report. Media-derived event catalogues are useful for discovery, but coverage and geolocation bias mean they must not be treated as verified pixel-level flood labels. |
| Terrain and drainage | Copernicus DEM or another documented elevation source; verified river network | Derive elevation, slope, upstream/drainage context, and distance to river. Record product version, resolution, license, and processing method. |

## Minimum research dataset contract

The current trainer expects at least 100 sourced rows and both label classes. Each row must have:

- observation timestamp and documented 24-hour flood-event label;
- event-group and geography-group identifiers so one event or region cannot leak across evaluation splits;
- 1-hour, 24-hour, and 72-hour rainfall; forecast rainfall; river discharge or a clearly documented substitute; elevation, slope, distance to a river; month and coordinates;
- source name, source URL/citation, license, geographic/time coverage, label definition, sampling method, and known limitations in the metadata sidecar.

Satellite cloud cover or missing gauge data must be represented as unknown/missing evidence, not as “no flood”. A historical extent map describes observed water during an event; it does not by itself prove that a point could have been predicted 24 hours before the event.

Training output remains a research candidate. Before any public risk probability or warning is enabled, evaluate event-separated chronological and geographic holdouts, false negatives, calibration, and performance by basin/season; then have Kenyan hydrology and disaster-risk reviewers approve the operating thresholds and intended use. Keep human approval in the warning workflow.

## Official references

- [Open-Meteo Flood API](https://open-meteo.com/en/docs/flood-api) — current app river-discharge endpoint and the documented default GloFAS v4 seamless model.
- [Copernicus GloFAS v5.0 operational release](https://global-flood.emergency.copernicus.eu/news/266-release-of-glofas-v50) and [GloFAS v5 reanalysis release](https://global-flood.emergency.copernicus.eu/news/252-the-new-copernicus-glofas-v50-hydrological-reanalysis-has-been-released/).
- [NASA IMERG](https://gpm.nasa.gov/data/imerg) and [IMERG v07 technical documentation](https://gpm.nasa.gov/resources/documents/imerg-v07-technical-documentation).
- [Global Flood Database v1 catalog](https://developers.google.com/earth-engine/datasets/catalog/GLOBAL_FLOOD_DB_MODIS_EVENTS_V1).
- [NASA LANCE VIIRS and MODIS NRT flood-product guide](https://www.earthdata.nasa.gov/data/instruments/viirs/near-real-time-data/nrt-flood-products) and [NASA flood-product limitations](https://forum.earthdata.nasa.gov/viewtopic.php?t=7707).
- [WRA surface-water assessment and monitoring](https://wra.go.ke/surface-water-assesment-monitoring/) and [KMD climate-data management](https://meteo.go.ke/Services/climate-data-management/).
- [NDMA Kenya open-data portal](https://knowledgeweb.ndma.go.ke/public/data).
