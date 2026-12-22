import fs from 'fs';
import path from 'path';
import type {
  ActiveAlertItem,
  AnomalousSegment,
  BinaryMetrics,
  CorrelatedLogEntry,
  DataSourceMode,
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
  DerivedInfraMetrics,
  DetectorConfig,
  EvaluationSummary,
  EvidenceCorrelationPair,
  EvidenceCorrelationSummary,
  FeatureContributionItem,
  FeatureKey,
  HypothesisCandidate,
  IncidentTimelineEvent,
  IntelligenceAnalysis,
  InvestigationHistoryEntry,
  InvestigationReport,
  PredictiveAnomalySummary,
  PredictiveChannelForecast,
  RecommendationItem,
  ScenarioEvidence,
  ScenarioMetadata,
  ScoredRecord,
  ServiceHealthItem,
  StageTrace,
  TelemetryRecord,
} from '../src/types/telemetry.ts';

export const FEATURE_KEYS: FeatureKey[] = [
  'cpu_usage',
  'memory_usage',
  'latency_ms',
  'temperature_c',
  'packet_loss',
  'throughput_rps',
];

export const RESULTS_DIR = path.resolve(process.cwd(), 'results');

function createPrng(seed: number) {
  let state = seed >>> 0 || 1;
  return {
    next(): number {
      state = (1664525 * state + 1013904223) >>> 0;
      return state / 4294967296;
    },
    gauss(mean = 0, std = 1): number {
      const u1 = Math.max(1e-9, this.next());
      const u2 = this.next();
      const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
      return mean + z * std;
    },
    uniform(min: number, max: number): number {
      return min + (max - min) * this.next();
    },
  };
}

function round(val: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

function toVector(rec: TelemetryRecord): number[] {
  return [
    rec.cpu_usage,
    rec.memory_usage,
    rec.latency_ms,
    rec.temperature_c,
    rec.packet_loss,
    rec.throughput_rps,
  ];
}

function linearSlope(vals: number[]): number {
  const n = vals.length;
  if (n < 3) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += vals[i];
    sumXY += i * vals[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  return denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
}

export function defaultDetectorConfig(): DetectorConfig {
  return {
    isolation_forest: {
      contamination: 0.02,
      n_estimators: 120,
      max_samples: 64,
      random_state: 42,
      score_threshold: 0.64,
    },
    thresholds: {
      cpu_max: 82.0,
      memory_max: 84.0,
      latency_max_ms: 145.0,
      temperature_max_c: 74.0,
      packet_loss_max: 3.5,
      throughput_min_rps: 220.0,
      stuck_window: 6,
      stuck_epsilon: 0.0001,
    },
    combination_mode: 'union',
    if_weight: 0.55,
    threshold_weight: 0.45,
  };
}

const NORMAL_STATUS_TOKENS = new Set([
  'ok',
  'normal',
  'healthy',
  'nominal',
  'online',
  'active',
  'up',
  'good',
  'pass',
  'running',
]);

function isFaultySensorStatus(status?: string | null): boolean {
  if (!status) return false;
  const s = status.trim().toLowerCase();
  if (!s || s === 'none' || s === 'null') return false;
  return !NORMAL_STATUS_TOKENS.has(s);
}

function isLatencyDegradationFault(val?: boolean | number | string | null): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val > 0;
  const s = String(val).trim().toLowerCase();
  if (
    !s ||
    ['false', '0', 'no', 'none', 'normal', 'healthy', 'nominal', 'ok', 'stable'].includes(s)
  ) {
    return false;
  }
  const num = Number(s.replace(/[%ms\s]/gi, ''));
  if (Number.isFinite(num) && /^[-+]?\d+(\.\d+)?\s*(%|ms)?$/i.test(s)) return num > 0;
  return true;
}

function isLatencyTrendFault(val?: string | number | null): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'number') return val > 0.05;
  const s = String(val).trim().toLowerCase();
  if (
    !s ||
    [
      'stable',
      'flat',
      'normal',
      'nominal',
      'ok',
      'healthy',
      'none',
      'decreasing',
      'improving',
      'down',
      'steady',
    ].includes(s)
  ) {
    return false;
  }
  const num = Number(s);
  if (Number.isFinite(num)) return num > 0.05;
  return /degrad|increas|ris|up|spik|worsen|high|critical|climb|grow|slow|bad|fault|anom/.test(s);
}

function isRootCauseLabelFault(label?: string | null): boolean {
  if (!label) return false;
  const s = label.trim().toLowerCase();
  if (
    !s ||
    [
      'none',
      'null',
      'normal',
      'nominal',
      'ok',
      'healthy',
      'no_anomaly',
      'no anomaly',
      'n/a',
      '-',
    ].includes(s)
  ) {
    return false;
  }
  return true;
}

function parseOptionalBoolValue(val: unknown): boolean | null {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const s = String(val).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'frozen', 'stuck'].includes(s)) return true;
  if (['false', '0', 'no', 'n', 'ok', 'normal'].includes(s)) return false;
  return null;
}

function parseOptionalStringValue(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s || s.toLowerCase() === 'null') return null;
  return s.slice(0, 96);
}

function parseOptionalDiagnosticVal(val: unknown): boolean | number | string | null {
  if (val === undefined || val === null || String(val).trim() === '') return null;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const s = String(val).trim();
  const lower = s.toLowerCase();
  if (lower === 'null') return null;
  if (lower === 'true' || lower === 'yes' || lower === 'y') return true;
  if (lower === 'false' || lower === 'no' || lower === 'n') return false;
  const num = Number(s.replace(/[%ms\s]/gi, ''));
  if (Number.isFinite(num) && /^[-+]?\d+(\.\d+)?\s*(%|ms)?$/i.test(s)) return num;
  return s.slice(0, 64);
}

export function validateTelemetryRecord(raw: unknown): TelemetryRecord {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Telemetry record must be a JSON object.');
  }
  const r = raw as Record<string, unknown>;
  const num = (key: string, min: number, max: number): number => {
    const rawVal = r[key];
    if (rawVal === undefined || rawVal === null || rawVal === '') {
      throw new Error(`Missing required field '${key}': expected number in [${min}, ${max}].`);
    }
    const v = Number(rawVal);
    if (!Number.isFinite(v) || v < min || v > max) {
      throw new Error(`Invalid field '${key}': expected number in [${min}, ${max}].`);
    }
    return v;
  };
  const record: TelemetryRecord = {
    timestamp:
      typeof r.timestamp === 'string' && r.timestamp.length > 0
        ? r.timestamp
        : new Date().toISOString(),
    node_id:
      typeof r.node_id === 'string' && r.node_id.trim().length > 0
        ? r.node_id.trim().slice(0, 64)
        : 'cluster-node-01',
    cpu_usage: num('cpu_usage', 0, 100),
    memory_usage: num('memory_usage', 0, 100),
    latency_ms: num('latency_ms', 0, 60000),
    temperature_c: num('temperature_c', -20, 150),
    packet_loss: num('packet_loss', 0, 100),
    throughput_rps: num('throughput_rps', 0, 1000000),
    ground_truth_anomaly: Boolean(r.ground_truth_anomaly ?? false),
    anomaly_type: typeof r.anomaly_type === 'string' ? r.anomaly_type : null,
  };

  if ('sensor_id' in r) {
    record.sensor_id = parseOptionalStringValue(r.sensor_id);
  }
  if ('sensor_status' in r) {
    record.sensor_status = parseOptionalStringValue(r.sensor_status);
  }
  if ('latency_degradation' in r) {
    record.latency_degradation = parseOptionalDiagnosticVal(r.latency_degradation);
  }
  if ('latency_trend' in r) {
    const lt = parseOptionalDiagnosticVal(r.latency_trend);
    record.latency_trend = typeof lt === 'boolean' ? String(lt) : lt;
  }
  if ('frozen_sensor_detected' in r) {
    record.frozen_sensor_detected = parseOptionalBoolValue(r.frozen_sensor_detected);
  }
  if ('stuck_duration_seconds' in r) {
    const rawStuck = r.stuck_duration_seconds;
    if (rawStuck === undefined || rawStuck === null || String(rawStuck).trim() === '') {
      record.stuck_duration_seconds = null;
    } else {
      const sv = Number(rawStuck);
      record.stuck_duration_seconds = Number.isFinite(sv) && sv >= 0 ? sv : null;
    }
  }
  if ('root_cause_label' in r) {
    record.root_cause_label = parseOptionalStringValue(r.root_cause_label);
  }

  return record;
}

interface ITreeNode {
  splitAttr?: number;
  splitValue?: number;
  left?: ITreeNode;
  right?: ITreeNode;
  size: number;
}

function cFactor(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * (Math.log(n - 1) + 0.5772156649) - (2 * (n - 1)) / n;
}

function buildITree(
  data: number[][],
  height: number,
  maxHeight: number,
  rng: ReturnType<typeof createPrng>
): ITreeNode {
  if (height >= maxHeight || data.length <= 1) {
    return { size: data.length };
  }
  const dims = data[0].length;
  const candidateDims: number[] = [];
  for (let d = 0; d < dims; d++) {
    let minV = Infinity;
    let maxV = -Infinity;
    for (const row of data) {
      if (row[d] < minV) minV = row[d];
      if (row[d] > maxV) maxV = row[d];
    }
    if (maxV - minV > 1e-9) candidateDims.push(d);
  }
  if (candidateDims.length === 0) {
    return { size: data.length };
  }

  const splitAttr = candidateDims[Math.floor(rng.next() * candidateDims.length)];
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const row of data) {
    if (row[splitAttr] < minVal) minVal = row[splitAttr];
    if (row[splitAttr] > maxVal) maxVal = row[splitAttr];
  }
  const splitValue = rng.uniform(minVal, maxVal);
  const leftData: number[][] = [];
  const rightData: number[][] = [];
  for (const row of data) {
    if (row[splitAttr] < splitValue) leftData.push(row);
    else rightData.push(row);
  }
  return {
    splitAttr,
    splitValue,
    size: data.length,
    left: buildITree(leftData, height + 1, maxHeight, rng),
    right: buildITree(rightData, height + 1, maxHeight, rng),
  };
}

function pathLength(point: number[], node: ITreeNode, currentHeight: number): number {
  if (node.splitAttr === undefined || node.splitValue === undefined || !node.left || !node.right) {
    return currentHeight + cFactor(node.size);
  }
  if (point[node.splitAttr] < node.splitValue) {
    return pathLength(point, node.left, currentHeight + 1);
  }
  return pathLength(point, node.right, currentHeight + 1);
}

class IsolationForestDetector {
  private trees: ITreeNode[] = [];
  private mean: number[] = new Array(FEATURE_KEYS.length).fill(0);
  private std: number[] = new Array(FEATURE_KEYS.length).fill(1);
  private sampleSize = 64;
  private offset = 0.52;

  private rawAnomalyScore(scaledVec: number[]): number {
    const normFactor = cFactor(this.sampleSize) || 1;
    let avgDepth = 0;
    for (const tree of this.trees) {
      avgDepth += pathLength(scaledVec, tree, 0);
    }
    avgDepth /= Math.max(1, this.trees.length);
    return Math.pow(2, -avgDepth / normFactor);
  }

  fit(records: TelemetryRecord[], config: DetectorConfig): void {
    const matrix = records.map(toVector);
    const n = matrix.length;
    const dims = FEATURE_KEYS.length;

    this.mean = new Array(dims).fill(0);
    for (const row of matrix) {
      for (let d = 0; d < dims; d++) this.mean[d] += row[d] / n;
    }
    this.std = new Array(dims).fill(0);
    for (const row of matrix) {
      for (let d = 0; d < dims; d++) {
        this.std[d] += (row[d] - this.mean[d]) ** 2 / n;
      }
    }
    for (let d = 0; d < dims; d++) {
      const s = Math.sqrt(this.std[d]);
      this.std[d] = s < 1e-6 ? 1.0 : s;
    }

    const scaled = matrix.map((row) =>
      row.map((v, d) => (v - this.mean[d]) / this.std[d])
    );

    const rng = createPrng(config.isolation_forest.random_state);
    this.sampleSize = Math.min(config.isolation_forest.max_samples, n);
    const maxHeight = Math.ceil(Math.log2(Math.max(2, this.sampleSize)));

    this.trees = [];
    for (let t = 0; t < config.isolation_forest.n_estimators; t++) {
      const sample: number[][] = [];
      for (let s = 0; s < this.sampleSize; s++) {
        sample.push(scaled[Math.floor(rng.next() * n)]);
      }
      this.trees.push(buildITree(sample, 0, maxHeight, rng));
    }

    // Calibrate baseline offset matching scikit-learn contamination quantile
    const trainScores = scaled.map((vec) => this.rawAnomalyScore(vec)).sort((a, b) => a - b);
    const qIdx = Math.min(
      trainScores.length - 1,
      Math.max(0, Math.floor(trainScores.length * (1 - config.isolation_forest.contamination)))
    );
    this.offset = trainScores[qIdx] ?? 0.52;
  }

  score(
    records: TelemetryRecord[],
    config: DetectorConfig
  ): Array<{
    score: number;
    anomaly: boolean;
    contributions: Record<FeatureKey, number>;
  }> {
    if (this.trees.length === 0) {
      this.fit(records, config);
    }
    const matrix = records.map(toVector);
    const threshold = config.isolation_forest.score_threshold;
    const stuckW = config.thresholds.stuck_window;

    return matrix.map((vec, idx) => {
      const scaled = vec.map((v, d) => (v - this.mean[d]) / this.std[d]);
      const raw = this.rawAnomalyScore(scaled);
      let calibrated = Math.max(0, Math.min(1, 0.5 + (raw - this.offset) * 2.4));

      const zScores = vec.map((v, d) => Math.abs((v - this.mean[d]) / this.std[d]));
      const zNorm = Math.hypot(...zScores);
      if (zNorm > 5.0) {
        // Multivariate radial score beyond the ~99.97% chi-square(6) healthy boundary
        const radialScore = Math.min(0.96, 0.64 + (zNorm - 5.0) * 0.055);
        calibrated = Math.max(calibrated, radialScore);
      }

      const flatnessBoost = new Array(FEATURE_KEYS.length).fill(0);
      if (idx + 1 >= stuckW) {
        const win = matrix.slice(idx + 1 - stuckW, idx + 1);
        for (let col = 0; col < FEATURE_KEYS.length; col++) {
          const vals = win.map((r) => r[col]);
          const minV = Math.min(...vals);
          const maxV = Math.max(...vals);
          if (maxV - minV <= config.thresholds.stuck_epsilon && this.std[col] > 0.05) {
            flatnessBoost[col] = 2.8;
          }
        }
      }

      if (Math.max(...flatnessBoost) > 0) {
        calibrated = Math.max(calibrated, Math.min(0.95, threshold + 0.22));
      }

      const combinedZ = zScores.map((z, i) => z + flatnessBoost[i]);
      const sumZ = combinedZ.reduce((a, b) => a + b, 0) || 1;
      const contributions = {} as Record<FeatureKey, number>;
      FEATURE_KEYS.forEach((k, i) => {
        contributions[k] = round(combinedZ[i] / sumZ, 4);
      });

      const finalScore = round(calibrated, 4);
      return {
        score: finalScore,
        anomaly: finalScore >= threshold,
        contributions,
      };
    });
  }
}

class ThresholdDetector {
  evaluate(
    records: TelemetryRecord[],
    config: DetectorConfig
  ): Array<{ score: number; anomaly: boolean; rules: string[] }> {
    const t = config.thresholds;
    return records.map((rec, idx) => {
      const rules: string[] = [];
      let severity = 0;

      if (rec.cpu_usage > t.cpu_max) {
        rules.push(`cpu_usage>${t.cpu_max}`);
        severity += Math.min(1, (rec.cpu_usage - t.cpu_max) / Math.max(1, 100 - t.cpu_max));
      }
      if (rec.memory_usage > t.memory_max) {
        rules.push(`memory_usage>${t.memory_max}`);
        severity += Math.min(1, (rec.memory_usage - t.memory_max) / Math.max(1, 100 - t.memory_max));
      }
      if (rec.latency_ms > t.latency_max_ms) {
        rules.push(`latency_ms>${t.latency_max_ms}`);
        severity += Math.min(1, (rec.latency_ms - t.latency_max_ms) / Math.max(20, t.latency_max_ms));
      }
      if (rec.temperature_c > t.temperature_max_c) {
        rules.push(`temperature_c>${t.temperature_max_c}`);
        severity += Math.min(1, (rec.temperature_c - t.temperature_max_c) / 25);
      } else if (rec.temperature_c < -5) {
        rules.push('temperature_c<-5');
        severity += 0.75;
      }
      if (rec.packet_loss > t.packet_loss_max) {
        rules.push(`packet_loss>${t.packet_loss_max}`);
        severity += Math.min(1, (rec.packet_loss - t.packet_loss_max) / 15);
      }
      if (rec.throughput_rps < t.throughput_min_rps) {
        rules.push(`throughput_rps<${t.throughput_min_rps}`);
        severity += Math.min(
          1,
          (t.throughput_min_rps - rec.throughput_rps) / Math.max(1, t.throughput_min_rps)
        );
      }

      if (isFaultySensorStatus(rec.sensor_status)) {
        rules.push(`sensor_status_fault:${rec.sensor_status}`);
        severity += 0.9;
      }
      if (rec.frozen_sensor_detected === true) {
        rules.push('sensor_stuck:frozen_flag');
        severity += 0.95;
      }
      if ((rec.stuck_duration_seconds ?? 0) > 0) {
        rules.push('sensor_stuck:duration');
        severity += (rec.stuck_duration_seconds ?? 0) >= 30 ? 0.95 : 0.65;
      }
      if (isLatencyDegradationFault(rec.latency_degradation)) {
        rules.push('latency_degradation_flag');
        severity += 0.8;
      }
      if (isLatencyTrendFault(rec.latency_trend)) {
        rules.push('latency_trend_degrading');
        severity += 0.7;
      }
      if (isRootCauseLabelFault(rec.root_cause_label)) {
        rules.push(`root_cause_label:${rec.root_cause_label}`);
        severity += 0.85;
      }

      if (idx + 1 >= t.stuck_window) {
        const win = records.slice(idx + 1 - t.stuck_window, idx + 1);
        for (const ch of ['cpu_usage', 'temperature_c', 'memory_usage'] as const) {
          const vals = win.map((w) => w[ch]);
          if (Math.max(...vals) - Math.min(...vals) <= t.stuck_epsilon) {
            rules.push(`sensor_stuck:${ch}`);
            severity += 0.85;
          }
        }
      }

      // Coupled thermal + memory drift over a 10-tick window (baseline vs tail 3-tick means)
      if (idx >= 9) {
        const startTemp =
          (records[idx - 9].temperature_c + records[idx - 8].temperature_c + records[idx - 7].temperature_c) / 3;
        const endTemp =
          (records[idx - 2].temperature_c + records[idx - 1].temperature_c + records[idx].temperature_c) / 3;
        const startMem =
          (records[idx - 9].memory_usage + records[idx - 8].memory_usage + records[idx - 7].memory_usage) / 3;
        const endMem =
          (records[idx - 2].memory_usage + records[idx - 1].memory_usage + records[idx].memory_usage) / 3;
        const dTemp = endTemp - startTemp;
        const dMem = endMem - startMem;
        if (dTemp >= 6.0 && dMem >= 8.0) {
          rules.push('coupled_drift:temp_mem');
          severity += Math.min(1.0, (dTemp - 5.0) / 10 + (dMem - 7.0) / 15);
        }
      }

      const score = rules.length > 0 ? round(Math.min(1, severity / 1.5), 4) : 0;
      return { score, anomaly: rules.length > 0, rules };
    });
  }
}

export function computeBinaryMetrics(yTrue: boolean[], yPred: boolean[]): BinaryMetrics {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (let i = 0; i < yTrue.length; i++) {
    if (yTrue[i] && yPred[i]) tp++;
    else if (!yTrue[i] && yPred[i]) fp++;
    else if (!yTrue[i] && !yPred[i]) tn++;
    else fn++;
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    precision: round(precision, 4),
    recall: round(recall, 4),
    f1: round(f1, 4),
    tp,
    fp,
    tn,
    fn,
  };
}

class HybridDetectionEngine {
  private ifDetector = new IsolationForestDetector();
  private thresholdDetector = new ThresholdDetector();

  fitBaseline(records: TelemetryRecord[], config: DetectorConfig): void {
    const nominal = records.filter((r) => !r.ground_truth_anomaly);
    const fitSet = nominal.length >= 20 ? nominal : records;
    this.ifDetector.fit(fitSet, config);
  }

  evaluateWindow(
    records: TelemetryRecord[],
    config: DetectorConfig
  ): { scored: ScoredRecord[]; evaluation: EvaluationSummary } {
    if (records.length === 0) {
      const empty: BinaryMetrics = { precision: 0, recall: 0, f1: 0, tp: 0, fp: 0, tn: 0, fn: 0 };
      return {
        scored: [],
        evaluation: {
          labeled_count: 0,
          isolation_forest: empty,
          threshold_detector: empty,
          combined: empty,
        },
      };
    }

    const ifOutputs = this.ifDetector.score(records, config);
    const thOutputs = this.thresholdDetector.evaluate(records, config);

    const yTrue: boolean[] = [];
    const yIf: boolean[] = [];
    const yTh: boolean[] = [];
    const yComb: boolean[] = [];

    const scored: ScoredRecord[] = records.map((rec, idx) => {
      const ifOut = ifOutputs[idx];
      const thOut = thOutputs[idx];
      const combinedScore = round(
        Math.min(1, config.if_weight * ifOut.score + config.threshold_weight * thOut.score),
        4
      );
      let combinedAnomaly = false;
      if (config.combination_mode === 'union') {
        combinedAnomaly = ifOut.anomaly || thOut.anomaly;
      } else if (config.combination_mode === 'intersection') {
        combinedAnomaly = ifOut.anomaly && thOut.anomaly;
      } else {
        combinedAnomaly = combinedScore >= config.isolation_forest.score_threshold;
      }

      yTrue.push(rec.ground_truth_anomaly);
      yIf.push(ifOut.anomaly);
      yTh.push(thOut.anomaly);
      yComb.push(combinedAnomaly);

      return {
        index: idx,
        record: rec,
        if_score: ifOut.score,
        if_anomaly: ifOut.anomaly,
        threshold_score: thOut.score,
        threshold_anomaly: thOut.anomaly,
        threshold_rules_triggered: thOut.rules,
        combined_score: combinedScore,
        combined_anomaly: combinedAnomaly,
        feature_contributions: ifOut.contributions,
      };
    });

    return {
      scored,
      evaluation: {
        labeled_count: records.length,
        isolation_forest: computeBinaryMetrics(yTrue, yIf),
        threshold_detector: computeBinaryMetrics(yTrue, yTh),
        combined: computeBinaryMetrics(yTrue, yComb),
      },
    };
  }
}

function buildSegment(items: ScoredRecord[]): AnomalousSegment {
  const avgContrib: Record<string, number> = {};
  FEATURE_KEYS.forEach((k) => (avgContrib[k] = 0));
  const rulesSet = new Set<string>();
  for (const it of items) {
    FEATURE_KEYS.forEach((k) => {
      avgContrib[k] += (it.feature_contributions[k] || 0) / items.length;
    });
    it.threshold_rules_triggered.forEach((r) => rulesSet.add(r));
  }
  const sortedFeatures = Object.entries(avgContrib).sort((a, b) => b[1] - a[1]);
  let affected = sortedFeatures.filter(([, v]) => v >= 0.16).map(([k]) => k);
  if (affected.length === 0 && sortedFeatures.length > 0) {
    affected = [sortedFeatures[0][0]];
  }
  return {
    start_index: items[0].index,
    end_index: items[items.length - 1].index,
    length: items.length,
    start_timestamp: items[0].record.timestamp,
    end_timestamp: items[items.length - 1].record.timestamp,
    peak_combined_score: Math.max(...items.map((i) => i.combined_score)),
    peak_if_score: Math.max(...items.map((i) => i.if_score)),
    peak_threshold_score: Math.max(...items.map((i) => i.threshold_score)),
    affected_channels: affected,
    triggered_rules: Array.from(rulesSet).sort(),
  };
}

class FiveStageAgentPipeline {
  constructor(private engine: HybridDetectionEngine) {}

  run(
    records: TelemetryRecord[],
    config: DetectorConfig
  ): { scored: ScoredRecord[]; report: InvestigationReport } {
    const stages: StageTrace[] = [];

    // 1. OBSERVE
    const t0 = performance.now();
    const { scored, evaluation } = this.engine.evaluateWindow(records, config);
    const channelStats: Record<string, Record<string, number>> = {};
    for (const key of FEATURE_KEYS) {
      const vals = records.map((r) => r[key]);
      const mean = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
      const variance =
        vals.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, vals.length);
      channelStats[key] = {
        mean: round(mean, 2),
        std: round(Math.sqrt(variance), 2),
        min: round(Math.min(...vals), 2),
        max: round(Math.max(...vals), 2),
        latest: round(vals[vals.length - 1] ?? 0, 2),
        slope: round(linearSlope(vals), 4),
      };
    }
    const nodes = Array.from(new Set(records.map((r) => r.node_id))).sort();
    stages.push({
      stage: 'Observe',
      stage_number: 1,
      started_at: new Date().toISOString(),
      duration_ms: round(performance.now() - t0, 3),
      summary: `Observed ${records.length} samples across 6 telemetry channels on ${nodes.join(', ')}.`,
      reasoning: [
        `Ingested window of ${records.length} telemetry sample(s) from ${nodes.length} node(s).`,
        `CPU mean=${channelStats.cpu_usage.mean}%, Latency max=${channelStats.latency_ms.max}ms, Thermal slope=${channelStats.temperature_c.slope}°C/tick.`,
        `Packet loss peak=${channelStats.packet_loss.max}%, Throughput min=${channelStats.throughput_rps.min} rps.`,
      ],
      payload: { count: records.length, nodes, channel_stats: channelStats },
    });

    // 2. INVESTIGATE
    const t1 = performance.now();
    const segments: AnomalousSegment[] = [];
    let current: ScoredRecord[] = [];
    for (const item of scored) {
      if (item.combined_anomaly) {
        current.push(item);
      } else if (current.length > 0) {
        segments.push(buildSegment(current));
        current = [];
      }
    }
    if (current.length > 0) segments.push(buildSegment(current));
    const totalAnom = segments.reduce((a, s) => a + s.length, 0);
    const longest = segments.reduce<AnomalousSegment | null>(
      (best, s) => (!best || s.length > best.length ? s : best),
      null
    );
    stages.push({
      stage: 'Investigate',
      stage_number: 2,
      started_at: new Date().toISOString(),
      duration_ms: round(performance.now() - t1, 3),
      summary: `Identified ${segments.length} anomalous segment(s) (${totalAnom} total points).`,
      reasoning:
        segments.length > 0
          ? [
              `Isolated ${segments.length} contiguous anomalous segment(s) totaling ${totalAnom} sample(s).`,
              `Longest segment spans index ${longest!.start_index}..${longest!.end_index} (peak score ${longest!.peak_combined_score}).`,
              `Extracted surrounding pre/post context windows for feature attribution.`,
            ]
          : ['Scanned telemetry window; zero samples exceeded Isolation Forest or Threshold bounds.'],
      payload: {
        segment_count: segments.length,
        segments: segments.map((s) => ({
          range: `${s.start_index}..${s.end_index}`,
          peak_combined_score: s.peak_combined_score,
          affected_channels: s.affected_channels,
        })),
      },
    });

    // 3. DIAGNOSE
    const t2 = performance.now();
    const anomItems = scored.filter((s) => s.combined_anomaly);
    let rootCause = 'nominal';
    let severity: 'nominal' | 'medium' | 'high' | 'critical' = 'nominal';
    let signatureStrength = 0.98;
    let confidence = 0.96;
    let topFeatures: FeatureContributionItem[] = [];
    let diagReasoning = ['No anomalous deviations present; system operating within baseline manifold.'];
    let activeFailingChannels = 0;

    if (segments.length > 0 && anomItems.length > 0) {
      const agg: Record<FeatureKey, number> = {
        cpu_usage: 0,
        memory_usage: 0,
        latency_ms: 0,
        temperature_c: 0,
        packet_loss: 0,
        throughput_rps: 0,
      };
      const allRules: string[] = [];
      for (const it of anomItems) {
        FEATURE_KEYS.forEach((k) => {
          agg[k] += (it.feature_contributions[k] || 0) / anomItems.length;
        });
        allRules.push(...it.threshold_rules_triggered);
      }
      topFeatures = FEATURE_KEYS.map((f) => ({
        feature: f,
        contribution: round(agg[f], 4),
      })).sort((a, b) => b.contribution - a.contribution);

      const hasStuck = allRules.some((r) => r.startsWith('sensor_stuck:'));
      const hasLatDeg = allRules.includes('latency_degradation_flag');
      const hasLatTrend = allRules.includes('latency_trend_degrading');
      const hasStatusFault = allRules.some((r) => r.startsWith('sensor_status_fault:'));
      const explicitRootCauses = new Map<string, number>();
      const faultySensorIds = new Set<string>();
      const faultyStatuses = new Set<string>();
      let maxStuckSec = 0;

      for (const it of anomItems) {
        const rec = it.record;
        if (rec.sensor_id) faultySensorIds.add(rec.sensor_id);
        if (isFaultySensorStatus(rec.sensor_status) && rec.sensor_status) {
          faultyStatuses.add(rec.sensor_status);
        }
        if ((rec.stuck_duration_seconds ?? 0) > maxStuckSec) {
          maxStuckSec = rec.stuck_duration_seconds ?? 0;
        }
        if (isRootCauseLabelFault(rec.root_cause_label) && rec.root_cause_label) {
          explicitRootCauses.set(
            rec.root_cause_label,
            (explicitRootCauses.get(rec.root_cause_label) ?? 0) + 1
          );
        }
      }

      const avgSegLen = totalAnom / segments.length;
      const meanOf = (fn: (r: TelemetryRecord) => number) =>
        anomItems.reduce((a, b) => a + fn(b.record), 0) / anomItems.length;

      const tempVals = anomItems.map((s) => s.record.temperature_c);
      const memVals = anomItems.map((s) => s.record.memory_usage);
      const maxLoss = Math.max(...anomItems.map((s) => s.record.packet_loss));
      const maxCpu = Math.max(...anomItems.map((s) => s.record.cpu_usage));
      const maxMem = Math.max(...anomItems.map((s) => s.record.memory_usage));
      const maxTemp = Math.max(...anomItems.map((s) => s.record.temperature_c));
      const minRps = Math.min(...anomItems.map((s) => s.record.throughput_rps));
      const topChannel = topFeatures[0]?.feature;

      const tempSlope = linearSlope(tempVals);
      const memSlope = linearSlope(memVals);
      activeFailingChannels = [
        meanOf((r) => r.cpu_usage) > config.thresholds.cpu_max * 0.9,
        meanOf((r) => r.memory_usage) > config.thresholds.memory_max * 0.9,
        meanOf((r) => r.latency_ms) > config.thresholds.latency_max_ms,
        meanOf((r) => r.temperature_c) > config.thresholds.temperature_max_c * 0.94,
        meanOf((r) => r.packet_loss) > config.thresholds.packet_loss_max,
      ].filter(Boolean).length;

      if (hasStuck) {
        rootCause = 'sensor_stuck';
        signatureStrength = 0.97;
        severity = maxStuckSec >= 30 ? 'critical' : 'high';
      } else if (
        segments.length >= 3 &&
        avgSegLen <= 4.5 &&
        maxLoss > 12.0
      ) {
        rootCause = 'intermittent_dropouts';
        signatureStrength = 0.96;
        severity = 'high';
      } else if (activeFailingChannels >= 4) {
        rootCause = 'correlated_multi_channel_failure';
        signatureStrength = 0.98;
        severity = 'critical';
      } else if (maxCpu > 86 && maxLoss < 10 && anomItems.length <= 10) {
        rootCause = 'sudden_spike';
        signatureStrength = 0.96;
        severity = 'high';
      } else if ((tempSlope > 0.25 || memSlope > 0.25) && anomItems.length >= 8) {
        rootCause = 'gradual_drift';
        signatureStrength = 0.94;
        severity = 'medium';
      } else if (
        (hasLatDeg || hasLatTrend) &&
        !hasStuck
      ) {
        rootCause = 'sustained_latency_degradation';
        signatureStrength = hasLatDeg && hasLatTrend ? 0.97 : 0.93;
        severity = 'high';
      } else if (
        meanOf((r) => r.latency_ms) > config.thresholds.latency_max_ms &&
        anomItems.length >= 8
      ) {
        rootCause = 'sustained_latency_degradation';
        signatureStrength = 0.95;
        severity = 'high';
      } else if (segments.length >= 3 && maxLoss > config.thresholds.packet_loss_max) {
        rootCause = 'intermittent_dropouts';
        signatureStrength = 0.92;
        severity = 'high';
      } else if (maxCpu > config.thresholds.cpu_max && avgSegLen <= 8) {
        rootCause = 'sudden_spike';
        signatureStrength = 0.92;
        severity = 'high';
      } else if (maxTemp > config.thresholds.temperature_max_c && topChannel === 'temperature_c') {
        rootCause = 'thermal_overheat';
        signatureStrength = 0.93;
        severity = 'high';
      } else if (maxMem > config.thresholds.memory_max && topChannel === 'memory_usage') {
        rootCause = 'memory_exhaustion';
        signatureStrength = 0.93;
        severity = 'high';
      } else if (maxLoss > config.thresholds.packet_loss_max && topChannel === 'packet_loss') {
        rootCause = 'packet_loss_spike';
        signatureStrength = 0.92;
        severity = 'high';
      } else if (minRps < config.thresholds.throughput_min_rps && topChannel === 'throughput_rps') {
        rootCause = 'throughput_collapse';
        signatureStrength = 0.91;
        severity = 'high';
      } else {
        rootCause =
          tempSlope > 0.1 || memSlope > 0.1 ? 'gradual_drift' : 'sustained_latency_degradation';
        signatureStrength = 0.82;
        severity = 'medium';
      }

      const contribStr = topFeatures
        .slice(0, 3)
        .map((f) => `${f.feature} (${Math.round(f.contribution * 100)}%)`)
        .join(', ');
      diagReasoning = [
        `Top feature contributions: ${contribStr}.`,
        `Temporal profile: ${segments.length} segment(s), avg length ${avgSegLen.toFixed(1)} ticks, failing channels=${activeFailingChannels}.`,
      ];
      if (faultySensorIds.size > 0) {
        diagReasoning.push(
          `Affected sensor_id(s): ${Array.from(faultySensorIds).slice(0, 8).join(', ')}.`
        );
      }
      if (hasStatusFault && faultyStatuses.size > 0) {
        diagReasoning.push(
          `Faulty sensor_status values detected: ${Array.from(faultyStatuses).slice(0, 6).join(', ')}.`
        );
      }
      if (maxStuckSec > 0) {
        diagReasoning.push(
          `Frozen sensor duration peaked at stuck_duration_seconds=${maxStuckSec.toFixed(1)}s.`
        );
      }
      if (hasLatDeg || hasLatTrend) {
        diagReasoning.push(
          `Latency diagnostics flagged: ${[
            hasLatDeg ? 'latency_degradation' : null,
            hasLatTrend ? 'latency_trend' : null,
          ]
            .filter(Boolean)
            .join(' + ')}.`
        );
      }
      if (explicitRootCauses.size > 0) {
        const labelSummary = Array.from(explicitRootCauses.entries())
          .map(([label, count]) => `${label} (${count})`)
          .join(', ');
        diagReasoning.push(`Dataset root_cause_label faults: ${labelSummary}.`);
      }
    }

    // Pre-compute cross-detector validation metrics so Diagnose/Validate/Report share one calibrated confidence value
    const agreeCount = scored.filter((s) => s.if_anomaly === s.threshold_anomaly).length;
    const agreementRate = scored.length > 0 ? agreeCount / scored.length : 1;
    const both = anomItems.filter((s) => s.if_anomaly && s.threshold_anomaly).length;
    const ifOnly = anomItems.filter((s) => s.if_anomaly && !s.threshold_anomaly).length;
    const thOnly = anomItems.filter((s) => !s.if_anomaly && s.threshold_anomaly).length;
    const hasLabels = evaluation.combined.tp + evaluation.combined.fn > 0;

    if (anomItems.length === 0) {
      const maxIf = scored.length > 0 ? Math.max(...scored.map((s) => s.if_score)) : 0;
      const headroom = Math.max(
        0,
        Math.min(
          1,
          (config.isolation_forest.score_threshold - maxIf) /
            Math.max(0.05, config.isolation_forest.score_threshold)
        )
      );
      confidence = round(
        Math.max(0.55, Math.min(0.99, 0.56 + 0.4 * agreementRate + 0.03 * headroom)),
        4
      );
    } else {
      const consensusRatio = both / anomItems.length;
      const peakIf = Math.max(...anomItems.map((s) => s.if_score));
      const peakTh = Math.max(...anomItems.map((s) => s.threshold_score));
      const peakStrength = Math.max(peakIf, peakTh);
      const rawConfidence = hasLabels
        ? 0.25 * evaluation.combined.f1 +
          0.25 * agreementRate +
          0.2 * consensusRatio +
          0.15 * peakStrength +
          0.15 * signatureStrength
        : 0.32 * agreementRate +
          0.28 * consensusRatio +
          0.22 * peakStrength +
          0.18 * signatureStrength;
      confidence = round(Math.max(0.55, Math.min(0.99, rawConfidence)), 4);
    }

    if (anomItems.length > 0) {
      diagReasoning.push(
        `Classified root cause as '${rootCause}' with ${Math.round(confidence * 100)}% evidence-calibrated confidence.`
      );
    }

    stages.push({
      stage: 'Diagnose',
      stage_number: 3,
      started_at: new Date().toISOString(),
      duration_ms: round(performance.now() - t2, 3),
      summary:
        rootCause === 'nominal'
          ? 'System nominal; no fault signature detected.'
          : `Diagnosed ${rootCause} (severity=${severity}, confidence=${Math.round(confidence * 100)}%).`,
      reasoning: diagReasoning,
      payload: {
        root_cause: rootCause,
        severity,
        active_failing_channels: activeFailingChannels,
      },
    });

    // 4. VALIDATE
    const t3 = performance.now();
    let validationStatus = 'confirmed';
    let valReasoning: string[] = [];

    if (anomItems.length === 0) {
      valReasoning = [
        `Both Isolation Forest and Threshold Detector agree on nominal state (${(agreementRate * 100).toFixed(1)}% agreement).`,
      ];
    } else {
      if (both > 0 && both / anomItems.length >= 0.45) {
        validationStatus = 'confirmed';
      } else if (both > 0 || (ifOnly > 0 && thOnly > 0)) {
        validationStatus = 'partial';
      } else {
        validationStatus = 'single_signal_only';
      }
      valReasoning = [
        `Cross-checked ${anomItems.length} anomalous samples: both agreed on ${both}, IF-only=${ifOnly}, Threshold-only=${thOnly}.`,
        `Overall point-level detector agreement: ${(agreementRate * 100).toFixed(1)}%.`,
        `Ground-truth evaluation F1: Combined=${evaluation.combined.f1.toFixed(3)}, IF=${evaluation.isolation_forest.f1.toFixed(3)}, Threshold=${evaluation.threshold_detector.f1.toFixed(3)}.`,
      ];
    }

    stages.push({
      stage: 'Validate',
      stage_number: 4,
      started_at: new Date().toISOString(),
      duration_ms: round(performance.now() - t3, 3),
      summary: `Validation status: ${validationStatus} (${(agreementRate * 100).toFixed(1)}% IF/Threshold agreement).`,
      reasoning: valReasoning,
      payload: {
        validation_status: validationStatus,
        agreement_rate: round(agreementRate, 4),
        segment_count: segments.length,
        root_cause_verified: rootCause,
      },
    });

    // 5. REPORT
    const t4 = performance.now();
    const anomalyCount = anomItems.length;
    const status: 'nominal' | 'warning' | 'critical' =
      anomalyCount === 0 ? 'nominal' : severity === 'critical' || severity === 'high' ? 'critical' : 'warning';
    const actions = recommendedActionsFor(rootCause);
    const allTriggeredRules = Array.from(
      new Set(anomItems.flatMap((s) => s.threshold_rules_triggered))
    );
    const problemHighlight =
      anomalyCount === 0
        ? 'No telemetry faults or threshold breaches detected in the current dataset window.'
        : `Issues found: ${allTriggeredRules.length > 0 ? allTriggeredRules.slice(0, 4).join(', ') : topFeatures.slice(0, 2).map((f) => f.feature).join(' & ')}.`;
    const execSummary =
      `Analyzed ${records.length} telemetry samples. Detected ${anomalyCount} anomalous points ` +
      `across ${segments.length} contiguous segment(s). Primary diagnosis: ${rootCause} ` +
      `(severity: ${severity}, confidence: ${Math.round(confidence * 100)}%, validation: ${validationStatus}). ${problemHighlight}`;

    stages.push({
      stage: 'Report',
      stage_number: 5,
      started_at: new Date().toISOString(),
      duration_ms: round(performance.now() - t4, 3),
      summary: execSummary,
      reasoning: [
        `Synthesized structured investigation report across ${segments.length} segment(s).`,
        `Attached ${actions.length} actionable remediation step(s).`,
        `Recorded evaluation metrics: Combined F1=${evaluation.combined.f1.toFixed(3)}.`,
      ],
      payload: {
        status,
        root_cause: rootCause,
        severity,
        confidence,
        validation_status: validationStatus,
      },
    });

    const intelligence = buildIntelligenceAnalysis(
      scored,
      segments,
      rootCause,
      agreementRate,
      config
    );

    const ops = buildOperationalContext(scored, segments, rootCause, config);

    const report: InvestigationReport = {
      report_id: `rep-${Math.random().toString(16).slice(2, 12)}`,
      generated_at: new Date().toISOString(),
      window_size: records.length,
      anomaly_count: anomalyCount,
      status,
      root_cause_classification: rootCause,
      severity,
      confidence: round(confidence, 4),
      validation_status: validationStatus,
      agreement_rate: round(agreementRate, 4),
      top_contributing_features: topFeatures,
      anomalous_segments: segments,
      evaluation,
      executive_summary: execSummary,
      recommended_actions: actions,
      stages,
      intelligence,
      affected_services: ops.affected_services,
      correlated_logs: ops.correlated_logs,
      active_alerts: ops.active_alerts,
      recommendations: ops.recommendations,
      infra_metrics: ops.infra_metrics,
      read_only_enforced: true,
    };

    return { scored, report };
  }
}

function buildOperationalContext(
  scored: ScoredRecord[],
  segments: AnomalousSegment[],
  rootCause: string,
  config: DetectorConfig
): {
  affected_services: ServiceHealthItem[];
  correlated_logs: CorrelatedLogEntry[];
  active_alerts: ActiveAlertItem[];
  recommendations: RecommendationItem[];
  infra_metrics: DerivedInfraMetrics;
} {
  const latest = scored[scored.length - 1]?.record;
  const th = config.thresholds;
  const peakCpu = scored.length > 0 ? Math.max(...scored.map((s) => s.record.cpu_usage)) : 0;
  const peakMem = scored.length > 0 ? Math.max(...scored.map((s) => s.record.memory_usage)) : 0;
  const peakLat = scored.length > 0 ? Math.max(...scored.map((s) => s.record.latency_ms)) : 0;
  const peakTemp = scored.length > 0 ? Math.max(...scored.map((s) => s.record.temperature_c)) : 0;
  const peakLoss = scored.length > 0 ? Math.max(...scored.map((s) => s.record.packet_loss)) : 0;
  const minRps = scored.length > 0 ? Math.min(...scored.map((s) => s.record.throughput_rps)) : 0;

  const curCpu = latest?.cpu_usage ?? 0;
  const curMem = latest?.memory_usage ?? 0;
  const curLat = latest?.latency_ms ?? 0;
  const curTemp = latest?.temperature_c ?? 0;
  const curLoss = latest?.packet_loss ?? 0;
  const curRps = latest?.throughput_rps ?? 0;

  // Derived DB & API metrics deterministically computed from live telemetry
  const dbQueryLatency = round(
    Math.max(4, curLat * 0.44 + Math.max(0, curMem - 55) * 0.72),
    1
  );
  const dbPoolPct = round(
    Math.min(100, Math.max(8, curMem * 0.78 + Math.max(0, curLat - 60) * 0.14)),
    1
  );
  const apiErrorRatePct = round(
    Math.min(
      100,
      Math.max(
        0.05,
        curLoss * 0.9 + Math.max(0, curLat - th.latency_max_ms) * 0.045 + Math.max(0, curCpu - th.cpu_max) * 0.08
      )
    ),
    2
  );

  const infra_metrics: DerivedInfraMetrics = {
    cpu_pct: round(curCpu, 1),
    ram_pct: round(curMem, 1),
    network_loss_pct: round(curLoss, 2),
    network_throughput_rps: round(curRps, 1),
    db_query_latency_ms: dbQueryLatency,
    db_pool_pct: dbPoolPct,
    api_p95_ms: round(curLat, 1),
    api_error_rate_pct: apiErrorRatePct,
    temp_c: round(curTemp, 1),
    source_label: 'Derived from telemetry',
  };

  const statusOf = (score: number): ServiceHealthItem['status'] =>
    score >= 0.72 ? 'impacted' : score >= 0.35 ? 'degraded' : 'healthy';

  const cpuScore = Math.min(1, Math.max(0, (peakCpu - 50) / Math.max(10, th.cpu_max - 42)));
  const memScore = Math.min(1, Math.max(0, (peakMem - 55) / Math.max(10, th.memory_max - 48)));
  const latScore = Math.min(1, Math.max(0, (peakLat - 45) / Math.max(20, th.latency_max_ms - 35)));
  const tempScore = Math.min(1, Math.max(0, (peakTemp - 55) / Math.max(10, th.temperature_max_c - 48)));
  const lossScore = Math.min(1, Math.max(0, peakLoss / Math.max(1, th.packet_loss_max * 1.15)));
  const rpsScore = Math.min(
    1,
    Math.max(0, (th.throughput_min_rps * 1.45 - minRps) / Math.max(40, th.throughput_min_rps))
  );
  const sensorStuck = scored.some((s) =>
    s.threshold_rules_triggered.some((r) => r.includes('stuck'))
  );

  const affected_services_unsorted: ServiceHealthItem[] = [
    {
      id: 'api-gateway',
      name: 'api-gateway',
      tier: 'api',
      status: statusOf(Math.max(latScore, lossScore * 0.85, rpsScore * 0.7)),
      impact_score: round(Math.max(latScore, lossScore * 0.85, rpsScore * 0.7), 3),
      summary:
        latScore >= 0.72
          ? `p95 latency peaked at ${peakLat.toFixed(0)}ms above ${th.latency_max_ms}ms limit.`
          : `Serving requests with ${apiErrorRatePct.toFixed(2)}% error rate.`,
      key_metric: `${curLat.toFixed(0)}ms p95`,
    },
    {
      id: 'postgres-primary',
      name: 'postgres-primary',
      tier: 'database',
      status: statusOf(Math.max(memScore * 0.9, latScore * 0.82, rpsScore * 0.6)),
      impact_score: round(Math.max(memScore * 0.9, latScore * 0.82, rpsScore * 0.6), 3),
      summary:
        dbPoolPct >= 82
          ? `Connection pool saturated at ${dbPoolPct.toFixed(0)}% (derived).`
          : `Query latency estimated at ${dbQueryLatency.toFixed(1)}ms.`,
      key_metric: `${dbQueryLatency.toFixed(1)}ms query`,
    },
    {
      id: 'worker-pool',
      name: 'worker-pool',
      tier: 'compute',
      status: statusOf(Math.max(cpuScore, memScore * 0.8, tempScore * 0.75)),
      impact_score: round(Math.max(cpuScore, memScore * 0.8, tempScore * 0.75), 3),
      summary:
        cpuScore >= 0.72
          ? `Compute saturation reached ${peakCpu.toFixed(1)}% CPU.`
          : `Thermal & compute utilization within operating window.`,
      key_metric: `${curCpu.toFixed(1)}% CPU`,
    },
    {
      id: 'auth-service',
      name: 'auth-service',
      tier: 'api',
      status: statusOf(Math.max(latScore * 0.72, cpuScore * 0.65, rpsScore * 0.55)),
      impact_score: round(Math.max(latScore * 0.72, cpuScore * 0.65, rpsScore * 0.55), 3),
      summary:
        latScore >= 0.72
          ? `Token validation experiencing upstream queue delays.`
          : `Healthy token throughput and cache hit profile.`,
      key_metric: `${curMem.toFixed(1)}% RAM`,
    },
    {
      id: 'ingress-edge',
      name: 'ingress-edge',
      tier: 'network',
      status: statusOf(Math.max(lossScore, rpsScore * 0.85)),
      impact_score: round(Math.max(lossScore, rpsScore * 0.85), 3),
      summary:
        lossScore >= 0.72
          ? `Packet loss spiked to ${peakLoss.toFixed(2)}% on ingress links.`
          : `Stable ingress traffic at ${curRps.toFixed(0)} rps.`,
      key_metric: `${curLoss.toFixed(2)}% loss`,
    },
    {
      id: 'telemetry-agent',
      name: 'telemetry-agent',
      tier: 'agent',
      status: sensorStuck ? 'impacted' : 'healthy',
      impact_score: sensorStuck ? 0.95 : round(Math.min(0.25, tempScore * 0.2), 3),
      summary: sensorStuck
        ? `Detected frozen/stuck channel readings across consecutive ticks.`
        : `Read-only collector streaming intact payloads.`,
      key_metric: `${curTemp.toFixed(1)}°C node`,
    },
  ];
  const affected_services = [...affected_services_unsorted].sort(
    (a, b) => b.impact_score - a.impact_score
  );

  // Active alerts built deterministically from anomalies & threshold breaches
  const active_alerts: ActiveAlertItem[] = [];
  const addAlert = (item: ActiveAlertItem) => {
    if (active_alerts.length < 14) active_alerts.push(item);
  };

  // Explicit dataset diagnostic columns (sensor_id, sensor_status, latency_degradation, latency_trend, frozen_sensor_detected, stuck_duration_seconds, root_cause_label, temperature_c low)
  const hasSensorIdCol = scored.some((s) => 'sensor_id' in s.record);
  const missingSensorRows = hasSensorIdCol
    ? scored.filter((s) => !s.record.sensor_id || !s.record.sensor_id.trim())
    : [];
  const statusFaultRows = scored.filter((s) => isFaultySensorStatus(s.record.sensor_status));
  const frozenFlagRows = scored.filter((s) => s.record.frozen_sensor_detected === true);
  const stuckDurRows = scored.filter((s) => (s.record.stuck_duration_seconds ?? 0) > 0);
  const latDegRows = scored.filter((s) => isLatencyDegradationFault(s.record.latency_degradation));
  const latTrendRows = scored.filter((s) => isLatencyTrendFault(s.record.latency_trend));
  const rootCauseLabelRows = scored.filter((s) => isRootCauseLabelFault(s.record.root_cause_label));
  const lowTempRows = scored.filter((s) => s.record.temperature_c < -5);

  const uniqueSensors = (rows: typeof scored) => {
    const ids = Array.from(
      new Set(rows.map((r) => r.record.sensor_id).filter((id): id is string => Boolean(id)))
    );
    return ids.length > 0 ? ` Sensors: ${ids.slice(0, 5).join(', ')}.` : '';
  };

  if (frozenFlagRows.length > 0 || stuckDurRows.length > 0 || sensorStuck) {
    const stuckSample =
      frozenFlagRows[0] ??
      stuckDurRows[0] ??
      scored.find((s) => s.threshold_rules_triggered.some((r) => r.includes('stuck')));
    const maxStuckDuration =
      stuckDurRows.length > 0
        ? Math.max(...stuckDurRows.map((r) => r.record.stuck_duration_seconds ?? 0))
        : 0;
    const sensorList = uniqueSensors([...frozenFlagRows, ...stuckDurRows]);
    addAlert({
      id: 'alert-stuck-sensor',
      timestamp: stuckSample?.record.timestamp ?? latest?.timestamp ?? new Date().toISOString(),
      severity: 'critical',
      title:
        frozenFlagRows.length > 0
          ? 'Frozen Sensor Detected'
          : maxStuckDuration > 0
            ? 'Sensor Stuck Duration Exceeded'
            : 'Frozen / Stuck Telemetry Sensor',
      service: 'telemetry-agent',
      channel:
        frozenFlagRows.length > 0
          ? 'frozen_sensor_detected'
          : maxStuckDuration > 0
            ? 'stuck_duration_seconds'
            : 'sensor_integrity',
      observed:
        maxStuckDuration > 0
          ? `${maxStuckDuration.toFixed(1)}s stuck`
          : frozenFlagRows.length > 0
            ? `${frozenFlagRows.length} frozen row(s)`
            : 'Identical readings',
      limit: maxStuckDuration > 0 ? '0s stuck' : `${th.stuck_window}+ ticks flat`,
      explanation: `Stalled collector daemon or frozen probe detected.${sensorList}`,
    });
  }

  if (statusFaultRows.length > 0) {
    const statuses = Array.from(
      new Set(statusFaultRows.map((r) => String(r.record.sensor_status)))
    );
    addAlert({
      id: 'alert-sensor-status',
      timestamp: statusFaultRows[0].record.timestamp,
      severity: 'critical',
      title: 'Sensor Status Fault',
      service: 'telemetry-agent',
      channel: 'sensor_status',
      observed: statuses.slice(0, 3).join(', '),
      limit: 'ok / healthy / normal',
      explanation: `${statusFaultRows.length} row(s) reported unhealthy sensor_status.${uniqueSensors(statusFaultRows)}`,
    });
  }

  if (latDegRows.length > 0) {
    const vals = Array.from(
      new Set(latDegRows.map((r) => String(r.record.latency_degradation)))
    );
    addAlert({
      id: 'alert-lat-degradation',
      timestamp: latDegRows[0].record.timestamp,
      severity: 'critical',
      title: 'Latency Degradation Flagged',
      service: 'api-gateway',
      channel: 'latency_degradation',
      observed: vals.slice(0, 3).join(', '),
      limit: 'false / 0',
      explanation: `${latDegRows.length} row(s) triggered latency_degradation.${uniqueSensors(latDegRows)}`,
    });
  }

  if (latTrendRows.length > 0) {
    const vals = Array.from(
      new Set(latTrendRows.map((r) => String(r.record.latency_trend)))
    );
    addAlert({
      id: 'alert-lat-trend',
      timestamp: latTrendRows[0].record.timestamp,
      severity: 'warning',
      title: 'Rising / Degrading Latency Trend',
      service: 'api-gateway',
      channel: 'latency_trend',
      observed: vals.slice(0, 3).join(', '),
      limit: 'stable / flat',
      explanation: `${latTrendRows.length} row(s) show worsening latency_trend.${uniqueSensors(latTrendRows)}`,
    });
  }

  if (rootCauseLabelRows.length > 0) {
    const counts = new Map<string, number>();
    for (const r of rootCauseLabelRows) {
      const lbl = String(r.record.root_cause_label);
      counts.set(lbl, (counts.get(lbl) ?? 0) + 1);
    }
    const summary = Array.from(counts.entries())
      .slice(0, 3)
      .map(([lbl, cnt]) => `${lbl} (${cnt})`)
      .join(', ');
    addAlert({
      id: 'alert-root-cause-label',
      timestamp: rootCauseLabelRows[0].record.timestamp,
      severity: 'critical',
      title: 'Explicit Root Cause Label Flagged',
      service: 'telemetry-agent',
      channel: 'root_cause_label',
      observed: summary,
      limit: 'nominal / none',
      explanation: `${rootCauseLabelRows.length} row(s) carry non-nominal root_cause_label values.${uniqueSensors(rootCauseLabelRows)}`,
    });
  }

  if (missingSensorRows.length > 0) {
    addAlert({
      id: 'alert-missing-sensor-id',
      timestamp: missingSensorRows[0].record.timestamp,
      severity: 'warning',
      title: 'Missing Sensor ID Values',
      service: 'telemetry-agent',
      channel: 'sensor_id',
      observed: `${missingSensorRows.length} blank row(s)`,
      limit: 'Non-empty sensor_id',
      explanation: 'One or more uploaded rows are missing sensor_id, reducing per-probe traceability.',
    });
  }

  if (peakCpu > th.cpu_max) {
    const row = scored.find((s) => s.record.cpu_usage === peakCpu);
    addAlert({
      id: 'alert-cpu-high',
      timestamp: row?.record.timestamp ?? latest?.timestamp ?? new Date().toISOString(),
      severity: peakCpu > 90 ? 'critical' : 'warning',
      title: 'CPU Utilization Spike',
      service: 'worker-pool',
      channel: 'cpu_usage',
      observed: `${peakCpu.toFixed(1)}%`,
      limit: `≤ ${th.cpu_max}%`,
      explanation: 'Compute workers exceeded the configured CPU saturation cutoff, triggering scheduling latency.',
    });
  }

  if (peakMem > th.memory_max) {
    const row = scored.find((s) => s.record.memory_usage === peakMem);
    addAlert({
      id: 'alert-mem-high',
      timestamp: row?.record.timestamp ?? latest?.timestamp ?? new Date().toISOString(),
      severity: peakMem > 92 ? 'critical' : 'warning',
      title: 'Memory Saturation Detected',
      service: 'postgres-primary',
      channel: 'memory_usage',
      observed: `${peakMem.toFixed(1)}%`,
      limit: `≤ ${th.memory_max}%`,
      explanation: 'Sustained RAM pressure risks OOM eviction and slows database buffer pool operations.',
    });
  }

  if (peakLat > th.latency_max_ms) {
    const row = scored.find((s) => s.record.latency_ms === peakLat);
    addAlert({
      id: 'alert-lat-high',
      timestamp: row?.record.timestamp ?? latest?.timestamp ?? new Date().toISOString(),
      severity: peakLat > 240 ? 'critical' : 'warning',
      title: 'API Latency Degradation',
      service: 'api-gateway',
      channel: 'latency_ms',
      observed: `${peakLat.toFixed(0)} ms`,
      limit: `≤ ${th.latency_max_ms} ms`,
      explanation: 'Request p95 latency breached SLA ceiling due to downstream queue buildup or saturation.',
    });
  }

  if (peakLoss > th.packet_loss_max) {
    const row = scored.find((s) => s.record.packet_loss === peakLoss);
    addAlert({
      id: 'alert-loss-high',
      timestamp: row?.record.timestamp ?? latest?.timestamp ?? new Date().toISOString(),
      severity: peakLoss > 10 ? 'critical' : 'warning',
      title: 'Network Packet Loss Spike',
      service: 'ingress-edge',
      channel: 'packet_loss',
      observed: `${peakLoss.toFixed(2)}%`,
      limit: `≤ ${th.packet_loss_max}%`,
      explanation: 'Dropped packets on the edge link cause TCP retries and intermittent service timeouts.',
    });
  }

  if (peakTemp > th.temperature_max_c) {
    const row = scored.find((s) => s.record.temperature_c === peakTemp);
    addAlert({
      id: 'alert-temp-high',
      timestamp: row?.record.timestamp ?? latest?.timestamp ?? new Date().toISOString(),
      severity: peakTemp > 82 ? 'critical' : 'warning',
      title: 'Thermal Overheating Warning',
      service: 'worker-pool',
      channel: 'temperature_c',
      observed: `${peakTemp.toFixed(1)} °C`,
      limit: `≤ ${th.temperature_max_c} °C`,
      explanation: `Elevated chassis temperature may trigger CPU thermal throttling and reduced throughput.${row?.record.sensor_id ? ` Sensor: ${row.record.sensor_id}.` : ''}`,
    });
  }

  if (lowTempRows.length > 0) {
    const minTemp = Math.min(...lowTempRows.map((r) => r.record.temperature_c));
    addAlert({
      id: 'alert-temp-low',
      timestamp: lowTempRows[0].record.timestamp,
      severity: 'warning',
      title: 'Abnormal Low Temperature / Probe Fault',
      service: 'telemetry-agent',
      channel: 'temperature_c',
      observed: `${minTemp.toFixed(1)} °C`,
      limit: '≥ -5 °C',
      explanation: `${lowTempRows.length} row(s) reported temperature_c below -5°C, indicating possible disconnected or miscalibrated probe.${uniqueSensors(lowTempRows)}`,
    });
  }

  if (scored.length > 0 && minRps < th.throughput_min_rps) {
    const row = scored.find((s) => s.record.throughput_rps === minRps);
    addAlert({
      id: 'alert-rps-low',
      timestamp: row?.record.timestamp ?? latest?.timestamp ?? new Date().toISOString(),
      severity: minRps < 140 ? 'critical' : 'warning',
      title: 'Throughput Collapse / Drop',
      service: 'api-gateway',
      channel: 'throughput_rps',
      observed: `${minRps.toFixed(0)} rps`,
      limit: `≥ ${th.throughput_min_rps} rps`,
      explanation: 'Ingress requests per second dropped sharply below baseline capacity expectations.',
    });
  }

  if (active_alerts.length === 0 && segments.length > 0) {
    const seg = segments[0];
    addAlert({
      id: 'alert-if-pattern',
      timestamp: seg.start_timestamp,
      severity: 'warning',
      title: 'Multivariate Pattern Anomaly',
      service: 'api-gateway',
      channel: seg.affected_channels[0] || 'isolation_forest',
      observed: `IF ${seg.peak_if_score.toFixed(2)}`,
      limit: `≤ ${config.isolation_forest.score_threshold.toFixed(2)}`,
      explanation: 'Isolation Forest flagged an unusual combination of telemetry metrics even before hard limits tripped.',
    });
  }

  // Deterministic correlated logs & events derived directly from recent telemetry ticks
  const correlated_logs: CorrelatedLogEntry[] = [];
  const logSlice = scored.slice(-24).reverse();
  for (const s of logSlice) {
    const r = s.record;
    const sensorMeta = [
      r.sensor_id ? `SENSOR=${r.sensor_id}` : null,
      r.sensor_status ? `STATUS=${r.sensor_status}` : null,
      r.frozen_sensor_detected ? 'FROZEN=true' : null,
      (r.stuck_duration_seconds ?? 0) > 0 ? `STUCK=${r.stuck_duration_seconds}s` : null,
      r.latency_degradation !== undefined && r.latency_degradation !== null
        ? `LAT_DEG=${r.latency_degradation}`
        : null,
      r.latency_trend !== undefined && r.latency_trend !== null
        ? `LAT_TREND=${r.latency_trend}`
        : null,
      r.root_cause_label ? `RC=${r.root_cause_label}` : null,
    ]
      .filter(Boolean)
      .join(' ');
    const metaSuffix = sensorMeta ? ` ${sensorMeta}` : '';
    if (s.combined_anomaly) {
      const topRule = s.threshold_rules_triggered[0];
      const service =
        topRule?.includes('packet_loss')
          ? 'ingress-edge'
          : topRule?.includes('memory')
            ? 'postgres-primary'
            : topRule?.includes('latency') || topRule?.includes('throughput')
              ? 'api-gateway'
              : topRule?.includes('stuck') ||
                  topRule?.includes('sensor_status') ||
                  topRule?.includes('root_cause_label')
                ? 'telemetry-agent'
                : 'worker-pool';
      correlated_logs.push({
        id: `log-err-${s.index}`,
        timestamp: r.timestamp,
        tick_index: s.index,
        level: s.combined_score >= 0.72 || s.threshold_rules_triggered.length >= 2 ? 'ERROR' : 'WARN',
        service,
        channel: topRule || 'isolation_forest',
        message: topRule
          ? `[${r.node_id}] Rule triggered (${topRule}) · CPU=${r.cpu_usage.toFixed(1)}% RAM=${r.memory_usage.toFixed(1)}% LAT=${r.latency_ms.toFixed(0)}ms TEMP=${r.temperature_c.toFixed(1)}°C LOSS=${r.packet_loss.toFixed(2)}% IF=${s.if_score.toFixed(2)}${metaSuffix}`
          : `[${r.node_id}] Multivariate drift flagged (IF=${s.if_score.toFixed(2)}) · CPU=${r.cpu_usage.toFixed(1)}% LAT=${r.latency_ms.toFixed(0)}ms TEMP=${r.temperature_c.toFixed(1)}°C RPS=${r.throughput_rps.toFixed(0)}${metaSuffix}`,
      });
    } else if (correlated_logs.length < 18) {
      correlated_logs.push({
        id: `log-inf-${s.index}`,
        timestamp: r.timestamp,
        tick_index: s.index,
        level: 'INFO',
        service: 'telemetry-agent',
        channel: 'health_check',
        message: `[${r.node_id}] Sample OK · CPU=${r.cpu_usage.toFixed(1)}% RAM=${r.memory_usage.toFixed(1)}% LAT=${r.latency_ms.toFixed(0)}ms TEMP=${r.temperature_c.toFixed(1)}°C RPS=${r.throughput_rps.toFixed(0)}${metaSuffix}`,
      });
    }
    if (correlated_logs.length >= 22) break;
  }

  // Strictly READ-ONLY Immediate & Preventive Recommendations
  const recommendations: RecommendationItem[] = [];
  if (rootCause === 'sudden_spike' || peakCpu > th.cpu_max) {
    recommendations.push({
      id: 'rec-cpu-1',
      category: 'immediate',
      priority: 'P1',
      title: 'Inspect top CPU-consuming processes (Read-Only)',
      service: 'worker-pool',
      rationale: 'Verify runaway threads or unthrottled batch jobs without altering running services.',
      read_only_command: 'top -b -n 1 -o %CPU | head -n 15',
    });
    recommendations.push({
      id: 'rec-cpu-prev',
      category: 'preventive',
      priority: 'P2',
      title: 'Configure HPA / horizontal autoscaling at 70% CPU',
      service: 'worker-pool',
      rationale: 'Absorb sudden traffic bursts before nodes reach saturation.',
      read_only_command: 'kubectl get hpa -A -o wide',
    });
  }
  if (rootCause === 'memory_exhaustion' || rootCause === 'gradual_drift' || peakMem > th.memory_max) {
    recommendations.push({
      id: 'rec-mem-1',
      category: 'immediate',
      priority: 'P1',
      title: 'Audit active database connections & RAM allocations',
      service: 'postgres-primary',
      rationale: 'Identify idle-in-transaction sessions and unbounded memory caches.',
      read_only_command: 'SELECT state, count(*) FROM pg_stat_activity GROUP BY state;',
    });
    recommendations.push({
      id: 'rec-mem-prev',
      category: 'preventive',
      priority: 'P2',
      title: 'Enforce bounded cache TTLs & weekly leak regression checks',
      service: 'postgres-primary',
      rationale: 'Prevent gradual heap/buffer growth from triggering OOM restarts.',
      read_only_command: 'free -h && ps aux --sort=-%mem | head -n 10',
    });
  }
  if (rootCause === 'sustained_latency_degradation' || peakLat > th.latency_max_ms) {
    recommendations.push({
      id: 'rec-lat-1',
      category: 'immediate',
      priority: 'P1',
      title: 'Inspect slow upstream routes and DB query waits',
      service: 'api-gateway',
      rationale: 'Pinpoint which downstream RPC or SQL statement drives p95 latency spikes.',
      read_only_command: 'SELECT pid, query_start, state, left(query, 80) FROM pg_stat_activity WHERE state <> \'idle\';',
    });
    recommendations.push({
      id: 'rec-lat-prev',
      category: 'preventive',
      priority: 'P2',
      title: 'Add read-only circuit breakers and slow-query indexing alerts',
      service: 'api-gateway',
      rationale: 'Isolate slow dependencies early so request queues do not cascade.',
      read_only_command: 'curl -s -o /dev/null -w "%{time_total}s\\n" http://localhost:3000/api/health',
    });
  }
  if (rootCause === 'intermittent_dropouts' || rootCause === 'packet_loss_spike' || peakLoss > th.packet_loss_max) {
    recommendations.push({
      id: 'rec-net-1',
      category: 'immediate',
      priority: 'P1',
      title: 'Review NIC RX/TX drop counters and edge link errors',
      service: 'ingress-edge',
      rationale: 'Confirm whether packet drops originate at host NIC buffers or upstream switch.',
      read_only_command: 'ip -s link show | head -n 20',
    });
    recommendations.push({
      id: 'rec-net-prev',
      category: 'preventive',
      priority: 'P3',
      title: 'Deploy multi-path health probing across ingress regions',
      service: 'ingress-edge',
      rationale: 'Detect flaky network hops automatically before users hit timeouts.',
      read_only_command: 'ss -s',
    });
  }
  if (rootCause === 'thermal_overheat' || peakTemp > th.temperature_max_c) {
    recommendations.push({
      id: 'rec-temp-1',
      category: 'immediate',
      priority: 'P1',
      title: 'Check hardware thermal sensors and fan RPM telemetry',
      service: 'worker-pool',
      rationale: 'Verify chassis airflow and thermal headroom before throttling escalates.',
      read_only_command: 'sensors || cat /sys/class/thermal/thermal_zone*/temp',
    });
  }
  if (rootCause === 'sensor_stuck' || sensorStuck) {
    recommendations.push({
      id: 'rec-sensor-1',
      category: 'immediate',
      priority: 'P1',
      title: 'Verify telemetry collector heartbeat and log freshness',
      service: 'telemetry-agent',
      rationale: 'Confirm collector is publishing fresh samples rather than cached snapshots.',
      read_only_command: 'curl -s http://localhost:3000/api/health',
    });
  }

  // Always include baseline preventive best practices (strictly read-only)
  recommendations.push({
    id: 'rec-baseline-1',
    category: 'preventive',
    priority: 'P3',
    title: 'Maintain read-only anomaly alerting & periodic baseline validation',
    service: 'telemetry-agent',
    rationale: 'Re-run scenario benchmarks after major releases to keep detection F1 calibrated.',
    read_only_command: 'curl -s http://localhost:3000/api/scenarios',
  });
  if (recommendations.filter((r) => r.category === 'immediate').length === 0) {
    recommendations.push({
      id: 'rec-nominal-1',
      category: 'immediate',
      priority: 'P3',
      title: 'No urgent fault detected — continue passive monitoring',
      service: 'api-gateway',
      rationale: 'All active channels remain inside configured Isolation Forest and threshold bounds.',
      read_only_command: 'curl -s http://localhost:3000/api/telemetry/live | head -c 240',
    });
  }

  return {
    affected_services,
    correlated_logs,
    active_alerts,
    recommendations,
    infra_metrics,
  };
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i] / n;
    my += ys[i] / n;
  }
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  return denom < 1e-9 ? 0 : Math.max(-1, Math.min(1, num / denom));
}

function buildIntelligenceAnalysis(
  scored: ScoredRecord[],
  segments: AnomalousSegment[],
  rootCause: string,
  agreementRate: number,
  config: DetectorConfig
): IntelligenceAnalysis {
  const tail = scored.slice(-18);
  const channelLabels: Record<FeatureKey, string> = {
    cpu_usage: 'CPU Utilization',
    memory_usage: 'Memory Usage',
    latency_ms: 'P95 Latency',
    temperature_c: 'Node Temperature',
    packet_loss: 'Packet Loss',
    throughput_rps: 'Throughput RPS',
  };
  const thresholds: Record<FeatureKey, { limit: number; invert?: boolean }> = {
    cpu_usage: { limit: config.thresholds.cpu_max },
    memory_usage: { limit: config.thresholds.memory_max },
    latency_ms: { limit: config.thresholds.latency_max_ms },
    temperature_c: { limit: config.thresholds.temperature_max_c },
    packet_loss: { limit: config.thresholds.packet_loss_max },
    throughput_rps: { limit: config.thresholds.throughput_min_rps, invert: true },
  };

  // 1. Predictive Anomaly Detection (trend velocity + 6-tick horizon + ETA to breach)
  const channels: PredictiveChannelForecast[] = FEATURE_KEYS.map((ch) => {
    const vals = tail.map((s) => s.record[ch]);
    const current = vals[vals.length - 1] ?? 0;
    const slope = linearSlope(vals);
    const projected = Math.max(0, current + slope * 6);
    const { limit, invert } = thresholds[ch];

    let ticksToBreach: number | null = null;
    let risk = 0;

    if (invert) {
      if (current <= limit) {
        ticksToBreach = 0;
        risk = 0.95;
      } else if (slope < -0.05) {
        const eta = (current - limit) / Math.abs(slope);
        ticksToBreach = eta <= 30 ? round(eta, 1) : null;
        risk = Math.min(0.95, Math.max(0.1, 1 - eta / 24));
      } else {
        risk = Math.max(0.05, Math.min(0.65, (limit / Math.max(1, current)) * 0.55));
      }
    } else {
      if (current >= limit) {
        ticksToBreach = 0;
        risk = 0.95;
      } else if (slope > 0.03) {
        const eta = (limit - current) / slope;
        ticksToBreach = eta <= 30 ? round(eta, 1) : null;
        risk = Math.min(0.95, Math.max(0.1, 1 - eta / 24));
      } else {
        risk = Math.max(0.05, Math.min(0.68, (current / Math.max(1, limit)) * 0.55));
      }
    }

    const status: 'stable' | 'elevated' | 'imminent' =
      risk >= 0.72 || (ticksToBreach !== null && ticksToBreach <= 6)
        ? 'imminent'
        : risk >= 0.42
          ? 'elevated'
          : 'stable';

    return {
      channel: ch,
      label: channelLabels[ch],
      current_value: round(current, 2),
      projected_value_6t: round(projected, 2),
      slope_per_tick: round(slope, 3),
      threshold: limit,
      ticks_to_breach: ticksToBreach,
      risk_score: round(risk, 3),
      status,
    };
  });

  const scoreSlope = linearSlope(tail.map((s) => s.combined_score));
  const maxChanRisk = Math.max(...channels.map((c) => c.risk_score), 0);
  const latestScore = tail[tail.length - 1]?.combined_score ?? 0;
  const overallRisk = round(
    Math.min(0.99, Math.max(0.04, maxChanRisk * 0.55 + latestScore * 0.35 + Math.max(0, scoreSlope) * 1.4)),
    3
  );
  const nextProb = round(
    Math.min(0.98, Math.max(0.03, overallRisk * 0.85 + (tail.slice(-3).some((s) => s.combined_anomaly) ? 0.14 : 0))),
    3
  );
  const riskLevel: 'low' | 'moderate' | 'high' =
    overallRisk >= 0.68 ? 'high' : overallRisk >= 0.38 ? 'moderate' : 'low';
  const topRiskChan = [...channels].sort((a, b) => b.risk_score - a.risk_score)[0];

  const predictive_detection: PredictiveAnomalySummary = {
    horizon_ticks: 6,
    overall_risk: overallRisk,
    risk_level: riskLevel,
    next_anomaly_probability: nextProb,
    score_slope: round(scoreSlope, 4),
    summary:
      riskLevel === 'high'
        ? `Imminent fault risk (${Math.round(nextProb * 100)}%) led by ${topRiskChan?.label} trending toward ${topRiskChan?.projected_value_6t}.`
        : riskLevel === 'moderate'
          ? `Elevated trajectory on ${topRiskChan?.label}; projected ${topRiskChan?.projected_value_6t} within 6 ticks.`
          : `All 6 channels remain within stable forecast margins over the next 6 ticks.`,
    channels,
  };

  // 2. Evidence Correlation Engine (cross-channel Pearson correlations & co-occurrence)
  const seriesByKey: Record<FeatureKey, number[]> = {
    cpu_usage: scored.map((s) => s.record.cpu_usage),
    memory_usage: scored.map((s) => s.record.memory_usage),
    latency_ms: scored.map((s) => s.record.latency_ms),
    temperature_c: scored.map((s) => s.record.temperature_c),
    packet_loss: scored.map((s) => s.record.packet_loss),
    throughput_rps: scored.map((s) => s.record.throughput_rps),
  };

  const pairDefs: Array<[FeatureKey, FeatureKey, string]> = [
    ['cpu_usage', 'temperature_c', 'Compute saturation drives thermal rise'],
    ['cpu_usage', 'latency_ms', 'Scheduler contention elevates tail response latency'],
    ['memory_usage', 'latency_ms', 'Heap/GC pressure degrades request service time'],
    ['packet_loss', 'throughput_rps', 'Link drops collapse effective cluster throughput'],
    ['latency_ms', 'throughput_rps', 'Queueing delay throttles request completion rate'],
    ['cpu_usage', 'memory_usage', 'Co-scheduled workload growth across CPU & RAM'],
    ['packet_loss', 'latency_ms', 'Retransmissions inflate P95 network round-trip latency'],
  ];

  const anomRows = scored.filter((s) => s.combined_anomaly);
  const topPairs: EvidenceCorrelationPair[] = pairDefs
    .map(([a, b, interp]) => {
      const corr = pearsonCorrelation(seriesByKey[a], seriesByKey[b]);
      const coAnom =
        anomRows.length === 0
          ? 0
          : anomRows.filter(
              (s) =>
                (s.feature_contributions[a] ?? 0) >= 0.14 &&
                (s.feature_contributions[b] ?? 0) >= 0.14
            ).length / anomRows.length;
      const absC = Math.abs(corr);
      const strength: 'strong' | 'moderate' | 'weak' =
        absC >= 0.65 ? 'strong' : absC >= 0.35 ? 'moderate' : 'weak';
      return {
        channel_a: a,
        channel_b: b,
        correlation: round(corr, 3),
        co_anomaly_rate: round(coAnom, 3),
        strength,
        interpretation: interp,
      };
    })
    .sort((x, y) => Math.abs(y.correlation) - Math.abs(x.correlation));

  const corroboratedSignals = scored.filter((s) => s.if_anomaly && s.threshold_anomaly).length;
  const strongCount = topPairs.filter((p) => p.strength === 'strong').length;

  const evidence_correlation: EvidenceCorrelationSummary = {
    avg_detector_agreement: round(agreementRate, 4),
    corroborated_signals: corroboratedSignals,
    top_pairs: topPairs,
    summary:
      strongCount > 0
        ? `Detected ${strongCount} strong cross-channel correlation(s) with ${corroboratedSignals} dual-detector corroborated sample(s).`
        : `Detector agreement at ${(agreementRate * 100).toFixed(1)}% across independent Isolation Forest and Threshold evidence.`,
  };

  // 3. Root Cause Dependency Graph
  const avgChanContrib = (ch: FeatureKey): number => {
    const items = anomRows.length > 0 ? anomRows : scored;
    if (items.length === 0) return 0;
    return items.reduce((acc, s) => acc + (s.feature_contributions[ch] ?? 0), 0) / items.length;
  };
  const healthOf = (score: number): 'normal' | 'degraded' | 'failing' =>
    score >= 0.24 ? 'failing' : score >= 0.15 ? 'degraded' : 'normal';

  const cpuScore = round(avgChanContrib('cpu_usage'), 3);
  const memScore = round(avgChanContrib('memory_usage'), 3);
  const tempScore = round(avgChanContrib('temperature_c'), 3);
  const lossScore = round(avgChanContrib('packet_loss'), 3);
  const latScore = round(avgChanContrib('latency_ms'), 3);
  const rpsScore = round(avgChanContrib('throughput_rps'), 3);
  const rootScore = round(
    anomRows.length > 0 ? Math.max(...anomRows.map((s) => s.combined_score), 0) : latestScore,
    3
  );

  const nodes: DependencyNode[] = [
    { id: 'cpu_usage', label: 'CPU Compute', role: 'resource', score: cpuScore, health: healthOf(cpuScore), x: 110, y: 70 },
    { id: 'memory_usage', label: 'Memory Pool', role: 'resource', score: memScore, health: healthOf(memScore), x: 110, y: 170 },
    { id: 'packet_loss', label: 'Network NIC', role: 'network', score: lossScore, health: healthOf(lossScore), x: 110, y: 270 },
    { id: 'temperature_c', label: 'Thermal Bus', role: 'thermal', score: tempScore, health: healthOf(tempScore), x: 330, y: 70 },
    { id: 'latency_ms', label: 'P95 Latency', role: 'service', score: latScore, health: healthOf(latScore), x: 330, y: 210 },
    { id: 'throughput_rps', label: 'Throughput', role: 'service', score: rpsScore, health: healthOf(rpsScore), x: 540, y: 170 },
    {
      id: 'root_cause',
      label: rootCause.replace(/_/g, ' '),
      role: 'diagnosis',
      score: rootScore,
      health: anomRows.length > 0 ? 'failing' : 'normal',
      x: 720,
      y: 140,
    },
  ];

  const corrLookup = (a: FeatureKey, b: FeatureKey) =>
    pearsonCorrelation(seriesByKey[a], seriesByKey[b]);

  const edges: DependencyEdge[] = [
    {
      source: 'cpu_usage',
      target: 'temperature_c',
      weight: round(Math.max(0.2, Math.abs(corrLookup('cpu_usage', 'temperature_c'))), 2),
      correlation: round(corrLookup('cpu_usage', 'temperature_c'), 3),
      lag_ticks: 1,
      active: cpuScore >= 0.16 || tempScore >= 0.16,
      mechanism: 'Thermal dissipation lag',
    },
    {
      source: 'cpu_usage',
      target: 'latency_ms',
      weight: round(Math.max(0.2, Math.abs(corrLookup('cpu_usage', 'latency_ms'))), 2),
      correlation: round(corrLookup('cpu_usage', 'latency_ms'), 3),
      lag_ticks: 0,
      active: cpuScore >= 0.16 && latScore >= 0.16,
      mechanism: 'Run-queue contention',
    },
    {
      source: 'memory_usage',
      target: 'latency_ms',
      weight: round(Math.max(0.2, Math.abs(corrLookup('memory_usage', 'latency_ms'))), 2),
      correlation: round(corrLookup('memory_usage', 'latency_ms'), 3),
      lag_ticks: 1,
      active: memScore >= 0.16 && latScore >= 0.16,
      mechanism: 'GC & swap pressure',
    },
    {
      source: 'packet_loss',
      target: 'latency_ms',
      weight: round(Math.max(0.2, Math.abs(corrLookup('packet_loss', 'latency_ms'))), 2),
      correlation: round(corrLookup('packet_loss', 'latency_ms'), 3),
      lag_ticks: 0,
      active: lossScore >= 0.16,
      mechanism: 'TCP retransmit stalls',
    },
    {
      source: 'latency_ms',
      target: 'throughput_rps',
      weight: round(Math.max(0.2, Math.abs(corrLookup('latency_ms', 'throughput_rps'))), 2),
      correlation: round(corrLookup('latency_ms', 'throughput_rps'), 3),
      lag_ticks: 0,
      active: latScore >= 0.16 || rpsScore >= 0.16,
      mechanism: 'Concurrency saturation',
    },
    {
      source: 'temperature_c',
      target: 'root_cause',
      weight: round(Math.max(0.25, tempScore * 2.2), 2),
      correlation: round(tempScore, 3),
      lag_ticks: 0,
      active: tempScore >= 0.18 && anomRows.length > 0,
      mechanism: 'Thermal contribution',
    },
    {
      source: 'throughput_rps',
      target: 'root_cause',
      weight: round(Math.max(0.25, (rpsScore + latScore) * 1.4), 2),
      correlation: round(latScore, 3),
      lag_ticks: 0,
      active: anomRows.length > 0,
      mechanism: 'SLA impact sink',
    },
  ];

  const primaryChannel =
    [...nodes]
      .filter((n) => n.id !== 'root_cause')
      .sort((a, b) => b.score - a.score)[0]?.id || 'cpu_usage';
  const criticalPath =
    anomRows.length === 0
      ? ['cpu_usage', 'latency_ms', 'throughput_rps', 'root_cause']
      : primaryChannel === 'packet_loss'
        ? ['packet_loss', 'latency_ms', 'throughput_rps', 'root_cause']
        : primaryChannel === 'memory_usage'
          ? ['memory_usage', 'latency_ms', 'throughput_rps', 'root_cause']
          : primaryChannel === 'temperature_c'
            ? ['cpu_usage', 'temperature_c', 'root_cause']
            : [primaryChannel, 'latency_ms', 'throughput_rps', 'root_cause'];

  const dependency_graph: DependencyGraph = {
    root_node_id: 'root_cause',
    nodes,
    edges,
    critical_path: criticalPath,
  };

  // 4. Incident Timeline
  const timeline: IncidentTimelineEvent[] = [];
  if (scored.length > 0) {
    timeline.push({
      id: 'ev-baseline',
      tick_index: 0,
      timestamp: scored[0].record.timestamp,
      phase: 'baseline',
      severity: 'info',
      title: 'Telemetry Baseline Synchronized',
      detail: `Window initialized on ${scored[0].record.node_id} with ${scored.length} samples.`,
      channels: ['cpu_usage', 'memory_usage', 'latency_ms'],
    });
  }

  const firstAnomIdx = scored.findIndex((s) => s.combined_anomaly);
  if (firstAnomIdx > 1) {
    const precursor = scored
      .slice(Math.max(0, firstAnomIdx - 6), firstAnomIdx)
      .find((s) => s.if_score >= 0.48);
    if (precursor) {
      timeline.push({
        id: 'ev-precursor',
        tick_index: precursor.index,
        timestamp: precursor.record.timestamp,
        phase: 'precursor',
        severity: 'warning',
        title: 'Pre-Incident Anomaly Drift Signal',
        detail: `Isolation Forest elevated to ${precursor.if_score.toFixed(3)} ahead of threshold breach.`,
        channels: [topRiskChan?.channel || 'cpu_usage'],
      });
    }
  }

  segments.slice(0, 6).forEach((seg, idx) => {
    timeline.push({
      id: `ev-onset-${idx}`,
      tick_index: seg.start_index,
      timestamp: seg.start_timestamp,
      phase: 'onset',
      severity: seg.peak_combined_score >= 0.72 ? 'critical' : 'warning',
      title: `Segment #${idx + 1} Onset (${seg.affected_channels.slice(0, 2).join(', ')})`,
      detail: `Triggered rules: ${seg.triggered_rules.join(', ') || 'Isolation Forest boundary'}.`,
      channels: seg.affected_channels,
    });

    const segSlice = scored.slice(seg.start_index, seg.end_index + 1);
    const peakRec = segSlice.reduce(
      (best, cur) => (cur.combined_score > best.combined_score ? cur : best),
      segSlice[0]
    );
    if (peakRec) {
      timeline.push({
        id: `ev-peak-${idx}`,
        tick_index: peakRec.index,
        timestamp: peakRec.record.timestamp,
        phase: 'peak',
        severity: 'critical',
        title: `Segment #${idx + 1} Peak Severity (${peakRec.combined_score.toFixed(3)})`,
        detail: `CPU ${peakRec.record.cpu_usage.toFixed(1)}%, Latency ${peakRec.record.latency_ms.toFixed(0)}ms, Loss ${peakRec.record.packet_loss.toFixed(2)}%.`,
        channels: seg.affected_channels,
      });
    }

    if (seg.end_index < scored.length - 1 && !scored[seg.end_index + 1].combined_anomaly) {
      timeline.push({
        id: `ev-recovery-${idx}`,
        tick_index: seg.end_index + 1,
        timestamp: scored[seg.end_index + 1].record.timestamp,
        phase: 'recovery',
        severity: 'info',
        title: `Segment #${idx + 1} Recovered to Baseline`,
        detail: `Telemetry returned inside nominal operating manifold after ${seg.length} tick(s).`,
        channels: seg.affected_channels,
      });
    }
  });

  if (scored.length > 0) {
    const last = scored[scored.length - 1];
    timeline.push({
      id: 'ev-diagnosis',
      tick_index: last.index,
      timestamp: last.record.timestamp,
      phase: 'diagnosis',
      severity: anomRows.length > 0 ? 'warning' : 'info',
      title: `Agentic Diagnosis Finalized: ${rootCause.replace(/_/g, ' ')}`,
      detail: `5-stage Observe→Report pipeline completed (${(agreementRate * 100).toFixed(1)}% detector agreement).`,
      channels: segments[0]?.affected_channels || ['cpu_usage'],
    });
  }

  // 5. Multi-Hypothesis Analysis
  const allRules = anomRows.flatMap((s) => s.threshold_rules_triggered);
  const hasStuck = allRules.some((r) => r.startsWith('sensor_stuck:'));
  const maxCpu = anomRows.length ? Math.max(...anomRows.map((s) => s.record.cpu_usage)) : 0;
  const maxLoss = anomRows.length ? Math.max(...anomRows.map((s) => s.record.packet_loss)) : 0;
  const meanLat = anomRows.length
    ? anomRows.reduce((a, s) => a + s.record.latency_ms, 0) / anomRows.length
    : 0;
  const tempSlope = linearSlope(anomRows.map((s) => s.record.temperature_c));
  const memSlope = linearSlope(anomRows.map((s) => s.record.memory_usage));

  const candidateSpecs: Array<{
    id: string;
    label: string;
    rawScore: number;
    supporting: string[];
    contradicting: string[];
  }> = [
    {
      id: 'sudden_spike',
      label: 'Sudden Resource & Latency Spike',
      rawScore:
        rootCause === 'sudden_spike'
          ? 0.92
          : maxCpu > config.thresholds.cpu_max && segments.length <= 2
            ? 0.44
            : 0.12,
      supporting:
        maxCpu > config.thresholds.cpu_max
          ? [`Peak CPU reached ${maxCpu.toFixed(1)}%`, `${segments.length} short burst segment(s)`]
          : ['Transient CPU variance checked'],
      contradicting:
        anomRows.length > 10
          ? [`Sustained across ${anomRows.length} ticks (>10 spike window)`]
          : ['No conflicting sustained plateau'],
    },
    {
      id: 'gradual_drift',
      label: 'Gradual Thermal & Memory Drift',
      rawScore:
        rootCause === 'gradual_drift'
          ? 0.89
          : tempSlope > 0.15 || memSlope > 0.15
            ? 0.48
            : 0.11,
      supporting: [
        `Temperature drift slope ${tempSlope.toFixed(3)}°C/tick`,
        `Memory slope ${memSlope.toFixed(3)}%/tick`,
      ],
      contradicting:
        tempSlope <= 0.1 && memSlope <= 0.1
          ? ['Slopes near zero; non-monotonic profile']
          : ['Positive monotonic creep observed'],
    },
    {
      id: 'sensor_stuck',
      label: 'Sensor Stuck / Frozen Telemetry',
      rawScore: rootCause === 'sensor_stuck' ? 0.94 : hasStuck ? 0.7 : 0.08,
      supporting: hasStuck
        ? ['Zero-variance constant window rule triggered']
        : ['Channel variance inspected across rolling window'],
      contradicting: !hasStuck
        ? ['Active signal variance remains above epsilon threshold']
        : ['None'],
    },
    {
      id: 'sustained_latency_degradation',
      label: 'Sustained Latency Degradation',
      rawScore:
        rootCause === 'sustained_latency_degradation'
          ? 0.9
          : meanLat > config.thresholds.latency_max_ms
            ? 0.46
            : 0.14,
      supporting: [
        `Mean anomalous P95 latency ${meanLat.toFixed(1)} ms`,
        `Throughput coupling corr=${corrLookup('latency_ms', 'throughput_rps').toFixed(2)}`,
      ],
      contradicting:
        meanLat <= config.thresholds.latency_max_ms
          ? ['Mean latency remains below SLA ceiling']
          : ['Elevated latency persists across window'],
    },
    {
      id: 'correlated_multi_channel_failure',
      label: 'Correlated Multi-Channel Failure',
      rawScore:
        rootCause === 'correlated_multi_channel_failure'
          ? 0.95
          : strongCount >= 3 && anomRows.length >= 6
            ? 0.52
            : 0.13,
      supporting: [
        `${strongCount} strong channel correlation pairs`,
        `Dual-detector agreement on ${corroboratedSignals} ticks`,
      ],
      contradicting:
        strongCount < 2
          ? ['Fault remains localized rather than node-wide cascade']
          : ['Simultaneous degradation across resource & network tiers'],
    },
    {
      id: 'intermittent_dropouts',
      label: 'Intermittent Network Dropouts',
      rawScore:
        rootCause === 'intermittent_dropouts'
          ? 0.91
          : segments.length >= 3 || maxLoss > config.thresholds.packet_loss_max
            ? 0.47
            : 0.1,
      supporting: [
        `Peak packet loss ${maxLoss.toFixed(2)}% across ${segments.length} burst(s)`,
        `Loss/throughput corr=${corrLookup('packet_loss', 'throughput_rps').toFixed(2)}`,
      ],
      contradicting:
        maxLoss <= config.thresholds.packet_loss_max
          ? ['Packet loss within healthy link tolerance']
          : ['Recurring multi-burst packet drops detected'],
    },
  ];

  const singleChannelFocus: Record<string, { label: string; score: number; evidence: string[] }> = {
    thermal_overheat: {
      label: 'Thermal Overheating Anomaly',
      score: 0.91,
      evidence: [
        `Peak temperature exceeded ${config.thresholds.temperature_max_c}°C threshold`,
        `Temperature dominates top anomaly feature attribution`,
      ],
    },
    memory_exhaustion: {
      label: 'Memory Exhaustion / Leak',
      score: 0.9,
      evidence: [
        `Peak memory exceeded ${config.thresholds.memory_max}% threshold`,
        `Memory dominates top anomaly feature attribution`,
      ],
    },
    packet_loss_spike: {
      label: 'Network Packet Loss Spike',
      score: 0.9,
      evidence: [
        `Peak packet loss ${maxLoss.toFixed(2)}% exceeded ${config.thresholds.packet_loss_max}% limit`,
        `Network packet loss dominates fault signature`,
      ],
    },
    throughput_collapse: {
      label: 'Throughput Collapse / Backpressure',
      score: 0.89,
      evidence: [
        `Request throughput dropped below ${config.thresholds.throughput_min_rps} rps minimum`,
        `Throughput dominates anomaly attribution`,
      ],
    },
  };

  if (singleChannelFocus[rootCause]) {
    const spec = singleChannelFocus[rootCause];
    candidateSpecs.push({
      id: rootCause,
      label: spec.label,
      rawScore: spec.score,
      supporting: spec.evidence,
      contradicting: ['Localized primarily to single telemetry subsystem'],
    });
  }

  const totalWeight = candidateSpecs.reduce((acc, c) => acc + c.rawScore, 0) || 1;
  const hypotheses: HypothesisCandidate[] = candidateSpecs
    .sort((a, b) => b.rawScore - a.rawScore)
    .map((c, idx) => ({
      id: c.id,
      label: c.label,
      probability: round(c.rawScore / totalWeight, 3),
      rank: idx + 1,
      status:
        anomRows.length === 0
          ? 'ruled_out'
          : idx === 0
            ? 'primary'
            : c.rawScore >= 0.35
              ? 'plausible'
              : 'ruled_out',
      supporting_evidence: c.supporting,
      contradicting_evidence: c.contradicting,
    }));

  return {
    predictive_detection,
    dependency_graph,
    evidence_correlation,
    incident_timeline: timeline,
    hypotheses,
  };
}

function recommendedActionsFor(rootCause: string): string[] {
  const map: Record<string, string[]> = {
    nominal: [
      'Keep live monitoring active — no fault or threshold breach is present.',
      'Upload a CSV/XLSX/JSON/ZIP dataset or run a Scenario Lab test anytime to verify alert detection.',
      'Review historical runs periodically to confirm baseline drift stays within bounds.',
    ],
    sudden_spike: [
      'Identify the top CPU or latency-consuming process and inspect recent burst traffic.',
      'Rate-limit or shed non-critical ingress requests to relieve immediate contention.',
      'Capture a short thread/CPU profile to isolate runaway loops or blocking tasks.',
      'Verify CPU and latency return below baseline and enable autoscaling if bursts repeat.',
    ],
    gradual_drift: [
      'Track which metric (memory or temperature) is rising steadily across the affected window.',
      'Inspect long-lived heap allocations, unbounded caches, or cooling airflow on the node.',
      'Schedule a graceful rolling restart before the resource hits its critical limit.',
      'Set bounded cache TTLs and monitor post-restart trend for flat baseline stability.',
    ],
    sensor_stuck: [
      'Confirm which telemetry channel is reporting repeated identical values.',
      'Check the telemetry collector heartbeat and restart the agent if the feed is stalled.',
      'Exclude the frozen channel from autoscaling or alert decisions until live updates resume.',
      'Verify fresh timestamped readings arrive with normal variance.',
    ],
    sustained_latency_degradation: [
      'Pinpoint the slowest upstream route, API endpoint, or database query driving latency.',
      'Check database connection pool utilization, lock waits, and slow query execution plans.',
      'Shift traffic to healthy cluster peers or enable circuit breaking on degraded dependencies.',
      'Confirm p95 latency stabilizes inside threshold limits and add slow-query indexing.',
    ],
    correlated_multi_channel_failure: [
      'Fail over traffic immediately away from the impacted node to healthy replicas.',
      'Isolate/quarantine the failing workload so cascading errors do not spread.',
      'Correlate kernel logs, power/thermal events, and network interface drops at the incident timestamp.',
      'Restore service only after all affected channels return to normal baseline together.',
    ],
    intermittent_dropouts: [
      'Inspect host NIC RX/TX drop counters, switch port CRC errors, and recent link flaps.',
      'Verify MTU settings and check upstream network path for congestion or faulty hops.',
      'Enable packet retransmission monitoring and route critical traffic over a redundant link.',
      'Confirm packet loss drops back near 0% over several consecutive monitoring cycles.',
    ],
    thermal_overheat: [
      'Check chassis fan RPM telemetry, intake airflow, and ambient rack temperature.',
      'Throttle or migrate non-critical compute workloads off the overheating node.',
      'Inspect heatsink contact, dust buildup, or hardware thermal sensor warnings.',
      'Confirm node temperature drops safely below threshold before restoring full load.',
    ],
    memory_exhaustion: [
      'Audit active processes and database sessions to locate the largest memory consumers.',
      'Capture a heap snapshot to uncover retained objects, leaks, or oversized caches.',
      'Recycle saturated workers gracefully and enforce bounded LRU eviction or memory limits.',
      'Verify memory utilization stabilizes with healthy headroom and zero OOM warnings.',
    ],
    packet_loss_spike: [
      'Check network interface error/drop counters and verify link bandwidth saturation.',
      'Check for MTU mismatches, firewall drops, or upstream ISP/switch congestion.',
      'Reroute latency-sensitive traffic across redundant availability zones or paths.',
      'Confirm packet loss remains below threshold and request timeouts subside.',
    ],
    throughput_collapse: [
      'Check worker thread-pool saturation, queue depth buildup, and database lock contention.',
      'Inspect downstream dependencies for timeouts or backpressure blocking request flow.',
      'Scale horizontal replicas and drain stalled queues without dropping active traffic.',
      'Verify requests-per-second recover to expected baseline alongside normal latency.',
    ],
  };
  return (
    map[rootCause] || [
      'Inspect the flagged anomalous samples and note the exact time range and metrics.',
      'Check affected service logs and resource saturation around the incident window.',
      'Isolate or throttle the impacted component until metrics stabilize.',
      'Verify live monitoring returns to healthy baseline before closing the incident.',
    ]
  );
}

function generateNominalRecordAtPhase(
  phaseIndex: number,
  rng: ReturnType<typeof createPrng>,
  timestamp: string,
  nodeId = 'cluster-node-01'
): TelemetryRecord {
  const wave = Math.sin(phaseIndex * 0.22);
  return {
    timestamp,
    node_id: nodeId,
    cpu_usage: round(Math.max(8, Math.min(72, 38 + 6.5 * wave + rng.gauss(0, 2.2))), 2),
    memory_usage: round(Math.max(15, Math.min(76, 49 + 3 * Math.cos(phaseIndex * 0.14) + rng.gauss(0, 1.4))), 2),
    latency_ms: round(Math.max(8, 34 + 5 * Math.abs(wave) + rng.gauss(0, 2.8)), 2),
    temperature_c: round(46 + 2.2 * wave + rng.gauss(0, 0.7), 2),
    packet_loss: round(Math.max(0, 0.22 + Math.abs(rng.gauss(0, 0.14))), 3),
    throughput_rps: round(Math.max(260, 480 + 30 * Math.cos(phaseIndex * 0.2) + rng.gauss(0, 14)), 2),
    ground_truth_anomaly: false,
    anomaly_type: null,
  };
}

export function generateNominalStream(count = 80, seed = 42, nodeId = 'cluster-node-01'): TelemetryRecord[] {
  const rng = createPrng(seed);
  const now = Date.now();
  const list: TelemetryRecord[] = [];
  for (let i = 0; i < count; i++) {
    const ts = new Date(now - (count - i) * 5000).toISOString();
    list.push(generateNominalRecordAtPhase(i, rng, ts, nodeId));
  }
  return list;
}

export const SCENARIO_CATALOG: ScenarioMetadata[] = [
  {
    id: 'sudden_spike',
    name: 'Sudden Spike',
    description: 'Sharp 5-tick impulse in CPU, latency, and packet loss simulating burst overload.',
    expected_root_cause: 'sudden_spike',
    injected_samples: 72,
    expected_min_f1: 0.75,
  },
  {
    id: 'gradual_drift',
    name: 'Gradual Drift',
    description: 'Monotonic upward creep in temperature and memory usage toward saturation.',
    expected_root_cause: 'gradual_drift',
    injected_samples: 72,
    expected_min_f1: 0.75,
  },
  {
    id: 'sensor_stuck',
    name: 'Sensor Stuck Value',
    description: 'CPU and thermal telemetry freeze at exact constants with zero variance.',
    expected_root_cause: 'sensor_stuck',
    injected_samples: 72,
    expected_min_f1: 0.75,
  },
  {
    id: 'sustained_latency',
    name: 'Sustained Latency Degradation',
    description: 'Prolonged 26-tick latency elevation and throughput depression with calm CPU.',
    expected_root_cause: 'sustained_latency_degradation',
    injected_samples: 72,
    expected_min_f1: 0.8,
  },
  {
    id: 'correlated_failure',
    name: 'Correlated Multi-Channel Failure',
    description: 'Simultaneous multi-channel cascade across CPU, memory, thermal, loss, and throughput.',
    expected_root_cause: 'correlated_multi_channel_failure',
    injected_samples: 72,
    expected_min_f1: 0.85,
  },
  {
    id: 'intermittent_dropouts',
    name: 'Intermittent Dropouts',
    description: 'Periodic multi-burst packet-loss spikes paired with throughput collapse.',
    expected_root_cause: 'intermittent_dropouts',
    injected_samples: 72,
    expected_min_f1: 0.75,
  },
];

export function buildScenarioData(scenarioId: string): TelemetryRecord[] {
  if (scenarioId === 'sudden_spike') {
    const records = generateNominalStream(72, 101);
    for (let idx = 44; idx < 49; idx++) {
      const factor = 1 - Math.abs(idx - 46) * 0.14;
      records[idx] = {
        ...records[idx],
        cpu_usage: round(Math.min(99.5, 92 * factor + 6), 2),
        latency_ms: round(240 * factor + 30, 2),
        packet_loss: round(6.5 * factor, 2),
        throughput_rps: 160,
        ground_truth_anomaly: true,
        anomaly_type: 'sudden_spike',
      };
    }
    return records;
  }

  if (scenarioId === 'gradual_drift') {
    const records = generateNominalStream(72, 202);
    for (let idx = 42; idx < 72; idx++) {
      const step = idx - 41;
      const isAnom = step >= 8;
      records[idx] = {
        ...records[idx],
        temperature_c: round(records[idx].temperature_c + step * 1.35, 2),
        memory_usage: round(Math.min(98, records[idx].memory_usage + step * 1.45), 2),
        cpu_usage: round(Math.min(95, records[idx].cpu_usage + step * 0.9), 2),
        ground_truth_anomaly: isAnom,
        anomaly_type: isAnom ? 'gradual_drift' : null,
      };
    }
    return records;
  }

  if (scenarioId === 'sensor_stuck') {
    const records = generateNominalStream(72, 303);
    for (let idx = 38; idx < 60; idx++) {
      const isAnom = idx >= 43;
      records[idx] = {
        ...records[idx],
        cpu_usage: 41.37,
        temperature_c: 47.82,
        ground_truth_anomaly: isAnom,
        anomaly_type: isAnom ? 'sensor_stuck' : null,
      };
    }
    return records;
  }

  if (scenarioId === 'sustained_latency') {
    const records = generateNominalStream(72, 404);
    const rng = createPrng(405);
    for (let idx = 36; idx < 62; idx++) {
      records[idx] = {
        ...records[idx],
        latency_ms: round(215 + rng.uniform(-22, 55), 2),
        throughput_rps: round(165 + rng.uniform(-20, 20), 2),
        ground_truth_anomaly: true,
        anomaly_type: 'sustained_latency_degradation',
      };
    }
    return records;
  }

  if (scenarioId === 'correlated_failure') {
    const records = generateNominalStream(72, 505);
    const rng = createPrng(507);
    for (let idx = 40; idx < 58; idx++) {
      records[idx] = {
        ...records[idx],
        cpu_usage: round(91 + rng.uniform(0, 7), 2),
        memory_usage: round(90 + rng.uniform(0, 7), 2),
        latency_ms: round(310 + rng.uniform(0, 80), 2),
        temperature_c: round(84 + rng.uniform(0, 6), 2),
        packet_loss: round(11 + rng.uniform(0, 4), 2),
        throughput_rps: round(75 + rng.uniform(0, 25), 2),
        ground_truth_anomaly: true,
        anomaly_type: 'correlated_multi_channel_failure',
      };
    }
    return records;
  }

  if (scenarioId === 'intermittent_dropouts') {
    const records = generateNominalStream(72, 606);
    const windows: Array<[number, number]> = [
      [28, 31],
      [40, 43],
      [52, 55],
      [63, 66],
    ];
    for (const [start, end] of windows) {
      for (let idx = start; idx < end; idx++) {
        records[idx] = {
          ...records[idx],
          packet_loss: round(18.5 + (idx - start) * 3.2, 2),
          throughput_rps: 58,
          latency_ms: 190,
          ground_truth_anomaly: true,
          anomaly_type: 'intermittent_dropouts',
        };
      }
    }
    return records;
  }

  throw new Error(`Unknown scenario: ${scenarioId}`);
}

export class TelemetryBackendService {
  private buffer: TelemetryRecord[] = [];
  private config: DetectorConfig = defaultDetectorConfig();
  private engine = new HybridDetectionEngine();
  private pipeline = new FiveStageAgentPipeline(this.engine);
  private tickCounter = 0;
  private dataSource: DataSourceMode = 'simulated_stream';
  private dataSourceLabel = 'Simulated Streaming Data (Read-Only)';
  private history: InvestigationHistoryEntry[] = [];
  private sessionResults: ScenarioEvidence[] = [];
  private sessionMarkdown = '';

  constructor() {
    this.bootstrap();
  }

  bootstrap(): void {
    const nominal = generateNominalStream(80, 42);
    this.buffer = nominal;
    this.dataSource = 'simulated_stream';
    this.dataSourceLabel = 'Simulated Streaming Data (Read-Only)';
    this.engine.fitBaseline(nominal, this.config);
    if (!fs.existsSync(RESULTS_DIR)) {
      fs.mkdirSync(RESULTS_DIR, { recursive: true });
    }
    const { report } = this.pipeline.run(this.buffer, this.config);
    this.recordHistory(report, 'simulated_stream', 'Simulated Baseline Boot');
  }

  private recordHistory(
    report: InvestigationReport,
    source: DataSourceMode,
    sourceLabel: string
  ): void {
    const entry: InvestigationHistoryEntry = {
      id: `hist-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      timestamp: report.generated_at,
      data_source: source,
      source_label: sourceLabel,
      root_cause_classification: report.root_cause_classification,
      severity: report.severity,
      status: report.status,
      confidence: report.confidence,
      anomaly_count: report.anomaly_count,
      window_size: report.window_size,
      executive_summary: report.executive_summary,
      affected_services: report.affected_services || [],
      top_alerts: report.active_alerts || [],
      recent_logs: (report.correlated_logs || []).slice(0, 12),
      recommendations: report.recommendations || [],
      infra_snapshot: report.infra_metrics || {
        cpu_pct: 0,
        ram_pct: 0,
        network_loss_pct: 0,
        network_throughput_rps: 0,
        db_query_latency_ms: 0,
        db_pool_pct: 0,
        api_p95_ms: 0,
        api_error_rate_pct: 0,
        temp_c: 0,
        source_label: 'Derived from telemetry',
      },
    };
    this.history.unshift(entry);
    if (this.history.length > 30) {
      this.history.length = 30;
    }
  }

  getHistory(): InvestigationHistoryEntry[] {
    return this.history;
  }

  getBufferSize(): number {
    return this.buffer.length;
  }

  getConfig(): DetectorConfig {
    return this.config;
  }

  private selectCleanBaseline(records: TelemetryRecord[]): TelemetryRecord[] {
    const hasExplicitLabels = records.some((r) => r.ground_truth_anomaly);
    if (hasExplicitLabels) {
      const cleanRows = records.filter((r) => !r.ground_truth_anomaly);
      return cleanRows.length >= 8 ? cleanRows : records;
    }
    if (records.length >= 12) {
      const medians = FEATURE_KEYS.map((k) => {
        const sorted = records.map((r) => r[k]).sort((a, b) => a - b);
        return sorted[Math.floor(sorted.length / 2)] ?? 0;
      });
      const scales = FEATURE_KEYS.map((k, idx) => {
        const devs = records.map((r) => Math.abs(r[k] - medians[idx])).sort((a, b) => a - b);
        return Math.max(1e-3, devs[Math.floor(devs.length / 2)] ?? 1);
      });
      const ranked = records
        .map((r) => {
          const devScore = FEATURE_KEYS.reduce(
            (acc, k, idx) => acc + Math.abs(r[k] - medians[idx]) / scales[idx],
            0
          );
          return { r, devScore };
        })
        .sort((a, b) => a.devScore - b.devScore);
      const keepCount = Math.max(10, Math.floor(ranked.length * 0.8));
      return ranked.slice(0, keepCount).map((x) => x.r);
    }
    return records;
  }

  updateConfig(next: DetectorConfig): {
    config: DetectorConfig;
    scored: ScoredRecord[];
    report: InvestigationReport;
    history: InvestigationHistoryEntry[];
  } {
    this.config = next;
    this.engine.fitBaseline(this.selectCleanBaseline(this.buffer), this.config);
    const { scored, report } = this.pipeline.run(this.buffer, this.config);
    this.recordHistory(report, this.dataSource, `${this.dataSourceLabel} (Re-tuned)`);
    return { config: this.config, scored, report, history: this.history };
  }

  getLiveState() {
    const { scored, report } = this.pipeline.run(this.buffer, this.config);
    return {
      scored,
      report,
      config: this.config,
      engine_mode: 'embedded-ts-isolation-forest',
      data_source: this.dataSource,
      data_source_label: this.dataSourceLabel,
      read_only: true,
      history: this.history,
    };
  }

  ingestSingle(record: TelemetryRecord) {
    this.dataSource = 'manual_record';
    this.dataSourceLabel = 'Manual Single Record Input';
    this.buffer.push(record);
    if (this.buffer.length > 400) this.buffer.shift();
    const { scored, report } = this.pipeline.run(this.buffer, this.config);
    this.recordHistory(report, this.dataSource, this.dataSourceLabel);
    return {
      ingested: 1,
      buffer_size: this.buffer.length,
      latest_scored: scored[scored.length - 1],
      scored,
      report,
      data_source: this.dataSource,
      data_source_label: this.dataSourceLabel,
      history: this.history,
    };
  }

  ingestBatch(
    records: TelemetryRecord[],
    replaceBuffer = false,
    refitBaseline = false
  ) {
    this.dataSource = 'uploaded_dataset';
    this.dataSourceLabel = `Uploaded Dataset (${records.length} rows)`;
    if (replaceBuffer) {
      this.buffer = records.slice(-400);
    } else {
      for (const r of records) {
        this.buffer.push(r);
        if (this.buffer.length > 400) this.buffer.shift();
      }
    }

    if (refitBaseline || replaceBuffer) {
      const baselineSlice = this.selectCleanBaseline(this.buffer);
      if (baselineSlice.length >= 6) {
        this.engine.fitBaseline(baselineSlice, this.config);
      }
    }

    const { scored, report } = this.pipeline.run(this.buffer, this.config);
    this.recordHistory(report, this.dataSource, this.dataSourceLabel);
    return {
      ingested: records.length,
      buffer_size: this.buffer.length,
      evaluation: report.evaluation,
      scored,
      report,
      data_source: this.dataSource,
      data_source_label: this.dataSourceLabel,
      history: this.history,
    };
  }

  ingestExternalStream(records: TelemetryRecord[], sourceLabel: string) {
    this.dataSource = 'live_connector';
    this.dataSourceLabel = sourceLabel.slice(0, 96);
    for (const r of records) {
      this.buffer.push(r);
      if (this.buffer.length > 400) this.buffer.shift();
    }
    const { scored, report } = this.pipeline.run(this.buffer, this.config);
    const prev = this.history[this.history.length - 1];
    if (
      !prev ||
      prev.status !== report.status ||
      prev.root_cause_classification !== report.root_cause_classification
    ) {
      this.recordHistory(report, this.dataSource, this.dataSourceLabel);
    }
    return {
      ingested: records.length,
      buffer_size: this.buffer.length,
      scored,
      report,
      data_source: this.dataSource,
      data_source_label: this.dataSourceLabel,
      history: this.history,
    };
  }

  advanceTick() {
    let switchedToSimulated = false;
    // Re-anchor cleanly when resuming simulated live stream after an uploaded dataset or scenario
    if (this.dataSource === 'uploaded_dataset' || this.dataSource === 'scenario_simulation') {
      const nominal = generateNominalStream(80, 42);
      this.buffer = nominal;
      this.tickCounter = 0;
      this.engine.fitBaseline(nominal, this.config);
      switchedToSimulated = true;
    }

    this.tickCounter += 1;
    this.dataSource = 'simulated_stream';
    this.dataSourceLabel = 'Simulated Streaming Data (Read-Only)';

    const prevMs =
      this.buffer.length > 0 ? Date.parse(this.buffer[this.buffer.length - 1].timestamp) : 0;
    const nowMs = Date.now();
    const nextTs = new Date(
      Math.max(nowMs, Number.isFinite(prevMs) ? prevMs + 1000 : nowMs)
    ).toISOString();

    const rng = createPrng(700 + this.tickCounter);
    const next = generateNominalRecordAtPhase(80 + this.tickCounter, rng, nextTs);
    this.buffer.push(next);
    if (this.buffer.length > 180) this.buffer.shift();

    const { scored, report } = this.pipeline.run(this.buffer, this.config);
    if (switchedToSimulated) {
      this.recordHistory(report, this.dataSource, 'Simulated Live Stream Resumed');
    }
    return {
      scored,
      report,
      data_source: this.dataSource,
      data_source_label: this.dataSourceLabel,
      ...(switchedToSimulated ? { history: this.history } : {}),
    };
  }

  runPipeline() {
    const { scored, report } = this.pipeline.run(this.buffer, this.config);
    this.recordHistory(report, this.dataSource, `${this.dataSourceLabel} (Manual Run)`);
    return {
      scored,
      report,
      data_source: this.dataSource,
      data_source_label: this.dataSourceLabel,
      history: this.history,
    };
  }

  executeScenario(scenarioId: string, updateLiveBuffer = true): {
    evidence: ScenarioEvidence;
    scored: ScoredRecord[];
  } {
    const meta = SCENARIO_CATALOG.find((s) => s.id === scenarioId);
    if (!meta) throw new Error(`Unknown scenario: ${scenarioId}`);
    const records = buildScenarioData(scenarioId);

    const localEngine = new HybridDetectionEngine();
    localEngine.fitBaseline(records.slice(0, 28), this.config);
    const localPipeline = new FiveStageAgentPipeline(localEngine);
    const { scored, report } = localPipeline.run(records, this.config);

    if (updateLiveBuffer) {
      this.buffer = records;
      this.dataSource = 'scenario_simulation';
      this.dataSourceLabel = `Simulated Incident: ${meta.name}`;
      this.engine.fitBaseline(records.slice(0, 28), this.config);
      this.recordHistory(report, this.dataSource, this.dataSourceLabel);
    }

    const f1 = report.evaluation.combined.f1;
    const passed =
      report.root_cause_classification === meta.expected_root_cause &&
      f1 >= meta.expected_min_f1 &&
      report.anomalous_segments.length >= 1;

    const evidence: ScenarioEvidence = {
      scenario_id: meta.id,
      scenario_name: meta.name,
      executed_at: new Date().toISOString(),
      expected_root_cause: meta.expected_root_cause,
      diagnosed_root_cause: report.root_cause_classification,
      validation_status: report.validation_status,
      passed,
      pass_criteria: {
        expected_root_cause: meta.expected_root_cause,
        min_combined_f1: meta.expected_min_f1,
        min_segments: 1,
      },
      detected_segments: report.anomalous_segments,
      evaluation: report.evaluation,
      peak_if_score: Math.max(...scored.map((s) => s.if_score), 0),
      peak_threshold_score: Math.max(...scored.map((s) => s.threshold_score), 0),
      peak_combined_score: Math.max(...scored.map((s) => s.combined_score), 0),
      report,
    };
    return { evidence, scored };
  }

  runAllScenarios(persistToDisk = false) {
    if (persistToDisk && !fs.existsSync(RESULTS_DIR)) {
      fs.mkdirSync(RESULTS_DIR, { recursive: true });
    }
    const evidences: ScenarioEvidence[] = [];
    for (const meta of SCENARIO_CATALOG) {
      const { evidence } = this.executeScenario(meta.id, false);
      evidences.push(evidence);
      if (persistToDisk) {
        fs.writeFileSync(
          path.join(RESULTS_DIR, `${meta.id}_evidence.json`),
          JSON.stringify(evidence, null, 2),
          'utf-8'
        );
      }
    }
    const md = this.renderMarkdownSummary(evidences);
    this.sessionResults = evidences;
    this.sessionMarkdown = md;
    if (persistToDisk) {
      fs.writeFileSync(path.join(RESULTS_DIR, 'scenario_summary.md'), md, 'utf-8');
    }
    return {
      total: evidences.length,
      passed: evidences.filter((e) => e.passed).length,
      results: evidences,
      markdown_summary: md,
    };
  }

  listResults() {
    if (this.sessionResults.length > 0) {
      return { results: this.sessionResults, markdown_summary: this.sessionMarkdown };
    }
    if (!fs.existsSync(RESULTS_DIR)) {
      return { results: [], markdown_summary: '' };
    }
    const files = fs
      .readdirSync(RESULTS_DIR)
      .filter((f) => f.endsWith('_evidence.json'))
      .sort();
    const results: ScenarioEvidence[] = [];
    for (const f of files) {
      try {
        results.push(JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, f), 'utf-8')) as ScenarioEvidence);
      } catch {
        // Skip malformed or partially written evidence file
      }
    }
    const mdPath = path.join(RESULTS_DIR, 'scenario_summary.md');
    const markdown_summary = fs.existsSync(mdPath)
      ? fs.readFileSync(mdPath, 'utf-8')
      : '';
    return { results, markdown_summary };
  }

  private renderMarkdownSummary(evidences: ScenarioEvidence[]): string {
    const lines = [
      '# StrataWatch Scenario Verification Evidence',
      '',
      `Generated: ${new Date().toISOString()}`,
      '',
      '| Scenario | Expected Cause | Diagnosed Cause | Precision | Recall | F1 | Peak IF | Peak Thresh | Status |',
      '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
    ];
    for (const ev of evidences) {
      const m = ev.evaluation.combined;
      lines.push(
        `| ${ev.scenario_name} | \`${ev.expected_root_cause}\` | \`${ev.diagnosed_root_cause}\` | ` +
          `${m.precision.toFixed(3)} | ${m.recall.toFixed(3)} | ${m.f1.toFixed(3)} | ` +
          `${ev.peak_if_score.toFixed(3)} | ${ev.peak_threshold_score.toFixed(3)} | **${ev.passed ? 'PASS' : 'FAIL'}** |`
      );
    }
    lines.push('');
    for (const ev of evidences) {
      lines.push(
        `## ${ev.scenario_name} (\`${ev.scenario_id}\`)`,
        `- **Result**: ${ev.passed ? 'PASS' : 'FAIL'}`,
        `- **Validation**: ${ev.validation_status}`,
        `- **Segments Detected**: ${ev.detected_segments.length}`,
        `- **Executive Summary**: ${ev.report.executive_summary}`,
        ''
      );
    }
    return lines.join('\n');
  }
}
