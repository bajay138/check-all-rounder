import { useState } from 'react';
import {
  Activity,
  Clock,
  GitBranch,
  Layers,
  TrendingUp,
} from 'lucide-react';
import type { IntelligenceAnalysis, InvestigationReport } from '../types/telemetry';

interface IntelligencePanelProps {
  report: InvestigationReport | null;
  compact?: boolean;
  onOpenFull?: () => void;
}

type FocusModule = 'all' | 'predictive' | 'graph' | 'correlation' | 'timeline' | 'hypotheses';

function formatTsShort(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toISOString().slice(11, 19);
}

export default function IntelligencePanel({
  report,
  compact = false,
  onOpenFull,
}: IntelligencePanelProps) {
  const [focus, setFocus] = useState<FocusModule>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string>('root_cause');

  const intel: IntelligenceAnalysis | undefined = report?.intelligence;

  if (!report || !intel) {
    return (
      <div className="glass-panel rounded-2xl p-6 text-sm text-stone-400">
        Run the pipeline or inject a scenario to populate Predictive Detection, Dependency Graph,
        Evidence Correlation, Incident Timeline, and Multi-Hypothesis Analysis.
      </div>
    );
  }

  const {
    predictive_detection: pred,
    dependency_graph: graph,
    evidence_correlation: corr,
    incident_timeline: timeline,
    hypotheses,
  } = intel;

  if (compact) {
    const topHyp = hypotheses[0];
    const topPair = corr.top_pairs[0];
    return (
      <div className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xs sm:text-[13px] font-semibold tracking-wide text-amber-50">
              Advanced Intelligence Suite (5 Active Modules)
            </h3>
            <p className="text-[11px] font-mono text-stone-400 mt-0.5">
              Predictive Risk · Dependency Graph · Correlation Engine · Timeline · Multi-Hypothesis
            </p>
          </div>
          {onOpenFull && (
            <button
              type="button"
              onClick={onOpenFull}
              className="btn-metallic-gold px-3.5 py-1.5 rounded-lg text-xs whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Full Intelligence View
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5 text-xs">
          <div className="rounded-xl border border-amber-400/18 bg-black/55 p-3 hover:border-amber-300/40 transition-all hover:-translate-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] text-amber-200 font-medium">
              <TrendingUp className="w-3.5 h-3.5" />
              Predictive Detection
            </div>
            <div className="text-sm font-mono font-semibold text-amber-50 mt-1 tabular-nums">
              {Math.round(pred.next_anomaly_probability * 100)}% risk ({pred.risk_level})
            </div>
            <div className="text-[11px] text-stone-400 mt-0.5 truncate">
              +{pred.horizon_ticks} tick forecast
            </div>
          </div>

          <div className="rounded-xl border border-amber-400/18 bg-black/55 p-3 hover:border-amber-300/40 transition-all hover:-translate-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] text-amber-200 font-medium">
              <GitBranch className="w-3.5 h-3.5" />
              Dependency Graph
            </div>
            <div className="text-sm font-mono font-semibold text-amber-50 mt-1 truncate">
              {graph.critical_path.slice(0, 3).join(' → ')}
            </div>
            <div className="text-[11px] text-stone-400 mt-0.5">
              {graph.edges.filter((e) => e.active).length} / {graph.edges.length} active links
            </div>
          </div>

          <div className="rounded-xl border border-amber-400/18 bg-black/55 p-3 hover:border-amber-300/40 transition-all hover:-translate-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] text-amber-200 font-medium">
              <Activity className="w-3.5 h-3.5" />
              Evidence Correlation
            </div>
            <div className="text-sm font-mono font-semibold text-amber-50 mt-1 tabular-nums">
              {topPair ? `r = ${topPair.correlation.toFixed(2)}` : '—'}
            </div>
            <div className="text-[11px] text-stone-400 mt-0.5 truncate">
              {topPair ? `${topPair.channel_a} ↔ ${topPair.channel_b}` : 'Awaiting pairs'}
            </div>
          </div>

          <div className="rounded-xl border border-amber-400/18 bg-black/55 p-3 hover:border-amber-300/40 transition-all hover:-translate-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] text-amber-200 font-medium">
              <Clock className="w-3.5 h-3.5" />
              Incident Timeline
            </div>
            <div className="text-sm font-mono font-semibold text-amber-50 mt-1 tabular-nums">
              {timeline.length} events
            </div>
            <div className="text-[11px] text-stone-400 mt-0.5 truncate">
              {timeline[timeline.length - 1]?.title || 'Baseline nominal'}
            </div>
          </div>

          <div className="rounded-xl border border-amber-400/18 bg-black/55 p-3 hover:border-amber-300/40 transition-all hover:-translate-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] text-amber-200 font-medium">
              <Layers className="w-3.5 h-3.5" />
              Multi-Hypothesis
            </div>
            <div className="text-sm font-mono font-semibold text-amber-50 mt-1 tabular-nums truncate">
              {topHyp ? `${Math.round(topHyp.probability * 100)}% ${topHyp.id}` : '—'}
            </div>
            <div className="text-[11px] text-stone-400 mt-0.5">
              {hypotheses.length} ranked hypotheses
            </div>
          </div>
        </div>
      </div>
    );
  }

  const selectedNode = graph.nodes.find((n) => n.id === selectedNodeId) || graph.nodes[graph.nodes.length - 1];
  const connectedEdges = graph.edges.filter(
    (e) => e.source === selectedNodeId || e.target === selectedNodeId
  );

  const tabs: Array<{ id: FocusModule; label: string }> = [
    { id: 'all', label: 'All 5 Modules' },
    { id: 'predictive', label: 'Predictive Detection' },
    { id: 'graph', label: 'Dependency Graph' },
    { id: 'correlation', label: 'Evidence Correlation' },
    { id: 'timeline', label: 'Incident Timeline' },
    { id: 'hypotheses', label: 'Multi-Hypothesis' },
  ];

  const show = (mod: Exclude<FocusModule, 'all'>) => focus === 'all' || focus === mod;

  return (
    <div className="flex flex-col gap-6">
      {/* Top Filter Bar */}
      <div className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-amber-50 tracking-tight">
            AI Telemetry Intelligence Suite
          </h2>
          <p className="text-xs text-stone-400 mt-0.5 font-mono">
            Computed from live {report.window_size}-sample telemetry window · Report {report.report_id}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-black/75 border border-white/10">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFocus(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                focus === t.id
                  ? 'bg-gradient-to-r from-amber-500/25 via-cyan-500/15 to-purple-500/20 text-amber-300 border border-amber-400/40'
                  : 'text-stone-400 hover:text-cyan-200 border border-transparent'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. Predictive Anomaly Detection */}
      {show('predictive') && (
        <section className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-amber-400" />
              <h3 className="text-base font-semibold text-amber-50">
                1. Predictive Anomaly Detection (+{pred.horizon_ticks} Ticks Forecast)
              </h3>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
              <span className="text-stone-400">
                Score Velocity:{' '}
                <strong className="text-cyan-300">
                  {pred.score_slope >= 0 ? '+' : ''}
                  {pred.score_slope.toFixed(4)}/tick
                </strong>
              </span>
              <span
                className={
                  pred.risk_level === 'high'
                    ? 'text-rose-400 font-semibold'
                    : pred.risk_level === 'moderate'
                      ? 'text-amber-400 font-semibold'
                      : 'text-cyan-300'
                }
              >
                Next-Window Anomaly Prob: {(pred.next_anomaly_probability * 100).toFixed(0)}% (
                {pred.risk_level.toUpperCase()})
              </span>
            </div>
          </div>

          <p className="text-xs text-stone-300 leading-relaxed">{pred.summary}</p>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {pred.channels.map((ch) => (
              <div
                key={ch.channel}
                className="rounded-xl border border-white/10 bg-black/60 p-3.5 flex flex-col gap-2 hover:border-amber-400/35 transition-all hover:-translate-y-0.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-amber-50">{ch.label}</span>
                  <span
                    className={`font-mono text-[11px] ${
                      ch.status === 'imminent'
                        ? 'text-rose-400'
                        : ch.status === 'elevated'
                          ? 'text-amber-400'
                          : 'text-cyan-300/85'
                    }`}
                  >
                    {ch.status.toUpperCase()}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                  <div>
                    <div className="text-stone-500">Now</div>
                    <div className="text-amber-50 font-semibold">{ch.current_value}</div>
                  </div>
                  <div>
                    <div className="text-stone-500">+6 Ticks</div>
                    <div className="text-cyan-300 font-semibold">{ch.projected_value_6t}</div>
                  </div>
                  <div>
                    <div className="text-stone-500">ETA Breach</div>
                    <div className={ch.ticks_to_breach !== null ? 'text-rose-400 font-semibold' : 'text-stone-400'}>
                      {ch.ticks_to_breach === null ? 'Safe' : ch.ticks_to_breach === 0 ? 'Breached' : `${ch.ticks_to_breach}t`}
                    </div>
                  </div>
                </div>

                <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      ch.status === 'imminent'
                        ? 'bg-gradient-to-r from-rose-500 to-amber-400'
                        : ch.status === 'elevated'
                          ? 'bg-gradient-to-r from-amber-500 to-amber-400'
                          : 'bg-gradient-to-r from-cyan-500/70 to-amber-300/70'
                    }`}
                    style={{ width: `${Math.min(100, ch.risk_score * 100)}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono text-stone-500">
                  <span>
                    Slope {ch.slope_per_tick >= 0 ? '+' : ''}
                    {ch.slope_per_tick}/tick
                  </span>
                  <span>Limit {ch.threshold}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 2. Root Cause Dependency Graph */}
      {show('graph') && (
        <section className="glass-panel-cyan rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-cyan-400" />
              <h3 className="text-base font-semibold text-amber-50">
                2. Root Cause Dependency Graph
              </h3>
            </div>
            <span className="text-xs font-mono text-cyan-300">
              Critical Path: {graph.critical_path.join(' → ')}
            </span>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <div className="xl:col-span-8 rounded-xl border border-white/10 bg-black/75 p-3 overflow-x-auto">
              <svg viewBox="0 0 830 330" className="w-full min-w-[620px] h-64 select-none">
                <defs>
                  <marker
                    id="arrow-gold"
                    markerWidth="8"
                    markerHeight="8"
                    refX="7"
                    refY="3"
                    orient="auto"
                  >
                    <path d="M0,0 L0,6 L8,3 z" fill="#22d3ee" />
                  </marker>
                  <marker
                    id="arrow-muted"
                    markerWidth="8"
                    markerHeight="8"
                    refX="7"
                    refY="3"
                    orient="auto"
                  >
                    <path d="M0,0 L0,6 L8,3 z" fill="#52525b" />
                  </marker>
                </defs>

                {graph.edges.map((edge, idx) => {
                  const src = graph.nodes.find((n) => n.id === edge.source);
                  const dst = graph.nodes.find((n) => n.id === edge.target);
                  if (!src || !dst) return null;
                  const midX = (src.x + dst.x) / 2;
                  const midY = (src.y + dst.y) / 2 - 8;
                  const isHighlighted =
                    edge.active ||
                    edge.source === selectedNodeId ||
                    edge.target === selectedNodeId;
                  return (
                    <g key={idx}>
                      <line
                        x1={src.x + 62}
                        y1={src.y}
                        x2={dst.x - 66}
                        y2={dst.y}
                        stroke={edge.active ? '#22d3ee' : isHighlighted ? '#fbbf24' : '#3f3f46'}
                        strokeWidth={edge.active ? 2.4 : 1.4}
                        strokeOpacity={edge.active ? 0.92 : 0.65}
                        markerEnd={edge.active ? 'url(#arrow-gold)' : 'url(#arrow-muted)'}
                      />
                      <text
                        x={midX}
                        y={midY}
                        textAnchor="middle"
                        fill={edge.active ? '#a5f3fc' : '#a1a1aa'}
                        fontSize="10"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        r={edge.correlation.toFixed(2)}
                      </text>
                    </g>
                  );
                })}

                {graph.nodes.map((node) => {
                  const isSelected = node.id === selectedNodeId;
                  const stroke =
                    node.health === 'failing'
                      ? '#fb7185'
                      : node.health === 'degraded'
                        ? '#fbbf24'
                        : '#22d3ee';
                  return (
                    <g
                      key={node.id}
                      onClick={() => setSelectedNodeId(node.id)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={node.x - 62}
                        y={node.y - 24}
                        width={124}
                        height={48}
                        rx={10}
                        fill={isSelected ? '#13161f' : '#09090d'}
                        stroke={isSelected ? '#fbbf24' : stroke}
                        strokeWidth={isSelected ? 2.2 : 1.4}
                      />
                      <text
                        x={node.x}
                        y={node.y - 4}
                        textAnchor="middle"
                        fill="#fef3c7"
                        fontSize="11"
                        fontWeight="600"
                      >
                        {node.label.slice(0, 18)}
                      </text>
                      <text
                        x={node.x}
                        y={node.y + 13}
                        textAnchor="middle"
                        fill={node.health === 'failing' ? '#fda4af' : node.health === 'degraded' ? '#fbbf24' : '#67e8f9'}
                        fontSize="10"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {(node.score * 100).toFixed(0)}% · {node.health}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="xl:col-span-4 rounded-xl border border-white/10 bg-black/70 p-4 flex flex-col gap-3">
              <div className="text-xs font-mono text-cyan-300">
                Selected Node: {selectedNode?.label}
              </div>
              <div className="text-xs text-stone-300">
                Role: <span className="font-mono text-amber-100">{selectedNode?.role}</span> · Health:{' '}
                <span className="font-mono text-amber-300">{selectedNode?.health}</span>
              </div>
              <div className="text-[11px] font-medium text-purple-200/90 pt-2 border-t border-white/10">
                Connected Causal Dependencies ({connectedEdges.length})
              </div>
              <ul className="space-y-2 text-xs">
                {connectedEdges.map((edge, idx) => (
                  <li
                    key={idx}
                    className="rounded-lg border border-white/10 bg-[#050507]/85 p-2.5 flex flex-col gap-0.5"
                  >
                    <div className="font-mono text-amber-300">
                      {edge.source} → {edge.target}
                    </div>
                    <div className="text-stone-400 text-[11px]">
                      {edge.mechanism} · corr {edge.correlation.toFixed(2)} · lag {edge.lag_ticks}t
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {/* 3. Evidence Correlation Engine */}
      {show('correlation') && (
        <section className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-purple-400" />
              <h3 className="text-base font-semibold text-amber-50">
                3. Evidence Correlation Engine
              </h3>
            </div>
            <div className="text-xs font-mono tabular-nums text-purple-300">
              Agreement {(corr.avg_detector_agreement * 100).toFixed(1)}% · Corroborated Ticks:{' '}
              {corr.corroborated_signals}
            </div>
          </div>

          <p className="text-xs text-stone-300 leading-relaxed">{corr.summary}</p>

          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono tabular-nums">
              <thead>
                <tr className="text-left text-amber-300/80 border-b border-white/10">
                  <th className="py-2 pr-4 font-medium">Channel Pair</th>
                  <th className="py-2 pr-4 font-medium text-right">Pearson r</th>
                  <th className="py-2 pr-4 font-medium text-right">Co-Anomaly</th>
                  <th className="py-2 pr-4 font-medium">Strength</th>
                  <th className="py-2 font-medium">Causal Mechanism</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-stone-300">
                {corr.top_pairs.map((p, idx) => (
                  <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-2.5 pr-4 text-amber-50">
                      {p.channel_a} ↔ {p.channel_b}
                    </td>
                    <td
                      className={`py-2.5 pr-4 text-right font-semibold ${
                        Math.abs(p.correlation) >= 0.65 ? 'text-cyan-300' : 'text-stone-300'
                      }`}
                    >
                      {p.correlation >= 0 ? '+' : ''}
                      {p.correlation.toFixed(3)}
                    </td>
                    <td className="py-2.5 pr-4 text-right">
                      {(p.co_anomaly_rate * 100).toFixed(0)}%
                    </td>
                    <td className="py-2.5 pr-4 uppercase text-[11px] text-amber-400">
                      {p.strength}
                    </td>
                    <td className="py-2.5 font-sans text-stone-400">{p.interpretation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 4 & 5: Incident Timeline + Multi-Hypothesis Analysis */}
      {(show('timeline') || show('hypotheses')) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {show('timeline') && (
            <section
              className={`${
                show('hypotheses') ? 'lg:col-span-6' : 'lg:col-span-12'
              } glass-panel-cyan rounded-2xl p-5 flex flex-col gap-4`}
            >
              <div className="flex items-center justify-between pb-3 border-b border-white/10">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-cyan-400" />
                  <h3 className="text-base font-semibold text-amber-50">
                    4. Incident Timeline
                  </h3>
                </div>
                <span className="text-xs font-mono text-stone-400">
                  {timeline.length} chronological events
                </span>
              </div>

              <ol className="relative border-l border-cyan-400/35 ml-2.5 space-y-4">
                {timeline.map((ev) => (
                  <li key={ev.id} className="pl-5 relative">
                    <span
                      className={`absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full border ${
                        ev.severity === 'critical'
                          ? 'bg-rose-500 border-rose-300'
                          : ev.severity === 'warning'
                            ? 'bg-amber-400 border-amber-400'
                            : 'bg-[#050507] border-cyan-400'
                      }`}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                      <span className="text-cyan-300 uppercase">
                        {ev.phase} · Tick #{ev.tick_index}
                      </span>
                      <span className="text-stone-500">{formatTsShort(ev.timestamp)}</span>
                    </div>
                    <div className="text-sm font-medium text-amber-50 mt-0.5">{ev.title}</div>
                    <div className="text-xs text-stone-400 mt-0.5 leading-relaxed">{ev.detail}</div>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {show('hypotheses') && (
            <section
              className={`${
                show('timeline') ? 'lg:col-span-6' : 'lg:col-span-12'
              } glass-panel-purple rounded-2xl p-5 flex flex-col gap-4`}
            >
              <div className="flex items-center justify-between pb-3 border-b border-white/10">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-purple-400" />
                  <h3 className="text-base font-semibold text-amber-50">
                    5. Multi-Hypothesis Analysis
                  </h3>
                </div>
                <span className="text-xs font-mono text-purple-300">
                  {hypotheses.length} ranked causes
                </span>
              </div>

              <div className="flex flex-col gap-3">
                {hypotheses.map((hyp) => (
                  <div
                    key={hyp.id}
                    className={`rounded-xl border p-3.5 flex flex-col gap-2 transition-all ${
                      hyp.status === 'primary'
                        ? 'border-amber-400/50 bg-amber-500/[0.08]'
                        : 'border-white/10 bg-black/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-mono text-amber-300 shrink-0">
                          #{hyp.rank}
                        </span>
                        <span className="text-sm font-semibold text-amber-50 truncate">
                          {hyp.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-xs tabular-nums shrink-0">
                        <span
                          className={
                            hyp.status === 'primary'
                              ? 'text-cyan-300'
                              : hyp.status === 'plausible'
                                ? 'text-amber-400'
                                : 'text-stone-500'
                          }
                        >
                          {hyp.status.replace('_', ' ')}
                        </span>
                        <span className="text-amber-100 font-semibold">
                          {(hyp.probability * 100).toFixed(1)}%
                        </span>
                      </div>
                    </div>

                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          hyp.status === 'primary'
                            ? 'bg-gradient-to-r from-amber-400 via-amber-400 to-cyan-400'
                            : 'bg-gradient-to-r from-purple-500/80 to-cyan-400/70'
                        }`}
                        style={{ width: `${Math.min(100, hyp.probability * 100)}%` }}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] pt-1">
                      <div>
                        <div className="text-cyan-300/85 font-medium mb-0.5">Supporting</div>
                        {hyp.supporting_evidence.map((s, i) => (
                          <div key={i} className="text-stone-300">
                            + {s}
                          </div>
                        ))}
                      </div>
                      <div>
                        <div className="text-stone-400 font-medium mb-0.5">Counter-Evidence</div>
                        {hyp.contradicting_evidence.map((c, i) => (
                          <div key={i} className="text-stone-500">
                            - {c}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
