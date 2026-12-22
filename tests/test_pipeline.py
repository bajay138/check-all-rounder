from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.agent_pipeline import FiveStageAgentPipeline
from backend.detectors import HybridDetectionEngine, compute_binary_metrics
from backend.main import app, execute_scenario
from backend.models import DetectorConfig, TelemetryBatch, TelemetryRecord
from backend.scenarios import SCENARIO_CATALOG, generate_nominal_stream


def test_pydantic_telemetry_validation() -> None:
    valid = TelemetryRecord(
        cpu_usage=42.5,
        memory_usage=51.0,
        latency_ms=36.2,
        temperature_c=48.1,
        packet_loss=0.2,
        throughput_rps=470.0,
    )
    assert valid.node_id == "cluster-node-01"

    with pytest.raises(ValidationError):
        TelemetryRecord(
            cpu_usage=140.0,  # invalid > 100
            memory_usage=50.0,
            latency_ms=20.0,
            temperature_c=45.0,
            packet_loss=0.1,
            throughput_rps=400.0,
        )

    batch = TelemetryBatch(records=[valid])
    assert len(batch.records) == 1


def test_binary_metrics_computation() -> None:
    metrics = compute_binary_metrics(
        y_true=[True, True, False, False],
        y_pred=[True, False, True, False],
    )
    assert metrics.tp == 1
    assert metrics.fn == 1
    assert metrics.fp == 1
    assert metrics.tn == 1
    assert metrics.precision == 0.5
    assert metrics.recall == 0.5
    assert metrics.f1 == 0.5


def test_five_stage_pipeline_nominal() -> None:
    config = DetectorConfig()
    engine = HybridDetectionEngine()
    nominal = generate_nominal_stream(80, seed=42)
    engine.fit_baseline(nominal, config)
    pipeline = FiveStageAgentPipeline(engine)

    scored, report = pipeline.run(nominal, config)
    assert len(scored) == 80
    assert [s.stage for s in report.stages] == [
        "Observe",
        "Investigate",
        "Diagnose",
        "Validate",
        "Report",
    ]
    assert report.root_cause_classification == "nominal"


@pytest.mark.parametrize("scenario_id", list(SCENARIO_CATALOG.keys()))
def test_all_six_scenarios_pass(scenario_id: str) -> None:
    evidence = execute_scenario(scenario_id, update_live_buffer=False)
    assert evidence.passed is True, (
        f"Scenario {scenario_id} failed: expected={evidence.expected_root_cause}, "
        f"diagnosed={evidence.diagnosed_root_cause}, f1={evidence.evaluation.combined.f1}"
    )
    assert evidence.evaluation.combined.f1 >= evidence.pass_criteria["min_combined_f1"]
    assert len(evidence.detected_segments) >= 1


def test_fastapi_endpoints() -> None:
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        live = client.get("/api/telemetry/live")
        assert live.status_code == 200
        assert len(live.json()["scored"]) > 0

        inject = client.post("/api/scenarios/correlated_failure/inject")
        assert inject.status_code == 200
        body = inject.json()
        assert body["evidence"]["passed"] is True
        assert body["report"]["root_cause_classification"] == "correlated_multi_channel_failure"
