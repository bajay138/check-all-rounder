import type { DetectorConfig, TelemetryRecord } from '../types/telemetry';

export const MAX_CSV_RECORDS = 1_000_000;
export const PAGE_SIZE = 100;
const CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB streaming slices
const MAX_CHART_BUCKETS = 120;
const MAX_ANALYSIS_SAMPLE = 400;
const MAX_SAMPLE_ROW_NUMS = 8;

export interface ChartBucketPoint {
  label: string;
  startRow: number;
  endRow: number;
  count?: number;
  cpu: number;
  cpuCount?: number;
  memory: number;
  memCount?: number;
  latency: number;
  latCount?: number;
  throughput: number;
  rpsCount?: number;
  errorRate: number;
  errCount?: number;
  temperature: number;
  tempCount?: number;
  anomalies: number;
}

export interface DatasetAuditFinding {
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  howToFix: string;
}

export interface ParsedRowPreview {
  rowNumber: number;
  cells: string[];
  isAnomaly: boolean;
  isInvalid: boolean;
  hasMissing: boolean;
}

export interface CsvStreamResult {
  fileName: string;
  fileSizeBytes: number;
  delimiter: string;
  headers: string[];
  totalColumns: number;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  missingCells: number;
  repairedCells: number;
  anomalyCount: number;
  truncatedAtLimit: boolean;
  hasErrorRateColumn: boolean;
  columnSummary: {
    hasCpu: boolean;
    hasMemory: boolean;
    hasLatency: boolean;
    hasTemp: boolean;
    hasLoss: boolean;
    hasThroughput: boolean;
    hasErrorRate: boolean;
    hasSensorId: boolean;
    hasSensorStatus: boolean;
    hasLatDeg: boolean;
    hasLatTrend: boolean;
    hasFrozen: boolean;
    hasStuckDur: boolean;
    hasRootCause: boolean;
  };
  pageByteOffsets: Float64Array;
  fileRef: File | Blob;
  totalPages: number;
  chartBuckets: ChartBucketPoint[];
  analysisRecords: TelemetryRecord[];
  auditFindings: DatasetAuditFinding[];
  errorSamples: string[];
}

export interface CsvProgressUpdate {
  percent: number;
  rowsProcessed: number;
  bytesProcessed: number;
  totalBytes: number;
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

export function isFaultySensorStatus(status?: string | null): boolean {
  if (!status) return false;
  const s = status.trim().toLowerCase();
  if (!s || s === 'none' || s === 'null') return false;
  return !NORMAL_STATUS_TOKENS.has(s);
}

export function isLatencyDegradationFault(val?: boolean | number | string | null): boolean {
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

export function isLatencyTrendFault(val?: string | number | null): boolean {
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

export function isRootCauseLabelFault(label?: string | null): boolean {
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

export function parseBoolFlag(val: string | null | undefined): boolean | null {
  if (!val) return null;
  const s = val.trim().toLowerCase();
  if (!s || s === 'null' || s === 'na' || s === 'n/a') return null;
  if (['true', '1', 'yes', 'y', 'frozen', 'stuck', 'detected', 'fault', 'anomaly'].includes(s)) {
    return true;
  }
  if (['false', '0', 'no', 'n', 'normal', 'ok', 'none', 'healthy'].includes(s)) {
    return false;
  }
  return null;
}

const HEADER_ALIASES: Record<string, string> = {
  timestamp: 'timestamp',
  ts: 'timestamp',
  time: 'timestamp',
  datetime: 'timestamp',
  date: 'timestamp',
  created_at: 'timestamp',
  node_id: 'node_id',
  node: 'node_id',
  host: 'node_id',
  hostname: 'node_id',
  host_name: 'node_id',
  server: 'node_id',
  cpu_usage: 'cpu_usage',
  cpu: 'cpu_usage',
  cpu_pct: 'cpu_usage',
  cpu_percent: 'cpu_usage',
  memory_usage: 'memory_usage',
  memory: 'memory_usage',
  mem: 'memory_usage',
  mem_usage: 'memory_usage',
  memory_pct: 'memory_usage',
  ram: 'memory_usage',
  ram_usage: 'memory_usage',
  latency_ms: 'latency_ms',
  latency: 'latency_ms',
  response_time: 'latency_ms',
  response_time_ms: 'latency_ms',
  temperature_c: 'temperature_c',
  temperature: 'temperature_c',
  temp: 'temperature_c',
  temp_c: 'temperature_c',
  packet_loss: 'packet_loss',
  loss: 'packet_loss',
  pkt_loss: 'packet_loss',
  throughput_rps: 'throughput_rps',
  throughput: 'throughput_rps',
  rps: 'throughput_rps',
  requests_per_sec: 'throughput_rps',
  error_rate: 'error_rate',
  error_pct: 'error_rate',
  error_percent: 'error_rate',
  errors: 'error_rate',
  err_rate: 'error_rate',
  ground_truth_anomaly: 'ground_truth_anomaly',
  anomaly: 'ground_truth_anomaly',
  label: 'ground_truth_anomaly',
  is_anomaly: 'ground_truth_anomaly',
  anomaly_type: 'anomaly_type',
  sensor_id: 'sensor_id',
  sensor: 'sensor_id',
  probe_id: 'sensor_id',
  sensor_status: 'sensor_status',
  probe_status: 'sensor_status',
  latency_degradation: 'latency_degradation',
  lat_degradation: 'latency_degradation',
  latency_degraded: 'latency_degradation',
  latency_trend: 'latency_trend',
  lat_trend: 'latency_trend',
  frozen_sensor_detected: 'frozen_sensor_detected',
  frozen_sensor: 'frozen_sensor_detected',
  sensor_frozen: 'frozen_sensor_detected',
  is_frozen: 'frozen_sensor_detected',
  stuck_duration_seconds: 'stuck_duration_seconds',
  stuck_duration_sec: 'stuck_duration_seconds',
  stuck_duration_s: 'stuck_duration_seconds',
  stuck_duration: 'stuck_duration_seconds',
  stuck_seconds: 'stuck_duration_seconds',
  root_cause_label: 'root_cause_label',
  root_cause: 'root_cause_label',
  diagnosis_label: 'root_cause_label',
};

function normalizeHeaderKey(rawHeader: string): string {
  const cleaned = rawHeader
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[()[\]%°]/g, '')
    .trim()
    .replace(/[\s.-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  if (HEADER_ALIASES[cleaned]) return HEADER_ALIASES[cleaned];
  const strippedUnit = cleaned.replace(/_(pct|percent|ms|c|rps)$/, '');
  return HEADER_ALIASES[strippedUnit] || cleaned;
}

export function detectCsvDelimiter(headerLine: string): string {
  let comma = 0;
  let semi = 0;
  let tab = 0;
  let pipe = 0;
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine.charCodeAt(i);
    if (ch === 34) {
      if (inQuotes && headerLine.charCodeAt(i + 1) === 34) i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === 44) comma++;
      else if (ch === 59) semi++;
      else if (ch === 9) tab++;
      else if (ch === 124) pipe++;
    }
  }
  if (tab >= comma && tab >= semi && tab >= pipe && tab > 0) return '\t';
  if (semi > comma && semi >= pipe) return ';';
  if (pipe > comma && pipe > semi) return '|';
  return ',';
}

/** Fast CSV line splitter (zero regex overhead for 1M+ rows) */
export function splitCsvLineFast(line: string, delimiter: string): string[] {
  const dCode = delimiter.charCodeAt(0);
  // Fast path: no quotes in the line (true for ~99% of telemetry rows)
  if (line.indexOf('"') === -1) {
    const parts = line.split(delimiter);
    for (let i = 0; i < parts.length; i++) {
      parts[i] = parts[i].trim();
    }
    return parts;
  }

  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const code = ch.charCodeAt(0);
    if (code === 34) {
      if (inQuotes && line.charCodeAt(i + 1) === 34) {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (code === dCode && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseNumFast(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): { val: number; missing: boolean; invalid: boolean; clamped: boolean } {
  if (raw === undefined || raw === null) {
    return { val: fallback, missing: true, invalid: false, clamped: false };
  }
  const s = raw.trim();
  if (!s || s === 'null' || s === 'NULL' || s === 'NaN' || s === 'N/A' || s === 'n/a' || s === '-') {
    return { val: fallback, missing: true, invalid: false, clamped: false };
  }
  let n = Number(s);
  if (!Number.isFinite(n)) {
    const stripped = s.replace(/[%ms°c\s]/gi, '');
    n = Number(stripped);
    if (!Number.isFinite(n)) {
      return { val: fallback, missing: false, invalid: true, clamped: false };
    }
  }
  if (n < min) return { val: min, missing: false, invalid: false, clamped: true };
  if (n > max) return { val: max, missing: false, invalid: false, clamped: true };
  return { val: n, missing: false, invalid: false, clamped: false };
}

interface ColumnIndexes {
  timestamp: number;
  node_id: number;
  cpu_usage: number;
  memory_usage: number;
  latency_ms: number;
  temperature_c: number;
  packet_loss: number;
  throughput_rps: number;
  error_rate: number;
  ground_truth_anomaly: number;
  anomaly_type: number;
  sensor_id: number;
  sensor_status: number;
  latency_degradation: number;
  latency_trend: number;
  frozen_sensor_detected: number;
  stuck_duration_seconds: number;
  root_cause_label: number;
}

function buildColumnIndexes(headers: string[]): ColumnIndexes {
  const idx: ColumnIndexes = {
    timestamp: -1,
    node_id: -1,
    cpu_usage: -1,
    memory_usage: -1,
    latency_ms: -1,
    temperature_c: -1,
    packet_loss: -1,
    throughput_rps: -1,
    error_rate: -1,
    ground_truth_anomaly: -1,
    anomaly_type: -1,
    sensor_id: -1,
    sensor_status: -1,
    latency_degradation: -1,
    latency_trend: -1,
    frozen_sensor_detected: -1,
    stuck_duration_seconds: -1,
    root_cause_label: -1,
  };
  for (let i = 0; i < headers.length; i++) {
    const norm = normalizeHeaderKey(headers[i]);
    if (norm in idx && idx[norm as keyof ColumnIndexes] === -1) {
      idx[norm as keyof ColumnIndexes] = i;
    }
  }
  return idx;
}

function isBlankString(s: string | undefined): boolean {
  if (!s) return true;
  const trimmed = s.trim();
  return !trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'n/a';
}

function rowToTelemetryRecord(
  cols: string[],
  colIdx: ColumnIndexes,
  rowNumber: number
): TelemetryRecord {
  const tsRaw = colIdx.timestamp >= 0 ? cols[colIdx.timestamp] : '';
  const timestamp =
    tsRaw && tsRaw.trim().length > 0
      ? tsRaw.trim()
      : new Date(Date.now() - Math.max(0, 400 - rowNumber) * 5000).toISOString();
  const nodeRaw = colIdx.node_id >= 0 ? cols[colIdx.node_id] : '';
  const node_id = nodeRaw && nodeRaw.trim().length > 0 ? nodeRaw.trim().slice(0, 64) : 'cluster-node-01';

  const cpu = parseNumFast(colIdx.cpu_usage >= 0 ? cols[colIdx.cpu_usage] : undefined, 42, 0, 100).val;
  const mem = parseNumFast(colIdx.memory_usage >= 0 ? cols[colIdx.memory_usage] : undefined, 52, 0, 100).val;
  const lat = parseNumFast(colIdx.latency_ms >= 0 ? cols[colIdx.latency_ms] : undefined, 35, 0, 60000).val;
  const temp = parseNumFast(colIdx.temperature_c >= 0 ? cols[colIdx.temperature_c] : undefined, 51, -20, 150).val;
  const loss = parseNumFast(colIdx.packet_loss >= 0 ? cols[colIdx.packet_loss] : undefined, 0.15, 0, 100).val;
  const rps = parseNumFast(colIdx.throughput_rps >= 0 ? cols[colIdx.throughput_rps] : undefined, 420, 0, 1_000_000).val;

  const sensorId = colIdx.sensor_id >= 0 ? (isBlankString(cols[colIdx.sensor_id]) ? null : cols[colIdx.sensor_id].trim().slice(0, 64)) : undefined;
  const sensorStatus = colIdx.sensor_status >= 0 ? (isBlankString(cols[colIdx.sensor_status]) ? null : cols[colIdx.sensor_status].trim().slice(0, 64)) : undefined;
  const latDegRaw = colIdx.latency_degradation >= 0 ? cols[colIdx.latency_degradation] : undefined;
  const latDeg = latDegRaw !== undefined && !isBlankString(latDegRaw)
    ? (() => {
        const b = parseBoolFlag(latDegRaw);
        if (b !== null) return b;
        const n = Number(latDegRaw.replace(/[%ms\s]/gi, ''));
        return Number.isFinite(n) ? n : latDegRaw.trim().slice(0, 64);
      })()
    : undefined;
  const latTrendRaw = colIdx.latency_trend >= 0 ? cols[colIdx.latency_trend] : undefined;
  const latTrend = latTrendRaw !== undefined && !isBlankString(latTrendRaw) ? latTrendRaw.trim().slice(0, 64) : undefined;
  const frozen = colIdx.frozen_sensor_detected >= 0 ? parseBoolFlag(cols[colIdx.frozen_sensor_detected]) : undefined;
  const stuckRaw = colIdx.stuck_duration_seconds >= 0 ? cols[colIdx.stuck_duration_seconds] : undefined;
  const stuckDur =
    stuckRaw !== undefined && !isBlankString(stuckRaw)
      ? Math.max(0, Number(stuckRaw.replace(/[s\s]/gi, '')) || 0)
      : undefined;
  const rcLabel = colIdx.root_cause_label >= 0 ? (isBlankString(cols[colIdx.root_cause_label]) ? null : cols[colIdx.root_cause_label].trim().slice(0, 96)) : undefined;
  const anomTypeRaw = colIdx.anomaly_type >= 0 ? cols[colIdx.anomaly_type] : undefined;

  const explicitGt =
    colIdx.ground_truth_anomaly >= 0 ? parseBoolFlag(cols[colIdx.ground_truth_anomaly]) : null;
  const isAnom =
    explicitGt !== null
      ? explicitGt
      : isFaultySensorStatus(sensorStatus) ||
        isLatencyDegradationFault(latDeg) ||
        isLatencyTrendFault(latTrend) ||
        frozen === true ||
        (stuckDur !== undefined && stuckDur > 0) ||
        isRootCauseLabelFault(rcLabel);

  return {
    timestamp,
    node_id,
    cpu_usage: cpu,
    memory_usage: mem,
    latency_ms: lat,
    temperature_c: temp,
    packet_loss: loss,
    throughput_rps: rps,
    ground_truth_anomaly: isAnom,
    anomaly_type:
      anomTypeRaw && !isBlankString(anomTypeRaw)
        ? anomTypeRaw.trim().slice(0, 64)
        : rcLabel && isRootCauseLabelFault(rcLabel)
          ? rcLabel
          : null,
    ...(colIdx.sensor_id >= 0 ? { sensor_id: sensorId ?? null } : {}),
    ...(sensorStatus !== undefined ? { sensor_status: sensorStatus } : {}),
    ...(latDeg !== undefined ? { latency_degradation: latDeg } : {}),
    ...(latTrend !== undefined ? { latency_trend: latTrend } : {}),
    ...(frozen !== undefined ? { frozen_sensor_detected: frozen } : {}),
    ...(stuckDur !== undefined ? { stuck_duration_seconds: stuckDur } : {}),
    ...(rcLabel !== undefined ? { root_cause_label: rcLabel } : {}),
  };
}

/**
 * Stream-parse a CSV File/Blob of ANY size (up to 1,000,000 rows, 11+ / unlimited columns)
 * using 4MB slices and byte-offset page checkpoints (constant low memory!).
 */
export async function parseCsvFileStreaming(
  file: File | Blob,
  fileName: string,
  thresholds?: DetectorConfig['thresholds'],
  onProgress?: (p: CsvProgressUpdate) => void
): Promise<CsvStreamResult> {
  const t = thresholds ?? {
    cpu_max: 82,
    memory_max: 84,
    latency_max_ms: 145,
    temperature_max_c: 74,
    packet_loss_max: 3.5,
    throughput_min_rps: 220,
    stuck_window: 6,
    stuck_epsilon: 0.0001,
  };

  const totalBytes = file.size;
  if (totalBytes === 0) {
    throw new Error(`File "${fileName}" is empty. Upload a CSV file with a header row and data rows.`);
  }

  // Reserve checkpoint capacity for up to MAX_CSV_RECORDS / PAGE_SIZE + 2 pages
  const maxPagesCap = Math.ceil(MAX_CSV_RECORDS / PAGE_SIZE) + 4;
  const pageOffsets = new Float64Array(maxPagesCap);
  let pageCount = 0;

  // Streaming accumulators (zero giant arrays, zero Math.max spread!)
  let headers: string[] = [];
  let delimiter = ',';
  let colIdx: ColumnIndexes = buildColumnIndexes([]);
  let totalColumns = 0;
  let totalRows = 0;
  let validRows = 0;
  let invalidRows = 0;
  let missingCells = 0;
  let repairedCells = 0;
  let anomalyCount = 0;
  let truncatedAtLimit = false;

  // Problem counters + small sample row lists
  let cpuBreachCount = 0;
  let cpuPeak = -Infinity;
  const cpuSampleRows: number[] = [];

  let memBreachCount = 0;
  let memPeak = -Infinity;
  const memSampleRows: number[] = [];

  let latBreachCount = 0;
  let latPeak = -Infinity;
  const latSampleRows: number[] = [];

  let tempHighCount = 0;
  let tempPeak = -Infinity;
  const tempHighSampleRows: number[] = [];
  const tempHighSensors = new Set<string>();

  let tempLowCount = 0;
  let tempLow = Infinity;
  const tempLowSampleRows: number[] = [];

  let lossBreachCount = 0;
  let lossPeak = -Infinity;
  const lossSampleRows: number[] = [];

  let rpsLowCount = 0;
  let rpsLow = Infinity;
  const rpsSampleRows: number[] = [];

  let errRateHighCount = 0;
  let errRatePeak = -Infinity;

  let missingSensorIdCount = 0;
  const missingSensorIdRows: number[] = [];
  const affectedSensors = new Set<string>();

  let statusFaultCount = 0;
  const statusFaultVals = new Set<string>();
  const statusFaultRows: number[] = [];

  let latDegCount = 0;
  const latDegVals = new Set<string>();
  const latDegRows: number[] = [];

  let latTrendCount = 0;
  const latTrendVals = new Set<string>();
  const latTrendRows: number[] = [];

  let frozenCount = 0;
  const frozenSensors = new Set<string>();
  const frozenRows: number[] = [];

  let stuckDurCount = 0;
  let stuckDurMax = 0;
  const stuckSensors = new Set<string>();
  const stuckRows: number[] = [];

  let rcFaultCount = 0;
  const rcCounts = new Map<string, number>();
  const rcRows: number[] = [];

  const errorSamples: string[] = [];

  // Rolling bucket aggregator for charts (exact per-channel valid counts, zero synthetic fallback pollution)
  let bucketAgg: Array<{
    startRow: number;
    endRow: number;
    count: number;
    cpu: number;
    cpuCount: number;
    memory: number;
    memCount: number;
    latency: number;
    latCount: number;
    throughput: number;
    rpsCount: number;
    errorRate: number;
    errCount: number;
    temperature: number;
    tempCount: number;
    anomalies: number;
    label: string;
  }> = [];

  // Representative 400-row sample for backend Isolation Forest & 5-stage pipeline
  const anomSample: TelemetryRecord[] = [];
  const normalSample: TelemetryRecord[] = [];
  let normalStride = 1;
  let anomStride = 1;
  let seenAnom = 0;
  let seenNormal = 0;

  const compressBuckets = () => {
    const merged: typeof bucketAgg = [];
    for (let i = 0; i < bucketAgg.length; i += 2) {
      const a = bucketAgg[i];
      const b = bucketAgg[i + 1];
      if (!b) {
        merged.push(a);
      } else {
        merged.push({
          startRow: a.startRow,
          endRow: b.endRow,
          count: a.count + b.count,
          cpu: a.cpu + b.cpu,
          cpuCount: a.cpuCount + b.cpuCount,
          memory: a.memory + b.memory,
          memCount: a.memCount + b.memCount,
          latency: a.latency + b.latency,
          latCount: a.latCount + b.latCount,
          throughput: a.throughput + b.throughput,
          rpsCount: a.rpsCount + b.rpsCount,
          errorRate: a.errorRate + b.errorRate,
          errCount: a.errCount + b.errCount,
          temperature: a.temperature + b.temperature,
          tempCount: a.tempCount + b.tempCount,
          anomalies: a.anomalies + b.anomalies,
          label: a.label,
        });
      }
    }
    bucketAgg = merged;
  };

  const pushBucket = (
    rowNum: number,
    tsLabel: string,
    cpu: number | null,
    mem: number | null,
    lat: number | null,
    rps: number | null,
    errRate: number | null,
    temp: number | null,
    isAnom: boolean
  ) => {
    const last = bucketAgg[bucketAgg.length - 1];
    if (!last || bucketAgg.length < MAX_CHART_BUCKETS) {
      bucketAgg.push({
        startRow: rowNum,
        endRow: rowNum,
        count: 1,
        cpu: cpu ?? 0,
        cpuCount: cpu !== null ? 1 : 0,
        memory: mem ?? 0,
        memCount: mem !== null ? 1 : 0,
        latency: lat ?? 0,
        latCount: lat !== null ? 1 : 0,
        throughput: rps ?? 0,
        rpsCount: rps !== null ? 1 : 0,
        errorRate: errRate ?? 0,
        errCount: errRate !== null ? 1 : 0,
        temperature: temp ?? 0,
        tempCount: temp !== null ? 1 : 0,
        anomalies: isAnom ? 1 : 0,
        label: tsLabel,
      });
      if (bucketAgg.length >= MAX_CHART_BUCKETS * 2) {
        compressBuckets();
      }
      return;
    }

    // Merge into last bucket if we are filling a stride window
    last.endRow = rowNum;
    last.count += 1;
    if (cpu !== null) { last.cpu += cpu; last.cpuCount += 1; }
    if (mem !== null) { last.memory += mem; last.memCount += 1; }
    if (lat !== null) { last.latency += lat; last.latCount += 1; }
    if (rps !== null) { last.throughput += rps; last.rpsCount += 1; }
    if (errRate !== null) { last.errorRate += errRate; last.errCount += 1; }
    if (temp !== null) { last.temperature += temp; last.tempCount += 1; }
    if (isAnom) last.anomalies += 1;

    // Trigger compression when last bucket exceeds average size so whole file stays balanced
    const avgCount = Math.max(2, Math.floor(rowNum / MAX_CHART_BUCKETS));
    if (last.count >= avgCount) {
      if (bucketAgg.length >= MAX_CHART_BUCKETS * 2 - 2) {
        compressBuckets();
      }
      bucketAgg.push({
        startRow: rowNum + 1,
        endRow: rowNum + 1,
        count: 0,
        cpu: 0,
        cpuCount: 0,
        memory: 0,
        memCount: 0,
        latency: 0,
        latCount: 0,
        throughput: 0,
        rpsCount: 0,
        errorRate: 0,
        errCount: 0,
        temperature: 0,
        tempCount: 0,
        anomalies: 0,
        label: tsLabel,
      });
    }
  };

  // Process byte-accurately using TextDecoder on Uint8Array chunks so multi-byte UTF-8 offsets never drift
  const decoder = new TextDecoder('utf-8');
  let offset = 0;
  let leftoverBytes = new Uint8Array(0);
  let headerParsed = false;
  let seenSepDirective = false;
  let lastProgressAt = 0;

  const processLine = (lineText: string, lineStartByte: number) => {
    // Strip trailing \r
    const line = lineText.endsWith('\r') ? lineText.slice(0, -1) : lineText;
    if (line.length === 0 || line.trim().length === 0) return;

    if (!headerParsed) {
      const cleanFirst = line.replace(/^\uFEFF/, '');
      if (!seenSepDirective && /^sep=(.)$/i.test(cleanFirst.trim())) {
        delimiter = cleanFirst.trim()[4];
        seenSepDirective = true;
        return;
      }
      if (!seenSepDirective) {
        delimiter = detectCsvDelimiter(cleanFirst);
      }
      headers = splitCsvLineFast(cleanFirst, delimiter).map((h, i) =>
        h.length > 0 ? h : `column_${i + 1}`
      );
      totalColumns = headers.length;
      if (totalColumns < 2) {
        throw new Error(
          `CSV header only has ${totalColumns} column. Check delimiter (comma, semicolon, or tab).`
        );
      }
      colIdx = buildColumnIndexes(headers);
      headerParsed = true;
      return;
    }

    if (totalRows >= MAX_CSV_RECORDS) {
      truncatedAtLimit = true;
      return;
    }

    // Record exact byte offset at the start of every 100-row page
    if (totalRows % PAGE_SIZE === 0 && pageCount < maxPagesCap) {
      pageOffsets[pageCount] = lineStartByte;
      pageCount++;
    }

    totalRows++;
    const rowNum = totalRows;
    const cols = splitCsvLineFast(line, delimiter);

    if (cols.length < Math.min(2, totalColumns)) {
      invalidRows++;
      if (errorSamples.length < 5) {
        errorSamples.push(`Row ${rowNum}: fewer columns than expected (${cols.length}/${totalColumns}).`);
      }
      return;
    }

    let rowHasInvalid = false;
    const cpuR = parseNumFast(colIdx.cpu_usage >= 0 ? cols[colIdx.cpu_usage] : undefined, 42, 0, 100);
    const memR = parseNumFast(colIdx.memory_usage >= 0 ? cols[colIdx.memory_usage] : undefined, 52, 0, 100);
    const latR = parseNumFast(colIdx.latency_ms >= 0 ? cols[colIdx.latency_ms] : undefined, 35, 0, 60000);
    const tempR = parseNumFast(colIdx.temperature_c >= 0 ? cols[colIdx.temperature_c] : undefined, 51, -20, 150);
    const lossR = parseNumFast(colIdx.packet_loss >= 0 ? cols[colIdx.packet_loss] : undefined, 0.15, 0, 100);
    const rpsR = parseNumFast(colIdx.throughput_rps >= 0 ? cols[colIdx.throughput_rps] : undefined, 420, 0, 1_000_000);
    const errR = colIdx.error_rate >= 0
      ? parseNumFast(cols[colIdx.error_rate], 0, 0, 100)
      : { val: Math.min(100, lossR.val * 0.9), missing: false, invalid: false, clamped: false };

    if (colIdx.cpu_usage >= 0) {
      if (cpuR.missing) missingCells++;
      if (cpuR.invalid) { rowHasInvalid = true; repairedCells++; }
      if (cpuR.clamped) repairedCells++;
    }
    if (colIdx.memory_usage >= 0) {
      if (memR.missing) missingCells++;
      if (memR.invalid) { rowHasInvalid = true; repairedCells++; }
      if (memR.clamped) repairedCells++;
    }
    if (colIdx.latency_ms >= 0) {
      if (latR.missing) missingCells++;
      if (latR.invalid) { rowHasInvalid = true; repairedCells++; }
      if (latR.clamped) repairedCells++;
    }
    if (colIdx.temperature_c >= 0) {
      if (tempR.missing) missingCells++;
      if (tempR.invalid) { rowHasInvalid = true; repairedCells++; }
      if (tempR.clamped) repairedCells++;
    }
    if (colIdx.packet_loss >= 0) {
      if (lossR.missing) missingCells++;
      if (lossR.invalid) { rowHasInvalid = true; repairedCells++; }
      if (lossR.clamped) repairedCells++;
    }
    if (colIdx.throughput_rps >= 0) {
      if (rpsR.missing) missingCells++;
      if (rpsR.invalid) { rowHasInvalid = true; repairedCells++; }
      if (rpsR.clamped) repairedCells++;
    }
    if (colIdx.error_rate >= 0) {
      if (errR.missing) missingCells++;
      if (errR.invalid) { rowHasInvalid = true; repairedCells++; }
      if (errR.clamped) repairedCells++;
    }

    if (rowHasInvalid) {
      invalidRows++;
      if (errorSamples.length < 5) {
        errorSamples.push(`Row ${rowNum}: contained invalid numeric cell(s), auto-repaired with safe fallback.`);
      }
    } else {
      validRows++;
    }

    // Track 8 diagnostic columns & threshold breaches
    const sensorId = colIdx.sensor_id >= 0 ? cols[colIdx.sensor_id] : '';
    const hasSensorId = colIdx.sensor_id >= 0 && !isBlankString(sensorId);
    if (colIdx.sensor_id >= 0 && !hasSensorId) {
      missingSensorIdCount++;
      missingCells++;
      if (missingSensorIdRows.length < MAX_SAMPLE_ROW_NUMS) missingSensorIdRows.push(rowNum);
    }

    const sensorStatus = colIdx.sensor_status >= 0 ? cols[colIdx.sensor_status] : '';
    const statusFault = isFaultySensorStatus(sensorStatus);
    if (statusFault) {
      statusFaultCount++;
      if (statusFaultVals.size < 8) statusFaultVals.add(sensorStatus);
      if (statusFaultRows.length < MAX_SAMPLE_ROW_NUMS) statusFaultRows.push(rowNum);
      if (hasSensorId && affectedSensors.size < 12) affectedSensors.add(sensorId);
    }

    const latDegRaw = colIdx.latency_degradation >= 0 ? cols[colIdx.latency_degradation] : '';
    const latDegFault = isLatencyDegradationFault(latDegRaw);
    if (latDegFault) {
      latDegCount++;
      if (latDegVals.size < 8) latDegVals.add(latDegRaw);
      if (latDegRows.length < MAX_SAMPLE_ROW_NUMS) latDegRows.push(rowNum);
      if (hasSensorId && affectedSensors.size < 12) affectedSensors.add(sensorId);
    }

    const latTrendRaw = colIdx.latency_trend >= 0 ? cols[colIdx.latency_trend] : '';
    const latTrendFault = isLatencyTrendFault(latTrendRaw);
    if (latTrendFault) {
      latTrendCount++;
      if (latTrendVals.size < 8) latTrendVals.add(latTrendRaw);
      if (latTrendRows.length < MAX_SAMPLE_ROW_NUMS) latTrendRows.push(rowNum);
      if (hasSensorId && affectedSensors.size < 12) affectedSensors.add(sensorId);
    }

    const frozenFlag =
      colIdx.frozen_sensor_detected >= 0 && parseBoolFlag(cols[colIdx.frozen_sensor_detected]) === true;
    if (frozenFlag) {
      frozenCount++;
      if (frozenRows.length < MAX_SAMPLE_ROW_NUMS) frozenRows.push(rowNum);
      if (hasSensorId && frozenSensors.size < 8) frozenSensors.add(sensorId);
      if (hasSensorId && affectedSensors.size < 12) affectedSensors.add(sensorId);
    }

    let stuckDur = 0;
    if (colIdx.stuck_duration_seconds >= 0 && !isBlankString(cols[colIdx.stuck_duration_seconds])) {
      const parsedD = Number(cols[colIdx.stuck_duration_seconds].replace(/[s\s]/gi, ''));
      if (Number.isFinite(parsedD) && parsedD > 0) {
        stuckDur = parsedD;
        stuckDurCount++;
        if (parsedD > stuckDurMax) stuckDurMax = parsedD;
        if (stuckRows.length < MAX_SAMPLE_ROW_NUMS) stuckRows.push(rowNum);
        if (hasSensorId && stuckSensors.size < 8) stuckSensors.add(sensorId);
        if (hasSensorId && affectedSensors.size < 12) affectedSensors.add(sensorId);
      }
    }

    const rcLabel = colIdx.root_cause_label >= 0 ? cols[colIdx.root_cause_label] : '';
    const rcFault = isRootCauseLabelFault(rcLabel);
    if (rcFault) {
      rcFaultCount++;
      rcCounts.set(rcLabel, (rcCounts.get(rcLabel) ?? 0) + 1);
      if (rcRows.length < MAX_SAMPLE_ROW_NUMS) rcRows.push(rowNum);
      if (hasSensorId && affectedSensors.size < 12) affectedSensors.add(sensorId);
    }

    const cpuValid = colIdx.cpu_usage >= 0 && !cpuR.missing && !cpuR.invalid;
    const memValid = colIdx.memory_usage >= 0 && !memR.missing && !memR.invalid;
    const latValid = colIdx.latency_ms >= 0 && !latR.missing && !latR.invalid;
    const tempValid = colIdx.temperature_c >= 0 && !tempR.missing && !tempR.invalid;
    const lossValid = colIdx.packet_loss >= 0 && !lossR.missing && !lossR.invalid;
    const rpsValid = colIdx.throughput_rps >= 0 && !rpsR.missing && !rpsR.invalid;
    const errValid = colIdx.error_rate >= 0 && !errR.missing && !errR.invalid;

    if (cpuValid && cpuR.val > t.cpu_max) {
      cpuBreachCount++;
      if (cpuR.val > cpuPeak) cpuPeak = cpuR.val;
      if (cpuSampleRows.length < MAX_SAMPLE_ROW_NUMS) cpuSampleRows.push(rowNum);
    }
    if (memValid && memR.val > t.memory_max) {
      memBreachCount++;
      if (memR.val > memPeak) memPeak = memR.val;
      if (memSampleRows.length < MAX_SAMPLE_ROW_NUMS) memSampleRows.push(rowNum);
    }
    if (latValid && latR.val > t.latency_max_ms) {
      latBreachCount++;
      if (latR.val > latPeak) latPeak = latR.val;
      if (latSampleRows.length < MAX_SAMPLE_ROW_NUMS) latSampleRows.push(rowNum);
    }
    if (tempValid && tempR.val > t.temperature_max_c) {
      tempHighCount++;
      if (tempR.val > tempPeak) tempPeak = tempR.val;
      if (tempHighSampleRows.length < MAX_SAMPLE_ROW_NUMS) tempHighSampleRows.push(rowNum);
      if (hasSensorId && tempHighSensors.size < 8) tempHighSensors.add(sensorId);
      if (hasSensorId && affectedSensors.size < 12) affectedSensors.add(sensorId);
    } else if (tempValid && tempR.val < -5) {
      tempLowCount++;
      if (tempR.val < tempLow) tempLow = tempR.val;
      if (tempLowSampleRows.length < MAX_SAMPLE_ROW_NUMS) tempLowSampleRows.push(rowNum);
      if (hasSensorId && affectedSensors.size < 12) affectedSensors.add(sensorId);
    }
    if (lossValid && lossR.val > t.packet_loss_max) {
      lossBreachCount++;
      if (lossR.val > lossPeak) lossPeak = lossR.val;
      if (lossSampleRows.length < MAX_SAMPLE_ROW_NUMS) lossSampleRows.push(rowNum);
    }
    if (rpsValid && rpsR.val < t.throughput_min_rps) {
      rpsLowCount++;
      if (rpsR.val < rpsLow) rpsLow = rpsR.val;
      if (rpsSampleRows.length < MAX_SAMPLE_ROW_NUMS) rpsSampleRows.push(rowNum);
    }
    if (errValid && errR.val > 1) {
      errRateHighCount++;
      if (errR.val > errRatePeak) errRatePeak = errR.val;
    }

    const explicitAnom =
      colIdx.ground_truth_anomaly >= 0 && parseBoolFlag(cols[colIdx.ground_truth_anomaly]) === true;
    const isAnom =
      explicitAnom ||
      statusFault ||
      latDegFault ||
      latTrendFault ||
      frozenFlag ||
      stuckDur > 0 ||
      rcFault ||
      (cpuValid && cpuR.val > t.cpu_max) ||
      (memValid && memR.val > t.memory_max) ||
      (latValid && latR.val > t.latency_max_ms) ||
      (tempValid && (tempR.val > t.temperature_max_c || tempR.val < -5)) ||
      (lossValid && lossR.val > t.packet_loss_max) ||
      (rpsValid && rpsR.val < t.throughput_min_rps);

    if (isAnom) anomalyCount++;

    const rawTs = colIdx.timestamp >= 0 ? cols[colIdx.timestamp] : '';
    const tsLabel = rawTs ? (rawTs.length > 19 ? rawTs.slice(11, 19) : rawTs) : `#${rowNum}`;
    const errForBucket = colIdx.error_rate >= 0
      ? (errValid ? errR.val : null)
      : (lossValid ? Math.min(100, lossR.val * 0.9) : null);
    pushBucket(
      rowNum,
      tsLabel,
      cpuValid ? cpuR.val : null,
      memValid ? memR.val : null,
      latValid ? latR.val : null,
      rpsValid ? rpsR.val : null,
      errForBucket,
      tempValid ? tempR.val : null,
      isAnom
    );

    // Compact stratified reservoir sample (up to 400 rows total) so backend pipeline catches anomalies even in 1,000,000-row CSVs!
    if (isAnom) {
      seenAnom++;
      if (anomSample.length >= 180) {
        // Thin out by half when full to keep coverage across the whole file, then still consider the new row
        for (let k = anomSample.length - 1; k >= 0; k -= 2) {
          anomSample.splice(k, 1);
        }
        anomStride *= 2;
      }
      if (seenAnom % anomStride === 0 || anomSample.length < 40) {
        anomSample.push(rowToTelemetryRecord(cols, colIdx, rowNum));
      }
    } else {
      seenNormal++;
      if (normalSample.length >= 220) {
        for (let k = normalSample.length - 1; k >= 0; k -= 2) {
          normalSample.splice(k, 1);
        }
        normalStride *= 2;
      }
      if (seenNormal % normalStride === 0 || normalSample.length < 60) {
        normalSample.push(rowToTelemetryRecord(cols, colIdx, rowNum));
      }
    }
  };

  while (offset < totalBytes && !truncatedAtLimit) {
    const end = Math.min(totalBytes, offset + CHUNK_BYTES);
    const ab = await file.slice(offset, end).arrayBuffer();
    const chunk = new Uint8Array(ab);

    let combined: Uint8Array;
    let baseByteOffset: number;
    if (leftoverBytes.length > 0) {
      combined = new Uint8Array(leftoverBytes.length + chunk.length);
      combined.set(leftoverBytes, 0);
      combined.set(chunk, leftoverBytes.length);
      baseByteOffset = offset - leftoverBytes.length;
    } else {
      combined = chunk;
      baseByteOffset = offset;
    }

    let lineStart = 0;
    for (let i = 0; i < combined.length; i++) {
      if (combined[i] === 10) {
        // '\n'
        const lineText = decoder.decode(combined.subarray(lineStart, i));
        processLine(lineText, baseByteOffset + lineStart);
        lineStart = i + 1;
        if (truncatedAtLimit) break;
      }
    }

    leftoverBytes = combined.slice(lineStart);
    offset = end;

    const now = performance.now();
    if (onProgress && (now - lastProgressAt >= 45 || offset >= totalBytes)) {
      lastProgressAt = now;
      onProgress({
        percent: Math.min(99, Math.round((offset / totalBytes) * 100)),
        rowsProcessed: totalRows,
        bytesProcessed: offset,
        totalBytes,
      });
      // Yield to browser paint loop so spinner / progress bar animates smoothly without freezing
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  // Handle final line if file has no trailing newline
  if (!truncatedAtLimit && leftoverBytes.length > 0) {
    const lastText = decoder.decode(leftoverBytes);
    processLine(lastText, totalBytes - leftoverBytes.length);
  }

  if (!headerParsed || totalRows === 0) {
    throw new Error('CSV dataset requires a header row and at least one telemetry data row.');
  }

  // Finalize sentinel end offset for the last page
  if (pageCount < maxPagesCap) {
    pageOffsets[pageCount] = totalBytes;
    pageCount++;
  }

  const trimmedOffsets = pageOffsets.slice(0, pageCount);
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));

  // Finalize chart buckets using exact per-channel valid counts
  const chartBuckets: ChartBucketPoint[] = bucketAgg
    .filter((b) => b.count > 0)
    .map((b) => ({
      label: b.label,
      startRow: b.startRow,
      endRow: b.endRow,
      count: b.count,
      cpu: b.cpuCount > 0 ? Number((b.cpu / b.cpuCount).toFixed(2)) : 0,
      cpuCount: b.cpuCount,
      memory: b.memCount > 0 ? Number((b.memory / b.memCount).toFixed(2)) : 0,
      memCount: b.memCount,
      latency: b.latCount > 0 ? Number((b.latency / b.latCount).toFixed(2)) : 0,
      latCount: b.latCount,
      throughput: b.rpsCount > 0 ? Number((b.throughput / b.rpsCount).toFixed(2)) : 0,
      rpsCount: b.rpsCount,
      errorRate: b.errCount > 0 ? Number((b.errorRate / b.errCount).toFixed(2)) : 0,
      errCount: b.errCount,
      temperature: b.tempCount > 0 ? Number((b.temperature / b.tempCount).toFixed(2)) : 0,
      tempCount: b.tempCount,
      anomalies: b.anomalies,
    }));

  // Combine representative sample (up to 400 rows) ordered cleanly for backend engine
  const combinedSample = [...normalSample, ...anomSample].slice(0, MAX_ANALYSIS_SAMPLE);

  // Build audit findings (all 8 requested sensor columns + core metrics)
  const findings: DatasetAuditFinding[] = [];
  if (cpuBreachCount > 0) {
    findings.push({
      severity: cpuPeak > 90 ? 'critical' : 'warning',
      title: `CPU Overload (${cpuBreachCount.toLocaleString()} rows)`,
      detail: `Peak ${cpuPeak.toFixed(1)}% (>${t.cpu_max}%) e.g. rows ${cpuSampleRows.join(', ')}.`,
      howToFix: 'Throttle runaway CPU jobs, scale workers, or adjust cpu_max in Model & Config.',
    });
  }
  if (memBreachCount > 0) {
    findings.push({
      severity: memPeak > 92 ? 'critical' : 'warning',
      title: `Memory Saturation (${memBreachCount.toLocaleString()} rows)`,
      detail: `Peak ${memPeak.toFixed(1)}% (>${t.memory_max}%) e.g. rows ${memSampleRows.join(', ')}.`,
      howToFix: 'Inspect memory leaks, recycle saturated workers, or enforce cache limits.',
    });
  }
  if (latBreachCount > 0) {
    findings.push({
      severity: latPeak > 250 ? 'critical' : 'warning',
      title: `Latency Degradation (${latBreachCount.toLocaleString()} rows)`,
      detail: `Peak ${latPeak.toFixed(0)}ms (>${t.latency_max_ms}ms) e.g. rows ${latSampleRows.join(', ')}.`,
      howToFix: 'Check slow DB queries, clear connection pool queues, or reroute traffic.',
    });
  }
  if (tempHighCount > 0) {
    findings.push({
      severity: tempPeak > 82 ? 'critical' : 'warning',
      title: `temperature_c Overheat (${tempHighCount.toLocaleString()} rows)`,
      detail: `Peak ${tempPeak.toFixed(1)}°C (>${t.temperature_max_c}°C) on rows ${tempHighSampleRows.join(', ')}${tempHighSensors.size > 0 ? ` · Sensors: ${Array.from(tempHighSensors).join(', ')}` : ''}.`,
      howToFix: 'Check cooling fans/airflow, verify thermal sensor calibration, and rebalance load.',
    });
  }
  if (tempLowCount > 0) {
    findings.push({
      severity: 'warning',
      title: `temperature_c Low / Sensor Fault (${tempLowCount.toLocaleString()} rows)`,
      detail: `Dropped to ${tempLow.toFixed(1)}°C (<-5°C) on rows ${tempLowSampleRows.join(', ')}.`,
      howToFix: 'Verify probe wiring and unit conversion (°C vs raw ADC).',
    });
  }
  if (missingSensorIdCount > 0) {
    findings.push({
      severity: 'warning',
      title: `sensor_id Missing (${missingSensorIdCount.toLocaleString()} rows)`,
      detail: `Blank sensor_id on rows ${missingSensorIdRows.join(', ')}.`,
      howToFix: 'Assign unique sensor_id values on every row for accurate hardware traceability.',
    });
  }
  if (affectedSensors.size > 0) {
    findings.push({
      severity: 'critical',
      title: `Affected sensor_id (${affectedSensors.size} probe${affectedSensors.size === 1 ? '' : 's'})`,
      detail: `Faults reported on sensor(s): ${Array.from(affectedSensors).join(', ')}.`,
      howToFix: 'Inspect, recalibrate, or restart collectors on these sensor probes immediately.',
    });
  }
  if (statusFaultCount > 0) {
    findings.push({
      severity: 'critical',
      title: `sensor_status Problem (${statusFaultCount.toLocaleString()} rows)`,
      detail: `Status [${Array.from(statusFaultVals).join(', ')}] e.g. rows ${statusFaultRows.join(', ')}.`,
      howToFix: 'Restart failing sensor agent and check probe connectivity.',
    });
  }
  if (latDegCount > 0) {
    findings.push({
      severity: latDegCount >= 3 ? 'critical' : 'warning',
      title: `latency_degradation Detected (${latDegCount.toLocaleString()} rows)`,
      detail: `Values [${Array.from(latDegVals).join(', ')}] e.g. rows ${latDegRows.join(', ')}.`,
      howToFix: 'Check slow DB/API queries, connection pool saturation, and queue backpressure.',
    });
  }
  if (latTrendCount > 0) {
    findings.push({
      severity: 'warning',
      title: `latency_trend Rising / Degrading (${latTrendCount.toLocaleString()} rows)`,
      detail: `Trend [${Array.from(latTrendVals).join(', ')}] e.g. rows ${latTrendRows.join(', ')}.`,
      howToFix: 'Investigate gradual memory leaks or growing request queues.',
    });
  }
  if (frozenCount > 0) {
    findings.push({
      severity: 'critical',
      title: `frozen_sensor_detected (${frozenCount.toLocaleString()} rows)`,
      detail: `Flagged on rows ${frozenRows.join(', ')}${frozenSensors.size > 0 ? ` · Sensors: ${Array.from(frozenSensors).join(', ')}` : ''}.`,
      howToFix: 'Restart collector daemon on the frozen probe and quarantine stale readings.',
    });
  }
  if (stuckDurCount > 0) {
    findings.push({
      severity: stuckDurMax >= 30 ? 'critical' : 'warning',
      title: `stuck_duration_seconds > 0 (${stuckDurCount.toLocaleString()} rows)`,
      detail: `Max stuck ${stuckDurMax.toFixed(0)}s e.g. rows ${stuckRows.join(', ')}${stuckSensors.size > 0 ? ` · Sensors: ${Array.from(stuckSensors).join(', ')}` : ''}.`,
      howToFix: 'Check probe polling intervals and daemon hang logs.',
    });
  }
  if (rcFaultCount > 0) {
    const topLabels = Array.from(rcCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([lbl, cnt]) => `${lbl} (${cnt.toLocaleString()})`)
      .join(', ');
    findings.push({
      severity: 'critical',
      title: `root_cause_label Faults (${rcFaultCount.toLocaleString()} rows)`,
      detail: `Reported label(s): ${topLabels} e.g. rows ${rcRows.join(', ')}.`,
      howToFix: 'Review labeled failure causes in Investigation & Recommendations panels.',
    });
  }
  if (lossBreachCount > 0) {
    findings.push({
      severity: lossPeak > 10 ? 'critical' : 'warning',
      title: `Packet Loss Spike (${lossBreachCount.toLocaleString()} rows)`,
      detail: `Peak ${lossPeak.toFixed(2)}% (>${t.packet_loss_max}%) e.g. rows ${lossSampleRows.join(', ')}.`,
      howToFix: 'Check NIC ring buffers and switch port errors.',
    });
  }
  if (rpsLowCount > 0) {
    findings.push({
      severity: rpsLow < 120 ? 'critical' : 'warning',
      title: `Throughput Collapse (${rpsLowCount.toLocaleString()} rows)`,
      detail: `Lowest ${rpsLow.toFixed(1)} rps (<${t.throughput_min_rps} rps) e.g. rows ${rpsSampleRows.join(', ')}.`,
      howToFix: 'Clear downstream lock/queue contention and scale replicas.',
    });
  }
  if (errRateHighCount > 0) {
    findings.push({
      severity: errRatePeak > 5 ? 'critical' : 'warning',
      title: `Error Rate Elevated (${errRateHighCount.toLocaleString()} rows)`,
      detail: `Peak ${errRatePeak.toFixed(2)}% error rate (>1%).`,
      howToFix: 'Inspect API 5xx logs and upstream timeout thresholds.',
    });
  }
  if (missingCells > 0 || invalidRows > 0) {
    findings.push({
      severity: 'info',
      title: `Data Quality Handled (${missingCells.toLocaleString()} missing · ${invalidRows.toLocaleString()} invalid rows)`,
      detail: `Safely normalized/repaired ${repairedCells.toLocaleString()} invalid or out-of-range cells so processing never crashes.`,
      howToFix: 'Inspect highlighted rows in the paginated table below if you want to clean the source file.',
    });
  }
  if (truncatedAtLimit) {
    findings.push({
      severity: 'info',
      title: `Reached ${MAX_CSV_RECORDS.toLocaleString()}-row Limit`,
      detail: `Parsed the first ${MAX_CSV_RECORDS.toLocaleString()} records safely. Remaining trailing rows were skipped.`,
      howToFix: 'Split files larger than 10,00,000 rows into separate batches.',
    });
  }

  onProgress?.({
    percent: 100,
    rowsProcessed: totalRows,
    bytesProcessed: totalBytes,
    totalBytes,
  });

  return {
    fileName,
    fileSizeBytes: totalBytes,
    delimiter,
    headers,
    totalColumns,
    totalRows,
    validRows,
    invalidRows,
    missingCells,
    repairedCells,
    anomalyCount,
    truncatedAtLimit,
    hasErrorRateColumn: colIdx.error_rate >= 0,
    columnSummary: {
      hasCpu: colIdx.cpu_usage >= 0,
      hasMemory: colIdx.memory_usage >= 0,
      hasLatency: colIdx.latency_ms >= 0,
      hasTemp: colIdx.temperature_c >= 0,
      hasLoss: colIdx.packet_loss >= 0,
      hasThroughput: colIdx.throughput_rps >= 0,
      hasErrorRate: colIdx.error_rate >= 0,
      hasSensorId: colIdx.sensor_id >= 0,
      hasSensorStatus: colIdx.sensor_status >= 0,
      hasLatDeg: colIdx.latency_degradation >= 0,
      hasLatTrend: colIdx.latency_trend >= 0,
      hasFrozen: colIdx.frozen_sensor_detected >= 0,
      hasStuckDur: colIdx.stuck_duration_seconds >= 0,
      hasRootCause: colIdx.root_cause_label >= 0,
    },
    pageByteOffsets: trimmedOffsets,
    fileRef: file,
    totalPages,
    chartBuckets,
    analysisRecords: combinedSample,
    auditFindings: findings,
    errorSamples,
  };
}

/**
 * Load ONLY the requested 100-row page straight from disk/Blob byte offsets (< 2ms even on a 1,000,000-row CSV!).
 */
export async function readCsvPage(
  dataset: CsvStreamResult,
  pageIndexZeroBased: number,
  thresholds?: DetectorConfig['thresholds']
): Promise<ParsedRowPreview[]> {
  const safePage = Math.max(0, Math.min(dataset.totalPages - 1, pageIndexZeroBased));
  const startByte = dataset.pageByteOffsets[safePage] ?? 0;
  const endByte = dataset.pageByteOffsets[safePage + 1] ?? dataset.fileSizeBytes;
  if (endByte <= startByte) return [];

  const t = thresholds ?? {
    cpu_max: 82,
    memory_max: 84,
    latency_max_ms: 145,
    temperature_max_c: 74,
    packet_loss_max: 3.5,
    throughput_min_rps: 220,
    stuck_window: 6,
    stuck_epsilon: 0.0001,
  };

  const text = await dataset.fileRef.slice(startByte, endByte).text();
  const lines = text.split(/\r?\n/);
  const colIdx = buildColumnIndexes(dataset.headers);
  const rows: ParsedRowPreview[] = [];

  for (let i = 0; i < lines.length && rows.length < PAGE_SIZE; i++) {
    const rawLine = lines[i];
    if (!rawLine || rawLine.trim().length === 0) continue;
    const cells = splitCsvLineFast(rawLine, dataset.delimiter);
    const hasMissing =
      cells.length < dataset.totalColumns ||
      cells.some((c, idx) => idx !== colIdx.anomaly_type && isBlankString(c));

    // Pad missing trailing columns so table columns stay perfectly aligned
    while (cells.length < dataset.totalColumns) cells.push('');

    const cpu = colIdx.cpu_usage >= 0 ? parseNumFast(cells[colIdx.cpu_usage], 42, 0, 100) : null;
    const mem = colIdx.memory_usage >= 0 ? parseNumFast(cells[colIdx.memory_usage], 52, 0, 100) : null;
    const lat = colIdx.latency_ms >= 0 ? parseNumFast(cells[colIdx.latency_ms], 35, 0, 60000) : null;
    const temp = colIdx.temperature_c >= 0 ? parseNumFast(cells[colIdx.temperature_c], 51, -20, 150) : null;
    const loss = colIdx.packet_loss >= 0 ? parseNumFast(cells[colIdx.packet_loss], 0.15, 0, 100) : null;
    const rps = colIdx.throughput_rps >= 0 ? parseNumFast(cells[colIdx.throughput_rps], 420, 0, 1_000_000) : null;

    const isInvalid = Boolean(
      cpu?.invalid || mem?.invalid || lat?.invalid || temp?.invalid || loss?.invalid || rps?.invalid
    );

    const stuckDurVal =
      colIdx.stuck_duration_seconds >= 0 && !isBlankString(cells[colIdx.stuck_duration_seconds])
        ? Number(cells[colIdx.stuck_duration_seconds].replace(/[s\s]/gi, ''))
        : 0;

    const isAnomaly =
      (colIdx.ground_truth_anomaly >= 0 && parseBoolFlag(cells[colIdx.ground_truth_anomaly]) === true) ||
      (colIdx.sensor_status >= 0 && isFaultySensorStatus(cells[colIdx.sensor_status])) ||
      (colIdx.latency_degradation >= 0 && isLatencyDegradationFault(cells[colIdx.latency_degradation])) ||
      (colIdx.latency_trend >= 0 && isLatencyTrendFault(cells[colIdx.latency_trend])) ||
      (colIdx.frozen_sensor_detected >= 0 && parseBoolFlag(cells[colIdx.frozen_sensor_detected]) === true) ||
      (Number.isFinite(stuckDurVal) && stuckDurVal > 0) ||
      (colIdx.root_cause_label >= 0 && isRootCauseLabelFault(cells[colIdx.root_cause_label])) ||
      (cpu !== null && !cpu.missing && !cpu.invalid && cpu.val > t.cpu_max) ||
      (mem !== null && !mem.missing && !mem.invalid && mem.val > t.memory_max) ||
      (lat !== null && !lat.missing && !lat.invalid && lat.val > t.latency_max_ms) ||
      (temp !== null && !temp.missing && !temp.invalid && (temp.val > t.temperature_max_c || temp.val < -5)) ||
      (loss !== null && !loss.missing && !loss.invalid && loss.val > t.packet_loss_max) ||
      (rps !== null && !rps.missing && !rps.invalid && rps.val < t.throughput_min_rps);

    rows.push({
      rowNumber: safePage * PAGE_SIZE + rows.length + 1,
      cells,
      isAnomaly,
      isInvalid,
      hasMissing,
    });
  }

  return rows;
}
