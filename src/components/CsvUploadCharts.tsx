import { useEffect, useRef } from 'react';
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
import type { ChartBucketPoint } from '../utils/streamingCsv';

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

interface CsvUploadChartsProps {
  buckets: ChartBucketPoint[];
  totalRows: number;
  hasErrorRateColumn: boolean;
}

interface MiniChartProps {
  title: string;
  unit: string;
  labels: string[];
  values: Array<number | null>;
  weights?: number[];
  color: string;
  fill: string;
  subtitle?: string;
}

function MiniMetricChart({ title, unit, labels, values, weights, color, fill, subtitle }: MiniChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart<'line'> | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!chartRef.current) {
      chartRef.current = new Chart(ctx, {
        type: 'line',
        data: {
          labels,
          datasets: [
            {
              label: `${title} (${unit})`,
              data: values,
              spanGaps: true,
              borderColor: color,
              backgroundColor: fill,
              borderWidth: 2,
              fill: true,
              tension: 0.25,
              pointRadius: 0,
              pointHoverRadius: 4,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 220 },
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
                maxTicksLimit: 5,
                font: { family: 'IBM Plex Mono, monospace', size: 9 },
              },
            },
            y: {
              beginAtZero: true,
              grid: { color: 'rgba(255, 255, 255, 0.06)' },
              ticks: {
                color: '#a8a29e',
                maxTicksLimit: 4,
                font: { family: 'IBM Plex Mono, monospace', size: 9 },
              },
            },
          },
        },
      });
    } else {
      chartRef.current.data.labels = labels;
      chartRef.current.data.datasets[0].data = values;
      chartRef.current.data.datasets[0].label = `${title} (${unit})`;
      chartRef.current.update();
    }
  }, [labels, values, title, unit, color, fill]);

  useEffect(() => {
    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, []);

  let peak = 0;
  let avg = 0;
  let hasValid = false;
  if (values.length > 0) {
    let weightedSum = 0;
    let totalWeight = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      const w = weights ? weights[i] : 1;
      if (v === null || w <= 0) continue;
      if (!hasValid || v > peak) peak = v;
      hasValid = true;
      weightedSum += v * w;
      totalWeight += w;
    }
    avg = totalWeight > 0 ? weightedSum / totalWeight : 0;
  }

  return (
    <div className="rounded-xl border border-white/10 bg-black/55 p-3.5 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-amber-50">{title}</div>
          {subtitle && <div className="text-[10px] font-mono text-stone-500">{subtitle}</div>}
        </div>
        <div className="text-[10px] font-mono tabular-nums text-stone-300 text-right">
          <div>avg {avg.toFixed(1)}{unit}</div>
          <div className="text-stone-400">max {peak.toFixed(1)}{unit}</div>
        </div>
      </div>
      <div className="relative h-28 w-full">
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
}

export default function CsvUploadCharts({
  buckets,
  totalRows,
  hasErrorRateColumn,
}: CsvUploadChartsProps) {
  if (buckets.length === 0) return null;

  const labels = buckets.map((b) => b.label);
  const rowWeights = buckets.map((b) => {
    if (typeof b.count === 'number' && b.count > 0) return b.count;
    return Math.max(1, b.endRow - b.startRow + 1);
  });
  const chSeries = (
    valFn: (b: ChartBucketPoint) => number,
    cntFn: (b: ChartBucketPoint) => number | undefined
  ) => {
    const weights = buckets.map((b, i) => {
      const c = cntFn(b);
      return typeof c === 'number' ? c : rowWeights[i];
    });
    const values = buckets.map((b, i) => (weights[i] > 0 ? valFn(b) : null));
    return { values, weights };
  };
  const cpu = chSeries((b) => b.cpu, (b) => b.cpuCount);
  const mem = chSeries((b) => b.memory, (b) => b.memCount);
  const lat = chSeries((b) => b.latency, (b) => b.latCount);
  const rps = chSeries((b) => b.throughput, (b) => b.rpsCount);
  const err = chSeries((b) => b.errorRate, (b) => b.errCount);

  return (
    <div className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-amber-50">
            Uploaded Dataset Metrics (CPU, Memory, Latency, Throughput & Error Rate)
          </h3>
          <p className="text-[11px] font-mono text-stone-400 mt-0.5">
            Aggregated across all {totalRows.toLocaleString()} records into {buckets.length} balanced points
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        <MiniMetricChart
          title="CPU Usage"
          unit="%"
          labels={labels}
          values={cpu.values}
          weights={cpu.weights}
          color="#fbbf24"
          fill="rgba(251, 191, 36, 0.14)"
        />
        <MiniMetricChart
          title="Memory Usage"
          unit="%"
          labels={labels}
          values={mem.values}
          weights={mem.weights}
          color="#a855f7"
          fill="rgba(168, 85, 247, 0.14)"
        />
        <MiniMetricChart
          title="Latency"
          unit="ms"
          labels={labels}
          values={lat.values}
          weights={lat.weights}
          color="#22d3ee"
          fill="rgba(34, 211, 238, 0.14)"
        />
        <MiniMetricChart
          title="Throughput"
          unit=" rps"
          labels={labels}
          values={rps.values}
          weights={rps.weights}
          color="#34d399"
          fill="rgba(52, 211, 153, 0.14)"
        />
        <MiniMetricChart
          title="Error Rate"
          unit="%"
          subtitle={hasErrorRateColumn ? 'From error_rate column' : 'Derived from packet loss'}
          labels={labels}
          values={err.values}
          weights={err.weights}
          color="#fb7185"
          fill="rgba(251, 113, 133, 0.16)"
        />
      </div>
    </div>
  );
}
