from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class CombinationMode(str, Enum):
    UNION = "union"
    INTERSECTION = "intersection"
    WEIGHTED = "weighted"


class TelemetryRecord(BaseModel):
    timestamp: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    node_id: str = Field(default="cluster-node-01", min_length=1, max_length=64)
    cpu_usage: float = Field(..., ge=0.0, le=100.0)
    memory_usage: float = Field(..., ge=0.0, le=100.0)
    latency_ms: float = Field(..., ge=0.0, le=60000.0)
    temperature_c: float = Field(..., ge=-20.0, le=150.0)
    packet_loss: float = Field(..., ge=0.0, le=100.0)
    throughput_rps: float = Field(..., ge=0.0, le=1000000.0)
    ground_truth_anomaly: bool = Field(default=False)
    anomaly_type: Optional[str] = Field(default=None)


class TelemetryBatch(BaseModel):
    records: List[TelemetryRecord] = Field(..., min_length=1, max_length=5000)
    replace_buffer: bool = Field(default=False)
    refit_baseline: bool = Field(default=False)


class IsolationForestConfig(BaseModel):
    contamination: float = Field(default=0.12, gt=0.0, le=0.5)
    n_estimators: int = Field(default=120, ge=20, le=500)
    max_samples: int = Field(default=64, ge=16, le=512)
    random_state: int = Field(default=42)
    score_threshold: float = Field(default=0.60, ge=0.1, le=0.95)


class ThresholdConfig(BaseModel):
    cpu_max: float = Field(default=82.0, ge=10.0, le=100.0)
    memory_max: float = Field(default=84.0, ge=10.0, le=100.0)
    latency_max_ms: float = Field(default=145.0, ge=5.0, le=10000.0)
    temperature_max_c: float = Field(default=74.0, ge=20.0, le=130.0)
    packet_loss_max: float = Field(default=3.5, ge=0.1, le=100.0)
    throughput_min_rps: float = Field(default=220.0, ge=0.0, le=100000.0)
    stuck_window: int = Field(default=6, ge=3, le=30)
    stuck_epsilon: float = Field(default=1e-4, ge=0.0, le=1.0)


class DetectorConfig(BaseModel):
    isolation_forest: IsolationForestConfig = Field(default_factory=IsolationForestConfig)
    thresholds: ThresholdConfig = Field(default_factory=ThresholdConfig)
    combination_mode: CombinationMode = Field(default=CombinationMode.UNION)
    if_weight: float = Field(default=0.55, ge=0.0, le=1.0)
    threshold_weight: float = Field(default=0.45, ge=0.0, le=1.0)


class BinaryMetrics(BaseModel):
    precision: float
    recall: float
    f1: float
    tp: int
    fp: int
    tn: int
    fn: int


class EvaluationSummary(BaseModel):
    labeled_count: int
    isolation_forest: BinaryMetrics
    threshold_detector: BinaryMetrics
    combined: BinaryMetrics


class ScoredRecord(BaseModel):
    index: int
    record: TelemetryRecord
    if_score: float
    if_anomaly: bool
    threshold_score: float
    threshold_anomaly: bool
    threshold_rules_triggered: List[str]
    combined_score: float
    combined_anomaly: bool
    feature_contributions: Dict[str, float]


class AnomalousSegment(BaseModel):
    start_index: int
    end_index: int
    length: int
    start_timestamp: str
    end_timestamp: str
    peak_combined_score: float
    peak_if_score: float
    peak_threshold_score: float
    affected_channels: List[str]
    triggered_rules: List[str]


class StageTrace(BaseModel):
    stage: str
    stage_number: int
    started_at: str
    duration_ms: float
    summary: str
    reasoning: List[str]
    payload: Dict[str, Any]


class InvestigationReport(BaseModel):
    report_id: str
    generated_at: str
    window_size: int
    anomaly_count: int
    status: str
    root_cause_classification: str
    severity: str
    confidence: float
    validation_status: str
    agreement_rate: float
    top_contributing_features: List[Dict[str, Any]]
    anomalous_segments: List[AnomalousSegment]
    evaluation: EvaluationSummary
    executive_summary: str
    recommended_actions: List[str]
    stages: List[StageTrace]
    intelligence: Optional[Dict[str, Any]] = None


class ScenarioMetadata(BaseModel):
    id: str
    name: str
    description: str
    expected_root_cause: str
    injected_samples: int
    expected_min_f1: float


class ScenarioEvidence(BaseModel):
    scenario_id: str
    scenario_name: str
    executed_at: str
    expected_root_cause: str
    diagnosed_root_cause: str
    validation_status: str
    passed: bool
    pass_criteria: Dict[str, Any]
    detected_segments: List[AnomalousSegment]
    evaluation: EvaluationSummary
    peak_if_score: float
    peak_threshold_score: float
    peak_combined_score: float
    report: InvestigationReport
