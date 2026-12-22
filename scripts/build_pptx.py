"""Optional helper to export the StrataWatch presentation to a PowerPoint (.pptx) file.
Requires: pip install python-pptx
"""
from pathlib import Path
from pptx import Presentation
from pptx.util import Inches, Pt


SLIDES = [
    (
        "StrataWatch: 3D Telemetry Anomaly Detection",
        [
            "Hybrid AI Detection: Isolation Forest + Configurable Threshold Rules",
            "Explicit 5-Stage Agentic Workflow: Observe -> Investigate -> Diagnose -> Validate -> Report",
            "Interactive Three.js 3D WebGL Dashboard + FastAPI Backend",
        ],
    ),
    (
        "The Problem & Motivation",
        [
            "Distributed nodes emit correlated CPU, Memory, Latency, Thermal, Packet Loss, and Throughput signals.",
            "Static thresholds miss gradual drift and frozen/stuck sensors.",
            "Black-box ML outlier scores lack root-cause context and independent validation.",
        ],
    ),
    (
        "System Architecture",
        [
            "Frontend: React + Three.js 3D cluster, live SVG charts, 5-stage report panel, Scenario Lab.",
            "Backend: FastAPI + Pydantic v2 validation for single-record & batch ingestion.",
            "Detection Engine: scikit-learn IsolationForest + ThresholdDetector + Precision/Recall/F1 evaluator.",
        ],
    ),
    (
        "AI Detection Algorithm & Evaluation",
        [
            "Isolation Forest isolates anomalies by shorter random partition path length.",
            "Threshold Detector checks configurable bounds and zero-variance stuck-sensor windows.",
            "Supports Union, Intersection, and Weighted score fusion with full TP/FP/TN/FN metrics.",
        ],
    ),
    (
        "Five-Stage Agentic Workflow",
        [
            "1. Observe: Summarize channel statistics and drift slopes.",
            "2. Investigate: Group anomalous points into contiguous segments with context.",
            "3. Diagnose: Classify fault root cause from temporal shape & feature attribution.",
            "4. Validate: Cross-check Isolation Forest against Threshold signals.",
            "5. Report: Emit structured investigation report with remediation actions.",
        ],
    ),
    (
        "Scenario Evidence Summary (6 / 6 PASS)",
        [
            "Sudden Spike: F1 = 0.909 | Diagnosed = sudden_spike (PASS)",
            "Gradual Drift: F1 = 0.791 | IF (0.732) outperforms Threshold (0.606) (PASS)",
            "Sensor Stuck Value: F1 = 1.000 | Diagnosed = sensor_stuck (PASS)",
            "Sustained Latency: F1 = 0.963 | Diagnosed = sustained_latency_degradation (PASS)",
            "Correlated Failure: F1 = 1.000 | Diagnosed = correlated_multi_channel_failure (PASS)",
            "Intermittent Dropouts: F1 = 0.960 | Diagnosed = intermittent_dropouts (PASS)",
        ],
    ),
    (
        "Conclusions & Next Steps",
        [
            "Hybrid Isolation Forest + Threshold detection achieves high F1 across diverse fault modes.",
            "Five-stage traceable reasoning gives operators auditable root-cause evidence.",
            "Future work: Persistent time-series storage and automated remediation webhooks.",
        ],
    ),
]


def main() -> None:
    prs = Presentation()
    for idx, (title, bullets) in enumerate(SLIDES):
        layout = prs.slide_layouts[0] if idx == 0 else prs.slide_layouts[1]
        slide = prs.slides.add_slide(layout)
        slide.shapes.title.text = title
        if idx == 0:
            slide.placeholders[1].text = "\n".join(bullets)
        else:
            tf = slide.placeholders[1].text_frame
            tf.clear()
            for b_idx, line in enumerate(bullets):
                p = tf.paragraphs[0] if b_idx == 0 else tf.add_paragraph()
                p.text = line
                p.font.size = Pt(18)

    out_path = Path(__file__).resolve().parent.parent / "slides" / "stratawatch_deck.pptx"
    prs.save(str(out_path))
    print(f"Saved PowerPoint deck to {out_path}")


if __name__ == "__main__":
    main()
