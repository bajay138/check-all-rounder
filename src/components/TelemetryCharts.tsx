import { useEffect, useMemo, useRef, useState } from 'react';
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
import type { DetectorConfig, FeatureKey, ScoredRecord } from '../types/telemetry';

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

interface TelemetryChartsProps {
  scored: ScoredRecord[];
  config: DetectorConfig;
  selectedChannel: FeatureKey;
  onSelectChannel: (ch: FeatureKey) => void;
  streaming?: boolean;
}

const CHANNEL_INFO: Record<
  FeatureKey,
  { label: string; unit: string; thresholdOf: (c: DetectorConfig) => number; minIsAlert?: boolean }
> = {
  cpu_usage: { label: 'CPU Utilization', unit: '%', thresholdOf: (c) => c.thresholds.cpu_max },
  memory_usage: { label: 'RAM / Memory', unit: '%', thresholdOf: (c) => c.thresholds.memory_max },
  latency_ms: { label: 'API Latency p95', unit: 'ms', thresholdOf: (c) => c.thresholds.latency_max_ms },
  temperature_c: {
    label: 'Node Temp',
    unit: '°C',
    thresholdOf: (c) => c.thresholds.temperature_max_c,
  },
  packet_loss: {
    label: 'Network Loss',
    unit: '%',
    thresholdOf: (c) => c.thresholds.packet_loss_max,
  },
  throughput_rps: {
    label: 'Throughput',
    unit: 'rps',
    thresholdOf: (c) => c.thresholds.throughput_min_rps,
    minIsAlert: true,
  },
};

function shortTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(-8);
  return d.toISOString().slice(11, 19);
}

export default function TelemetryCharts({
  scored,
  config,
  selectedChannel,
  onSelectChannel,
  streaming = false,
}: TelemetryChartsProps) {
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scoreCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mainChartRef = useRef<Chart<'line'> | null>(null);
  const scoreChartRef = useRef<Chart<'line'> | null>(null);
  const scoredRef = useRef<ScoredRecord[]>(scored);
  const prevTickKeyRef = useRef<string>('');
  const [livePulse, setLivePulse] = useState(false);

  scoredRef.current = scored;

  const info = CHANNEL_INFO[selectedChannel];
  const thresholdVal = info.thresholdOf(config);
  const latest = scored[scored.length - 1];

  const labels = useMemo(() => scored.map((s) => shortTime(s.record.timestamp)), [scored]);
  const channelValues = useMemo(
    () => scored.map((s) => Number(s.record[selectedChannel].toFixed(2))),
    [scored, selectedChannel]
  );
  const anomalyFlags = useMemo(() => scored.map((s) => s.combined_anomaly), [scored]);
  const ifScores = useMemo(() => scored.map((s) => Number(s.if_score.toFixed(3))), [scored]);
  const thScores = useMemo(() => scored.map((s) => Number(s.threshold_score.toFixed(3))), [scored]);

  const currentTickKey = latest
    ? `${scored.length}|${latest.record.timestamp}|${latest.record[selectedChannel]}|${latest.if_score}|${latest.threshold_score}`
    : '';

  useEffect(() => {
    if (!currentTickKey) return;
    if (prevTickKeyRef.current && prevTickKeyRef.current !== currentTickKey) {
      setLivePulse(true);
      const timer = window.setTimeout(() => setLivePulse(false), 650);
      prevTickKeyRef.current = currentTickKey;
      return () => window.clearTimeout(timer);
    }
    prevTickKeyRef.current = currentTickKey;
    return undefined;
  }, [currentTickKey]);

  // Initialize Chart.js instances once and clean up only on unmount
  useEffect(() => {
    const mainCanvas = mainCanvasRef.current;
    const scoreCanvas = scoreCanvasRef.current;
    if (!mainCanvas || !scoreCanvas) return;

    const mainCtx = mainCanvas.getContext('2d');
    const scoreCtx = scoreCanvas.getContext('2d');
    if (!mainCtx || !scoreCtx) return;

    const gradient = mainCtx.createLinearGradient(0, 0, 0, 195);
    gradient.addColorStop(0, 'rgba(253, 230, 138, 0.22)');
    gradient.addColorStop(0.55, 'rgba(251, 191, 36, 0.1)');
    gradient.addColorStop(1, 'rgba(5, 5, 7, 0.0)');

    mainChartRef.current = new Chart(mainCtx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          {
            label: '',
            data: [],
            borderColor: '#fbbf24',
            backgroundColor: gradient,
            borderWidth: 2.2,
            fill: true,
            tension: 0.28,
            pointBackgroundColor: [],
            pointBorderColor: [],
            pointRadius: [],
            pointHoverRadius: 5,
            pointHoverBackgroundColor: '#fde68a',
          },
          {
            label: '',
            data: [],
            borderColor: 'rgba(214, 166, 79, 0.65)',
            borderWidth: 1.35,
            borderDash: [5, 4],
            pointRadius: 0,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 280, easing: 'easeOutQuart' },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: false,
          },
          tooltip: {
            backgroundColor: 'rgba(9, 9, 11, 0.94)',
            borderColor: 'rgba(245, 158, 11, 0.45)',
            borderWidth: 1,
            titleColor: '#fde68a',
            bodyColor: '#e7e5e4',
            callbacks: {
              afterBody: (items) => {
                const idx = items[0]?.dataIndex;
                const currentScored = scoredRef.current;
                if (idx === undefined || !currentScored[idx]) return '';
                const s = currentScored[idx];
                const r = s.record;
                const lines = [
                  `IF Score: ${s.if_score.toFixed(3)}`,
                  `Thresh Score: ${s.threshold_score.toFixed(3)}`,
                ];
                if (r.sensor_id) lines.push(`Sensor ID: ${r.sensor_id}`);
                if (r.sensor_status) lines.push(`Sensor Status: ${r.sensor_status}`);
                if (r.frozen_sensor_detected === true) lines.push('Frozen Sensor: DETECTED');
                if ((r.stuck_duration_seconds ?? 0) > 0) {
                  lines.push(`Stuck Duration: ${r.stuck_duration_seconds}s`);
                }
                if (r.root_cause_label) lines.push(`Root Cause: ${r.root_cause_label}`);
                lines.push(s.combined_anomaly ? 'Status: ANOMALY DETECTED' : 'Status: Nominal');
                return lines;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { color: 'rgba(245, 158, 11, 0.08)' },
            ticks: {
              color: '#a8a29e',
              maxTicksLimit: 7,
              font: { family: 'IBM Plex Mono, monospace', size: 10 },
            },
          },
          y: {
            beginAtZero: true,
            grid: { color: 'rgba(245, 158, 11, 0.10)' },
            ticks: {
              color: '#a8a29e',
              maxTicksLimit: 5,
              font: { family: 'IBM Plex Mono, monospace', size: 10 },
            },
          },
        },
      },
    });

    scoreChartRef.current = new Chart(scoreCtx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          {
            label: 'Isolation Forest',
            data: [],
            borderColor: '#fde68a',
            backgroundColor: 'rgba(253, 230, 138, 0.12)',
            borderWidth: 2,
            fill: true,
            tension: 0.22,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
          {
            label: 'Threshold Rule',
            data: [],
            borderColor: '#b58d3d',
            borderWidth: 1.7,
            fill: false,
            tension: 0.22,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
          {
            label: '',
            data: [],
            borderColor: 'rgba(251, 191, 36, 0.55)',
            borderWidth: 1.2,
            borderDash: [4, 4],
            pointRadius: 0,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 240, easing: 'easeOutQuart' },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(9, 9, 11, 0.94)',
            borderColor: 'rgba(245, 158, 11, 0.45)',
            borderWidth: 1,
            titleColor: '#fde68a',
            bodyColor: '#e7e5e4',
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: '#78716c',
              maxTicksLimit: 7,
              font: { family: 'IBM Plex Mono, monospace', size: 10 },
            },
          },
          y: {
            min: 0,
            max: 1,
            grid: { color: 'rgba(245, 158, 11, 0.08)' },
            ticks: {
              color: '#78716c',
              stepSize: 0.25,
              font: { family: 'IBM Plex Mono, monospace', size: 10 },
            },
          },
        },
      },
    });

    return () => {
      mainChartRef.current?.destroy();
      mainChartRef.current = null;
      scoreChartRef.current?.destroy();
      scoreChartRef.current = null;
    };
  }, []);

  // Update main telemetry chart in place whenever live values, channel, or threshold change
  useEffect(() => {
    const chart = mainChartRef.current;
    if (!chart) return;

    const pointColors = anomalyFlags.map((flag) => (flag ? '#fde68a' : 'rgba(251, 191, 36, 0.0)'));
    const pointRadii = anomalyFlags.map((flag) => (flag ? 4.4 : 0));
    const thresholdSeries = labels.map(() => thresholdVal);

    chart.data.labels = labels;
    const primary = chart.data.datasets[0];
    primary.label = `${info.label} (${info.unit})`;
    primary.data = channelValues;
    primary.pointBackgroundColor = pointColors;
    primary.pointBorderColor = pointColors;
    primary.pointRadius = pointRadii;

    const limitLine = chart.data.datasets[1];
    limitLine.label = `Threshold (${info.minIsAlert ? '<' : '>'} ${thresholdVal} ${info.unit})`;
    limitLine.data = thresholdSeries;

    const yScale = chart.options.scales?.y;
    if (yScale && 'beginAtZero' in yScale) {
      yScale.beginAtZero = selectedChannel !== 'temperature_c';
    }

    chart.update();
  }, [labels, channelValues, anomalyFlags, thresholdVal, info.label, info.unit, info.minIsAlert, selectedChannel]);

  // Update detector score chart in place whenever scores or cutoff change
  useEffect(() => {
    const chart = scoreChartRef.current;
    if (!chart) return;

    chart.data.labels = labels;
    chart.data.datasets[0].data = ifScores;
    chart.data.datasets[1].data = thScores;
    chart.data.datasets[2].label = `IF Cutoff (${config.isolation_forest.score_threshold.toFixed(2)})`;
    chart.data.datasets[2].data = labels.map(() => config.isolation_forest.score_threshold);

    chart.update();
  }, [labels, ifScores, thScores, config.isolation_forest.score_threshold]);

  return (
    <div className="glass-panel rounded-xl p-4 sm:p-5 flex flex-col gap-4">
      {/* Channel Selector Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-black/75 border border-white/10">
          {(Object.keys(CHANNEL_INFO) as FeatureKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => onSelectChannel(key)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
                selectedChannel === key
                  ? 'bg-amber-400/20 text-amber-200 border border-amber-400/45 shadow-[0_0_14px_-6px_rgba(251,191,36,0.7)]'
                  : 'text-stone-400 hover:text-amber-200 border border-transparent'
              }`}
            >
              {CHANNEL_INFO[key].label}
            </button>
          ))}
        </div>

        {latest && (
          <div className="text-xs font-mono tabular-nums text-stone-300 flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider transition-colors ${
                streaming
                  ? livePulse
                    ? 'text-amber-200'
                    : 'text-amber-300/90'
                  : 'text-stone-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full transition-all ${
                  streaming
                    ? livePulse
                      ? 'bg-amber-200 shadow-[0_0_10px_rgba(253,230,138,0.9)] scale-125'
                      : 'bg-amber-400'
                    : 'bg-stone-500'
                }`}
              />
              {streaming ? 'Live' : 'Paused'}
            </span>
            <span className="text-stone-600">·</span>
            <span>
              Now:{' '}
              <strong
                className={`transition-colors ${livePulse ? 'text-amber-200' : 'text-amber-100'}`}
              >
                {latest.record[selectedChannel].toFixed(2)} {info.unit}
              </strong>
            </span>
            <span className="text-stone-600">·</span>
            <span className="text-amber-200">IF {latest.if_score.toFixed(3)}</span>
            <span className="text-amber-300/80">Thresh {latest.threshold_score.toFixed(3)}</span>
          </div>
        )}
      </div>

      {/* Chart 1: Chart.js Live Telemetry Stream */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-stone-400 mb-2">
          <span>
            {info.label} ({scored.length} ticks) · Limit {info.minIsAlert ? '<' : '>'}{' '}
            {thresholdVal} {info.unit}
          </span>
          <span className="text-amber-200">● Highlighted = Anomaly point</span>
        </div>
        <div className="relative h-48 w-full">
          <canvas ref={mainCanvasRef} />
        </div>
      </div>

      {/* Chart 2: Chart.js Detector Score Comparison */}
      <div className="pt-3 border-t border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-stone-400 mb-2">
          <span>Detector Score Comparison (0.00 – 1.00)</span>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-amber-200">— Isolation Forest</span>
            <span className="text-amber-400/80">— Threshold Rule</span>
            <span className="text-amber-300">
              -- Cutoff ({config.isolation_forest.score_threshold.toFixed(2)})
            </span>
          </div>
        </div>
        <div className="relative h-32 w-full">
          <canvas ref={scoreCanvasRef} />
        </div>
      </div>
    </div>
  );
}

