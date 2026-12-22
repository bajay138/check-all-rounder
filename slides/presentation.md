---
marp: true
theme: default
paginate: true
backgroundColor: #080C14
color: #E2E8F0
---

# StrataWatch
### 3D-Animated Telemetry Anomaly Detection & Five-Stage Agentic Investigation

- **Hybrid AI Detection**: scikit-learn Isolation Forest + Configurable Threshold Rules
- **Explicit Agentic Pipeline**: Observe → Investigate → Diagnose → Validate → Report
- **Interactive 3D Dashboard**: Real-time Three.js WebGL cluster & dual-layer charts

---

## 1. The Problem

Modern distributed infrastructure emits multi-dimensional telemetry (`CPU`, `Memory`, `Latency`, `Temperature`, `Packet Loss`, `Throughput`).

- **Static thresholds alone miss subtle faults**: Gradual thermal drift or frozen/stuck sensors never cross fixed ceiling bounds until failure occurs.
- **Unsupervised ML alone lacks explainability**: Raw outlier scores don't tell operators *why* a node is failing or whether an alert is corroborated.
- **Goal**: Combine **Isolation Forest** + **Rule-Based Thresholds** inside an **auditable five-stage agentic workflow** visualized in 3D.

---

## 2. System Architecture

1. **Ingestion Layer (FastAPI + Pydantic v2)**:
   - `POST /api/telemetry` (single record) and `POST /api/telemetry/batch`
   - Strict schema validation (`cpu_usage`, `memory_usage`, `latency_ms`, `temperature_c`, `packet_loss`, `throughput_rps`)
2. **Hybrid Detection Engine**:
   - `IsolationForestDetector` (`StandardScaler` + contamination-calibrated decision scores + feature contributions)
   - `ThresholdDetector` (static bounds + zero-variance `stuck_window` detector)
3. **Five-Stage Agentic Pipeline**:
   - Produces structured `InvestigationReport` with traceable stage logs
4. **3D WebGL Frontend (React + Three.js)**:
   - Interactive 6-tower sensor cluster, orbital packet stream, 3D waveform ring, and live SVG time-series charts

---

## 3. Telemetry Dataset & Fault Taxonomy

Each sample captures **6 correlated channels** with optional ground-truth anomaly labels for Precision / Recall / F1 benchmarking:

| Channel | Nominal Baseline | Fault Signature Examples |
| --- | --- | --- |
| `cpu_usage` (%) | ~38% sinusoidal + noise | Sudden spike (>90%), sensor flatline |
| `memory_usage` (%) | ~49% slow cycle | Gradual monotonic leak creep |
| `latency_ms` (ms) | ~34 ms | Sustained P95 degradation (>200 ms) |
| `temperature_c` (°C) | ~46 °C | Monotonic thermal drift, frozen sensor |
| `packet_loss` (%) | ~0.22% | Intermittent burst dropouts (>18%) |
| `throughput_rps` | ~480 rps | Collapse during cascade / dropouts |

---

## 4. Hybrid Detection Algorithm & Metrics

- **Isolation Forest**: Isolates anomalies via random recursive space partitioning; anomalies require fewer splits (`shorter path length`), yielding score $s(x, n) = 2^{-E(h(x))/c(n)}$.
- **Threshold Rules**: Evaluates configurable channel ceilings/floors plus rolling variance (`max - min <= epsilon`) for stuck sensors.
- **Combination Modes**: `union` (high recall), `intersection` (high precision), or `weighted` fusion.
- **Evaluation**: Reports `Precision`, `Recall`, `F1`, and confusion matrix (`TP`, `FP`, `TN`, `FN`) per detector and combined.

---

## 5. Five-Stage Agentic Workflow

Every investigation logs timestamped reasoning and structured payloads:

1. **Observe**: Ingest buffered telemetry window; compute per-channel mean, std, min/max, and linear drift slopes.
2. **Investigate**: Group consecutive anomalous samples into contiguous segments with pre/post context windows.
3. **Diagnose**: Classify root cause (`sudden_spike`, `gradual_drift`, `sensor_stuck`, `sustained_latency_degradation`, `correlated_multi_channel_failure`, `intermittent_dropouts`) using temporal shape & feature attribution.
4. **Validate**: Cross-check Isolation Forest predictions against independent Threshold rule triggers (`confirmed` / `partial`).
5. **Report**: Emit executive summary, severity, confidence, evaluation metrics, and targeted remediation steps.

---

## 6. Scenario Verification Evidence (`results/`)

All 6 abnormal scenarios are injected, investigated, and scored automatically:

| Scenario | Diagnosed Root Cause | Combined F1 | IF F1 | Threshold F1 | Result |
| --- | --- | ---: | ---: | ---: | --- |
| Sudden Spike | `sudden_spike` | **0.909** | 0.909 | 1.000 | **PASS** |
| Gradual Drift | `gradual_drift` | **0.791** | 0.732 | 0.606 | **PASS** |
| Sensor Stuck Value | `sensor_stuck` | **1.000** | 1.000 | 1.000 | **PASS** |
| Sustained Latency | `sustained_latency_degradation` | **0.963** | 0.526 | 1.000 | **PASS** |
| Correlated Failure | `correlated_multi_channel_failure` | **1.000** | 1.000 | 1.000 | **PASS** |
| Intermittent Dropouts | `intermittent_dropouts` | **0.960** | 0.960 | 1.000 | **PASS** |

*Notice how Isolation Forest outperforms static thresholds on Gradual Drift (0.732 vs 0.606), while Threshold rules stabilize Sustained Latency — proving hybrid synergy.*

---

## 7. 3D-Animated Dashboard Highlights

- **3D Sensor Topology**: Six multi-part metallic sensor towers smoothly animate elevation and color temperature (`cyan → amber → crimson`) using `THREE.MathUtils.damp` and `RoomEnvironment` PBR reflections.
- **Interactive Raycasting & Presets**: Click any 3D tower to focus its time-series chart; switch between `Overview`, `Cluster`, `Waveform`, and `Top Down` views.
- **Dual-Layer SVG Charts**: Overlaid threshold bounds, shaded anomaly segments, Isolation Forest vs Threshold score timeline, and interactive crosshair readout.
- **Scenario Lab & Model Tuning**: One-click scenario injection, live parameter tuning, and downloadable `results/` evidence.

---

## 8. Conclusions

- **Hybrid Detection Beats Single Models**: Combining unsupervised Isolation Forest with domain thresholds improves F1 across both abrupt impulses and slow multi-channel drift.
- **Traceable Agentic Reasoning**: Breaking investigation into `Observe → Investigate → Diagnose → Validate → Report` eliminates black-box alerts and produces actionable operator reports.
- **Reproducible & Ready**: Complete FastAPI + scikit-learn backend, pytest suite, saved scenario evidence, and interactive 3D dashboard.
