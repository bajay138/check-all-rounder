from __future__ import annotations

import json
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Deque, Dict, List

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from backend.agent_pipeline import FiveStageAgentPipeline
from backend.detectors import HybridDetectionEngine
from backend.models import (
    DetectorConfig,
    InvestigationReport,
    ScenarioEvidence,
    ScenarioMetadata,
    TelemetryBatch,
    TelemetryRecord,
)
from backend.scenarios import (
    SCENARIO_BUILDERS,
    SCENARIO_CATALOG,
    generate_nominal_stream,
)

RESULTS_DIR = Path(__file__).resolve().parent.parent / "results"


class TelemetryStore:
    def __init__(self, maxlen: int = 400) -> None:
        self.buffer: Deque[TelemetryRecord] = deque(maxlen=maxlen)
        self.config: DetectorConfig = DetectorConfig()
        self.engine = HybridDetectionEngine()
        self.pipeline = FiveStageAgentPipeline(self.engine)
        self.latest_report: InvestigationReport | None = None
        self.tick_counter: int = 0

    def bootstrap(self) -> None:
        nominal = generate_nominal_stream(80, seed=42)
        self.buffer.clear()
        self.buffer.extend(nominal)
        self.engine.fit_baseline(nominal, self.config)
        _, report = self.pipeline.run(list(self.buffer), self.config)
        self.latest_report = report


store = TelemetryStore()


@asynccontextmanager
async def lifespan(_: FastAPI):
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    store.bootstrap()
    yield


app = FastAPI(
    title="StrataWatch Telemetry & Agentic Anomaly API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> Dict[str, object]:
    return {
        "status": "ok",
        "backend": "fastapi",
        "buffer_size": len(store.buffer),
    }


@app.post("/api/telemetry")
def ingest_single(record: TelemetryRecord) -> Dict[str, object]:
    store.buffer.append(record)
    scored, report = store.pipeline.run(list(store.buffer), store.config)
    store.latest_report = report
    return {
        "ingested": 1,
        "buffer_size": len(store.buffer),
        "latest_scored": scored[-1].model_dump(),
        "report": report.model_dump(),
    }


@app.post("/api/telemetry/batch")
def ingest_batch(batch: TelemetryBatch) -> Dict[str, object]:
    if batch.replace_buffer:
        store.buffer.clear()
    for rec in batch.records:
        store.buffer.append(rec)

    if batch.refit_baseline or batch.replace_buffer:
        buf_list = list(store.buffer)
        clean_rows = [r for r in buf_list if not r.ground_truth_anomaly]
        baseline = clean_rows if len(clean_rows) >= 12 else buf_list[: max(8, len(buf_list) // 2)]
        if len(baseline) >= 6:
            store.engine.fit_baseline(baseline, store.config)

    scored, report = store.pipeline.run(list(store.buffer), store.config)
    store.latest_report = report
    return {
        "ingested": len(batch.records),
        "buffer_size": len(store.buffer),
        "evaluation": report.evaluation.model_dump(),
        "scored": [s.model_dump() for s in scored[-90:]],
        "report": report.model_dump(),
    }


@app.post("/api/telemetry/tick")
def advance_live_tick() -> Dict[str, object]:
    store.tick_counter += 1
    next_rec = generate_nominal_stream(1, seed=700 + store.tick_counter)[0]
    next_rec = next_rec.model_copy(
        update={"timestamp": datetime.now(timezone.utc).isoformat()}
    )
    store.buffer.append(next_rec)
    scored, report = store.pipeline.run(list(store.buffer), store.config)
    store.latest_report = report
    return {
        "scored": [s.model_dump() for s in scored[-80:]],
        "report": report.model_dump(),
    }


@app.get("/api/telemetry/live")
def get_live_state() -> Dict[str, object]:
    if not store.buffer:
        store.bootstrap()
    scored, report = store.pipeline.run(list(store.buffer), store.config)
    store.latest_report = report
    return {
        "scored": [s.model_dump() for s in scored[-90:]],
        "report": report.model_dump(),
        "config": store.config.model_dump(),
    }


@app.get("/api/config")
def get_config() -> DetectorConfig:
    return store.config


@app.put("/api/config")
def update_config(config: DetectorConfig) -> Dict[str, object]:
    store.config = config
    store.engine.fit_baseline(list(store.buffer), config)
    scored, report = store.pipeline.run(list(store.buffer), config)
    store.latest_report = report
    return {
        "config": store.config.model_dump(),
        "scored": [s.model_dump() for s in scored[-90:]],
        "report": report.model_dump(),
    }


@app.post("/api/pipeline/run")
def run_pipeline() -> Dict[str, object]:
    scored, report = store.pipeline.run(list(store.buffer), store.config)
    store.latest_report = report
    return {
        "scored": [s.model_dump() for s in scored[-90:]],
        "report": report.model_dump(),
    }


@app.get("/api/scenarios")
def list_scenarios() -> List[ScenarioMetadata]:
    return list(SCENARIO_CATALOG.values())


def execute_scenario(scenario_id: str, update_live_buffer: bool = True) -> ScenarioEvidence:
    if scenario_id not in SCENARIO_BUILDERS:
        raise HTTPException(status_code=404, detail=f"Unknown scenario: {scenario_id}")

    meta = SCENARIO_CATALOG[scenario_id]
    records = SCENARIO_BUILDERS[scenario_id]()

    # Train Isolation Forest on the initial nominal baseline prefix
    local_engine = HybridDetectionEngine()
    local_engine.fit_baseline(records[:28], store.config)
    local_pipeline = FiveStageAgentPipeline(local_engine)
    scored, report = local_pipeline.run(records, store.config)

    if update_live_buffer:
        store.buffer.clear()
        store.buffer.extend(records)
        store.engine.fit_baseline(records[:28], store.config)
        store.latest_report = report

    f1 = report.evaluation.combined.f1
    passed = (
        report.root_cause_classification == meta.expected_root_cause
        and f1 >= meta.expected_min_f1
        and len(report.anomalous_segments) >= 1
    )

    return ScenarioEvidence(
        scenario_id=meta.id,
        scenario_name=meta.name,
        executed_at=datetime.now(timezone.utc).isoformat(),
        expected_root_cause=meta.expected_root_cause,
        diagnosed_root_cause=report.root_cause_classification,
        validation_status=report.validation_status,
        passed=passed,
        pass_criteria={
            "expected_root_cause": meta.expected_root_cause,
            "min_combined_f1": meta.expected_min_f1,
            "min_segments": 1,
        },
        detected_segments=report.anomalous_segments,
        evaluation=report.evaluation,
        peak_if_score=max((s.if_score for s in scored), default=0.0),
        peak_threshold_score=max((s.threshold_score for s in scored), default=0.0),
        peak_combined_score=max((s.combined_score for s in scored), default=0.0),
        report=report,
    )


@app.post("/api/scenarios/{scenario_id}/inject")
def inject_scenario(scenario_id: str) -> Dict[str, object]:
    evidence = execute_scenario(scenario_id, update_live_buffer=True)
    scored, _ = store.pipeline.run(list(store.buffer), store.config)
    return {
        "evidence": evidence.model_dump(),
        "scored": [s.model_dump() for s in scored],
        "report": evidence.report.model_dump(),
    }


@app.post("/api/scenarios/run-all")
def run_all_scenarios() -> Dict[str, object]:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    evidences: List[ScenarioEvidence] = []
    for scenario_id in SCENARIO_CATALOG:
        ev = execute_scenario(scenario_id, update_live_buffer=False)
        evidences.append(ev)
        out_json = RESULTS_DIR / f"{scenario_id}_evidence.json"
        out_json.write_text(json.dumps(ev.model_dump(), indent=2), encoding="utf-8")

    summary_md = render_evidence_markdown(evidences)
    (RESULTS_DIR / "scenario_summary.md").write_text(summary_md, encoding="utf-8")

    return {
        "total": len(evidences),
        "passed": sum(1 for e in evidences if e.passed),
        "results": [e.model_dump() for e in evidences],
        "markdown_summary": summary_md,
    }


@app.get("/api/results")
def list_results() -> Dict[str, object]:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    evidences = []
    for path in sorted(RESULTS_DIR.glob("*_evidence.json")):
        evidences.append(json.loads(path.read_text(encoding="utf-8")))
    summary_path = RESULTS_DIR / "scenario_summary.md"
    summary_md = summary_path.read_text(encoding="utf-8") if summary_path.exists() else ""
    return {
        "results": evidences,
        "markdown_summary": summary_md,
    }


def render_evidence_markdown(evidences: List[ScenarioEvidence]) -> str:
    lines = [
        "# StrataWatch Scenario Verification Evidence",
        "",
        f"Generated: {datetime.now(timezone.utc).isoformat()}",
        "",
        "| Scenario | Expected Cause | Diagnosed Cause | Precision | Recall | F1 | Peak IF | Peak Thresh | Status |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
    ]
    for ev in evidences:
        m = ev.evaluation.combined
        status = "PASS" if ev.passed else "FAIL"
        lines.append(
            f"| {ev.scenario_name} | `{ev.expected_root_cause}` | `{ev.diagnosed_root_cause}` | "
            f"{m.precision:.3f} | {m.recall:.3f} | {m.f1:.3f} | {ev.peak_if_score:.3f} | {ev.peak_threshold_score:.3f} | **{status}** |"
        )
    lines.append("")
    for ev in evidences:
        lines.extend(
            [
                f"## {ev.scenario_name} (`{ev.scenario_id}`)",
                f"- **Result**: {'PASS' if ev.passed else 'FAIL'}",
                f"- **Validation**: {ev.validation_status}",
                f"- **Segments Detected**: {len(ev.detected_segments)}",
                f"- **Executive Summary**: {ev.report.executive_summary}",
                "",
            ]
        )
    return "\n".join(lines)
