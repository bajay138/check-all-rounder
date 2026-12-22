# StrataWatch — 3D Telemetry Anomaly Detection & Agentic Investigation

StrataWatch is a full-stack telemetry anomaly detection and root-cause investigation platform featuring a **Three.js 3D-animated WebGL dashboard**, a **Python FastAPI + scikit-learn Isolation Forest & Threshold backend**, an explicit **five-stage agentic pipeline** (`Observe → Investigate → Diagnose → Validate → Report`), and **six reproducible fault scenarios** with saved verification evidence.

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│ React + Three.js 3D Dashboard (Port 3000)                │
│ • 3D Sensor Cluster & Perimeter Waveform (WebGL)         │
│ • Live SVG Dual-Layer Telemetry & Score Charts           │
│ • 5-Stage Investigation Panel · Scenario Lab · Config    │
└─────────────────────────┬────────────────────────────────┘
                          │ HTTP / JSON (/api/*)
┌─────────────────────────▼────────────────────────────────┐
│ FastAPI Backend (backend/main.py, Port 8000)             │
│ (or embedded TypeScript engine fallback in server.ts)    │
│ • Pydantic v2 validation (single & batch ingestion)      │
│ • IsolationForestDetector (scikit-learn)                 │
│ • ThresholdDetector (static bounds + stuck-sensor check) │
│ • Precision / Recall / F1 Evaluator                      │
│ • FiveStageAgentPipeline (Observe→Investigate→Diagnose   │
│   →Validate→Report)                                      │
└─────────────────────────┬────────────────────────────────┘
                          │ Evidence Artifacts
┌─────────────────────────▼────────────────────────────────┐
│ results/ (*_evidence.json & scenario_summary.md)         │
└──────────────────────────────────────────────────────────┘
```

## Repository Structure

- `backend/` — Python FastAPI service (`main.py`), Pydantic models (`models.py`), Isolation Forest + Threshold detectors (`detectors.py`), 5-stage pipeline (`agent_pipeline.py`), 6 scenario generators (`scenarios.py`), and CLI verification runner (`run_scenarios.py`).
- `src/` — React + TypeScript + Tailwind CSS + Three.js frontend (`TelemetryScene3D.tsx`, `TelemetryCharts.tsx`, `InvestigationPanel.tsx`, `ScenarioLab.tsx`, `ModelConfigPanel.tsx`).
- `server.ts` & `server/engine.ts` — Express + Vite dev/prod server on port `3000` with automatic `FASTAPI_URL` proxy support and a mathematically matching embedded TypeScript Isolation Forest engine for zero-dependency execution.
- `results/` — Saved JSON evidence and readable Markdown summary for all 6 abnormal scenarios.
- `tests/` — Pytest suite validating Pydantic schemas, metrics, pipeline stages, FastAPI routes, and all 6 scenarios.
- `slides/presentation.md` — Marp/Markdown-to-slides presentation deck + `scripts/build_pptx.py` for PowerPoint `.pptx` export.

## Local Setup & Run Instructions

### 1. Run with Python FastAPI + React Frontend (Recommended Local Setup)

```bash
# 1. Create Python virtual environment and install backend dependencies
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# 2. Start the FastAPI backend on port 8000
uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload

# 3. In a second terminal, install Node dependencies and start the frontend proxying to FastAPI
npm install
FASTAPI_URL=http://127.0.0.1:8000 npm run dev
```

Open `http://localhost:3000` in your browser.

### 2. Standalone Node/Vite Run (Zero Python Setup)

```bash
npm install
npm run dev
```

`server.ts` serves both the Vite frontend and `/api/*` endpoints using the embedded TypeScript Isolation Forest engine on port `3000`.

## Reproducing the 6 Abnormal Scenarios & Tests

### Run Scenarios via CLI (Python)

```bash
python3 -m backend.run_scenarios
```

### Run Scenarios via Dashboard UI

1. Open the **Scenario Lab** tab.
2. Click **Run All 6 & Save Evidence** to execute all scenarios and update `results/scenario_summary.md` and `results/*_evidence.json`.
3. Click **Inject & Investigate** on any scenario card (`Sudden Spike`, `Gradual Drift`, `Sensor Stuck Value`, `Sustained Latency Degradation`, `Correlated Multi-Channel Failure`, `Intermittent Dropouts`) to stream it into the 3D cluster and 5-stage report panel.

### Run Automated Tests

```bash
pytest -v
```

### Export Slide Deck to PPTX (Optional)

```bash
python3 scripts/build_pptx.py
```
