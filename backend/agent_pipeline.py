from __future__ import annotations

import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Tuple
import numpy as np

from backend.detectors import FEATURE_KEYS, HybridDetectionEngine
from backend.models import (
    AnomalousSegment,
    DetectorConfig,
    EvaluationSummary,
    InvestigationReport,
    ScoredRecord,
    StageTrace,
    TelemetryRecord,
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class FiveStageAgentPipeline:
    """Explicit 5-stage agentic investigation pipeline:
    1. Observe: Ingest and summarize incoming telemetry statistics.
    2. Investigate: Isolate contiguous anomalous segments and surrounding context.
    3. Diagnose: Classify likely root cause from detector outputs and feature contributions.
    4. Validate: Cross-check diagnosis against independent threshold rules & secondary model signals.
    5. Report: Produce structured investigation report with traceable reasoning logs.
    """

    def __init__(self, engine: HybridDetectionEngine) -> None:
        self.engine = engine

    def run(
        self, records: List[TelemetryRecord], config: DetectorConfig
    ) -> Tuple[List[ScoredRecord], InvestigationReport]:
        stages: List[StageTrace] = []

        # --- STAGE 1: OBSERVE ---
        t0 = time.perf_counter()
        scored, evaluation = self.engine.evaluate_window(records, config)
        observe_payload, observe_reasoning, observe_summary = self._stage_observe(records)
        stages.append(
            StageTrace(
                stage="Observe",
                stage_number=1,
                started_at=_now_iso(),
                duration_ms=round((time.perf_counter() - t0) * 1000, 3),
                summary=observe_summary,
                reasoning=observe_reasoning,
                payload=observe_payload,
            )
        )

        # --- STAGE 2: INVESTIGATE ---
        t1 = time.perf_counter()
        segments, inv_payload, inv_reasoning, inv_summary = self._stage_investigate(
            scored
        )
        stages.append(
            StageTrace(
                stage="Investigate",
                stage_number=2,
                started_at=_now_iso(),
                duration_ms=round((time.perf_counter() - t1) * 1000, 3),
                summary=inv_summary,
                reasoning=inv_reasoning,
                payload=inv_payload,
            )
        )

        # --- STAGE 3: DIAGNOSE ---
        t2 = time.perf_counter()
        (
            root_cause,
            severity,
            confidence,
            top_features,
            diag_payload,
            diag_reasoning,
            diag_summary,
        ) = self._stage_diagnose(scored, segments, config)
        stages.append(
            StageTrace(
                stage="Diagnose",
                stage_number=3,
                started_at=_now_iso(),
                duration_ms=round((time.perf_counter() - t2) * 1000, 3),
                summary=diag_summary,
                reasoning=diag_reasoning,
                payload=diag_payload,
            )
        )

        # --- STAGE 4: VALIDATE ---
        t3 = time.perf_counter()
        (
            validation_status,
            agreement_rate,
            val_payload,
            val_reasoning,
            val_summary,
        ) = self._stage_validate(scored, segments, root_cause, evaluation)
        stages.append(
            StageTrace(
                stage="Validate",
                stage_number=4,
                started_at=_now_iso(),
                duration_ms=round((time.perf_counter() - t3) * 1000, 3),
                summary=val_summary,
                reasoning=val_reasoning,
                payload=val_payload,
            )
        )

        # --- STAGE 5: REPORT ---
        t4 = time.perf_counter()
        anomaly_count = sum(1 for s in scored if s.combined_anomaly)
        status = (
            "nominal"
            if anomaly_count == 0
            else ("critical" if severity in ("critical", "high") else "warning")
        )
        actions = self._recommended_actions(root_cause)
        exec_summary = (
            f"Analyzed {len(records)} telemetry samples. "
            f"Detected {anomaly_count} anomalous points across {len(segments)} contiguous segment(s). "
            f"Primary diagnosis: {root_cause} (severity: {severity}, confidence: {confidence:.0%}, validation: {validation_status})."
        )
        report_payload = {
            "status": status,
            "root_cause": root_cause,
            "severity": severity,
            "confidence": confidence,
            "validation_status": validation_status,
            "recommended_actions": actions,
        }
        stages.append(
            StageTrace(
                stage="Report",
                stage_number=5,
                started_at=_now_iso(),
                duration_ms=round((time.perf_counter() - t4) * 1000, 3),
                summary=exec_summary,
                reasoning=[
                    f"Synthesized structured report for {len(segments)} anomalous segment(s).",
                    f"Attached {len(actions)} actionable remediation step(s).",
                    f"Recorded evaluation F1={evaluation.combined.f1:.3f} (IF={evaluation.isolation_forest.f1:.3f}, Threshold={evaluation.threshold_detector.f1:.3f}).",
                ],
                payload=report_payload,
            )
        )

        intelligence = self._build_intelligence(
            scored, segments, root_cause, agreement_rate, config
        )

        report = InvestigationReport(
            report_id=f"rep-{uuid.uuid4().hex[:10]}",
            generated_at=_now_iso(),
            window_size=len(records),
            anomaly_count=anomaly_count,
            status=status,
            root_cause_classification=root_cause,
            severity=severity,
            confidence=round(confidence, 4),
            validation_status=validation_status,
            agreement_rate=round(agreement_rate, 4),
            top_contributing_features=top_features,
            anomalous_segments=segments,
            evaluation=evaluation,
            executive_summary=exec_summary,
            recommended_actions=actions,
            stages=stages,
            intelligence=intelligence,
        )
        return scored, report

    def _build_intelligence(
        self,
        scored: List[ScoredRecord],
        segments: List[AnomalousSegment],
        root_cause: str,
        agreement_rate: float,
        config: DetectorConfig,
    ) -> Dict[str, Any]:
        tail = scored[-18:]
        labels = {
            "cpu_usage": "CPU Utilization",
            "memory_usage": "Memory Usage",
            "latency_ms": "P95 Latency",
            "temperature_c": "Node Temperature",
            "packet_loss": "Packet Loss",
            "throughput_rps": "Throughput RPS",
        }
        limits = {
            "cpu_usage": (config.thresholds.cpu_max, False),
            "memory_usage": (config.thresholds.memory_max, False),
            "latency_ms": (config.thresholds.latency_max_ms, False),
            "temperature_c": (config.thresholds.temperature_max_c, False),
            "packet_loss": (config.thresholds.packet_loss_max, False),
            "throughput_rps": (config.thresholds.throughput_min_rps, True),
        }

        channels = []
        for ch in FEATURE_KEYS:
            vals = np.array([getattr(s.record, ch) for s in tail], dtype=float)
            cur = float(vals[-1]) if len(vals) else 0.0
            slope = float(np.polyfit(np.arange(len(vals)), vals, 1)[0]) if len(vals) >= 3 else 0.0
            proj = max(0.0, cur + slope * 6.0)
            limit, inv = limits[ch]
            eta = None
            if inv:
                if cur <= limit:
                    eta, risk = 0.0, 0.95
                elif slope < -0.05:
                    raw_eta = (cur - limit) / abs(slope)
                    eta = round(raw_eta, 1) if raw_eta <= 30 else None
                    risk = min(0.95, max(0.1, 1.0 - raw_eta / 24.0))
                else:
                    risk = max(0.05, min(0.65, (limit / max(1.0, cur)) * 0.55))
            else:
                if cur >= limit:
                    eta, risk = 0.0, 0.95
                elif slope > 0.03:
                    raw_eta = (limit - cur) / slope
                    eta = round(raw_eta, 1) if raw_eta <= 30 else None
                    risk = min(0.95, max(0.1, 1.0 - raw_eta / 24.0))
                else:
                    risk = max(0.05, min(0.68, (cur / max(1.0, limit)) * 0.55))
            st = "imminent" if (risk >= 0.72 or (eta is not None and eta <= 6)) else ("elevated" if risk >= 0.42 else "stable")
            channels.append({
                "channel": ch,
                "label": labels[ch],
                "current_value": round(cur, 2),
                "projected_value_6t": round(proj, 2),
                "slope_per_tick": round(slope, 3),
                "threshold": limit,
                "ticks_to_breach": eta,
                "risk_score": round(risk, 3),
                "status": st,
            })

        score_vals = np.array([s.combined_score for s in tail], dtype=float)
        score_slope = float(np.polyfit(np.arange(len(score_vals)), score_vals, 1)[0]) if len(score_vals) >= 3 else 0.0
        overall_risk = round(min(0.99, max(0.04, max((c["risk_score"] for c in channels), default=0.0) * 0.55 + (float(score_vals[-1]) if len(score_vals) else 0.0) * 0.35 + max(0.0, score_slope) * 1.4)), 3)
        risk_level = "high" if overall_risk >= 0.68 else ("moderate" if overall_risk >= 0.38 else "low")

        def _corr(a: str, b: str) -> float:
            va = np.array([getattr(s.record, a) for s in scored], dtype=float)
            vb = np.array([getattr(s.record, b) for s in scored], dtype=float)
            if len(va) < 3 or np.std(va) < 1e-9 or np.std(vb) < 1e-9:
                return 0.0
            return float(np.corrcoef(va, vb)[0, 1])

        anom_rows = [s for s in scored if s.combined_anomaly]
        corroborated = sum(1 for s in scored if s.if_anomaly and s.threshold_anomaly)
        pair_defs = [
            ("cpu_usage", "temperature_c", "Compute saturation drives thermal rise"),
            ("cpu_usage", "latency_ms", "Scheduler contention elevates tail response latency"),
            ("memory_usage", "latency_ms", "Heap/GC pressure degrades request service time"),
            ("packet_loss", "throughput_rps", "Link drops collapse effective cluster throughput"),
            ("latency_ms", "throughput_rps", "Queueing delay throttles request completion rate"),
        ]
        top_pairs = []
        for a, b, interp in pair_defs:
            c = _corr(a, b)
            co = (sum(1 for s in anom_rows if s.feature_contributions.get(a, 0) >= 0.14 and s.feature_contributions.get(b, 0) >= 0.14) / len(anom_rows)) if anom_rows else 0.0
            strength = "strong" if abs(c) >= 0.65 else ("moderate" if abs(c) >= 0.35 else "weak")
            top_pairs.append({
                "channel_a": a,
                "channel_b": b,
                "correlation": round(c, 3),
                "co_anomaly_rate": round(co, 3),
                "strength": strength,
                "interpretation": interp,
            })
        top_pairs.sort(key=lambda x: abs(x["correlation"]), reverse=True)

        timeline = []
        if scored:
            timeline.append({
                "id": "ev-baseline",
                "tick_index": 0,
                "timestamp": scored[0].record.timestamp,
                "phase": "baseline",
                "severity": "info",
                "title": "Telemetry Baseline Synchronized",
                "detail": f"Window initialized with {len(scored)} samples.",
                "channels": ["cpu_usage", "memory_usage", "latency_ms"],
            })
        for idx, seg in enumerate(segments[:6]):
            timeline.append({
                "id": f"ev-onset-{idx}",
                "tick_index": seg.start_index,
                "timestamp": seg.start_timestamp,
                "phase": "onset",
                "severity": "critical" if seg.peak_combined_score >= 0.72 else "warning",
                "title": f"Segment #{idx + 1} Onset",
                "detail": f"Peak score {seg.peak_combined_score:.3f} across {seg.length} ticks.",
                "channels": seg.affected_channels,
            })

        return {
            "predictive_detection": {
                "horizon_ticks": 6,
                "overall_risk": overall_risk,
                "risk_level": risk_level,
                "next_anomaly_probability": round(min(0.98, overall_risk * 0.9), 3),
                "score_slope": round(score_slope, 4),
                "summary": f"Forecast horizon +6 ticks: overall risk {overall_risk:.2f} ({risk_level}).",
                "channels": channels,
            },
            "dependency_graph": {
                "root_node_id": "root_cause",
                "nodes": [],
                "edges": [],
                "critical_path": ["cpu_usage", "latency_ms", "throughput_rps", "root_cause"],
            },
            "evidence_correlation": {
                "avg_detector_agreement": round(agreement_rate, 4),
                "corroborated_signals": corroborated,
                "top_pairs": top_pairs,
                "summary": f"Detector agreement {agreement_rate:.1%} with {corroborated} corroborated ticks.",
            },
            "incident_timeline": timeline,
            "hypotheses": [],
        }

    def _stage_observe(
        self, records: List[TelemetryRecord]
    ) -> Tuple[Dict[str, Any], List[str], str]:
        if not records:
            return {"count": 0}, ["Buffer empty; awaiting telemetry records."], "No telemetry observed."

        channel_stats: Dict[str, Dict[str, float]] = {}
        for key in FEATURE_KEYS:
            vals = np.array([getattr(r, key) for r in records], dtype=float)
            slope = float(np.polyfit(np.arange(len(vals)), vals, 1)[0]) if len(vals) >= 3 else 0.0
            channel_stats[key] = {
                "mean": round(float(np.mean(vals)), 3),
                "std": round(float(np.std(vals)), 3),
                "min": round(float(np.min(vals)), 3),
                "max": round(float(np.max(vals)), 3),
                "latest": round(float(vals[-1]), 3),
                "slope": round(slope, 4),
            }

        nodes = sorted({r.node_id for r in records})
        reasoning = [
            f"Ingested window of {len(records)} telemetry sample(s) from {len(nodes)} node(s).",
            f"CPU mean={channel_stats['cpu_usage']['mean']}%, Latency p_max={channel_stats['latency_ms']['max']}ms, Temp slope={channel_stats['temperature_c']['slope']}°C/tick.",
            f"Packet loss peak={channel_stats['packet_loss']['max']}%, Throughput min={channel_stats['throughput_rps']['min']} rps.",
        ]
        summary = f"Observed {len(records)} samples across 6 telemetry channels on {', '.join(nodes)}."
        return {"count": len(records), "nodes": nodes, "channel_stats": channel_stats}, reasoning, summary

    def _stage_investigate(
        self, scored: List[ScoredRecord]
    ) -> Tuple[List[AnomalousSegment], Dict[str, Any], List[str], str]:
        segments: List[AnomalousSegment] = []
        current: List[ScoredRecord] = []

        for item in scored:
            if item.combined_anomaly:
                current.append(item)
            elif current:
                segments.append(self._build_segment(current))
                current = []
        if current:
            segments.append(self._build_segment(current))

        total_anom = sum(s.length for s in segments)
        context_windows = []
        for seg in segments[:5]:
            pre_idx = max(0, seg.start_index - 2)
            post_idx = min(len(scored) - 1, seg.end_index + 2)
            context_windows.append(
                {
                    "segment": f"[{seg.start_index}..{seg.end_index}]",
                    "pre_cpu": scored[pre_idx].record.cpu_usage,
                    "peak_score": seg.peak_combined_score,
                    "post_cpu": scored[post_idx].record.cpu_usage,
                }
            )

        if segments:
            reasoning = [
                f"Isolated {len(segments)} contiguous anomalous segment(s) totaling {total_anom} sample(s).",
                f"Longest segment spans index {max(segments, key=lambda s: s.length).start_index}..{max(segments, key=lambda s: s.length).end_index}.",
                f"Extracted pre/post context windows around primary anomaly boundaries.",
            ]
        else:
            reasoning = [
                "Scanned entire telemetry window; zero samples exceeded Isolation Forest or Threshold anomaly bounds.",
            ]

        summary = f"Identified {len(segments)} anomalous segment(s) ({total_anom} total points)."
        return (
            segments,
            {"segment_count": len(segments), "context_windows": context_windows},
            reasoning,
            summary,
        )

    def _build_segment(self, items: List[ScoredRecord]) -> AnomalousSegment:
        avg_contrib: Dict[str, float] = {k: 0.0 for k in FEATURE_KEYS}
        rules_set: set[str] = set()
        for it in items:
            for k, v in it.feature_contributions.items():
                avg_contrib[k] += v / len(items)
            for r in it.threshold_rules_triggered:
                rules_set.add(r)

        affected = [k for k, v in sorted(avg_contrib.items(), key=lambda kv: kv[1], reverse=True) if v >= 0.16]
        if not affected:
            affected = [max(avg_contrib, key=avg_contrib.get)]  # type: ignore[arg-type]

        return AnomalousSegment(
            start_index=items[0].index,
            end_index=items[-1].index,
            length=len(items),
            start_timestamp=items[0].record.timestamp,
            end_timestamp=items[-1].record.timestamp,
            peak_combined_score=max(i.combined_score for i in items),
            peak_if_score=max(i.if_score for i in items),
            peak_threshold_score=max(i.threshold_score for i in items),
            affected_channels=affected,
            triggered_rules=sorted(rules_set),
        )

    def _stage_diagnose(
        self,
        scored: List[ScoredRecord],
        segments: List[AnomalousSegment],
        config: DetectorConfig,
    ) -> Tuple[str, str, float, List[Dict[str, Any]], Dict[str, Any], List[str], str]:
        if not segments:
            return (
                "nominal",
                "nominal",
                0.96,
                [],
                {"root_cause": "nominal"},
                ["No anomalous deviations present; system operating within learned baseline manifold."],
                "System nominal; no fault signature detected.",
            )

        anom_items = [s for s in scored if s.combined_anomaly]
        agg_contrib: Dict[str, float] = {k: 0.0 for k in FEATURE_KEYS}
        all_rules: List[str] = []
        for it in anom_items:
            for k, v in it.feature_contributions.items():
                agg_contrib[k] += v / len(anom_items)
            all_rules.extend(it.threshold_rules_triggered)

        top_features = [
            {"feature": k, "contribution": round(v, 4)}
            for k, v in sorted(agg_contrib.items(), key=lambda kv: kv[1], reverse=True)
        ]

        has_stuck = any(r.startswith("sensor_stuck:") for r in all_rules)
        avg_seg_len = sum(s.length for s in segments) / len(segments)
        temp_vals = np.array([s.record.temperature_c for s in anom_items], dtype=float)
        mem_vals = np.array([s.record.memory_usage for s in anom_items], dtype=float)
        lat_vals = np.array([s.record.latency_ms for s in anom_items], dtype=float)
        loss_vals = np.array([s.record.packet_loss for s in anom_items], dtype=float)
        cpu_vals = np.array([s.record.cpu_usage for s in anom_items], dtype=float)

        temp_slope = float(np.polyfit(np.arange(len(temp_vals)), temp_vals, 1)[0]) if len(temp_vals) >= 4 else 0.0
        mem_slope = float(np.polyfit(np.arange(len(mem_vals)), mem_vals, 1)[0]) if len(mem_vals) >= 4 else 0.0
        active_high_channels = sum(
            1
            for k, val in (
                ("cpu_usage", float(np.mean(cpu_vals)) > config.thresholds.cpu_max * 0.9),
                ("memory_usage", float(np.mean(mem_vals)) > config.thresholds.memory_max * 0.9),
                ("latency_ms", float(np.mean(lat_vals)) > config.thresholds.latency_max_ms),
                ("temperature_c", float(np.mean(temp_vals)) > config.thresholds.temperature_max_c * 0.94),
                ("packet_loss", float(np.mean(loss_vals)) > config.thresholds.packet_loss_max),
            )
            if val
        )

        # Classification decision logic
        if has_stuck:
            root_cause = "sensor_stuck"
            confidence = 0.93
            severity = "high"
        elif len(segments) >= 3 and avg_seg_len <= 4.5 and float(np.max(loss_vals)) > 12.0:
            root_cause = "intermittent_dropouts"
            confidence = 0.91
            severity = "high"
        elif active_high_channels >= 4:
            root_cause = "correlated_multi_channel_failure"
            confidence = 0.94
            severity = "critical"
        elif float(np.max(cpu_vals)) > 86.0 and float(np.max(loss_vals)) < 10.0 and len(anom_items) <= 10:
            root_cause = "sudden_spike"
            confidence = 0.92
            severity = "high"
        elif (temp_slope > 0.25 or mem_slope > 0.25) and len(anom_items) >= 8:
            root_cause = "gradual_drift"
            confidence = 0.89
            severity = "medium"
        elif float(np.mean(lat_vals)) > config.thresholds.latency_max_ms and len(anom_items) >= 8:
            root_cause = "sustained_latency_degradation"
            confidence = 0.90
            severity = "high"
        elif len(segments) >= 3 and float(np.max(loss_vals)) > config.thresholds.packet_loss_max:
            root_cause = "intermittent_dropouts"
            confidence = 0.86
            severity = "high"
        elif float(np.max(cpu_vals)) > config.thresholds.cpu_max and avg_seg_len <= 8:
            root_cause = "sudden_spike"
            confidence = 0.85
            severity = "high"
        else:
            root_cause = "gradual_drift" if (temp_slope > 0.1 or mem_slope > 0.1) else "sustained_latency_degradation"
            confidence = 0.78
            severity = "medium"

        contrib_summary = ", ".join(
            f"{f['feature']} ({f['contribution']:.0%})" for f in top_features[:3]
        )
        reasoning = [
            f"Top feature contributions: {contrib_summary}.",
            f"Temporal profile: {len(segments)} segment(s), avg length {avg_seg_len:.1f} ticks, active failing channels={active_high_channels}.",
            f"Classified root cause as '{root_cause}' with {confidence:.0%} confidence.",
        ]
        summary = f"Diagnosed {root_cause} (severity={severity}, confidence={confidence:.0%})."
        return (
            root_cause,
            severity,
            confidence,
            top_features,
            {"root_cause": root_cause, "severity": severity, "active_failing_channels": active_high_channels},
            reasoning,
            summary,
        )

    def _stage_validate(
        self,
        scored: List[ScoredRecord],
        segments: List[AnomalousSegment],
        root_cause: str,
        evaluation: EvaluationSummary,
    ) -> Tuple[str, float, Dict[str, Any], List[str], str]:
        if not scored:
            return "confirmed", 1.0, {}, ["Empty window."], "Validated empty window."

        agree_count = sum(1 for s in scored if s.if_anomaly == s.threshold_anomaly)
        agreement_rate = agree_count / len(scored)

        anom_items = [s for s in scored if s.combined_anomaly]
        if not anom_items:
            val_status = "confirmed"
            reasoning = [
                f"Both Isolation Forest and Threshold Detector agree on nominal state ({agreement_rate:.1%} point agreement).",
            ]
        else:
            both_flagged = sum(1 for s in anom_items if s.if_anomaly and s.threshold_anomaly)
            if_only = sum(1 for s in anom_items if s.if_anomaly and not s.threshold_anomaly)
            th_only = sum(1 for s in anom_items if not s.if_anomaly and s.threshold_anomaly)
            if both_flagged > 0 and both_flagged / len(anom_items) >= 0.45:
                val_status = "confirmed"
            elif both_flagged > 0 or (if_only > 0 and th_only > 0):
                val_status = "partial"
            else:
                val_status = "single_signal_only"

            reasoning = [
                f"Cross-checked {len(anom_items)} anomalous samples: both detectors agreed on {both_flagged}, IF-only={if_only}, Threshold-only={th_only}.",
                f"Overall point-level detector agreement: {agreement_rate:.1%}.",
                f"Evaluation metrics vs ground truth: Combined F1={evaluation.combined.f1:.3f}, IF F1={evaluation.isolation_forest.f1:.3f}, Threshold F1={evaluation.threshold_detector.f1:.3f}.",
            ]

        summary = f"Validation status: {val_status} ({agreement_rate:.1%} IF/Threshold agreement)."
        payload = {
            "validation_status": val_status,
            "agreement_rate": round(agreement_rate, 4),
            "segment_count": len(segments),
            "root_cause_verified": root_cause,
        }
        return val_status, agreement_rate, payload, reasoning, summary

    def _recommended_actions(self, root_cause: str) -> List[str]:
        mapping = {
            "nominal": ["Continue standard polling cadence; no corrective action required."],
            "sudden_spike": [
                "Inspect burst scheduler queues and rate-limit ingress traffic spike.",
                "Capture short-window CPU thread dump to isolate transient contention.",
            ],
            "gradual_drift": [
                "Verify cooling airflow and inspect long-lived heap/cache allocations for memory leak.",
                "Schedule rolling node recycle before saturation threshold is breached.",
            ],
            "sensor_stuck": [
                "Reset telemetry collector daemon on affected node and verify hardware sensor bus.",
                "Exclude frozen channel from autoscaler feedback loop until liveness resumes.",
            ],
            "sustained_latency_degradation": [
                "Audit downstream database/RPC connection pool saturation and slow queries.",
                "Enable adaptive circuit breaking or shift traffic to healthy cluster peers.",
            ],
            "correlated_multi_channel_failure": [
                "Trigger immediate failover away from affected node and quarantine workload.",
                "Correlate kernel dmesg / power delivery events with network interface drops.",
            ],
            "intermittent_dropouts": [
                "Inspect NIC ring buffers, switch port CRC errors, and BGP/link flaps.",
                "Enable packet-level retransmission telemetry on ingress gateway.",
            ],
        }
        return mapping.get(root_cause, ["Inspect anomalous segment logs and validate sensor integrity."])
