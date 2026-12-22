import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  FileText,
  Globe,
  HardDrive,
  Lightbulb,
  Network,
  Search,
  Server,
  ShieldCheck,
  Target,
  Trophy,
} from 'lucide-react';
import {
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
} from 'chart.js';
import type {
  DetectorConfig,
  FeatureKey,
  InvestigationReport,
  ScoredRecord,
} from '../types/telemetry';

Chart.register(
  LineController,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend
);

const ROOT_CAUSE_LABELS: Record<string, string> = {
  nominal: 'Nominal Baseline Operation',
  sudden_spike: 'Sudden Resource & Latency Spike',
  gradual_drift: 'Gradual Thermal & Memory Drift',
  sensor_stuck: 'Sensor Stuck / Frozen Channel',
  sustained_latency_degradation: 'Sustained Latency Degradation',
  correlated_multi_channel_failure: 'Correlated Multi-Channel Failure',
  intermittent_dropouts: 'Intermittent Packet Dropouts',
  thermal_overheat: 'Thermal Overheating Anomaly',
  memory_exhaustion: 'Database & Memory Pool Saturation',
  packet_loss_spike: 'Network Packet Loss Spike',
  throughput_collapse: 'Throughput Collapse / Backpressure',
};

function shortTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(-8);
  return d.toISOString().slice(11, 19);
}

function pctDelta(current: number, baseline: number): number {
  if (!Number.isFinite(baseline) || Math.abs(baseline) < 1e-6) return 0;
  return ((current - baseline) / Math.abs(baseline)) * 100;
}

function deriveDbPoolPct(r: ScoredRecord['record']): number {
  return Math.min(100, Math.max(8, r.memory_usage * 0.78 + Math.max(0, r.latency_ms - 60) * 0.14));
}

function MiniSparkline({
  values,
  stroke,
  fill,
}: {
  values: number[];
  stroke: string;
  fill: string;
}) {
  if (values.length < 2) {
    return <div className="h-7 w-full rounded bg-black/40" />;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(1e-4, max - min);
  const W = 180;
  const H = 28;
  const coords = values.map((v, i) => {
    const x = (i / (values.length - 1)) * W;
    const y = H - 2 - ((v - min) / range) * (H - 5);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M ${coords.join(' L ')}`;
  const area = `${line} L ${W},${H} L 0,${H} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-7 overflow-visible" preserveAspectRatio="none">
      <path d={area} fill={fill} />
      <path d={line} fill="none" stroke={stroke} strokeWidth={1.85} strokeLinecap="round" />
    </svg>
  );
}

export function SparklineMetricStrip({
  scored,
  thresholds,
  onSelectChannel,
}: {
  scored: ScoredRecord[];
  thresholds?: DetectorConfig['thresholds'];
  onSelectChannel: (ch: FeatureKey) => void;
}) {
  const recent = scored.slice(-24);
  const latest = scored[scored.length - 1]?.record;
  const baseSlice = scored.slice(0, Math.max(1, Math.min(20, Math.floor(scored.length / 2))));
  const avg = (fn: (r: ScoredRecord['record']) => number) =>
    baseSlice.length === 0 ? 0 : baseSlice.reduce((s, x) => s + fn(x.record), 0) / baseSlice.length;

  const th = thresholds ?? {
    cpu_max: 82,
    memory_max: 84,
    latency_max_ms: 145,
    temperature_max_c: 74,
    packet_loss_max: 3.5,
    throughput_min_rps: 220,
    stuck_window: 6,
    stuck_epsilon: 0.0001,
  };

  if (!latest) return null;

  const dbPoolNow = deriveDbPoolPct(latest);
  const cpuDelta = pctDelta(latest.cpu_usage, avg((r) => r.cpu_usage));
  const ramDelta = pctDelta(latest.memory_usage, avg((r) => r.memory_usage));
  const netDelta = pctDelta(latest.throughput_rps, avg((r) => r.throughput_rps));
  const dbDelta = pctDelta(dbPoolNow, avg(deriveDbPoolPct));
  const apiDelta = pctDelta(latest.latency_ms, avg((r) => r.latency_ms));

  const cards: Array<{
    label: string;
    value: string;
    delta: number;
    values: number[];
    icon: typeof Cpu;
    channel: FeatureKey;
    warn: boolean;
    higherIsBad: boolean;
    sub: string;
    stroke: string;
    fill: string;
    iconCls: string;
    borderHover: string;
  }> = [
    {
      label: 'CPU Usage',
      value: `${latest.cpu_usage.toFixed(0)}%`,
      delta: cpuDelta,
      values: recent.map((s) => s.record.cpu_usage),
      icon: Cpu,
      channel: 'cpu_usage',
      warn: latest.cpu_usage > th.cpu_max,
      higherIsBad: true,
      sub: `Temp ${latest.temperature_c.toFixed(1)}°C`,
      stroke: '#fde68a',
      fill: 'rgba(253, 230, 138, 0.14)',
      iconCls: 'text-amber-200',
      borderHover: 'hover:border-amber-300/45',
    },
    {
      label: 'RAM Usage',
      value: `${latest.memory_usage.toFixed(0)}%`,
      delta: ramDelta,
      values: recent.map((s) => s.record.memory_usage),
      icon: HardDrive,
      channel: 'memory_usage',
      warn: latest.memory_usage > th.memory_max,
      higherIsBad: true,
      sub: `Limit ≤${th.memory_max}%`,
      stroke: '#fbbf24',
      fill: 'rgba(251, 191, 36, 0.14)',
      iconCls: 'text-amber-200',
      borderHover: 'hover:border-amber-300/45',
    },
    {
      label: 'Network',
      value: `${latest.throughput_rps.toFixed(0)} rps`,
      delta: netDelta,
      values: recent.map((s) => s.record.throughput_rps),
      icon: Network,
      channel: 'packet_loss',
      warn: latest.packet_loss > th.packet_loss_max || latest.throughput_rps < th.throughput_min_rps,
      higherIsBad: false,
      sub: `Loss ${latest.packet_loss.toFixed(2)}%`,
      stroke: '#e5b961',
      fill: 'rgba(229, 185, 97, 0.14)',
      iconCls: 'text-amber-200',
      borderHover: 'hover:border-amber-300/45',
    },
    {
      label: 'Database (Est.)',
      value: `${dbPoolNow.toFixed(0)}%`,
      delta: dbDelta,
      values: recent.map((s) => deriveDbPoolPct(s.record)),
      icon: Database,
      channel: 'memory_usage',
      warn: dbPoolNow > 80,
      higherIsBad: true,
      sub: 'Connection Pool',
      stroke: '#d6a64f',
      fill: 'rgba(214, 166, 79, 0.14)',
      iconCls: 'text-amber-200',
      borderHover: 'hover:border-amber-300/45',
    },
    {
      label: 'API Latency',
      value: latest.latency_ms >= 1000 ? `${(latest.latency_ms / 1000).toFixed(2)}s` : `${latest.latency_ms.toFixed(0)} ms`,
      delta: apiDelta,
      values: recent.map((s) => s.record.latency_ms),
      icon: Globe,
      channel: 'latency_ms',
      warn: latest.latency_ms > th.latency_max_ms,
      higherIsBad: true,
      sub: `Limit ≤${th.latency_max_ms}ms`,
      stroke: '#f59e0b',
      fill: 'rgba(245, 158, 11, 0.14)',
      iconCls: 'text-amber-200',
      borderHover: 'hover:border-amber-300/45',
    },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
      {cards.map((c) => {
        const Icon = c.icon;
        const deltaBad = c.higherIsBad ? c.delta > 8 : c.delta < -10;
        const deltaText = `${c.delta >= 0 ? '↑' : '↓'} ${Math.abs(c.delta).toFixed(0)}%`;
        return (
          <button
            key={c.label}
            type="button"
            onClick={() => onSelectChannel(c.channel)}
            className={`text-left rounded-xl p-3.5 flex flex-col gap-1.5 transition-all hover:-translate-y-0.5 glass-panel ${
              c.warn
                ? 'border-amber-300/55 shadow-[0_0_22px_-12px_rgba(251,191,36,0.45)] hover:border-amber-200/75'
                : c.borderHover
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-amber-100 truncate">
                <Icon className={`w-3.5 h-3.5 shrink-0 ${c.warn ? 'text-amber-300' : c.iconCls}`} />
                {c.label}
              </span>
              <span
                className={`text-[10px] font-mono tabular-nums shrink-0 ${
                  deltaBad ? 'text-amber-300 font-semibold' : 'text-amber-200/75'
                }`}
              >
                {deltaText}
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <span
                className={`text-xl font-mono font-semibold tabular-nums ${
                  c.warn ? 'text-amber-200' : 'text-amber-50'
                }`}
              >
                {c.value}
              </span>
              <span className="text-[10px] font-mono text-stone-400 truncate">{c.sub}</span>
            </div>

            <MiniSparkline
              values={c.values}
              stroke={c.warn ? '#fde68a' : c.stroke}
              fill={c.warn ? 'rgba(253, 230, 138, 0.2)' : c.fill}
            />
          </button>
        );
      })}
    </div>
  );
}

export function CombinedOverviewAndAlert({
  scored,
  report,
  onInspectAlerts,
}: {
  scored: ScoredRecord[];
  report: InvestigationReport | null;
  onInspectAlerts: () => void;
}) {
  const [range, setRange] = useState<'20' | '40' | '60' | 'all'>('60');
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart<'line'> | null>(null);

  const slice = useMemo(() => {
    if (range === 'all') return scored;
    return scored.slice(-Number(range));
  }, [scored, range]);

  const seriesMeta = useMemo(
    () => [
      { key: 'CPU', color: '#fef3c7', fn: (r: ScoredRecord['record']) => Math.min(100, r.cpu_usage) },
      { key: 'RAM', color: '#fde68a', fn: (r: ScoredRecord['record']) => Math.min(100, r.memory_usage) },
      { key: 'Network', color: '#fbbf24', fn: (r: ScoredRecord['record']) => Math.min(100, (r.throughput_rps / 600) * 100) },
      { key: 'DB', color: '#d6a64f', fn: (r: ScoredRecord['record']) => deriveDbPoolPct(r) },
      { key: 'API', color: '#a8843e', fn: (r: ScoredRecord['record']) => Math.min(100, (r.latency_ms / 320) * 100) },
    ],
    []
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    chartRef.current = new Chart(ctx, {
      type: 'line',
      data: {
        labels: [],
        datasets: seriesMeta.map((m) => ({
          label: m.key,
          hidden: false,
          data: [],
          borderColor: m.color,
          backgroundColor: 'transparent',
          borderWidth: m.key === 'API' || m.key === 'CPU' ? 2.1 : 1.6,
          tension: 0.32,
          pointRadius: [],
          pointBackgroundColor: '#fde68a',
          pointBorderColor: '#050507',
          pointBorderWidth: 1.5,
          pointHoverRadius: 4,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 220 },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(8, 8, 9, 0.94)',
            borderColor: 'rgba(251, 191, 36, 0.4)',
            borderWidth: 1,
            titleColor: '#fde68a',
            bodyColor: '#e7e5e4',
            callbacks: {
              label: (item) => `${item.dataset.label}: ${item.formattedValue}% norm`,
            },
          },
        },
        scales: {
          x: {
            grid: { color: 'rgba(255, 255, 255, 0.04)' },
            ticks: {
              color: '#a1a1aa',
              maxTicksLimit: 7,
              font: { family: 'IBM Plex Mono, monospace', size: 10 },
            },
          },
          y: {
            min: 0,
            max: 100,
            grid: { color: 'rgba(255, 255, 255, 0.06)' },
            ticks: {
              color: '#a1a1aa',
              stepSize: 25,
              callback: (v) => `${v}%`,
              font: { family: 'IBM Plex Mono, monospace', size: 10 },
            },
          },
        },
      },
    });

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [seriesMeta]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const labels = slice.map((s) => shortTime(s.record.timestamp));
    const peakAnomalyIdx = slice.reduce(
      (best, item, idx) =>
        item.combined_anomaly && item.combined_score > (slice[best]?.combined_score ?? -1)
          ? idx
          : best,
      -1
    );

    chart.data.labels = labels;
    seriesMeta.forEach((m, dsIdx) => {
      const ds = chart.data.datasets[dsIdx];
      if (!ds) return;
      ds.hidden = Boolean(hidden[m.key]);
      ds.data = slice.map((s) => Number(m.fn(s.record).toFixed(1)));
      ds.pointRadius = slice.map((_, idx) =>
        idx === peakAnomalyIdx && m.key === 'API' ? 5.5 : 0
      );
    });
    chart.update();
  }, [slice, hidden, seriesMeta]);

  const topAlert = report?.active_alerts?.[0];
  const scoreTrend = slice.map((s) => s.combined_score * 100);
  const status = report?.status || 'nominal';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* Live Performance Overview (Multi-Series Chart.js) */}
      <div className="lg:col-span-8 glass-panel rounded-xl p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-amber-200" />
            <h3 className="font-display text-xs sm:text-[13px] font-semibold tracking-wide text-amber-50">
              Live Performance Overview (Normalized 0–100%)
            </h3>
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-black/75 border border-white/10 text-[11px] font-mono">
            {([
              { id: '20', label: '20t' },
              { id: '40', label: '40t' },
              { id: '60', label: '60t' },
              { id: 'all', label: 'All' },
            ] as const).map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setRange(b.id)}
                className={`px-2 py-0.5 rounded transition-all ${
                  range === b.id
                    ? 'btn-metallic-gold font-semibold'
                    : 'text-stone-400 hover:text-amber-200'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
          {seriesMeta.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setHidden((h) => ({ ...h, [m.key]: !h[m.key] }))}
              className={`flex items-center gap-1.5 transition-opacity ${
                hidden[m.key] ? 'opacity-35 line-through' : 'opacity-100'
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-full inline-block"
                style={{ backgroundColor: m.color }}
              />
              <span className="text-stone-300">{m.key}</span>
            </button>
          ))}
        </div>

        <div className="relative h-48 w-full flex-1">
          <canvas ref={canvasRef} />
        </div>
      </div>

      {/* Anomaly Detected Callout Card */}
      <div
        className={`lg:col-span-4 rounded-xl glass-panel p-5 flex flex-col justify-between gap-3 transition-all ${
          status === 'critical'
            ? 'border-amber-300/50 shadow-[0_0_26px_-14px_rgba(251,191,36,0.45)]'
            : status === 'warning'
              ? 'border-amber-400/35'
              : ''
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={`w-5 h-5 shrink-0 ${
                status === 'critical' ? 'text-amber-300' : status === 'warning' ? 'text-amber-200' : 'text-amber-200/80'
              }`}
            />
            <span className="font-display text-xs sm:text-[13px] font-semibold tracking-wide text-amber-50">
              {status === 'nominal' ? 'System Healthy' : 'Anomaly Detected'}
            </span>
          </div>
          <span
            className={`text-[11px] font-mono font-semibold uppercase tracking-wide ${
              status === 'critical'
                ? 'text-amber-300'
                : status === 'warning'
                  ? 'text-amber-200'
                  : 'text-amber-100/80'
            }`}
          >
            {status}
          </span>
        </div>

        <div className="flex flex-col gap-1">
          <div className="text-sm font-semibold text-amber-50">
            {topAlert
              ? `${topAlert.title}: ${topAlert.observed}`
              : 'No critical spikes or slowdowns detected.'}
          </div>
          <div className="text-xs text-stone-300 leading-relaxed">
            {topAlert
              ? `${topAlert.service} breached ${topAlert.limit} at ${shortTime(topAlert.timestamp)}. ${topAlert.explanation}`
              : 'All 5 monitored domains are tracking smoothly within baseline bounds.'}
          </div>
        </div>

        <div className="pt-1">
          <div className="flex items-center justify-between text-[10px] font-mono text-stone-400 mb-1">
            <span>Combined Anomaly Score Trend</span>
            <span>{report ? `${report.anomaly_count} flagged` : '0 flagged'}</span>
          </div>
          <MiniSparkline
            values={scoreTrend}
            stroke={status === 'critical' ? '#fde68a' : '#fbbf24'}
            fill={status === 'critical' ? 'rgba(253, 230, 138, 0.2)' : 'rgba(251, 191, 36, 0.14)'}
          />
        </div>

        <button
          type="button"
          onClick={onInspectAlerts}
          className="w-full px-3 py-2 rounded-lg border border-amber-400/30 bg-black/55 hover:bg-amber-400/10 text-xs font-medium text-amber-200 flex items-center justify-center gap-1.5 transition-all"
        >
          Inspect Evidence & Alerts
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export function SixStepAgentFlow({
  report,
  busy,
  onNavigate,
}: {
  report: InvestigationReport | null;
  busy: boolean;
  onNavigate: (view: 'monitor' | 'evidence' | 'pipeline' | 'recommendations') => void;
}) {
  const confidencePct = Math.round((report?.confidence ?? 0) * 100);
  const r = 42;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - Math.max(0, Math.min(100, confidencePct)) / 100);

  const steps: Array<{
    num: number;
    title: string;
    sub: string;
    icon: typeof Activity;
    target: 'monitor' | 'evidence' | 'pipeline' | 'recommendations';
    active: boolean;
    accent: string;
  }> = [
    { num: 1, title: 'Monitor', sub: 'Live Data', icon: Activity, target: 'monitor', active: true, accent: 'border-amber-300/45 bg-amber-400/12 text-amber-200' },
    {
      num: 2,
      title: 'Detect',
      sub: 'Anomaly',
      icon: Search,
      target: 'monitor',
      active: Boolean(report && report.anomaly_count > 0),
      accent: 'border-amber-300/45 bg-amber-400/12 text-amber-200',
    },
    {
      num: 3,
      title: 'Investigate',
      sub: 'Logs & Events',
      icon: ShieldCheck,
      target: 'evidence',
      active: Boolean(report && (report.correlated_logs?.length ?? 0) > 0),
      accent: 'border-amber-300/45 bg-amber-400/12 text-amber-200',
    },
    {
      num: 4,
      title: 'Diagnose',
      sub: 'Root Cause',
      icon: Target,
      target: 'pipeline',
      active: Boolean(report),
      accent: 'border-amber-300/45 bg-amber-400/12 text-amber-200',
    },
    {
      num: 5,
      title: 'Report',
      sub: 'Evidence',
      icon: FileText,
      target: 'evidence',
      active: Boolean(report),
      accent: 'border-amber-300/45 bg-amber-400/12 text-amber-200',
    },
    {
      num: 6,
      title: 'Recommend',
      sub: 'Solutions',
      icon: Lightbulb,
      target: 'recommendations',
      active: Boolean(report && (report.recommendations?.length ?? 0) > 0),
      accent: 'border-amber-300/45 bg-amber-400/12 text-amber-200',
    },
  ];

  const impactedServices =
    report?.affected_services?.filter((s) => s.status !== 'healthy').map((s) => s.name) || [];

  const rootCauseText = report
    ? ROOT_CAUSE_LABELS[report.root_cause_classification] || report.root_cause_classification
    : 'Awaiting diagnosis';

  const evidenceSummary =
    report?.active_alerts && report.active_alerts.length > 0
      ? report.active_alerts
          .slice(0, 2)
          .map((a) => `${a.channel}: ${a.observed}`)
          .join(', ')
      : report?.top_contributing_features
          ?.slice(0, 2)
          .map((f) => `${f.feature} (${Math.round(f.contribution * 100)}%)`)
          .join(', ') || 'Baseline tracking nominal';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* 6-Step AI Investigation Agent Flow */}
      <div className="lg:col-span-8 glass-panel rounded-xl p-5 flex flex-col justify-between gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-300" />
            <h3 className="font-display text-xs sm:text-[13px] font-semibold tracking-wide text-amber-50">
              AI Investigation Agent · 6-Step Workflow
            </h3>
          </div>
          <span className="text-[11px] font-mono text-amber-200/85">
            {busy ? 'Analyzing...' : report?.status === 'nominal' ? 'Active Monitoring' : 'Diagnosis Ready'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
          {steps.map((s) => {
            const Icon = s.icon;
            return (
              <button
                key={s.num}
                type="button"
                onClick={() => onNavigate(s.target)}
                className="rounded-xl border border-amber-400/15 bg-black/50 hover:border-amber-300/45 hover:-translate-y-0.5 p-3 flex flex-col items-center text-center gap-1.5 transition-all"
              >
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center border ${
                    s.active ? s.accent : 'border-white/15 bg-black/70 text-stone-500'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="text-[11px] font-semibold text-amber-50 leading-tight">
                  {s.num}. {s.title}
                </div>
                <div className="text-[10px] text-stone-400 leading-tight">{s.sub}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Root Cause Diagnosis Donut Card */}
      <div className="lg:col-span-4 glass-panel rounded-xl p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Trophy className="w-4 h-4 text-amber-200" />
          <h3 className="font-display text-xs sm:text-[13px] font-semibold tracking-wide text-amber-50">Root Cause Diagnosis</h3>
        </div>

        <div className="flex items-center gap-4">
          <div className="relative w-24 h-24 shrink-0">
            <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
              <defs>
                <linearGradient id="confidenceGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fef3c7" />
                  <stop offset="50%" stopColor="#fbbf24" />
                  <stop offset="100%" stopColor="#b58d3d" />
                </linearGradient>
              </defs>
              <circle
                cx="50"
                cy="50"
                r={r}
                fill="none"
                stroke="rgba(253, 230, 138, 0.1)"
                strokeWidth="9"
              />
              <circle
                cx="50"
                cy="50"
                r={r}
                fill="none"
                stroke="url(#confidenceGrad)"
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={circ}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-lg font-mono font-bold tabular-nums text-amber-50">
                {confidencePct}%
              </span>
              <span className="text-[9px] font-mono text-amber-200/80">Confidence</span>
            </div>
          </div>

          <div className="min-w-0 flex-1 flex flex-col gap-2 text-xs">
            <div>
              <div className="text-[10px] font-mono text-stone-400">Root Cause</div>
              <div className="font-semibold text-amber-100 leading-snug">{rootCauseText}</div>
            </div>

            <div>
              <div className="text-[10px] font-mono text-stone-400 flex items-center gap-1">
                <Server className="w-3 h-3 text-amber-200/85" />
                Affected Services
              </div>
              <div className="text-[11px] text-amber-100 truncate">
                {impactedServices.length > 0 ? impactedServices.join(', ') : 'All services healthy'}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-mono text-stone-400">Evidence</div>
              <div className="text-[11px] text-amber-200/80 truncate">{evidenceSummary}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function BottomEvidenceTrio({
  report,
  onOpenIntelligence,
  onOpenEvidence,
  onOpenRecommendations,
}: {
  report: InvestigationReport | null;
  onOpenIntelligence: () => void;
  onOpenEvidence: () => void;
  onOpenRecommendations: () => void;
}) {
  const [evTab, setEvTab] = useState<'logs' | 'metrics' | 'graphs'>('logs');
  const timeline = report?.intelligence?.incident_timeline || [];
  const logs = report?.correlated_logs || [];
  const recs = report?.recommendations || [];
  const infra = report?.infra_metrics;
  const topFeatures = report?.top_contributing_features || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* Investigation Timeline */}
      <div className="lg:col-span-4 glass-panel rounded-xl p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
          <h3 className="font-display text-xs sm:text-[13px] font-semibold tracking-wide text-amber-50">Investigation Timeline</h3>
          <button
            type="button"
            onClick={onOpenIntelligence}
            className="text-[11px] font-mono text-amber-200 hover:text-amber-100 flex items-center gap-1 transition-colors"
          >
            View All <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <ol className="space-y-3 flex-1">
          {timeline.slice(-4).map((ev) => (
            <li key={ev.id} className="flex items-start gap-3 text-xs">
              <span
                className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                  ev.severity === 'critical'
                    ? 'bg-amber-200'
                    : ev.severity === 'warning'
                      ? 'bg-amber-400'
                      : 'bg-amber-500/55'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-stone-400">
                  <span>{shortTime(ev.timestamp)}</span>
                  <span className="capitalize text-amber-200/80">{ev.phase}</span>
                </div>
                <div className="text-amber-50 font-medium mt-0.5 truncate">{ev.title}</div>
              </div>
            </li>
          ))}
        </ol>
      </div>

      {/* Evidence Dashboard Tabbed Card (Logs | Metrics | Graphs) */}
      <div className="lg:col-span-4 glass-panel rounded-xl p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
          <h3 className="font-display text-xs sm:text-[13px] font-semibold tracking-wide text-amber-50">Evidence Dashboard</h3>
          <button
            type="button"
            onClick={onOpenEvidence}
            className="text-[11px] font-mono text-amber-200 hover:text-amber-100 flex items-center gap-1 transition-colors"
          >
            View Logs <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-black/75 border border-white/10 text-[11px] font-mono">
          {(['logs', 'metrics', 'graphs'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setEvTab(t)}
              className={`flex-1 py-1 rounded capitalize transition-all ${
                evTab === t ? 'btn-metallic-gold font-semibold' : 'text-stone-400 hover:text-amber-200'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {evTab === 'logs' && (
          <div className="rounded-lg bg-black/75 border border-white/10 p-2.5 font-mono text-[10px] space-y-1.5 max-h-40 overflow-y-auto flex-1">
            {logs.slice(0, 6).map((l) => (
              <div key={l.id} className="truncate">
                <span className="text-stone-500 mr-1.5">[{shortTime(l.timestamp)}]</span>
                <span
                  className={
                    l.level === 'ERROR'
                      ? 'text-amber-200 font-semibold mr-1.5'
                      : l.level === 'WARN'
                        ? 'text-amber-300 font-semibold mr-1.5'
                        : 'text-amber-400/75 mr-1.5'
                  }
                >
                  {l.level}
                </span>
                <span className="text-stone-300">{l.service}: {l.channel}</span>
              </div>
            ))}
          </div>
        )}

        {evTab === 'metrics' && infra && (
          <div className="grid grid-cols-2 gap-2.5 font-mono text-[11px] flex-1">
            <div className="rounded-lg bg-black/60 p-2.5">
              <div className="text-stone-500">CPU / RAM</div>
              <div className="text-amber-200 font-semibold mt-0.5 tabular-nums">{infra.cpu_pct}% / {infra.ram_pct}%</div>
            </div>
            <div className="rounded-lg bg-black/60 p-2.5">
              <div className="text-stone-500">DB Pool</div>
              <div className="text-amber-100 font-semibold mt-0.5 tabular-nums">{infra.db_pool_pct}%</div>
            </div>
            <div className="rounded-lg bg-black/60 p-2.5">
              <div className="text-stone-500">API p95</div>
              <div className="text-amber-200 font-semibold mt-0.5 tabular-nums">{infra.api_p95_ms} ms</div>
            </div>
            <div className="rounded-lg bg-black/60 p-2.5">
              <div className="text-stone-500">Error Rate</div>
              <div className="text-amber-300 font-semibold mt-0.5 tabular-nums">{infra.api_error_rate_pct}%</div>
            </div>
          </div>
        )}

        {evTab === 'graphs' && (
          <div className="space-y-2.5 flex-1">
            {topFeatures.slice(0, 4).map((f, idx) => (
              <div key={f.feature} className="flex items-center gap-2 text-[11px] font-mono">
                <span className="w-24 text-stone-300 truncate">{f.feature}</span>
                <div className="flex-1 h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className={`h-full ${
                      idx % 3 === 0 ? 'bg-amber-200' : idx % 3 === 1 ? 'bg-amber-300' : 'bg-amber-500/75'
                    }`}
                    style={{ width: `${Math.min(100, f.contribution * 100)}%` }}
                  />
                </div>
                <span className="w-9 text-right text-amber-200 tabular-nums">
                  {Math.round(f.contribution * 100)}%
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* AI Recommendations Card */}
      <div className="lg:col-span-4 glass-panel rounded-xl p-5 flex flex-col justify-between gap-3">
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2 pb-2 border-b border-white/10">
            <Lightbulb className="w-4 h-4 text-amber-200" />
            <h3 className="font-display text-xs sm:text-[13px] font-semibold tracking-wide text-amber-50">AI Recommendations</h3>
          </div>

          <ul className="space-y-2 text-xs text-amber-100">
            {recs.slice(0, 4).map((rec) => (
              <li key={rec.id} className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-amber-200 shrink-0 mt-0.5" />
                <span className="leading-snug">{rec.title}</span>
              </li>
            ))}
          </ul>
        </div>

        <button
          type="button"
          onClick={onOpenRecommendations}
          className="w-full px-4 py-2 rounded-lg btn-metallic-gold font-semibold text-xs flex items-center justify-center gap-1.5"
        >
          View Detailed Report
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
