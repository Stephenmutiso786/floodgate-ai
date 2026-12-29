import json

import pytest

from app.ml.training import DatasetRejected, METADATA_FIELDS, _metrics, _read_and_validate


def test_training_metrics_report_missed_events_and_false_negative_rate():
    result = _metrics([0, 0, 1, 1], [0, 1, 0, 1], [0.1, 0.7, 0.4, 0.9])
    assert result["confusion_matrix"] == [[1, 1], [1, 1]]
    assert result["false_negative_rate"] == 0.5
    assert result["recall"] == 0.5
    assert result["roc_auc"] == 0.75


def test_training_dataset_requires_provenance_sidecar(tmp_path):
    dataset = tmp_path / "events.csv"
    dataset.write_text("rain_24h_mm,flood_event_within_24h\n2,0\n", encoding="utf-8")
    with pytest.raises(DatasetRejected, match="provenance sidecar"):
        _read_and_validate(dataset)


def test_training_dataset_rejects_unlabelled_or_incomplete_csv(tmp_path):
    dataset = tmp_path / "events.csv"
    dataset.write_text("rain_24h_mm,flood_event_within_24h\n2,0\n", encoding="utf-8")
    metadata = {field: f"documented {field}" for field in METADATA_FIELDS}
    dataset.with_suffix(".csv.metadata.json").write_text(json.dumps(metadata), encoding="utf-8")
    with pytest.raises(DatasetRejected, match="missing required columns"):
        _read_and_validate(dataset)
