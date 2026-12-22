import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FlaskConical,
  Pause,
  Play,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { DataSourceMode, InvestigationReport } from '../types/telemetry';

interface LiveDiagnosisCardProps {
  report: InvestigationReport | null;
  streaming: boolean;
  dataSource: DataSourceMode;
  onToggleStream: () => void;
  onOpenRecommendations: () => void;
  onOpenEvidence: () => void;
  onOpenScenarios: () => void;
}

const PROBLEM_TITLES: Record<string, string> = {
  nominal: 'No Problem Detected — System Healthy',
  sudden_spike: 'Sudden CPU & Latency Spike',
  gradual_drift: 'Gradual Memory & Thermal Drift',
  sensor_stuck: 'Sensor Stuck / Frozen Telemetry',
  sustained_latency_degradation: 'Sustained Latency Slowdown',
  correlated_multi_channel_failure: 'Multi-Channel System Failure',
  intermittent_dropouts: 'Intermittent Network Dropouts',
  thermal_overheat: 'Server Overheating / High Temperature',
  memory_exhaustion: 'Memory Exhaustion / Leak Risk',
  packet_loss_spike: 'Network Packet Loss Spike',
  throughput_collapse: 'Throughput Drop / Backpressure',
};

const PROBLEM_EXPLANATIONS: Record<string, string> = {
  nominal:
    'Live monitoring is checking all 6 telemetry channels. Every reading is currently inside safe baseline limits.',
  sudden_spike:
    'A sharp burst pushed CPU or latency far above normal baseline. This usually comes from a sudden traffic surge, runaway job, or thread contention.',
  gradual_drift:
    'Memory usage or temperature is steadily climbing over time. Without action, this trend can lead to out-of-memory restarts or thermal throttling.',
  sensor_stuck:
    'One or more telemetry channels stopped changing and kept reporting the exact same value. The collector or sensor feed may be frozen.',
  sustained_latency_degradation:
    'Response latency has stayed elevated across multiple consecutive samples, typically caused by slow database queries or saturated upstream dependencies.',
  correlated_multi_channel_failure:
    'Multiple metrics degraded at the exact same time, indicating a serious node-level fault, resource exhaustion, or infrastructure outage.',
  intermittent_dropouts:
    'Packet loss is spiking intermittently, pointing to unstable network links, NIC buffer drops, or upstream congestion.',
  thermal_overheat:
    'Node temperature exceeded safe operating bounds. Cooling airflow, fan speed, or heavy sustained CPU load should be checked immediately.',
  memory_exhaustion:
    'Available memory headroom is critically low, risking process slowdown, swapping, or OOM termination.',
  packet_loss_spike:
    'A high percentage of network packets are being dropped, degrading reliability and increasing request timeouts.',
  throughput_collapse:
    'Request throughput fell sharply below baseline, suggesting worker starvation, lock contention, or downstream backpressure.',
};

export default function LiveDiagnosisCard({
  report,
  streaming,
  dataSource,
  onToggleStream,
  onOpenRecommendations,
  onOpenEvidence,
  onOpenScenarios,
}: LiveDiagnosisCardProps) {
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});
  const [copiedCmd, setCopiedCmd] = useState<boolean>(false);

  const rootCause = report?.root_cause_classification || 'nominal';
  const hasProblem = Boolean(report && report.anomaly_count > 0);
  const status = report?.status || 'nominal';
  const alerts = report?.active_alerts || [];
  const topFeatures = report?.top_contributing_features || [];
  const steps = report?.recommended_actions || [];
  const primaryRec = report?.recommendations?.find((r) => r.category === 'immediate');

  // Reset checklist when switching to a different diagnosed problem
  useEffect(() => {
    setCheckedSteps({});
  }, [rootCause, hasProblem]);

  const title = hasProblem
    ? PROBLEM_TITLES[rootCause] || rootCause.replace(/_/g, ' ')
    : PROBLEM_TITLES.nominal;

  const explanation = hasProblem
    ? PROBLEM_EXPLANATIONS[rootCause] || report?.executive_summary || ''
    : PROBLEM_EXPLANATIONS.nominal;

  const toggleStep = (idx: number) => {
    setCheckedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const copyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Clipboard may be blocked in restricted iframes
    }
  };

  const completedCount = steps.filter((_, idx) => checkedSteps[idx]).length;
  const sourceLabel =
    dataSource === 'uploaded_dataset'
      ? 'Uploaded Dataset'
      : dataSource === 'scenario_simulation'
        ? 'Scenario Test'
        : streaming
          ? 'Live Monitoring'
          : 'Monitor Paused';

  return (
    <section
      aria-label="Live problem diagnosis and resolution steps"
      className={`glass-panel rounded-2xl p-5 flex flex-col gap-4 transition-all ${
        hasProblem
          ? status === 'critical'
            ? 'border-amber-300/55 shadow-[0_0_32px_-16px_rgba(251,191,36,0.5)]'
            : 'border-amber-300/40 shadow-[0_0_24px_-16px_rgba(253,230,138,0.35)]'
          : 'border-amber-300/20'
      }`}
    >
      {/* Top Status Bar */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              hasProblem
                ? 'border-amber-300/50 bg-amber-300/15 text-amber-200'
                : 'border-amber-300/25 bg-black/60 text-amber-200/85'
            }`}
          >
            {hasProblem ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <ShieldCheck className="w-5 h-5" />
            )}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span
                className={`inline-flex items-center gap-1.5 font-semibold uppercase tracking-wide ${
                  hasProblem
                    ? status === 'critical'
                      ? 'text-amber-300'
                      : 'text-amber-200'
                    : 'text-amber-100/90'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    hasProblem
                      ? status === 'critical'
                        ? 'bg-amber-300 animate-pulse'
                        : 'bg-amber-200'
                      : streaming
                        ? 'bg-amber-200 animate-pulse'
                        : 'bg-stone-500'
                  }`}
                />
                {hasProblem
                  ? status === 'critical'
                    ? 'Critical Problem Detected'
                    : 'Problem Detected'
                  : 'All Clear'}
              </span>
              <span className="text-stone-600" aria-hidden="true">
                ·
              </span>
              <span className="text-stone-400">{sourceLabel}</span>
              {report && (
                <>
                  <span className="text-stone-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-amber-200/90 tabular-nums">
                    {report.anomaly_count} / {report.window_size} flagged
                  </span>
                </>
              )}
            </div>

            <h2 className="font-display text-base font-semibold text-amber-50 mt-1 tracking-wide">
              {title}
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {report && (
            <span className="px-2.5 py-1 rounded-lg border border-amber-300/35 bg-black/65 text-[11px] font-mono tabular-nums font-semibold text-amber-200">
              Confidence {Math.round(report.confidence * 100)}%
            </span>
          )}
          <button
            type="button"
            onClick={onToggleStream}
            className="px-3 py-1.5 rounded-lg border border-amber-300/30 bg-black/60 hover:bg-amber-300/12 text-xs font-medium text-amber-100 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {streaming ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {streaming ? 'Pause Monitor' : 'Monitor Live'}
          </button>
        </div>
      </div>

      {/* Main 2-Column Diagnosis & Fix Steps */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Column 1: What is the problem */}
        <div className="lg:col-span-5 rounded-xl border border-white/10 bg-black/55 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-amber-200/85">
              1. Problem Identified
            </span>
            {hasProblem && (
              <span className="text-[10px] font-mono text-stone-400">
                Cause: {rootCause}
              </span>
            )}
          </div>

          <p className="text-xs text-stone-300 leading-relaxed">{explanation}</p>

          {hasProblem && alerts.length > 0 && (
            <div className="flex flex-col gap-2 pt-1">
              {alerts.slice(0, 3).map((alert) => (
                <div
                  key={alert.id}
                  className="rounded-lg border border-amber-300/20 bg-[#0d0b07]/90 px-3 py-2 text-xs flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-amber-100 truncate">
                      {alert.title}
                    </span>
                    <span className="font-mono text-[11px] text-amber-300 shrink-0 tabular-nums">
                      {alert.observed}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-stone-400 truncate">
                    {alert.service} · limit {alert.limit}
                  </div>
                </div>
              ))}
            </div>
          )}

          {hasProblem && alerts.length === 0 && topFeatures.length > 0 && (
            <div className="flex flex-col gap-1.5 pt-1">
              <div className="text-[11px] font-mono text-stone-400">
                Primary affected metrics:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {topFeatures.slice(0, 3).map((feat) => (
                  <span
                    key={feat.feature}
                    className="px-2 py-0.5 rounded-md border border-amber-300/25 bg-black/70 text-[11px] font-mono text-amber-200 tabular-nums"
                  >
                    {feat.feature} ({Math.round(feat.contribution * 100)}%)
                  </span>
                ))}
              </div>
            </div>
          )}

          {!hasProblem && (
            <button
              type="button"
              onClick={onOpenScenarios}
              className="mt-auto px-3 py-2 rounded-lg border border-amber-300/30 bg-amber-300/8 hover:bg-amber-300/15 text-xs font-medium text-amber-100 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              Test Live Problem Detection
            </button>
          )}
        </div>

        {/* Column 2: Step-by-step fix guide */}
        <div className="lg:col-span-7 rounded-xl border border-white/10 bg-black/55 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-amber-200/85 flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5" />
              2. Steps to Solve
            </span>
            {steps.length > 0 && hasProblem && (
              <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                {completedCount} / {steps.length} done
              </span>
            )}
          </div>

          <ol className="flex flex-col gap-2">
            {steps.length > 0 ? (
              steps.map((step, idx) => {
                const done = Boolean(checkedSteps[idx]);
                return (
                  <li key={idx}>
                    <button
                      type="button"
                      onClick={() => toggleStep(idx)}
                      className={`w-full text-left rounded-lg border px-3 py-2 flex items-start gap-2.5 transition-colors cursor-pointer ${
                        done
                          ? 'border-amber-300/20 bg-amber-300/5 text-stone-400'
                          : 'border-white/10 bg-[#0b0a08]/90 hover:border-amber-300/35 text-amber-50'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center text-[10px] font-mono font-semibold shrink-0 mt-0.5 ${
                          done
                            ? 'border-amber-300/50 bg-amber-300/20 text-amber-200'
                            : 'border-amber-300/35 bg-black/70 text-amber-200'
                        }`}
                      >
                        {done ? <Check className="w-3 h-3" /> : idx + 1}
                      </span>
                      <span
                        className={`text-xs leading-relaxed ${done ? 'line-through' : ''}`}
                      >
                        {step}
                      </span>
                    </button>
                  </li>
                );
              })
            ) : (
              <li className="text-xs text-stone-400 flex items-center gap-2 py-2">
                <CheckCircle2 className="w-4 h-4 text-amber-200 shrink-0" />
                Waiting for telemetry analysis report...
              </li>
            )}
          </ol>

          {/* Optional quick diagnostic command */}
          {primaryRec && hasProblem && (
            <div className="rounded-lg border border-amber-300/20 bg-[#050507]/95 px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-mono text-stone-500 mb-0.5">
                  Safe read-only check ({primaryRec.service})
                </div>
                <code className="block text-[11px] font-mono text-amber-200 overflow-x-auto whitespace-nowrap">
                  {primaryRec.read_only_command}
                </code>
              </div>
              <button
                type="button"
                onClick={() => void copyCommand(primaryRec.read_only_command)}
                className="px-2.5 py-1 rounded-md border border-amber-300/30 text-[10px] font-mono text-amber-200 hover:bg-amber-300/15 flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
              >
                {copiedCmd ? (
                  <>
                    <Check className="w-3 h-3" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
          )}

          {/* Footer Shortcuts */}
          <div className="mt-auto pt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenRecommendations}
              className="px-3.5 py-1.5 rounded-lg btn-metallic-gold text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              View Full Fix Guide
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            {hasProblem && (
              <button
                type="button"
                onClick={onOpenEvidence}
                className="px-3.5 py-1.5 rounded-lg border border-amber-300/25 bg-black/60 hover:bg-amber-300/10 text-xs font-medium text-amber-100 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                Inspect Alerts & Logs
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
