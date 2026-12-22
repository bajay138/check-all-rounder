from __future__ import annotations

import json
from pathlib import Path
from backend.main import RESULTS_DIR, execute_scenario, render_evidence_markdown, store
from backend.scenarios import SCENARIO_CATALOG


def main() -> None:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    store.bootstrap()
    evidences = []
    for scenario_id in SCENARIO_CATALOG:
        ev = execute_scenario(scenario_id, update_live_buffer=False)
        evidences.append(ev)
        out_path = RESULTS_DIR / f"{scenario_id}_evidence.json"
        out_path.write_text(json.dumps(ev.model_dump(), indent=2), encoding="utf-8")
        print(
            f"[{ 'PASS' if ev.passed else 'FAIL' }] {ev.scenario_name}: "
            f"diagnosed={ev.diagnosed_root_cause}, F1={ev.evaluation.combined.f1:.3f}"
        )

    summary_md = render_evidence_markdown(evidences)
    (RESULTS_DIR / "scenario_summary.md").write_text(summary_md, encoding="utf-8")
    print(f"Saved evidence files to {Path(RESULTS_DIR)}")


if __name__ == "__main__":
    main()
