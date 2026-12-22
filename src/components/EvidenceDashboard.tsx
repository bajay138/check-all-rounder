import { useMemo, useState } from 'react';
import { Clock, FileText, History, Search, Server } from 'lucide-react';
import type {
  InvestigationHistoryEntry,
  InvestigationReport,
} from '../types/telemetry';

interface EvidenceDashboardProps {
  report: InvestigationReport | null;
  history: InvestigationHistoryEntry[];
}

function fmtTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toISOString().replace('T', ' ').slice(0, 19) + 'Z';
}

export default function EvidenceDashboard({ report, history }: EvidenceDashboardProps) {
  const [selectedId, setSelectedId] = useState<string>('current');
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'ERROR' | 'WARN' | 'INFO'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const activeEntry = useMemo(() => {
    if (selectedId === 'current') return null;
    return history.find((h) => h.id === selectedId) || null;
  }, [history, selectedId]);

  const logs = activeEntry ? activeEntry.recent_logs : report?.correlated_logs || [];
  const services = activeEntry ? activeEntry.affected_services : report?.affected_services || [];
  const alerts = activeEntry ? activeEntry.top_alerts : report?.active_alerts || [];
  const timeline = activeEntry ? [] : report?.intelligence?.incident_timeline || [];
  const summary = activeEntry ? activeEntry.executive_summary : report?.executive_summary || '';
  const rootCause = activeEntry
    ? activeEntry.root_cause_classification
    : report?.root_cause_classification || '—';
  const confidence = activeEntry ? activeEntry.confidence : report?.confidence || 0;
  const infra = activeEntry ? activeEntry.infra_snapshot : report?.infra_metrics;

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((entry) => {
      if (levelFilter !== 'ALL' && entry.level !== levelFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.service.toLowerCase().includes(q) ||
        entry.channel.toLowerCase().includes(q)
      );
    });
  }, [logs, levelFilter, searchQuery]);

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="glass-panel rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-amber-50 flex items-center gap-2 tracking-tight">
            <FileText className="w-5 h-5 text-cyan-400" />
            Evidence Dashboard & Investigation History
          </h2>
          <p className="text-xs text-stone-400 mt-1">
            Inspect past investigations, correlated logs & events, affected services, timelines, and root cause explanations (strictly read-only).
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-cyan-300">
          {history.length} saved run(s) · {logs.length} correlated log(s)
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Investigation History */}
        <section className="lg:col-span-4 glass-panel-purple rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-50 pb-2 border-b border-white/10">
            <History className="w-4 h-4 text-purple-400" />
            Investigation History
          </div>

          <button
            type="button"
            onClick={() => setSelectedId('current')}
            className={`w-full text-left rounded-xl border p-3 transition-all cursor-pointer ${
              selectedId === 'current'
                ? 'border-amber-400/55 bg-amber-500/[0.12]'
                : 'border-white/10 bg-black/55 hover:border-cyan-400/40'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
              <span className="text-amber-300 font-semibold">ACTIVE WINDOW</span>
              <span className="text-cyan-300/90 tabular-nums">{report ? `${Math.round(report.confidence * 100)}% conf` : '—'}</span>
            </div>
            <div className="text-xs font-semibold text-amber-50 mt-1 truncate">
              {report?.root_cause_classification || 'nominal'}
            </div>
            <div className="text-[10px] font-mono text-stone-400 mt-0.5 tabular-nums">
              {report ? `${report.anomaly_count} anomalies / ${report.window_size} samples` : 'Awaiting data'}
            </div>
          </button>

          <div className="flex flex-col gap-2 max-h-[420px] overflow-y-auto pr-1">
            {history.map((item) => {
              const isSelected = selectedId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`w-full text-left rounded-xl border p-3 transition-all cursor-pointer ${
                    isSelected
                      ? 'border-cyan-400/55 bg-cyan-500/[0.1]'
                      : 'border-white/10 bg-black/50 hover:border-purple-400/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums">
                    <span
                      className={
                        item.status === 'critical'
                          ? 'text-rose-400 uppercase font-semibold'
                          : item.status === 'warning'
                            ? 'text-amber-400 uppercase font-semibold'
                            : 'text-cyan-300 uppercase'
                      }
                    >
                      {item.status} · {Math.round(item.confidence * 100)}%
                    </span>
                    <span className="text-stone-500">{fmtTime(item.timestamp).slice(11, 19)}</span>
                  </div>
                  <div className="text-xs font-medium text-amber-50 mt-0.5 truncate">
                    {item.root_cause_classification}
                  </div>
                  <div className="text-[10px] text-stone-400 mt-0.5 truncate">
                    {item.source_label} · {item.anomaly_count} fault(s)
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right: Selected Snapshot + Logs + Services */}
        <div className="lg:col-span-8 flex flex-col gap-5">
          {/* Diagnosis & Infrastructure Snapshot */}
          <section className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/10">
              <div>
                <div className="text-[11px] font-mono text-cyan-300 uppercase">
                  {activeEntry ? activeEntry.source_label : 'Current Live Investigation'}
                </div>
                <h3 className="text-base font-semibold text-amber-50 mt-0.5">{rootCause}</h3>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div className="text-[10px] uppercase tracking-wider text-stone-400">AI Confidence</div>
                <div className="text-lg font-semibold text-amber-300">
                  {(confidence * 100).toFixed(0)}%
                </div>
              </div>
            </div>

            <p className="text-xs text-stone-300 leading-relaxed">{summary}</p>

            {infra && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-[11px] font-mono tabular-nums">
                <div className="rounded-xl border border-amber-400/20 bg-black/60 p-2.5">
                  <div className="text-amber-300/80">CPU</div>
                  <div className="text-amber-50 font-semibold mt-0.5">{infra.cpu_pct}%</div>
                </div>
                <div className="rounded-xl border border-purple-400/20 bg-black/60 p-2.5">
                  <div className="text-purple-300/80">RAM</div>
                  <div className="text-amber-50 font-semibold mt-0.5">{infra.ram_pct}%</div>
                </div>
                <div className="rounded-xl border border-cyan-400/20 bg-black/60 p-2.5">
                  <div className="text-cyan-300/80">Net Loss</div>
                  <div className="text-amber-50 font-semibold mt-0.5">{infra.network_loss_pct}%</div>
                </div>
                <div className="rounded-xl border border-sky-400/20 bg-black/60 p-2.5">
                  <div className="text-sky-300/80">DB Query</div>
                  <div className="text-amber-50 font-semibold mt-0.5">{infra.db_query_latency_ms}ms</div>
                </div>
                <div className="rounded-xl border border-amber-400/20 bg-black/60 p-2.5">
                  <div className="text-amber-300/80">API p95</div>
                  <div className="text-amber-50 font-semibold mt-0.5">{infra.api_p95_ms}ms</div>
                </div>
              </div>
            )}

            {/* Affected Services Grid */}
            {services.length > 0 && (
              <div>
                <div className="text-xs font-medium text-cyan-200/90 mb-2 flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5 text-cyan-400" />
                  Affected Services Health
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {services.map((svc) => (
                    <div
                      key={svc.id}
                      className="rounded-xl border border-white/10 bg-black/60 p-3 text-[11px] hover:border-cyan-400/35 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono">
                        <span className="text-amber-50 font-semibold">{svc.name}</span>
                        <span
                          className={
                            svc.status === 'impacted'
                              ? 'text-rose-400 uppercase'
                              : svc.status === 'degraded'
                                ? 'text-amber-400 uppercase'
                                : 'text-cyan-300/85 uppercase'
                          }
                        >
                          {svc.status}
                        </span>
                      </div>
                      <div className="text-stone-400 mt-1 line-clamp-2">{svc.summary}</div>
                      <div className="text-[10px] font-mono text-amber-300/90 mt-1 tabular-nums">
                        {svc.key_metric} · Impact {Math.round(svc.impact_score * 100)}%
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Correlated Logs & Events */}
          <section className="glass-panel-cyan rounded-2xl p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-white/10">
              <div className="text-sm font-semibold text-amber-50">
                Correlated Logs & Events ({filteredLogs.length})
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-stone-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter logs or service..."
                    className="pl-8 pr-3 py-1.5 rounded-lg bg-black/75 border border-white/10 text-xs text-amber-50 placeholder:text-stone-500 focus:outline-none focus:border-cyan-400/60"
                  />
                </div>

                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-black/75 border border-white/10">
                  {(['ALL', 'ERROR', 'WARN', 'INFO'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setLevelFilter(lvl)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer ${
                        levelFilter === lvl
                          ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                          : 'text-stone-400 hover:text-amber-300 border border-transparent'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#050507]/85 border border-white/10 p-3 font-mono text-[11px] max-h-72 overflow-y-auto space-y-1.5">
              {filteredLogs.length === 0 ? (
                <div className="text-stone-500 text-center py-4">
                  No log entries match the selected filter.
                </div>
              ) : (
                filteredLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-2.5 border-b border-white/[0.06] pb-1.5 last:border-b-0"
                  >
                    <span className="text-stone-500 shrink-0 tabular-nums">{fmtTime(log.timestamp).slice(11, 19)}</span>
                    <span
                      className={`shrink-0 font-semibold w-12 ${
                        log.level === 'ERROR'
                          ? 'text-rose-400'
                          : log.level === 'WARN'
                            ? 'text-amber-400'
                            : 'text-cyan-300/80'
                      }`}
                    >
                      {log.level}
                    </span>
                    <span className="text-purple-300/90 shrink-0 w-32 truncate">{log.service}</span>
                    <span className="text-stone-300 break-words">{log.message}</span>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Compact Alerts + Timeline */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <section className="glass-panel rounded-2xl p-4 flex flex-col gap-2.5">
              <div className="text-sm font-semibold text-amber-50 pb-2 border-b border-white/10">
                Detected Problems ({alerts.length})
              </div>
              {alerts.length === 0 ? (
                <div className="text-xs text-stone-400">
                  No active problem alerts in this snapshot.
                </div>
              ) : (
                alerts.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-xl border border-rose-500/25 bg-black/55 p-3 text-xs"
                  >
                    <div className="font-semibold text-amber-50">{a.title}</div>
                    <div className="text-[11px] font-mono text-amber-300 mt-0.5 tabular-nums">
                      {a.service} · {a.observed} (limit {a.limit})
                    </div>
                    <div className="text-[11px] text-stone-400 mt-1">{a.explanation}</div>
                  </div>
                ))
              )}
            </section>

            <section className="glass-panel-purple rounded-2xl p-4 flex flex-col gap-2.5">
              <div className="text-sm font-semibold text-amber-50 pb-2 border-b border-white/10 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-purple-400" />
                Active Incident Timeline
              </div>
              {timeline.length === 0 ? (
                <div className="text-xs text-stone-400">
                  {activeEntry
                    ? 'Timeline events are recorded for the active live window only.'
                    : 'No timeline events recorded yet.'}
                </div>
              ) : (
                <ol className="space-y-2 text-xs">
                  {timeline.slice(0, 6).map((ev) => (
                    <li
                      key={ev.id}
                      className="rounded-xl border border-white/10 bg-black/55 p-2.5"
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono text-cyan-300 tabular-nums">
                        <span className="uppercase">{ev.phase}</span>
                        <span className="text-stone-500">Tick #{ev.tick_index}</span>
                      </div>
                      <div className="font-medium text-amber-50 mt-0.5">{ev.title}</div>
                      <div className="text-[11px] text-stone-400 mt-0.5">{ev.detail}</div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
