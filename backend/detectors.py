from __future__ import annotations

from typing import Dict, List, Tuple
import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler

from backend.models import (
    BinaryMetrics,
    CombinationMode,
    DetectorConfig,
    EvaluationSummary,
    ScoredRecord,
    TelemetryRecord,
)

FEATURE_KEYS = [
    "cpu_usage",
    "memory_usage",
    "latency_ms",
    "temperature_c",
    "packet_loss",
    "throughput_rps",
]


def record_to_vector(record: TelemetryRecord) -> np.ndarray:
    return np.array([getattr(record, k) for k in FEATURE_KEYS], dtype=float)


def compute_binary_metrics(y_true: List[bool], y_pred: List[bool]) -> BinaryMetrics:
    tp = sum(1 for yt, yp in zip(y_true, y_pred) if yt and yp)
    fp = sum(1 for yt, yp in zip(y_true, y_pred) if not yt and yp)
    tn = sum(1 for yt, yp in zip(y_true, y_pred) if not yt and not yp)
    fn = sum(1 for yt, yp in zip(y_true, y_pred) if yt and not yp)

    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    return BinaryMetrics(
        precision=round(precision, 4),
        recall=round(recall, 4),
        f1=round(f1, 4),
        tp=tp,
        fp=fp,
        tn=tn,
        fn=fn,
    )


class ThresholdDetector:
    """Configurable rule-based + stuck-sensor telemetry detector."""

    def evaluate(
        self, records: List[TelemetryRecord], config: DetectorConfig
    ) -> List[Tuple[float, bool, List[str]]]:
        t = config.thresholds
        results: List[Tuple[float, bool, List[str]]] = []

        for idx, rec in enumerate(records):
            rules: List[str] = []
            severity = 0.0

            if rec.cpu_usage > t.cpu_max:
                rules.append(f"cpu_usage>{t.cpu_max}")
                severity += min(1.0, (rec.cpu_usage - t.cpu_max) / max(1.0, 100.0 - t.cpu_max))
            if rec.memory_usage > t.memory_max:
                rules.append(f"memory_usage>{t.memory_max}")
                severity += min(1.0, (rec.memory_usage - t.memory_max) / max(1.0, 100.0 - t.memory_max))
            if rec.latency_ms > t.latency_max_ms:
                rules.append(f"latency_ms>{t.latency_max_ms}")
                severity += min(1.0, (rec.latency_ms - t.latency_max_ms) / max(20.0, t.latency_max_ms))
            if rec.temperature_c > t.temperature_max_c:
                rules.append(f"temperature_c>{t.temperature_max_c}")
                severity += min(1.0, (rec.temperature_c - t.temperature_max_c) / 25.0)
            if rec.packet_loss > t.packet_loss_max:
                rules.append(f"packet_loss>{t.packet_loss_max}")
                severity += min(1.0, (rec.packet_loss - t.packet_loss_max) / 15.0)
            if rec.throughput_rps < t.throughput_min_rps:
                rules.append(f"throughput_rps<{t.throughput_min_rps}")
                severity += min(1.0, (t.throughput_min_rps - rec.throughput_rps) / max(1.0, t.throughput_min_rps))

            # Stuck sensor detection (zero variance across trailing stuck_window)
            if idx + 1 >= t.stuck_window:
                window_slice = records[idx + 1 - t.stuck_window : idx + 1]
                for channel in ("cpu_usage", "temperature_c", "memory_usage"):
                    vals = [getattr(item, channel) for item in window_slice]
                    if max(vals) - min(vals) <= t.stuck_epsilon:
                        rules.append(f"sensor_stuck:{channel}")
                        severity += 0.85

            score = round(min(1.0, severity / 1.5), 4) if rules else 0.0
            results.append((score, len(rules) > 0, rules))

        return results


class IsolationForestDetector:
    """Scikit-learn Isolation Forest anomaly detector with feature attribution."""

    def __init__(self) -> None:
        self.scaler = StandardScaler()
        self.model: IsolationForest | None = None
        self.baseline_mean = np.zeros(len(FEATURE_KEYS))
        self.baseline_std = np.ones(len(FEATURE_KEYS))

    def fit(self, baseline_records: List[TelemetryRecord], config: DetectorConfig) -> None:
        if len(baseline_records) < 10:
            raise ValueError("At least 10 records are required to fit IsolationForest.")

        matrix = np.vstack([record_to_vector(r) for r in baseline_records])
        self.baseline_mean = np.mean(matrix, axis=0)
        self.baseline_std = np.where(np.std(matrix, axis=0) < 1e-6, 1.0, np.std(matrix, axis=0))

        scaled = self.scaler.fit_transform(matrix)
        if_cfg = config.isolation_forest
        self.model = IsolationForest(
            n_estimators=if_cfg.n_estimators,
            max_samples=min(if_cfg.max_samples, len(baseline_records)),
            contamination=if_cfg.contamination,
            random_state=if_cfg.random_state,
        )
        self.model.fit(scaled)

    def score_records(
        self, records: List[TelemetryRecord], config: DetectorConfig
    ) -> List[Tuple[float, bool, Dict[str, float]]]:
        if self.model is None:
            self.fit(records, config)

        matrix = np.vstack([record_to_vector(r) for r in records])
        scaled = self.scaler.transform(matrix)
        raw_decision = self.model.decision_function(scaled)  # higher = more normal

        # Convert decision_function into normalized [0, 1] anomaly score
        normalized_scores = np.clip(0.5 - raw_decision, 0.0, 1.0)
        threshold = config.isolation_forest.score_threshold

        # Stuck-window feature amplification for zero-variance anomalies
        stuck_w = config.thresholds.stuck_window
        results: List[Tuple[float, bool, Dict[str, float]]] = []

        for idx, vec in enumerate(matrix):
            z_scores = np.abs((vec - self.baseline_mean) / self.baseline_std)

            # Check local flatness relative to baseline variance
            flatness_boost = np.zeros(len(FEATURE_KEYS))
            if idx + 1 >= stuck_w:
                win = matrix[idx + 1 - stuck_w : idx + 1]
                win_std = np.std(win, axis=0)
                for col in range(len(FEATURE_KEYS)):
                    if win_std[col] <= config.thresholds.stuck_epsilon and self.baseline_std[col] > 0.05:
                        flatness_boost[col] = 2.5

            combined_z = z_scores + flatness_boost
            total_z = float(np.sum(combined_z)) or 1.0
            contributions = {
                FEATURE_KEYS[i]: round(float(combined_z[i] / total_z), 4)
                for i in range(len(FEATURE_KEYS))
            }

            score = float(normalized_scores[idx])
            if np.max(flatness_boost) > 0:
                score = max(score, min(0.96, threshold + 0.22))

            is_anomaly = score >= threshold
            results.append((round(score, 4), bool(is_anomaly), contributions))

        return results


class HybridDetectionEngine:
    """Combines Isolation Forest and Threshold detectors and computes precision/recall/F1."""

    def __init__(self) -> None:
        self.if_detector = IsolationForestDetector()
        self.threshold_detector = ThresholdDetector()

    def fit_baseline(self, records: List[TelemetryRecord], config: DetectorConfig) -> None:
        nominal = [r for r in records if not r.ground_truth_anomaly]
        fit_set = nominal if len(nominal) >= 20 else records
        self.if_detector.fit(fit_set, config)

    def evaluate_window(
        self, records: List[TelemetryRecord], config: DetectorConfig
    ) -> Tuple[List[ScoredRecord], EvaluationSummary]:
        if not records:
            empty_metrics = BinaryMetrics(precision=0.0, recall=0.0, f1=0.0, tp=0, fp=0, tn=0, fn=0)
            return [], EvaluationSummary(
                labeled_count=0,
                isolation_forest=empty_metrics,
                threshold_detector=empty_metrics,
                combined=empty_metrics,
            )

        if self.if_detector.model is None:
            self.fit_baseline(records, config)

        if_outputs = self.if_detector.score_records(records, config)
        th_outputs = self.threshold_detector.evaluate(records, config)

        scored: List[ScoredRecord] = []
        y_true: List[bool] = []
        y_if: List[bool] = []
        y_th: List[bool] = []
        y_comb: List[bool] = []

        for idx, rec in enumerate(records):
            if_score, if_anom, contrib = if_outputs[idx]
            th_score, th_anom, rules = th_outputs[idx]

            comb_score = round(
                min(1.0, config.if_weight * if_score + config.threshold_weight * th_score),
                4,
            )
            if config.combination_mode == CombinationMode.UNION:
                comb_anom = if_anom or th_anom
            elif config.combination_mode == CombinationMode.INTERSECTION:
                comb_anom = if_anom and th_anom
            else:
                comb_anom = comb_score >= config.isolation_forest.score_threshold

            scored.append(
                ScoredRecord(
                    index=idx,
                    record=rec,
                    if_score=if_score,
                    if_anomaly=if_anom,
                    threshold_score=th_score,
                    threshold_anomaly=th_anom,
                    threshold_rules_triggered=rules,
                    combined_score=comb_score,
                    combined_anomaly=comb_anom,
                    feature_contributions=contrib,
                )
            )
            y_true.append(rec.ground_truth_anomaly)
            y_if.append(if_anom)
            y_th.append(th_anom)
            y_comb.append(comb_anom)

        summary = EvaluationSummary(
            labeled_count=len(records),
            isolation_forest=compute_binary_metrics(y_true, y_if),
            threshold_detector=compute_binary_metrics(y_true, y_th),
            combined=compute_binary_metrics(y_true, y_comb),
        )
        return scored, summary
