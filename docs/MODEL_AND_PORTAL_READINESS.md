# Model and portal readiness

## What is actually present

- **Flood event forecasting:** no production model or training artifact is registered. The research trainer compares Random Forest and Gradient Boosting candidates from a provenance-backed CSV, then stores the artifact and evaluation. A candidate is not connected to warning generation.
- **Crop disease, livestock triage and farm advice:** the portal has workflows for these tasks, but model execution uses administrator-configured AI provider integrations. The code does not contain locally trained weights for those tasks.
- **Weather and river products:** Open-Meteo and GloFAS provide model forecasts. These are environmental inputs with provider attribution; they are not FLOOD GATE-trained flood-event models or observed flood labels.
- **Ground truth:** community reports remain unverified. They cannot be treated as training labels until a documented review establishes their location, time, event definition and evidence.

## Data needed before flood-model training

The existing trainer requires the defined rain, river, terrain and coordinate features, both flood and non-flood labels, event and geography groups, time coverage and source/license provenance. A valid study also needs a temporal holdout, event isolation, a geographic holdout, missed-event review and independent validation. Weather or discharge forecasts alone cannot supply the flood-event outcome label.

Potential upstream sources need separate intake and evaluation:

- [Sen1Floods11](https://github.com/cloudtostreet/Sen1Floods11) contains hand-labelled Sentinel-1 flood mapping examples. It is a satellite extent dataset, not a ready-made Kenya-wide 24-hour flood-event forecasting table.
- [CHIRPS](https://www.chc.ucsb.edu/data/chirps) supplies historical rainfall estimates. Rainfall is an input feature and does not identify whether a flood happened.
- [Copernicus GloFAS data access](https://global-flood.emergency.copernicus.eu/general-information/data-and-services/) supplies river forecast and monitoring products. It does not replace independent event observations for a flood-event label.

None of those sources is bundled as labeled model-training data in this repository. No model has been trained or deployed from fabricated examples.

## Portal modules already wired to real workflows

The current portal includes dashboard/command centre, locations and maps, weather, county outlook, community incident reporting and admin review, county-scoped operations access, warning review and notifications, farm records, crop scans, livestock health records, farm advisories, agriculture knowledge and feedback, research dataset registration/training/model review, API integrations including Mobile Sasa SMS, identity/access administration, and security audit activity. The system also has an audited operations PDF report, consented camera-selfie identity submission and social Home. Live streaming is excluded.

## Identity photo limits

The browser captures a current front-camera frame and sends it with explicit consent. The server validates the image, encrypts the bytes at rest, and gives access only to the existing authorized identity-review endpoint. An administrator compares it with the ID photo and records a decision. This is human review: the application has no automated face match, presentation-attack detection or liveness model. Browser camera capture requires HTTPS or localhost and camera permission.

## Deployment gate

Apply Alembic revision `0012_identity_selfie_capture` before serving the updated profile workflow. Build and deploy the frontend and backend together. Set a production encryption key and database as already required by the application. Test camera permission and capture on the deployed HTTPS domain. Do not enable flood probabilities or automatic warnings until a sourced model artifact has passed external evaluation and the application has a controlled inference/rollback path.
