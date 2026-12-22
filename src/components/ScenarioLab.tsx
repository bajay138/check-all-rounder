import { useState } from 'react';
import { CheckCircle2, Play, Sparkles, XCircle } from 'lucide-react';
import type { ScenarioEvidence, ScenarioMetadata } from '../types/telemetry';

interface ScenarioLabProps {
  scenarios: ScenarioMetadata[];
  results: ScenarioEvidence[];
  markdownSummary: string;
  busy: boolean;
  onInjectScenario: (id: string) => Promise<void>;
  onRunAllScenarios: () => Promise<void>;
}

export default function ScenarioLab({
  scenarios,
  results,
  markdownSummary,
  busy,
  onInjectScenario,
  onRunAllScenarios,
}: ScenarioLabProps) {
  const [selectedEvidence, setSelectedEvidence] = useState<ScenarioEvidence | null>(null);

  const passedCount = results.filter((r) => r.passed).length;

  return (
    <div className="flex flex-col gap-6">
      {/* Header Toolbar */}
      <div className="glass-panel rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-amber-50 tracking-tight">
            Abnormal Scenario Injection & Verification Suite
          </h2>
          <p className="text-sm text-stone-400 mt-1">
            Inject any of the 6 fault scenarios into the live 3D telemetry stream or execute the full suite to capture precision/recall/F1 evidence in <code className="font-mono text-cyan-300">results/</code>.
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={onRunAllScenarios}
          className="btn-metallic-gold px-4 py-2 rounded-xl text-xs disabled:opacity-50 flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          {busy ? 'Running Scenarios...' : 'Run All 6 & Save Evidence'}
        </button>
      </div>

      {/* 6 Scenario Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {scenarios.map((sc, idx) => {
          const ev = results.find((r) => r.scenario_id === sc.id);
          const panelCls =
            idx % 3 === 0 ? 'glass-panel' : idx % 3 === 1 ? 'glass-panel-cyan' : 'glass-panel-purple';
          return (
            <div
              key={sc.id}
              className={`${panelCls} rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4 hover:-translate-y-0.5 transition-all`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs font-mono text-cyan-300/80">
                  <span>{sc.id}</span>
                  <span className="text-amber-300/80 tabular-nums">Target F1 ≥ {sc.expected_min_f1.toFixed(2)}</span>
                </div>
                <h3 className="text-base font-semibold text-amber-50 mt-1.5">
                  {sc.name}
                </h3>
                <p className="text-xs text-stone-400 mt-1.5 leading-relaxed">
                  {sc.description}
                </p>
              </div>

              <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-3">
                <div className="text-xs font-mono tabular-nums">
                  {ev ? (
                    <span className={ev.passed ? 'text-cyan-300' : 'text-rose-400'}>
                      {ev.passed ? '● PASS' : '✖ FAIL'} · F1 {ev.evaluation.combined.f1.toFixed(3)}
                    </span>
                  ) : (
                    <span className="text-stone-500">Not executed</span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onInjectScenario(sc.id)}
                  className="px-3 py-1.5 rounded-lg border border-amber-400/35 bg-black/65 text-amber-300 hover:border-cyan-400/55 hover:text-cyan-100 text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Inject & Investigate
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Captured Verification Matrix */}
      <div className="glass-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-semibold text-amber-50">
              Saved Verification Evidence Matrix (results/)
            </h3>
            <p className="text-xs text-stone-400 mt-0.5 font-mono tabular-nums">
              {results.length > 0
                ? `${passedCount} / ${results.length} scenarios passed ground-truth verification`
                : 'No saved evidence yet — click Run All 6 & Save Evidence.'}
            </p>
          </div>
        </div>

        {results.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono tabular-nums">
              <thead>
                <tr className="text-left text-amber-300/80 border-b border-white/10">
                  <th className="py-2 pr-4 font-medium">Scenario</th>
                  <th className="py-2 pr-4 font-medium">Expected Cause</th>
                  <th className="py-2 pr-4 font-medium">Diagnosed Cause</th>
                  <th className="py-2 pr-4 font-medium text-right">Precision</th>
                  <th className="py-2 pr-4 font-medium text-right">Recall</th>
                  <th className="py-2 pr-4 font-medium text-right">Combined F1</th>
                  <th className="py-2 pr-4 font-medium text-right">IF F1</th>
                  <th className="py-2 pr-4 font-medium text-right">Thresh F1</th>
                  <th className="py-2 pr-4 font-medium text-right">Confidence</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 font-medium text-right">Evidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-amber-100">
                {results.map((ev) => (
                  <tr key={ev.scenario_id} className="hover:bg-white/[0.025] transition-colors">
                    <td className="py-2.5 pr-4 font-sans font-medium text-amber-50">
                      {ev.scenario_name}
                    </td>
                    <td className="py-2.5 pr-4 text-stone-400">{ev.expected_root_cause}</td>
                    <td className="py-2.5 pr-4 text-cyan-300">{ev.diagnosed_root_cause}</td>
                    <td className="py-2.5 pr-4 text-right">
                      {ev.evaluation.combined.precision.toFixed(3)}
                    </td>
                    <td className="py-2.5 pr-4 text-right">
                      {ev.evaluation.combined.recall.toFixed(3)}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-semibold text-amber-100">
                      {ev.evaluation.combined.f1.toFixed(3)}
                    </td>
                    <td className="py-2.5 pr-4 text-right text-cyan-300">
                      {ev.evaluation.isolation_forest.f1.toFixed(3)}
                    </td>
                    <td className="py-2.5 pr-4 text-right text-purple-300">
                      {ev.evaluation.threshold_detector.f1.toFixed(3)}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-semibold text-amber-200">
                      {Math.round((ev.report?.confidence ?? 0) * 100)}%
                    </td>
                    <td className="py-2.5 pr-4">
                      {ev.passed ? (
                        <span className="inline-flex items-center gap-1 text-cyan-300">
                          <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-400">
                          <XCircle className="w-3.5 h-3.5" /> FAIL
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedEvidence(
                            selectedEvidence?.scenario_id === ev.scenario_id ? null : ev
                          )
                        }
                        className="text-amber-300 hover:text-cyan-200 underline cursor-pointer"
                      >
                        {selectedEvidence?.scenario_id === ev.scenario_id ? 'Close' : 'Inspect'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {selectedEvidence && (
          <div className="mt-4 p-4 rounded-xl border border-white/10 bg-black/75">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono text-cyan-300">
                results/{selectedEvidence.scenario_id}_evidence.json
              </span>
              <span className="text-xs font-mono text-stone-400">
                Validation: {selectedEvidence.validation_status}
              </span>
            </div>
            <pre className="text-[11px] font-mono text-stone-300 max-h-80 overflow-auto">
              {JSON.stringify(selectedEvidence, null, 2)}
            </pre>
          </div>
        )}

        {markdownSummary && (
          <details className="mt-4 border-t border-white/10 pt-3">
            <summary className="text-xs font-mono text-stone-400 cursor-pointer hover:text-cyan-200">
              View generated results/scenario_summary.md
            </summary>
            <pre className="mt-2 p-3 rounded-xl bg-black/75 border border-white/10 text-xs font-mono text-stone-300 overflow-x-auto whitespace-pre-wrap">
              {markdownSummary}
            </pre>
          </details>
        )}
      </div>
    </div>
  );
}
