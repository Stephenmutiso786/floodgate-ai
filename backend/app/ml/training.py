from __future__ import annotations

import hashlib
import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.metrics import (confusion_matrix, f1_score, precision_score,
                             recall_score, roc_auc_score)
from sklearn.model_selection import GroupShuffleSplit
from sklearn.pipeline import Pipeline

LABEL = "flood_event_within_24h"
TIME = "observed_at"
EVENT_GROUP = "event_group_id"
GEO_GROUP = "geography_group_id"
FEATURES = [
    "rain_1h_mm", "rain_24h_mm", "rain_72h_mm", "forecast_rain_24h_mm",
    "river_level_m", "elevation_m", "slope_pct", "distance_to_river_m",
    "month", "latitude", "longitude",
]
METADATA_FIELDS = {"source_name", "source_url", "license", "geography", "period",
                   "label_definition", "sampling_method", "known_limitations"}


class DatasetRejected(ValueError):
    pass


def _metrics(y_true, y_pred, probabilities=None) -> dict[str, Any]:
    matrix = confusion_matrix(y_true, y_pred, labels=[0, 1])
    tn, fp, fn, tp = (int(v) for v in matrix.ravel())
    result: dict[str, Any] = {
        "precision": float(precision_score(y_true, y_pred, zero_division=0)),
        "recall": float(recall_score(y_true, y_pred, zero_division=0)),
        "f1": float(f1_score(y_true, y_pred, zero_division=0)),
        "false_negative_rate": float(fn / (fn + tp)) if fn + tp else None,
        "confusion_matrix_labels": ["no_event", "event"],
        "confusion_matrix": [[tn, fp], [fn, tp]],
        "test_rows": int(len(y_true)),
        "positive_test_rows": int(tp + fn),
    }
    if probabilities is not None and len(set(y_true)) == 2:
        result["roc_auc"] = float(roc_auc_score(y_true, probabilities))
    else:
        result["roc_auc"] = None
    return result


def _evaluate(estimator, train, test) -> dict[str, Any]:
    estimator.fit(train[FEATURES], train[LABEL].astype(int))
    predictions = estimator.predict(test[FEATURES])
    probabilities = estimator.predict_proba(test[FEATURES])[:, 1] if hasattr(estimator, "predict_proba") else None
    return _metrics(test[LABEL].astype(int), predictions, probabilities)


def _read_and_validate(csv_path: Path) -> tuple[pd.DataFrame, dict[str, Any], str]:
    if csv_path.is_symlink() or not csv_path.is_file():
        raise DatasetRejected("Training input must be a regular local CSV file.")
    metadata_path = csv_path.with_suffix(csv_path.suffix + ".metadata.json")
    if metadata_path.is_symlink() or not metadata_path.is_file():
        raise DatasetRejected("A reviewed provenance sidecar named <file>.csv.metadata.json is required.")
    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise DatasetRejected("Dataset provenance sidecar is not valid JSON.") from exc
    missing = sorted(METADATA_FIELDS - metadata.keys())
    if missing:
        raise DatasetRejected("Dataset provenance is missing: " + ", ".join(missing))
    if not all(isinstance(metadata[key], str) and metadata[key].strip() for key in METADATA_FIELDS):
        raise DatasetRejected("Every provenance field must be a non-empty string.")
    try:
        frame = pd.read_csv(csv_path)
    except Exception as exc:
        raise DatasetRejected("CSV could not be read.") from exc
    required = {LABEL, TIME, EVENT_GROUP, GEO_GROUP, *FEATURES}
    missing_columns = sorted(required - set(frame.columns))
    if missing_columns:
        raise DatasetRejected("Dataset is missing required columns: " + ", ".join(missing_columns))
    if len(frame) < 100:
        raise DatasetRejected("At least 100 sourced observations are required for this research workflow.")
    frame[TIME] = pd.to_datetime(frame[TIME], utc=True, errors="coerce")
    frame[LABEL] = pd.to_numeric(frame[LABEL], errors="coerce")
    if frame[TIME].isna().any() or frame[LABEL].isna().any():
        raise DatasetRejected("Observation times and event labels must be present and parseable.")
    if not set(frame[LABEL].astype(int).unique()).issubset({0, 1}) or not set(frame[LABEL].unique()) == {0, 1}:
        raise DatasetRejected("Labels must contain both 0 and 1 with a documented binary event definition.")
    frame[LABEL] = frame[LABEL].astype(int)
    for column in FEATURES:
        frame[column] = pd.to_numeric(frame[column], errors="coerce")
    if frame[[EVENT_GROUP, GEO_GROUP]].isna().any().any():
        raise DatasetRejected("Event and geographic group identifiers cannot be empty.")
    if frame[LABEL].value_counts().min() < 10:
        raise DatasetRejected("At least 10 event and 10 non-event rows are required.")
    fingerprint = hashlib.sha256(csv_path.read_bytes()).hexdigest()
    return frame.sort_values(TIME).reset_index(drop=True), metadata, fingerprint


def train_research_candidate(csv_path: str | Path, artifact_directory: str | Path) -> dict[str, Any]:
    """Train and evaluate a research candidate; this never approves it for alerts."""
    path = Path(csv_path).resolve()
    frame, provenance, fingerprint = _read_and_validate(path)

    cutoff = frame[TIME].quantile(0.8)
    test = frame[frame[TIME] >= cutoff].copy()
    test_event_ids = set(test[EVENT_GROUP].astype(str))
    train = frame[(frame[TIME] < cutoff) & (~frame[EVENT_GROUP].astype(str).isin(test_event_ids))].copy()
    if train.empty or test.empty or train[LABEL].nunique() != 2 or test[LABEL].nunique() != 2:
        raise DatasetRejected("A chronological, event-group-isolated split must contain both labels in train and test.")

    candidates = {
        "random_forest": RandomForestClassifier(n_estimators=300, min_samples_leaf=2,
                                                  class_weight="balanced", random_state=41,
                                                  n_jobs=-1),
        "gradient_boosting": GradientBoostingClassifier(n_estimators=150, learning_rate=0.04,
                                                          max_depth=2, random_state=41),
    }
    comparison: dict[str, Any] = {}
    pipelines: dict[str, Pipeline] = {}
    for name, classifier in candidates.items():
        pipeline = Pipeline([("impute", SimpleImputer(strategy="median")), ("classifier", classifier)])
        comparison[name] = {"chronological_holdout": _evaluate(pipeline, train, test)}
        pipelines[name] = pipeline

    geography_groups = frame[GEO_GROUP].astype(str)
    if geography_groups.nunique() >= 5:
        split = next(GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=41).split(frame, frame[LABEL], geography_groups))
        geo_train, geo_test = frame.iloc[split[0]], frame.iloc[split[1]]
        held_out_events = set(geo_test[EVENT_GROUP].astype(str))
        geo_train = geo_train[~geo_train[EVENT_GROUP].astype(str).isin(held_out_events)]
        if geo_train[LABEL].nunique() == 2 and geo_test[LABEL].nunique() == 2:
            for name, classifier in candidates.items():
                geo_pipeline = Pipeline([("impute", SimpleImputer(strategy="median")), ("classifier", classifier.__class__(**classifier.get_params()))])
                comparison[name]["geographic_holdout"] = _evaluate(geo_pipeline, geo_train, geo_test)
        else:
            for result in comparison.values():
                result["geographic_holdout"] = {"status": "insufficient_class_coverage"}
    else:
        for result in comparison.values():
            result["geographic_holdout"] = {"status": "insufficient_geographic_groups", "available_groups": int(geography_groups.nunique())}

    selected_name = max(comparison, key=lambda name: comparison[name]["chronological_holdout"]["f1"])
    final_pipeline = Pipeline([("impute", SimpleImputer(strategy="median")),
                               ("classifier", candidates[selected_name].__class__(**candidates[selected_name].get_params()))])
    final_pipeline.fit(frame[FEATURES], frame[LABEL])
    version = f"{selected_name}-{fingerprint[:12]}"
    out_dir = Path(artifact_directory)
    out_dir.mkdir(parents=True, exist_ok=True)
    final_path = out_dir / f"{version}.joblib"
    bundle = {"pipeline": final_pipeline, "features": FEATURES, "label": LABEL,
              "model_version": version, "validation_status": "research_candidate",
              "dataset_fingerprint": fingerprint}
    with tempfile.NamedTemporaryFile(dir=out_dir, prefix=".candidate-", suffix=".joblib", delete=False) as tmp:
        temp_path = Path(tmp.name)
    try:
        joblib.dump(bundle, temp_path)
        os.replace(temp_path, final_path)
    finally:
        if temp_path.exists():
            temp_path.unlink()
    return {
        "model_version": version,
        "algorithm": selected_name,
        "validation_status": "research_candidate",
        "artifact_path": str(final_path),
        "dataset_fingerprint": fingerprint,
        "rows": int(len(frame)),
        "positive_rows": int(frame[LABEL].sum()),
        "geographic_groups": int(geography_groups.nunique()),
        "event_groups": int(frame[EVENT_GROUP].nunique()),
        "chronological_cutoff": cutoff.isoformat(),
        "provenance": provenance,
        "model_comparison": comparison,
        "review_required": True,
        "public_warning_eligible": False,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
