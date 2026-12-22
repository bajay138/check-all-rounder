import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { InvestigationReport } from '../types/telemetry';

interface InvestigationPanelProps {
  report: InvestigationReport | null;
  detailed?: boolean;
}

const ROOT_CAUSE_LABELS: Record<string, string> = {
  nominal: 'Nominal Baseline Operation',
  sudden_spike: 'Sudden Resource & Latency Spike',
  gradual_drift: 'Gradual Thermal & Memory Drift',
  sensor_stuck: 'Sensor Stuck / Frozen Channel',
  sustained_latency_degradation: 'Sustained Latency Degradation',
  correlated_multi_channel_failure: 'Correlated Multi-Channel Failure',
  intermittent_dropouts: 'Intermittent Packet Dropouts',
  thermal_overheat: 'Thermal Overheating Anomaly',
  memory_exhaustion: 'Memory Exhaustion / Leak',
  packet_loss_spike: 'Network Packet Loss Spike',
  throughput_collapse: 'Throughput Collapse / Backpressure',
};

export default function InvestigationPanel({
  report,
  detailed = false,
}: InvestigationPanelProps) {
  const [expandedStage, setExpandedStage] = useState<number>(detailed ? 3 : 0);

  if (!report) {
    return (
      <div className="glass-panel rounded-2xl p-6 text-sm text-stone-400">
        Awaiting initial 5-stage investigation report from telemetry backend...
      </div>
    );
  }

  const statusGlyph =
    report.status === 'nominal'
      ? { text: '● Nominal', cls: 'text-amber-200' }
      : report.status === 'warning'
        ? { text: '▲ Warning', cls: 'text-amber-300' }
        : { text: '✖ Critical', cls: 'text-amber-400' };

  return (
    <div className="glass-panel rounded-2xl p-5 flex flex-col gap-5">
      {/* Report Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/10">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-stone-400">
            <span className={statusGlyph.cls}>{statusGlyph.text}</span>
            <span aria-hidden="true">·</span>
            <span>{report.window_size} samples</span>
          </div>
          <h2 className="font-display text-base font-semibold text-amber-50 mt-1 tracking-wide">
            {ROOT_CAUSE_LABELS[report.root_cause_classification] ||
              report.root_cause_classification}
          </h2>
        </div>

        <div className="text-right font-mono tabular-nums">
          <div className="text-[11px] uppercase tracking-wider text-amber-200/70">Confidence / Validation</div>
          <div className="text-sm font-semibold text-amber-300 mt-0.5">
            {(report.confidence * 100).toFixed(0)}% · <span className="text-amber-100">{report.validation_status}</span>
          </div>
        </div>
      </div>

      {/* Executive Summary */}
      <p className="text-sm text-stone-300 leading-relaxed">{report.executive_summary}</p>

      {/* Feature Contributions */}
      {report.top_contributing_features.length > 0 && (
        <div>
          <div className="text-xs font-medium text-amber-300/90 mb-2.5">
            Feature Contribution Attribution
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
            {report.top_contributing_features.slice(0, 6).map((item, idx) => (
              <div key={item.feature} className="flex items-center gap-2.5 text-xs">
                <span className="w-28 font-mono text-stone-300 truncate">
                  {item.feature}
                </span>
                <div className="flex-1 h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className={`h-full transition-all rounded-full ${
                      idx === 0
                        ? 'bg-gradient-to-r from-amber-300 to-amber-200'
                        : idx === 1
                          ? 'bg-gradient-to-r from-amber-400/90 to-amber-200/80'
                          : 'bg-gradient-to-r from-amber-500/70 to-amber-300/75'
                    }`}
                    style={{ width: `${Math.min(100, item.contribution * 100)}%` }}
                  />
                </div>
                <span className="w-10 text-right font-mono tabular-nums text-amber-300">
                  {(item.contribution * 100).toFixed(0)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Five-Stage Traceable Pipeline */}
      <div className="pt-3 border-t border-white/10">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-amber-50">
            Five-Stage Agentic Reasoning Trace
          </h3>
          <span className="text-xs font-mono tabular-nums text-amber-200/90">
            Agreement {(report.agreement_rate * 100).toFixed(1)}%
          </span>
        </div>

        <div className="divide-y divide-white/[0.06] border border-white/10 rounded-xl bg-black/65">
          {report.stages.map((st) => {
            const isOpen = detailed || expandedStage === st.stage_number;
            return (
              <div key={st.stage_number} className="p-3.5 transition-colors hover:bg-white/[0.02]">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedStage(isOpen && !detailed ? 0 : st.stage_number)
                  }
                  className="w-full flex items-center justify-between gap-3 text-left"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-amber-200 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-amber-300/80 shrink-0" />
                    )}
                    <span className="text-xs font-mono tabular-nums text-amber-400 shrink-0">
                      0{st.stage_number}
                    </span>
                    <span className="text-sm font-medium text-amber-50 shrink-0">
                      {st.stage}
                    </span>
                    <span className="text-xs text-stone-400 truncate">
                      {st.summary}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-amber-200/75 shrink-0">
                    {st.duration_ms.toFixed(2)} ms
                  </span>
                </button>

                {isOpen && (
                  <div className="mt-2.5 pl-6 flex flex-col gap-2">
                    <ul className="space-y-1 text-xs text-stone-300">
                      {st.reasoning.map((line, i) => (
                        <li key={i} className="leading-relaxed">
                          • {line}
                        </li>
                      ))}
                    </ul>
                    {detailed && (
                      <pre className="mt-1 p-3 rounded-lg bg-[#050507]/95 border border-white/10 text-[11px] font-mono text-amber-100/85 overflow-x-auto">
                        {JSON.stringify(st.payload, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Detected Anomalous Segments */}
      {report.anomalous_segments.length > 0 && (
        <div className="pt-3 border-t border-white/10">
          <div className="text-xs font-medium text-amber-300/90 mb-2">
            Detected Anomalous Segments ({report.anomalous_segments.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono tabular-nums">
              <thead>
                <tr className="text-left text-stone-400 border-b border-white/10">
                  <th className="py-2 pr-3 font-medium">Range</th>
                  <th className="py-2 pr-3 font-medium">Len</th>
                  <th className="py-2 pr-3 font-medium">Peak IF</th>
                  <th className="py-2 pr-3 font-medium">Peak Thresh</th>
                  <th className="py-2 font-medium">Affected Channels</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-stone-300">
                {report.anomalous_segments.map((seg, idx) => (
                  <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-2 pr-3">
                      {seg.start_index}..{seg.end_index}
                    </td>
                    <td className="py-2 pr-3">{seg.length}</td>
                    <td className="py-2 pr-3 text-amber-200">
                      {seg.peak_if_score.toFixed(3)}
                    </td>
                    <td className="py-2 pr-3 text-amber-400">
                      {seg.peak_threshold_score.toFixed(3)}
                    </td>
                    <td className="py-2 text-stone-300">
                      {seg.affected_channels.join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Recommended Actions */}
      <div className="pt-3 border-t border-white/10">
        <div className="text-xs font-medium text-amber-200/90 mb-2">
          Recommended Remediation Steps
        </div>
        <ul className="space-y-1.5 text-xs text-stone-300">
          {report.recommended_actions.map((act, i) => (
            <li key={i} className="leading-relaxed">• {act}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
