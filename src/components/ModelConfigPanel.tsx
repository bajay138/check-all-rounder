import { useEffect, useState } from 'react';
import type {
  CombinationMode,
  DetectorConfig,
  EvaluationSummary,
} from '../types/telemetry';

interface ModelConfigPanelProps {
  config: DetectorConfig;
  evaluation: EvaluationSummary | null;
  busy: boolean;
  onSaveConfig: (next: DetectorConfig) => Promise<void>;
  onIngestRecord: (record: {
    node_id: string;
    cpu_usage: number;
    memory_usage: number;
    latency_ms: number;
    temperature_c: number;
    packet_loss: number;
    throughput_rps: number;
    ground_truth_anomaly: boolean;
  }) => Promise<void>;
}

export default function ModelConfigPanel({
  config,
  evaluation,
  busy,
  onSaveConfig,
  onIngestRecord,
}: ModelConfigPanelProps) {
  const [draft, setDraft] = useState<DetectorConfig>(config);
  const [customRecord, setCustomRecord] = useState({
    node_id: 'cluster-node-01',
    cpu_usage: 94.5,
    memory_usage: 88.2,
    latency_ms: 265.0,
    temperature_c: 81.4,
    packet_loss: 8.5,
    throughput_rps: 135.0,
    ground_truth_anomaly: true,
  });

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const updateIf = (key: keyof DetectorConfig['isolation_forest'], val: number) => {
    if (!Number.isFinite(val)) return;
    setDraft((prev) => ({
      ...prev,
      isolation_forest: { ...prev.isolation_forest, [key]: val },
    }));
  };

  const updateTh = (key: keyof DetectorConfig['thresholds'], val: number) => {
    if (!Number.isFinite(val)) return;
    setDraft((prev) => ({
      ...prev,
      thresholds: { ...prev.thresholds, [key]: val },
    }));
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Detector Benchmark Comparison */}
      {evaluation && (
        <div className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-base font-semibold text-amber-50">
                Model Benchmark vs Ground-Truth Labels
              </h2>
              <p className="text-xs text-stone-400 mt-0.5">
                {evaluation.combined.tp + evaluation.combined.fn > 0
                  ? `Live evaluation across ${evaluation.labeled_count} buffered samples comparing Isolation Forest, Threshold Rules, and Combined Hybrid.`
                  : `Buffer of ${evaluation.labeled_count} samples has no positive ground-truth anomaly labels yet; run a scenario or upload a labeled dataset for Precision/Recall/F1 scoring.`}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono tabular-nums">
              <thead>
                <tr className="text-left text-amber-300/80 border-b border-white/10">
                  <th className="py-2 pr-4 font-medium">Detector</th>
                  <th className="py-2 pr-4 font-medium text-right">Precision</th>
                  <th className="py-2 pr-4 font-medium text-right">Recall</th>
                  <th className="py-2 pr-4 font-medium text-right">F1 Score</th>
                  <th className="py-2 pr-4 font-medium text-right">TP</th>
                  <th className="py-2 pr-4 font-medium text-right">FP</th>
                  <th className="py-2 pr-4 font-medium text-right">TN</th>
                  <th className="py-2 font-medium text-right">FN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-amber-100">
                {[
                  { name: 'Isolation Forest', m: evaluation.isolation_forest, cls: 'text-cyan-300' },
                  { name: 'Threshold Detector', m: evaluation.threshold_detector, cls: 'text-purple-300' },
                  { name: 'Combined Hybrid', m: evaluation.combined, cls: 'text-amber-300 font-semibold' },
                ].map((row) => (
                  <tr key={row.name} className="hover:bg-white/[0.025] transition-colors">
                    <td className={`py-2.5 pr-4 font-sans ${row.cls}`}>{row.name}</td>
                    <td className="py-2.5 pr-4 text-right">{row.m.precision.toFixed(4)}</td>
                    <td className="py-2.5 pr-4 text-right">{row.m.recall.toFixed(4)}</td>
                    <td className="py-2.5 pr-4 text-right">{row.m.f1.toFixed(4)}</td>
                    <td className="py-2.5 pr-4 text-right">{row.m.tp}</td>
                    <td className="py-2.5 pr-4 text-right">{row.m.fp}</td>
                    <td className="py-2.5 pr-4 text-right">{row.m.tn}</td>
                    <td className="py-2.5 text-right">{row.m.fn}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Isolation Forest + Threshold Config */}
        <div className="glass-panel-cyan rounded-2xl p-5 flex flex-col gap-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-amber-50">
              Detector Parameters & Thresholds
            </h3>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSaveConfig(draft)}
              className="btn-metallic-gold px-3.5 py-1.5 rounded-lg text-xs disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {busy ? 'Applying...' : 'Apply Parameters'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-stone-400">Combination Mode</span>
              <select
                value={draft.combination_mode}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    combination_mode: e.target.value as CombinationMode,
                  }))
                }
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono focus:outline-none focus:border-cyan-400/60"
              >
                <option value="union">Union (IF OR Threshold)</option>
                <option value="intersection">Intersection (IF AND Threshold)</option>
                <option value="weighted">Weighted Score Fusion</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-stone-400">IF Score Threshold ({draft.isolation_forest.score_threshold.toFixed(2)})</span>
              <input
                type="number"
                step="0.01"
                min="0.3"
                max="0.9"
                value={draft.isolation_forest.score_threshold}
                onChange={(e) => updateIf('score_threshold', Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-cyan-400/60"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-stone-400">Contamination</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max="0.45"
                value={draft.isolation_forest.contamination}
                onChange={(e) => updateIf('contamination', Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-cyan-400/60"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-stone-400">Estimators (Trees)</span>
              <input
                type="number"
                step="10"
                min="20"
                max="400"
                value={draft.isolation_forest.n_estimators}
                onChange={(e) => updateIf('n_estimators', Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-cyan-400/60"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-stone-400">CPU Max (%)</span>
              <input
                type="number"
                step="1"
                value={draft.thresholds.cpu_max}
                onChange={(e) => updateTh('cpu_max', Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-cyan-400/60"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-stone-400">Memory Max (%)</span>
              <input
                type="number"
                step="1"
                value={draft.thresholds.memory_max}
                onChange={(e) => updateTh('memory_max', Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-cyan-400/60"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-stone-400">Latency Max (ms)</span>
              <input
                type="number"
                step="5"
                value={draft.thresholds.latency_max_ms}
                onChange={(e) => updateTh('latency_max_ms', Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-cyan-400/60"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-stone-400">Temp Max (°C)</span>
              <input
                type="number"
                step="1"
                value={draft.thresholds.temperature_max_c}
                onChange={(e) => updateTh('temperature_max_c', Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-cyan-400/60"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-stone-400">Packet Loss Max (%)</span>
              <input
                type="number"
                step="0.5"
                value={draft.thresholds.packet_loss_max}
                onChange={(e) => updateTh('packet_loss_max', Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-cyan-400/60"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-stone-400">Throughput Min (rps)</span>
              <input
                type="number"
                step="10"
                value={draft.thresholds.throughput_min_rps}
                onChange={(e) => updateTh('throughput_min_rps', Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-cyan-400/60"
              />
            </label>
          </div>
        </div>

        {/* Manual HTTP Telemetry Ingestion Tester */}
        <div className="glass-panel-purple rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-amber-50">
                Ingest Single Telemetry Record
              </h3>
              <p className="text-xs text-stone-400 mt-0.5">
                Posts directly to <code className="font-mono text-purple-300">POST /api/telemetry</code> with schema validation.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => onIngestRecord(customRecord)}
              className="px-3.5 py-1.5 rounded-lg border border-purple-400/45 bg-purple-500/15 text-purple-200 hover:bg-purple-500/25 font-medium text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Send Telemetry
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            {(
              [
                ['cpu_usage', 'CPU (%)'],
                ['memory_usage', 'Memory (%)'],
                ['latency_ms', 'Latency (ms)'],
                ['temperature_c', 'Temp (°C)'],
                ['packet_loss', 'Packet Loss (%)'],
                ['throughput_rps', 'Throughput (rps)'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex flex-col gap-1">
                <span className="text-stone-400">{label}</span>
                <input
                  type="number"
                  step="0.5"
                  value={customRecord[key]}
                  onChange={(e) =>
                    setCustomRecord((prev) => ({
                      ...prev,
                      [key]: Number(e.target.value),
                    }))
                  }
                  className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums focus:outline-none focus:border-purple-400/60"
                />
              </label>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-stone-300 pt-1">
            <input
              type="checkbox"
              checked={customRecord.ground_truth_anomaly}
              onChange={(e) =>
                setCustomRecord((p) => ({
                  ...p,
                  ground_truth_anomaly: e.target.checked,
                }))
              }
              className="rounded border-white/25 bg-black text-amber-400 accent-amber-400"
            />
            Label sample as ground-truth anomaly for Precision/Recall/F1 scoring
          </label>
        </div>
      </div>
    </div>
  );
}
