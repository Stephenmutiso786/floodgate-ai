# AI model and evaluation workflow

## Current operational state

No prediction model is deployed or scientifically validated. The API reports `no_validated_model_deployed`. Community observations are not labels, and the weather forecast provider is not a source of flood-event truth. The research module cannot generate alerts or change public warning state.

## Research training input

An administrator or researcher may register a sourced CSV (maximum 20 MiB) with a provenance object. Required provenance fields are source name, source URL/citation, license, geography, period, label definition, sampling method, and known limitations. Training requires the following columns:

- Binary `flood_event_within_24h` with documented meaning and both classes.
- Parseable UTC `observed_at`.
- `event_group_id` and `geography_group_id` for grouped evaluation.
- Rainfall, forecast, river level, terrain and coordinate features defined in `app/ml/training.py`.

The trainer rejects missing provenance, fewer than 100 rows, fewer than 10 cases in either class, malformed labels, or a chronological/event-isolated holdout that does not contain both classes.

## Evaluation

The current pipeline compares Random Forest and Gradient Boosting classifiers. It uses median imputation inside a scikit-learn pipeline, a chronological holdout with event-group isolation, and a separate geography-group holdout when enough groups exist. It records precision, recall, F1, false-negative rate, confusion matrix and ROC-AUC where both test classes exist. These metrics describe the submitted dataset and split; they are not independent evidence of real-world forecasting skill.

The candidate artifact, fingerprint, feature schema and evaluation metadata are written to the database. A super administrator may mark it rejected or accepted for external review with a note. Those review statuses do not authorize deployment, inference, or emergency warnings. Calibration, prospective evaluation, benchmark comparison, drift checks, independent scientific review, and a controlled model-serving/deployment flow remain future work.

## Reproducibility and safe interpretation

Keep the original source license, label definitions, sampling notes and dataset fingerprint with any analysis. Avoid random row-level splitting because repeated locations and the same flood event can leak across train/test. Report geographic and temporal scope, class balance, missed-event counts, and the false-negative rate. Do not treat model confidence or a numerical score as a probability unless the model is calibrated and that calibration has been evaluated.
