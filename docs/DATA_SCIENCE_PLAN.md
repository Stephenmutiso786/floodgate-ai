# Data and science plan

The implemented provenance requirements and candidate model workflow are documented in [AI model documentation](AI_MODEL_DOCUMENTATION.md). No real flood labels or independent event records are included in this workspace, so no predictive results are claimed.

Future candidate data families may include documented historical precipitation (for example CHIRPS), station observations, official flood event records, Sentinel-1 radar flood extent, and terrain data such as SRTM or Copernicus DEM. They require source/license review, actual ingestion contracts, quality checks and independent evaluation before use. These sources are not connected by this code today.

Any model study should define geography, time horizon and event labels first; preserve data lineage; compare simple baselines with ML; isolate time, flood events and geography; report precision, recall, F1, ROC-AUC where appropriate, calibration, false alarms, missed events and lead time; and retain human review. Satellite products are periodic observations, not live video. NDVI is a vegetation greenness indicator, not a crop-disease diagnosis.
