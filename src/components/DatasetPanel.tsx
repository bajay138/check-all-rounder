import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  FileCode2,
  FileSpreadsheet,
  FolderArchive,
  Layers,
  Loader2,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import type { DetectorConfig, TelemetryRecord } from '../types/telemetry';
import {
  FILE_ACCEPT_ATTR,
  SUPPORTED_FORMATS_LABEL,
  parseDatasetFile,
  type DatasetProgressUpdate,
  type InferredColumnType,
  type UnifiedDatasetResult,
} from '../utils/datasetParser';
import { MAX_CSV_RECORDS } from '../utils/streamingCsv';
import CsvDataTable from './CsvDataTable';
import CsvUploadCharts from './CsvUploadCharts';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildXmlFromRecords(records: TelemetryRecord[]): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<telemetry>'];
  for (const r of records) {
    lines.push('  <record>');
    lines.push(`    <timestamp>${escapeXml(r.timestamp)}</timestamp>`);
    lines.push(`    <node_id>${escapeXml(r.node_id)}</node_id>`);
    lines.push(`    <cpu_usage>${r.cpu_usage}</cpu_usage>`);
    lines.push(`    <memory_usage>${r.memory_usage}</memory_usage>`);
    lines.push(`    <latency_ms>${r.latency_ms}</latency_ms>`);
    lines.push(`    <temperature_c>${r.temperature_c}</temperature_c>`);
    lines.push(`    <packet_loss>${r.packet_loss}</packet_loss>`);
    lines.push(`    <throughput_rps>${r.throughput_rps}</throughput_rps>`);
    lines.push(`    <ground_truth_anomaly>${Boolean(r.ground_truth_anomaly)}</ground_truth_anomaly>`);
    if (r.anomaly_type) {
      lines.push(`    <anomaly_type>${escapeXml(r.anomaly_type)}</anomaly_type>`);
    }
    lines.push('  </record>');
  }
  lines.push('</telemetry>');
  return lines.join('\n');
}

function getColumnTypeBadgeClass(dt: InferredColumnType): string {
  switch (dt) {
    case 'integer':
    case 'number':
      return 'border-amber-300/35 bg-amber-300/10 text-amber-200';
    case 'boolean':
      return 'border-amber-200/35 bg-amber-200/10 text-amber-100';
    case 'datetime':
      return 'border-amber-400/35 bg-amber-400/10 text-amber-300';
    case 'mixed':
      return 'border-amber-500/45 bg-amber-500/15 text-amber-300';
    case 'empty':
      return 'border-white/15 bg-white/5 text-stone-400';
    default:
      return 'border-white/15 bg-black/55 text-stone-200';
  }
}

function getDetectionMethodLabel(method: UnifiedDatasetResult['detectionMethod']): string {
  switch (method) {
    case 'binary-signature':
      return 'Binary Signature';
    case 'content-sniff':
      return 'Content Sniff';
    default:
      return 'File Extension';
  }
}

function safeArrayMax(nums: number[]): number {
  if (nums.length === 0) return 0;
  let max = nums[0];
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] > max) max = nums[i];
  }
  return max;
}

function safeArrayMin(nums: number[]): number {
  if (nums.length === 0) return 0;
  let min = nums[0];
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] < min) min = nums[i];
  }
  return min;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface DatasetPanelProps {
  busy: boolean;
  currentBufferSize: number;
  thresholds?: DetectorConfig['thresholds'];
  onImportDataset: (
    records: TelemetryRecord[],
    options: { replaceBuffer: boolean; refitBaseline: boolean }
  ) => Promise<void>;
}

const SAMPLE_CSV = `timestamp,node_id,cpu_usage,memory_usage,latency_ms,temperature_c,packet_loss,throughput_rps,ground_truth_anomaly,anomaly_type
2026-12-18T08:00:00Z,cluster-node-01,41.2,52.1,34.5,51.2,0.12,425.0,false,
2026-12-18T08:00:05Z,cluster-node-01,42.8,52.4,35.2,51.4,0.15,431.0,false,
2026-12-18T08:00:10Z,cluster-node-01,40.5,51.9,33.8,51.1,0.10,418.5,false,
2026-12-18T08:00:15Z,cluster-node-01,43.1,53.0,36.1,51.6,0.18,429.0,false,
2026-12-18T08:00:20Z,cluster-node-01,41.9,52.6,34.9,51.3,0.11,422.0,false,
2026-12-18T08:00:25Z,cluster-node-01,42.0,52.8,35.0,51.5,0.14,426.0,false,
2026-12-18T08:00:30Z,cluster-node-01,41.5,52.3,34.2,51.2,0.13,424.5,false,
2026-12-18T08:00:35Z,cluster-node-01,43.4,53.2,36.5,51.8,0.16,430.2,false,
2026-12-18T08:00:40Z,cluster-node-01,42.2,52.7,35.4,51.4,0.12,421.8,false,
2026-12-18T08:00:45Z,cluster-node-01,41.0,52.0,33.9,51.0,0.11,419.4,false,
2026-12-18T08:00:50Z,cluster-node-01,42.7,52.9,35.8,51.7,0.15,428.1,false,
2026-12-18T08:00:55Z,cluster-node-01,41.8,52.5,34.6,51.3,0.13,423.6,false,
2026-12-18T08:01:00Z,cluster-node-01,42.5,53.1,35.1,51.6,0.14,427.0,false,
2026-12-18T08:01:05Z,cluster-node-01,41.3,52.2,34.0,51.1,0.12,420.5,false,
2026-12-18T08:01:10Z,cluster-node-01,43.0,52.9,36.0,51.7,0.15,429.8,false,
2026-12-18T08:01:15Z,cluster-node-01,94.6,86.4,248.0,78.2,4.8,175.0,true,sudden_spike
2026-12-18T08:01:20Z,cluster-node-01,96.1,88.1,264.5,79.5,5.2,162.0,true,sudden_spike
2026-12-18T08:01:25Z,cluster-node-01,95.4,87.5,259.0,79.1,4.9,168.5,true,sudden_spike
2026-12-18T08:01:30Z,cluster-node-01,93.8,85.9,241.2,77.8,4.4,180.0,true,sudden_spike
2026-12-18T08:01:35Z,cluster-node-01,42.1,52.6,35.2,51.5,0.14,424.0,false,
2026-12-18T08:01:40Z,cluster-node-01,41.7,52.3,34.4,51.2,0.12,422.5,false,
2026-12-18T08:01:45Z,cluster-node-01,42.4,52.8,35.0,51.4,0.13,425.1,false,`;

function parseBool(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes' || s === 'anomaly' || s === 'y';
  }
  return false;
}

function parseOptionalBool(val: unknown): boolean | null {
  if (val === undefined || val === null || String(val).trim() === '') return null;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const s = String(val).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'frozen', 'stuck', 'detected', 'fault', 'anomaly'].includes(s)) {
    return true;
  }
  if (['false', '0', 'no', 'n', 'normal', 'ok', 'none', 'healthy'].includes(s)) {
    return false;
  }
  return null;
}

function parseOptionalString(val: unknown, maxLen = 96): string | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s || s.toLowerCase() === 'null' || s.toLowerCase() === 'none') return null;
  return s.slice(0, maxLen);
}

function parseOptionalDiagnosticValue(val: unknown): boolean | number | string | null {
  if (val === undefined || val === null || String(val).trim() === '') return null;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const s = String(val).trim();
  if (s.toLowerCase() === 'null') return null;
  const lower = s.toLowerCase();
  if (lower === 'true' || lower === 'yes' || lower === 'y') return true;
  if (lower === 'false' || lower === 'no' || lower === 'n') return false;
  const num = Number(s.replace(/[%ms\s]/gi, ''));
  if (Number.isFinite(num) && /^[-+]?\d+(\.\d+)?\s*(%|ms)?$/i.test(s)) return num;
  return s.slice(0, 64);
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
  if (NORMAL_STATUS_TOKENS.has(s)) return false;
  return true;
}

function isLatencyDegradationFault(val?: boolean | number | string | null): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val > 0;
  const s = String(val).trim().toLowerCase();
  if (!s || ['false', '0', 'no', 'none', 'normal', 'healthy', 'nominal', 'ok', 'stable'].includes(s)) {
    return false;
  }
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
  if (!s || ['none', 'null', 'normal', 'nominal', 'ok', 'healthy', 'no_anomaly', 'no anomaly', 'n/a', '-'].includes(s)) {
    return false;
  }
  return true;
}

function detectCsvDelimiter(headerLine: string): string {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      if (inQuotes && headerLine[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) {
      counts[ch]++;
    }
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t';
  return ',';
}

function splitCsvLine(line: string, delimiter = ','): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function extractCsvRows(lines: string[]): { headers: string[]; rows: string[][] } {
  let startIdx = 0;
  let explicitDelimiter: string | null = null;
  const sepMatch = lines[0]?.match(/^sep=(.)$/i);
  if (sepMatch) {
    explicitDelimiter = sepMatch[1];
    startIdx = 1;
  }
  const csvLines = lines.slice(startIdx);
  if (csvLines.length < 2) {
    throw new Error('CSV dataset requires a header row and at least one telemetry data row.');
  }
  const delimiter = explicitDelimiter ?? detectCsvDelimiter(csvLines[0]);
  const headers = splitCsvLine(csvLines[0], delimiter);
  const rows = csvLines.slice(1).map((line) => splitCsvLine(line, delimiter));
  return { headers, rows };
}

const HEADER_ALIASES: Record<string, keyof TelemetryRecord> = {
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
  latency_ms: 'latency_ms',
  latency: 'latency_ms',
  response_time: 'latency_ms',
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
    .replace(/[\(\)\[\]%°]/g, '')
    .trim()
    .replace(/[\s.-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  if (HEADER_ALIASES[cleaned]) return HEADER_ALIASES[cleaned];
  const strippedUnit = cleaned.replace(/_(pct|percent|ms|c|rps)$/, '');
  return HEADER_ALIASES[strippedUnit] || cleaned;
}

function coerceRecord(obj: Record<string, unknown>, idx: number): TelemetryRecord {
  const mapped: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const canonical = normalizeHeaderKey(k);
    mapped[canonical || k.trim()] = v;
  }

  const readNum = (field: string, fallback: number, min: number, max: number): number => {
    const raw = mapped[field];
    if (raw === undefined || raw === null || raw === '') return fallback;
    const num = Number(raw);
    if (!Number.isFinite(num) || num < min || num > max) {
      throw new Error(`Row ${idx + 1}: invalid '${field}' value '${String(raw)}'`);
    }
    return num;
  };

  if (
    mapped.cpu_usage === undefined &&
    mapped.memory_usage === undefined &&
    mapped.latency_ms === undefined &&
    mapped.temperature_c === undefined &&
    mapped.sensor_status === undefined &&
    mapped.frozen_sensor_detected === undefined &&
    mapped.stuck_duration_seconds === undefined &&
    mapped.latency_degradation === undefined &&
    mapped.latency_trend === undefined &&
    mapped.root_cause_label === undefined
  ) {
    throw new Error(
      `Row ${idx + 1}: missing telemetry columns (expected cpu_usage, memory_usage, latency_ms, temperature_c, sensor_status, etc.)`
    );
  }

  const stuckDurRaw = mapped.stuck_duration_seconds;
  let stuckDuration: number | null = null;
  if (stuckDurRaw !== undefined && stuckDurRaw !== null && String(stuckDurRaw).trim() !== '') {
    const d = Number(String(stuckDurRaw).replace(/[s\s]/gi, ''));
    if (!Number.isFinite(d) || d < 0) {
      throw new Error(`Row ${idx + 1}: invalid 'stuck_duration_seconds' value '${String(stuckDurRaw)}'`);
    }
    stuckDuration = d;
  }

  const sensorIdRaw = mapped.sensor_id;
  const hasSensorIdCol = 'sensor_id' in mapped;
  const sensorId = parseOptionalString(sensorIdRaw, 64);
  const sensorStatus = parseOptionalString(mapped.sensor_status, 64);
  const latencyDegradation = parseOptionalDiagnosticValue(mapped.latency_degradation);
  const latencyTrend = (() => {
    const v = parseOptionalDiagnosticValue(mapped.latency_trend);
    return typeof v === 'boolean' ? (v ? 'degrading' : 'stable') : v;
  })();
  const frozenSensor = parseOptionalBool(mapped.frozen_sensor_detected);
  const rootCauseLabel = parseOptionalString(mapped.root_cause_label, 96);

  const inferredAnomaly =
    parseBool(mapped.ground_truth_anomaly) ||
    isFaultySensorStatus(sensorStatus) ||
    isLatencyDegradationFault(latencyDegradation) ||
    isLatencyTrendFault(latencyTrend) ||
    frozenSensor === true ||
    (stuckDuration !== null && stuckDuration > 0) ||
    isRootCauseLabelFault(rootCauseLabel);

  const baseTs = new Date(Date.now() - (50 - idx) * 5000).toISOString();
  return {
    timestamp:
      typeof mapped.timestamp === 'string' && mapped.timestamp.trim().length > 0
        ? mapped.timestamp.trim()
        : baseTs,
    node_id:
      typeof mapped.node_id === 'string' && mapped.node_id.trim().length > 0
        ? mapped.node_id.trim().slice(0, 64)
        : 'cluster-node-01',
    cpu_usage: readNum('cpu_usage', 42, 0, 100),
    memory_usage: readNum('memory_usage', 52, 0, 100),
    latency_ms: readNum('latency_ms', 35, 0, 60000),
    temperature_c: readNum('temperature_c', 51, -20, 150),
    packet_loss: readNum('packet_loss', 0.15, 0, 100),
    throughput_rps: readNum('throughput_rps', 420, 0, 1000000),
    ground_truth_anomaly: inferredAnomaly,
    anomaly_type:
      typeof mapped.anomaly_type === 'string' && mapped.anomaly_type.trim().length > 0
        ? mapped.anomaly_type.trim()
        : rootCauseLabel && isRootCauseLabelFault(rootCauseLabel)
          ? rootCauseLabel
          : null,
    ...(hasSensorIdCol ? { sensor_id: sensorId } : {}),
    ...(sensorStatus !== null ? { sensor_status: sensorStatus } : {}),
    ...(latencyDegradation !== null ? { latency_degradation: latencyDegradation } : {}),
    ...(latencyTrend !== null ? { latency_trend: latencyTrend } : {}),
    ...(frozenSensor !== null ? { frozen_sensor_detected: frozenSensor } : {}),
    ...(stuckDuration !== null ? { stuck_duration_seconds: stuckDuration } : {}),
    ...(rootCauseLabel !== null ? { root_cause_label: rootCauseLabel } : {}),
  };
}

function splitTopLevelTuples(valuesSection: string): string[] {
  const tuples: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  let start = -1;

  for (let i = 0; i < valuesSection.length; i++) {
    const ch = valuesSection[i];
    const next = valuesSection[i + 1];

    if (inSingle) {
      if (ch === "'" && next === "'") {
        i++;
      } else if (ch === '\\' && next) {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (inDouble) {
      if (ch === '"' && next === '"') {
        i++;
      } else if (ch === '\\' && next) {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '(') {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0 && start !== -1) {
        tuples.push(valuesSection.slice(start, i));
        start = -1;
      }
    } else if (ch === ';' && depth === 0) {
      break;
    }
  }
  return tuples;
}

function parseSqlValuesList(tupleStr: string): unknown[] {
  const values: unknown[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let wasQuoted = false;

  const pushToken = () => {
    const raw = cur.trim();
    if (wasQuoted) {
      values.push(cur);
    } else if (raw.length === 0 || /^null$/i.test(raw)) {
      values.push(null);
    } else if (/^true$/i.test(raw)) {
      values.push(true);
    } else if (/^false$/i.test(raw)) {
      values.push(false);
    } else if (/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw)) {
      values.push(Number(raw));
    } else {
      values.push(raw);
    }
    cur = '';
    wasQuoted = false;
  };

  for (let i = 0; i < tupleStr.length; i++) {
    const ch = tupleStr[i];
    const next = tupleStr[i + 1];

    if (inSingle) {
      if (ch === "'" && next === "'") {
        cur += "'";
        i++;
      } else if (ch === '\\' && next) {
        cur += next;
        i++;
      } else if (ch === "'") {
        inSingle = false;
      } else {
        cur += ch;
      }
      continue;
    }

    if (inDouble) {
      if (ch === '"' && next === '"') {
        cur += '"';
        i++;
      } else if (ch === '\\' && next) {
        cur += next;
        i++;
      } else if (ch === '"') {
        inDouble = false;
      } else {
        cur += ch;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      wasQuoted = true;
      cur = '';
    } else if (ch === '"') {
      inDouble = true;
      wasQuoted = true;
      cur = '';
    } else if (ch === ',') {
      pushToken();
    } else {
      cur += ch;
    }
  }
  pushToken();
  return values;
}

function stripSqlComments(sql: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i++;
      } else if (ch === '\\' && next) {
        out += next;
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '"' && next === '"') {
        out += next;
        i++;
      } else if (ch === '\\' && next) {
        out += next;
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      out += ch;
    } else if (ch === '"') {
      inDouble = true;
      out += ch;
    } else if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      out += '\n';
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length - 1 && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i++;
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out;
}

const DEFAULT_SQL_COLUMN_ORDER: Record<number, string[]> = {
  10: [
    'timestamp',
    'node_id',
    'cpu_usage',
    'memory_usage',
    'latency_ms',
    'temperature_c',
    'packet_loss',
    'throughput_rps',
    'ground_truth_anomaly',
    'anomaly_type',
  ],
  9: [
    'timestamp',
    'node_id',
    'cpu_usage',
    'memory_usage',
    'latency_ms',
    'temperature_c',
    'packet_loss',
    'throughput_rps',
    'ground_truth_anomaly',
  ],
  8: [
    'timestamp',
    'node_id',
    'cpu_usage',
    'memory_usage',
    'latency_ms',
    'temperature_c',
    'packet_loss',
    'throughput_rps',
  ],
  7: [
    'node_id',
    'cpu_usage',
    'memory_usage',
    'latency_ms',
    'temperature_c',
    'packet_loss',
    'throughput_rps',
  ],
  6: [
    'cpu_usage',
    'memory_usage',
    'latency_ms',
    'temperature_c',
    'packet_loss',
    'throughput_rps',
  ],
};

function parseSqlDataset(raw: string): TelemetryRecord[] {
  const cleaned = stripSqlComments(raw);
  const insertRegex =
    /\bINSERT\s+(?:IGNORE\s+)?INTO\s+(?:[`"\[]?[\w.-]+[`"\]]?(?:\s*\.\s*[`"\[]?[\w.-]+[`"\]]?)?)\s*(?:\(([^)]+)\))?\s*VALUES\s*/gi;

  const records: TelemetryRecord[] = [];
  let match: RegExpExecArray | null;

  while ((match = insertRegex.exec(cleaned)) !== null) {
    const rawCols = match[1]
      ? match[1].split(',').map((c) => c.trim().replace(/^[`"\[]|[`"\]]$/g, ''))
      : null;

    const rest = cleaned.slice(insertRegex.lastIndex);
    const tuples = splitTopLevelTuples(rest);

    for (const tuple of tuples) {
      const vals = parseSqlValuesList(tuple);
      const cols = rawCols || DEFAULT_SQL_COLUMN_ORDER[vals.length];
      if (!cols) {
        throw new Error(
          `SQL row ${records.length + 1}: omit column list only when providing 6-10 standard columns (got ${vals.length}).`
        );
      }
      const obj: Record<string, unknown> = {};
      cols.forEach((col, cIdx) => {
        obj[col] = vals[cIdx];
      });
      records.push(coerceRecord(obj, records.length));
    }
  }

  if (records.length === 0) {
    throw new Error(
      'No valid SQL INSERT INTO ... VALUES (...) telemetry rows found. Check table columns and VALUES syntax.'
    );
  }
  return records;
}

function buildSqlFromRecords(records: TelemetryRecord[]): string {
  const hasExtended = records.some(
    (r) =>
      r.sensor_id !== undefined ||
      r.sensor_status !== undefined ||
      r.latency_degradation !== undefined ||
      r.latency_trend !== undefined ||
      r.frozen_sensor_detected !== undefined ||
      r.stuck_duration_seconds !== undefined ||
      r.root_cause_label !== undefined
  );
  const esc = (s: string) => `'${s.replace(/'/g, "''")}'`;

  if (!hasExtended) {
    const ddl = `CREATE TABLE IF NOT EXISTS telemetry_records (
  timestamp VARCHAR(64),
  node_id VARCHAR(64),
  cpu_usage DOUBLE PRECISION,
  memory_usage DOUBLE PRECISION,
  latency_ms DOUBLE PRECISION,
  temperature_c DOUBLE PRECISION,
  packet_loss DOUBLE PRECISION,
  throughput_rps DOUBLE PRECISION,
  ground_truth_anomaly BOOLEAN,
  anomaly_type VARCHAR(64)
);`;
    const rows = records.map(
      (r) =>
        `(${esc(r.timestamp)}, ${esc(r.node_id)}, ${r.cpu_usage}, ${r.memory_usage}, ${r.latency_ms}, ${r.temperature_c}, ${r.packet_loss}, ${r.throughput_rps}, ${r.ground_truth_anomaly ? 'true' : 'false'}, ${r.anomaly_type ? esc(r.anomaly_type) : 'NULL'})`
    );
    return `${ddl}\n\nINSERT INTO telemetry_records (timestamp, node_id, cpu_usage, memory_usage, latency_ms, temperature_c, packet_loss, throughput_rps, ground_truth_anomaly, anomaly_type) VALUES\n${rows.join(',\n')};`;
  }

  const ddl = `CREATE TABLE IF NOT EXISTS telemetry_records (
  timestamp VARCHAR(64),
  node_id VARCHAR(64),
  sensor_id VARCHAR(64),
  sensor_status VARCHAR(64),
  cpu_usage DOUBLE PRECISION,
  memory_usage DOUBLE PRECISION,
  latency_ms DOUBLE PRECISION,
  latency_degradation VARCHAR(64),
  latency_trend VARCHAR(64),
  temperature_c DOUBLE PRECISION,
  packet_loss DOUBLE PRECISION,
  throughput_rps DOUBLE PRECISION,
  frozen_sensor_detected BOOLEAN,
  stuck_duration_seconds DOUBLE PRECISION,
  root_cause_label VARCHAR(96),
  ground_truth_anomaly BOOLEAN,
  anomaly_type VARCHAR(64)
);`;
  const rows = records.map(
    (r) =>
      `(${esc(r.timestamp)}, ${esc(r.node_id)}, ${r.sensor_id ? esc(r.sensor_id) : 'NULL'}, ${r.sensor_status ? esc(r.sensor_status) : 'NULL'}, ${r.cpu_usage}, ${r.memory_usage}, ${r.latency_ms}, ${r.latency_degradation !== undefined && r.latency_degradation !== null ? esc(String(r.latency_degradation)) : 'NULL'}, ${r.latency_trend !== undefined && r.latency_trend !== null ? esc(String(r.latency_trend)) : 'NULL'}, ${r.temperature_c}, ${r.packet_loss}, ${r.throughput_rps}, ${r.frozen_sensor_detected ? 'true' : 'false'}, ${r.stuck_duration_seconds ?? 0}, ${r.root_cause_label ? esc(r.root_cause_label) : 'NULL'}, ${r.ground_truth_anomaly ? 'true' : 'false'}, ${r.anomaly_type ? esc(r.anomaly_type) : 'NULL'})`
  );
  return `${ddl}\n\nINSERT INTO telemetry_records (timestamp, node_id, sensor_id, sensor_status, cpu_usage, memory_usage, latency_ms, latency_degradation, latency_trend, temperature_c, packet_loss, throughput_rps, frozen_sensor_detected, stuck_duration_seconds, root_cause_label, ground_truth_anomaly, anomaly_type) VALUES\n${rows.join(',\n')};`;
}

function looksLikeSql(trimmed: string): boolean {
  return /\b(INSERT\s+(?:IGNORE\s+)?INTO|CREATE\s+TABLE|BEGIN\b|DROP\s+TABLE)\b/i.test(trimmed);
}

function parseDatasetText(raw: string): TelemetryRecord[] {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { records?: unknown[] }).records)
        ? (parsed as { records: unknown[] }).records
        : null;
    if (!arr) {
      throw new Error('JSON dataset must be an array of objects or { "records": [...] }.');
    }
    return arr.map((item, idx) => {
      if (!item || typeof item !== 'object') {
        throw new Error(`Row ${idx + 1}: expected a JSON object.`);
      }
      return coerceRecord(item as Record<string, unknown>, idx);
    });
  }

  // SQL (.sql scripts / INSERT INTO ... VALUES statements)
  if (looksLikeSql(trimmed)) {
    return parseSqlDataset(trimmed);
  }

  // Try NDJSON / JSONL
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines[0].startsWith('{')) {
    return lines.map((line, idx) => {
      const obj = JSON.parse(line) as Record<string, unknown>;
      return coerceRecord(obj, idx);
    });
  }

  // CSV parsing (supports comma, semicolon, tab, BOM, and Excel sep= header)
  const { headers, rows } = extractCsvRows(lines);
  return rows.map((cols, idx) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((h, colIdx) => {
      obj[h] = cols[colIdx] ?? '';
    });
    return coerceRecord(obj, idx);
  });
}

function getErrorRemediation(errorMsg: string, raw: string): string[] {
  const lower = errorMsg.toLowerCase();
  const hints: string[] = [];

  if (lower.includes('invalid') && lower.includes('value')) {
    hints.push(
      'Check the flagged row & column for non-numeric text (e.g. "N/A", "NaN", "%") or out-of-range numbers (CPU/Mem/Loss: 0–100, Latency: 0–60000 ms, Temp: -20–150 °C, RPS: 0–1000000).'
    );
    hints.push('Click "Auto-Clean & Fix Dataset" below to automatically clamp out-of-range numbers, repair NaN cells, or drop corrupted rows.');
  } else if (lower.includes('missing telemetry columns')) {
    hints.push(
      'Ensure your header row or keys include at least one core telemetry column: cpu_usage (cpu), memory_usage (mem), or latency_ms (latency).'
    );
    hints.push('Download or load the CSV/JSON/SQL sample template to copy the exact expected schema.');
  } else if (lower.includes('json') || raw.trim().startsWith('[') || raw.trim().startsWith('{')) {
    hints.push(
      'Verify valid JSON syntax: wrap keys and strings in double quotes ("), remove trailing commas before ] or }, and supply either [...] or { "records": [...] }.'
    );
    if (lower.includes('row')) {
      hints.push('Click "Auto-Clean & Fix Dataset" if JSON structure is valid and only row values need repairing.');
    }
  } else if (lower.includes('sql') || looksLikeSql(raw.trim())) {
    hints.push(
      'Include an INSERT INTO telemetry_records (...) VALUES (...); statement with single quotes (\'...\') around strings and NULL or numbers for numeric columns.'
    );
    hints.push('If omitting the column list after table name, supply 6–10 columns in standard order (timestamp, node_id, cpu, mem, latency, temp, loss, rps, label, anomaly_type).');
  } else if (lower.includes('csv')) {
    hints.push(
      'Include a comma-separated header row on line 1 followed by at least one telemetry data row with matching columns.'
    );
  } else {
    hints.push('Inspect the highlighted row syntax or click "Auto-Clean & Fix Dataset" to clean malformed values and normalize timestamps.');
  }

  return hints;
}

function buildCsvFromRecords(records: TelemetryRecord[]): string {
  const hasExtended = records.some(
    (r) =>
      r.sensor_id !== undefined ||
      r.sensor_status !== undefined ||
      r.latency_degradation !== undefined ||
      r.latency_trend !== undefined ||
      r.frozen_sensor_detected !== undefined ||
      r.stuck_duration_seconds !== undefined ||
      r.root_cause_label !== undefined
  );

  if (!hasExtended) {
    const header =
      'timestamp,node_id,cpu_usage,memory_usage,latency_ms,temperature_c,packet_loss,throughput_rps,ground_truth_anomaly,anomaly_type';
    const rows = records.map((r) =>
      [
        r.timestamp,
        r.node_id,
        r.cpu_usage,
        r.memory_usage,
        r.latency_ms,
        r.temperature_c,
        r.packet_loss,
        r.throughput_rps,
        r.ground_truth_anomaly ? 'true' : 'false',
        r.anomaly_type ?? '',
      ].join(',')
    );
    return [header, ...rows].join('\n');
  }

  const header =
    'timestamp,node_id,sensor_id,sensor_status,cpu_usage,memory_usage,latency_ms,latency_degradation,latency_trend,temperature_c,packet_loss,throughput_rps,frozen_sensor_detected,stuck_duration_seconds,root_cause_label,ground_truth_anomaly,anomaly_type';
  const rows = records.map((r) =>
    [
      r.timestamp,
      r.node_id,
      r.sensor_id ?? '',
      r.sensor_status ?? '',
      r.cpu_usage,
      r.memory_usage,
      r.latency_ms,
      r.latency_degradation ?? '',
      r.latency_trend ?? '',
      r.temperature_c,
      r.packet_loss,
      r.throughput_rps,
      r.frozen_sensor_detected === undefined || r.frozen_sensor_detected === null
        ? ''
        : r.frozen_sensor_detected
          ? 'true'
          : 'false',
      r.stuck_duration_seconds ?? '',
      r.root_cause_label ?? '',
      r.ground_truth_anomaly ? 'true' : 'false',
      r.anomaly_type ?? '',
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

function coerceRecordTolerant(
  obj: Record<string, unknown>,
  idx: number
): { record: TelemetryRecord | null; repairedCells: number } {
  const mapped: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const canonical = normalizeHeaderKey(k);
    mapped[canonical || k.trim()] = v;
  }

  const hasAnyCore = [
    'cpu_usage',
    'memory_usage',
    'latency_ms',
    'temperature_c',
    'packet_loss',
    'throughput_rps',
    'sensor_status',
    'frozen_sensor_detected',
    'stuck_duration_seconds',
    'latency_degradation',
    'latency_trend',
    'root_cause_label',
  ].some((k) => mapped[k] !== undefined && mapped[k] !== null && String(mapped[k]).trim() !== '');
  if (!hasAnyCore) {
    return { record: null, repairedCells: 0 };
  }

  let repairedCells = 0;
  const cleanNum = (field: string, fallback: number, min: number, max: number): number => {
    const raw = mapped[field];
    if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
    const stripped = typeof raw === 'string' ? raw.replace(/[%ms°c\s]/gi, '') : raw;
    const num = Number(stripped);
    if (!Number.isFinite(num)) {
      repairedCells++;
      return fallback;
    }
    if (num < min) {
      repairedCells++;
      return min;
    }
    if (num > max) {
      repairedCells++;
      return max;
    }
    return num;
  };

  let stuckDuration: number | null = null;
  if (mapped.stuck_duration_seconds !== undefined && mapped.stuck_duration_seconds !== null && String(mapped.stuck_duration_seconds).trim() !== '') {
    const d = Number(String(mapped.stuck_duration_seconds).replace(/[s\s]/gi, ''));
    if (Number.isFinite(d) && d >= 0) {
      stuckDuration = d;
    } else {
      repairedCells++;
      stuckDuration = 0;
    }
  }

  const hasSensorIdCol = 'sensor_id' in mapped;
  const sensorId = parseOptionalString(mapped.sensor_id, 64);
  const sensorStatus = parseOptionalString(mapped.sensor_status, 64);
  const latencyDegradation = parseOptionalDiagnosticValue(mapped.latency_degradation);
  const latencyTrend = (() => {
    const v = parseOptionalDiagnosticValue(mapped.latency_trend);
    return typeof v === 'boolean' ? (v ? 'degrading' : 'stable') : v;
  })();
  const frozenSensor = parseOptionalBool(mapped.frozen_sensor_detected);
  const rootCauseLabel = parseOptionalString(mapped.root_cause_label, 96);

  const rawGt = mapped.ground_truth_anomaly;
  const hasExplicitGt =
    rawGt !== undefined && rawGt !== null && String(rawGt).trim().length > 0;
  const inferredAnomaly = hasExplicitGt
    ? parseBool(rawGt)
    : isFaultySensorStatus(sensorStatus) ||
      isLatencyDegradationFault(latencyDegradation) ||
      isLatencyTrendFault(latencyTrend) ||
      frozenSensor === true ||
      (stuckDuration !== null && stuckDuration > 0) ||
      isRootCauseLabelFault(rootCauseLabel);

  const baseTs = new Date(Date.now() - (50 - idx) * 5000).toISOString();
  const rawTs = typeof mapped.timestamp === 'string' ? mapped.timestamp.trim() : '';
  const parsedTsMs = rawTs ? Date.parse(rawTs) : NaN;
  const timestamp = Number.isFinite(parsedTsMs) ? new Date(parsedTsMs).toISOString() : baseTs;
  if (rawTs && !Number.isFinite(parsedTsMs)) repairedCells++;

  return {
    repairedCells,
    record: {
      timestamp,
      node_id:
        typeof mapped.node_id === 'string' && mapped.node_id.trim().length > 0
          ? mapped.node_id.trim().slice(0, 64)
          : 'cluster-node-01',
      cpu_usage: cleanNum('cpu_usage', 42, 0, 100),
      memory_usage: cleanNum('memory_usage', 52, 0, 100),
      latency_ms: cleanNum('latency_ms', 35, 0, 60000),
      temperature_c: cleanNum('temperature_c', 51, -20, 150),
      packet_loss: cleanNum('packet_loss', 0.15, 0, 100),
      throughput_rps: cleanNum('throughput_rps', 420, 0, 1000000),
      ground_truth_anomaly: inferredAnomaly,
      anomaly_type:
        typeof mapped.anomaly_type === 'string' && mapped.anomaly_type.trim().length > 0
          ? mapped.anomaly_type.trim()
          : rootCauseLabel && isRootCauseLabelFault(rootCauseLabel)
            ? rootCauseLabel
            : null,
      ...(hasSensorIdCol ? { sensor_id: sensorId } : {}),
      ...(sensorStatus !== null ? { sensor_status: sensorStatus } : {}),
      ...(latencyDegradation !== null ? { latency_degradation: latencyDegradation } : {}),
      ...(latencyTrend !== null ? { latency_trend: latencyTrend } : {}),
      ...(frozenSensor !== null ? { frozen_sensor_detected: frozenSensor } : {}),
      ...(stuckDuration !== null ? { stuck_duration_seconds: stuckDuration } : {}),
      ...(rootCauseLabel !== null ? { root_cause_label: rootCauseLabel } : {}),
    },
  };
}

function normalizeTimestamps(records: TelemetryRecord[]): {
  records: TelemetryRecord[];
  fixedTs: number;
} {
  let fixedTs = 0;
  const sorted = [...records].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].timestamp !== records[i]?.timestamp) {
      fixedTs++;
      break;
    }
  }
  const seen = new Set<string>();
  let prevMs = 0;
  const out = sorted.map((r) => {
    let ms = Date.parse(r.timestamp);
    if (!Number.isFinite(ms)) ms = prevMs + 5000;
    let iso = new Date(ms).toISOString();
    while (seen.has(iso) || ms <= prevMs) {
      ms = Math.max(ms, prevMs) + 1000;
      iso = new Date(ms).toISOString();
      fixedTs++;
    }
    seen.add(iso);
    prevMs = ms;
    return { ...r, timestamp: iso };
  });
  return { records: out, fixedTs };
}

function autoCleanDatasetText(raw: string): { cleanedText: string; summary: string } {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error('Paste or load a dataset before cleaning.');
  }

  let detectedFormat: 'csv' | 'json' | 'sql' = 'csv';
  const rawObjects: Record<string, unknown>[] = [];
  let droppedRows = 0;

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    detectedFormat = 'json';
    const parsed = JSON.parse(trimmed) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { records?: unknown[] }).records)
        ? (parsed as { records: unknown[] }).records
        : null;
    if (!arr) throw new Error('JSON root cannot be repaired automatically: use [...] or { "records": [...] }.');
    for (const item of arr) {
      if (item && typeof item === 'object') rawObjects.push(item as Record<string, unknown>);
      else droppedRows++;
    }
  } else if (looksLikeSql(trimmed)) {
    detectedFormat = 'sql';
    const cleaned = stripSqlComments(trimmed);
    const insertRegex =
      /\bINSERT\s+(?:IGNORE\s+)?INTO\s+(?:[`"\[]?[\w.-]+[`"\]]?(?:\s*\.\s*[`"\[]?[\w.-]+[`"\]]?)?)\s*(?:\(([^)]+)\))?\s*VALUES\s*/gi;
    let match: RegExpExecArray | null;
    while ((match = insertRegex.exec(cleaned)) !== null) {
      const rawCols = match[1]
        ? match[1].split(',').map((c) => c.trim().replace(/^[`"\[]|[`"\]]$/g, ''))
        : null;
      const tuples = splitTopLevelTuples(cleaned.slice(insertRegex.lastIndex));
      for (const tuple of tuples) {
        const vals = parseSqlValuesList(tuple);
        const cols = rawCols || DEFAULT_SQL_COLUMN_ORDER[vals.length];
        if (!cols) {
          droppedRows++;
          continue;
        }
        const obj: Record<string, unknown> = {};
        cols.forEach((col, cIdx) => {
          obj[col] = vals[cIdx];
        });
        rawObjects.push(obj);
      }
    }
  } else {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines[0]?.startsWith('{')) {
      detectedFormat = 'json';
      for (const line of lines) {
        try {
          const obj = JSON.parse(line) as unknown;
          if (obj && typeof obj === 'object') rawObjects.push(obj as Record<string, unknown>);
          else droppedRows++;
        } catch {
          droppedRows++;
        }
      }
    } else {
      const { headers, rows } = extractCsvRows(lines);
      for (const cols of rows) {
        const obj: Record<string, unknown> = {};
        headers.forEach((h, colIdx) => {
          obj[h] = cols[colIdx] ?? '';
        });
        rawObjects.push(obj);
      }
    }
  }

  let repairedCells = 0;
  const cleanedRecords: TelemetryRecord[] = [];
  rawObjects.forEach((obj, idx) => {
    const res = coerceRecordTolerant(obj, idx);
    if (res.record) {
      cleanedRecords.push(res.record);
      repairedCells += res.repairedCells;
    } else {
      droppedRows++;
    }
  });

  if (cleanedRecords.length === 0) {
    throw new Error('No recoverable telemetry rows found. Load one of the CSV/JSON/SQL sample templates.');
  }

  const { records: normalized, fixedTs } = normalizeTimestamps(cleanedRecords);
  const cleanedText =
    detectedFormat === 'sql'
      ? buildSqlFromRecords(normalized)
      : detectedFormat === 'json'
        ? JSON.stringify({ records: normalized }, null, 2)
        : buildCsvFromRecords(normalized);

  const actions: string[] = [];
  if (repairedCells > 0) actions.push(`repaired/clamped ${repairedCells} cell(s)`);
  if (droppedRows > 0) actions.push(`removed ${droppedRows} broken row(s)`);
  if (fixedTs > 0) actions.push('sorted & deduplicated timestamps');
  if (actions.length === 0) actions.push('verified all rows conform to schema');

  return {
    cleanedText,
    summary: `Auto-clean complete (${normalized.length} valid rows): ${actions.join(', ')}.`,
  };
}

export default function DatasetPanel({
  busy,
  currentBufferSize,
  thresholds,
  onImportDataset,
}: DatasetPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const lastFileRef = useRef<File | Blob | null>(null);
  const lastFileNameRef = useRef<string>('');
  const [rawText, setRawText] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [replaceBuffer, setReplaceBuffer] = useState<boolean>(true);
  const [refitBaseline, setRefitBaseline] = useState<boolean>(true);
  const [cleanNotice, setCleanNotice] = useState<string | null>(null);
  const [cleanError, setCleanError] = useState<string | null>(null);
  const [csvDataset, setCsvDataset] = useState<UnifiedDatasetResult | null>(null);
  const [csvProcessing, setCsvProcessing] = useState<boolean>(false);
  const [csvProgress, setCsvProgress] = useState<DatasetProgressUpdate | null>(null);
  const [showSchemaPanel, setShowSchemaPanel] = useState<boolean>(true);

  const parsedResult = useMemo(() => {
    if (!rawText.trim()) {
      return {
        records: [] as TelemetryRecord[],
        error: null as string | null,
        howToFix: [] as string[],
      };
    }
    if (rawText.length > 5 * 1024 * 1024) {
      return {
        records: [] as TelemetryRecord[],
        error: 'Pasted text is too large (>5 MB). Use the Upload Dataset button to parse large files (150,000+ / up to 1,000,000 rows) safely.',
        howToFix: ['Click "Upload Dataset" or drop your file into the upload box instead of pasting.'],
      };
    }
    try {
      const records = parseDatasetText(rawText);
      return { records, error: null as string | null, howToFix: [] as string[] };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        records: [] as TelemetryRecord[],
        error: msg,
        howToFix: getErrorRemediation(msg, rawText),
      };
    }
  }, [rawText]);

  const handleAutoClean = () => {
    try {
      const { cleanedText, summary } = autoCleanDatasetText(rawText);
      setRawText(cleanedText);
      setCsvDataset(null);
      lastFileRef.current = null;
      setCleanNotice(summary);
      setCleanError(null);
    } catch (err) {
      setCleanError((err as Error).message);
      setCleanNotice(null);
    }
  };

  const handleDatasetBlob = async (
    file: File | Blob,
    name: string,
    opts?: { selectedSource?: string; selectedArchiveEntry?: string; autoImport?: boolean }
  ) => {
    const shouldAutoImport = opts?.autoImport !== false;
    lastFileRef.current = file;
    lastFileNameRef.current = name;
    setFileName(name);
    setRawText('');
    setCsvDataset(null);
    setCleanNotice(null);
    setCleanError(null);
    setCsvProcessing(true);
    setCsvProgress({
      percent: 0,
      rowsProcessed: 0,
      bytesProcessed: 0,
      totalBytes: file.size,
      stage: 'Detecting file format...',
    });

    try {
      const result = await parseDatasetFile(
        file,
        name,
        thresholds,
        (p) => {
          setCsvProgress(p);
        },
        opts
      );
      setCsvDataset(result);
      const sourceText = result.selectedSource ? ` [${result.selectedSource}]` : '';
      const dupText =
        result.duplicateRows > 0
          ? ` · ${result.duplicateRows.toLocaleString()} duplicate${result.duplicateRows === 1 ? '' : 's'}`
          : '';
      setCleanNotice(
        `Parsed "${name}"${sourceText} as ${result.formatLabel} (${getDetectionMethodLabel(result.detectionMethod)}): ${result.totalRows.toLocaleString()} records across ${result.totalColumns} columns${dupText} · ${result.anomalyCount.toLocaleString()} flagged anomalies.`
      );
      if (shouldAutoImport && result.analysisRecords.length > 0) {
        setCsvProgress({
          percent: 100,
          rowsProcessed: result.totalRows,
          bytesProcessed: file.size,
          totalBytes: file.size,
          stage: 'Opening Live Monitor...',
        });
        await onImportDataset(result.analysisRecords, {
          replaceBuffer,
          refitBaseline,
        });
      }
    } catch (err) {
      const message = (err as Error)?.message || '';
      if (message === 'SQL_TEXT_ROUTE') {
        try {
          if (file.size > 25 * 1024 * 1024) {
            throw new Error(
              `SQL script "${name}" exceeds 25 MB. Export as CSV, Parquet, or SQLite DB for large datasets (150,000+ rows).`
            );
          }
          const text = (await file.text()).replace(/^\uFEFF/, '');
          if (!text.trim()) {
            throw new Error(`SQL file "${name}" is empty. Upload a valid SQL script containing INSERT statements.`);
          }
          setRawText(text);
          setCleanNotice(`Loaded SQL script "${name}" into the editor below.`);
          setCleanError(null);
          if (shouldAutoImport) {
            try {
              const sqlRecords = parseDatasetText(text);
              if (sqlRecords.length > 0) {
                setCsvProgress({
                  percent: 100,
                  rowsProcessed: sqlRecords.length,
                  bytesProcessed: file.size,
                  totalBytes: file.size,
                  stage: 'Opening Live Monitor...',
                });
                await onImportDataset(sqlRecords, {
                  replaceBuffer,
                  refitBaseline,
                });
              }
            } catch {
              // Keep SQL script loaded in editor so user can inspect or auto-clean it.
            }
          }
        } catch (sqlErr) {
          setCsvDataset(null);
          setCleanError((sqlErr as Error).message || `Failed to read SQL script "${name}".`);
        }
        return;
      }

      setCsvDataset(null);
      setCleanError(
        message ||
          `Failed to parse "${name}". Verify the file is not corrupted and uses a supported format (${SUPPORTED_FORMATS_LABEL}).`
      );
    } finally {
      setCsvProcessing(false);
    }
  };

  const handleFile = async (file: File) => {
    try {
      if (file.size === 0) {
        setFileName(file.name);
        setRawText('');
        setCsvDataset(null);
        lastFileRef.current = null;
        setCleanNotice(null);
        setCleanError(
          `File "${file.name}" is empty (0 bytes). Upload a valid dataset in one of: ${SUPPORTED_FORMATS_LABEL}.`
        );
        return;
      }
      await handleDatasetBlob(file, file.name);
    } catch (err) {
      setCsvDataset(null);
      setCleanNotice(null);
      setCleanError(
        (err as Error).message || `Could not read "${file.name}". Try again with a valid dataset file.`
      );
    }
  };

  const downloadTemplate = (format: 'csv' | 'json' | 'xml' | 'sql') => {
    const sampleRecords = parseDatasetText(SAMPLE_CSV);
    const content =
      format === 'csv'
        ? SAMPLE_CSV
        : format === 'xml'
          ? buildXmlFromRecords(sampleRecords)
          : format === 'sql'
            ? buildSqlFromRecords(sampleRecords)
            : JSON.stringify({ records: sampleRecords }, null, 2);
    const mime =
      format === 'csv'
        ? 'text/csv;charset=utf-8'
        : format === 'xml'
          ? 'application/xml;charset=utf-8'
          : format === 'sql'
            ? 'application/sql;charset=utf-8'
            : 'application/json';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `check_all_rounder_sample_dataset.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const anomalyCount = parsedResult.records.filter((r) => r.ground_truth_anomaly).length;

  const datasetAudit = useMemo(() => {
    const recs = parsedResult.records;
    if (recs.length === 0) return [];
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
    const findings: Array<{
      severity: 'critical' | 'warning' | 'info';
      title: string;
      detail: string;
      howToFix: string;
    }> = [];

    const cpuRows = recs.map((r, i) => (r.cpu_usage > t.cpu_max ? i + 1 : -1)).filter((n) => n > 0);
    if (cpuRows.length > 0) {
      const peak = safeArrayMax(recs.map((r) => r.cpu_usage));
      findings.push({
        severity: peak > 90 ? 'critical' : 'warning',
        title: `CPU Overload (${cpuRows.length} rows)`,
        detail: `Peak ${peak.toFixed(1)}% (>${t.cpu_max}% cutoff) on rows ${cpuRows.slice(0, 6).join(', ')}${cpuRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Throttle runaway CPU jobs, scale worker pods, or raise cpu_max in Model & Config if baseline changed.',
      });
    }

    const memRows = recs.map((r, i) => (r.memory_usage > t.memory_max ? i + 1 : -1)).filter((n) => n > 0);
    if (memRows.length > 0) {
      const peak = safeArrayMax(recs.map((r) => r.memory_usage));
      findings.push({
        severity: peak > 92 ? 'critical' : 'warning',
        title: `Memory Saturation (${memRows.length} rows)`,
        detail: `Peak ${peak.toFixed(1)}% (>${t.memory_max}% cutoff) on rows ${memRows.slice(0, 6).join(', ')}${memRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Capture heap dump for memory leaks, recycle saturated workers, or enforce bounded cache limits.',
      });
    }

    const latRows = recs.map((r, i) => (r.latency_ms > t.latency_max_ms ? i + 1 : -1)).filter((n) => n > 0);
    if (latRows.length > 0) {
      const peak = safeArrayMax(recs.map((r) => r.latency_ms));
      findings.push({
        severity: peak > 250 ? 'critical' : 'warning',
        title: `Latency Degradation (${latRows.length} rows)`,
        detail: `Peak ${peak.toFixed(0)}ms (>${t.latency_max_ms}ms cutoff) on rows ${latRows.slice(0, 6).join(', ')}${latRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Inspect slow DB/RPC queries, clear connection pool queues, or reroute traffic to healthy nodes.',
      });
    }

    const tempRows = recs.map((r, i) => (r.temperature_c > t.temperature_max_c ? i + 1 : -1)).filter((n) => n > 0);
    if (tempRows.length > 0) {
      const peak = safeArrayMax(recs.map((r) => r.temperature_c));
      const sensors = Array.from(
        new Set(
          tempRows
            .map((rowNum) => recs[rowNum - 1]?.sensor_id)
            .filter((id): id is string => Boolean(id))
        )
      );
      findings.push({
        severity: peak > 82 ? 'critical' : 'warning',
        title: `temperature_c Overheat (${tempRows.length} rows)`,
        detail: `Peak ${peak.toFixed(1)}°C (>${t.temperature_max_c}°C cutoff) on rows ${tempRows.slice(0, 6).join(', ')}${tempRows.length > 6 ? '...' : ''}${sensors.length > 0 ? ` · Sensors: ${sensors.slice(0, 5).join(', ')}` : ''}.`,
        howToFix: 'Check chassis cooling fans/airflow, verify thermal sensor calibration, and migrate heavy compute workloads off overheating host.',
      });
    }

    const coldTempRows = recs.map((r, i) => (r.temperature_c < -5 ? i + 1 : -1)).filter((n) => n > 0);
    if (coldTempRows.length > 0) {
      const low = safeArrayMin(recs.map((r) => r.temperature_c));
      findings.push({
        severity: 'warning',
        title: `temperature_c Low / Sensor Fault (${coldTempRows.length} rows)`,
        detail: `Dropped to ${low.toFixed(1)}°C (<-5°C) on rows ${coldTempRows.slice(0, 6).join(', ')}${coldTempRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Verify probe wiring and unit conversion (°C vs °F/raw ADC) before trusting thermal alerts.',
      });
    }

    // 2. sensor_id checks (missing IDs & faulty sensors map)
    const hasSensorIdCol = recs.some((r) => 'sensor_id' in r);
    if (hasSensorIdCol) {
      const missingIdRows = recs.map((r, i) => (!r.sensor_id ? i + 1 : -1)).filter((n) => n > 0);
      if (missingIdRows.length > 0) {
        findings.push({
          severity: 'warning',
          title: `sensor_id Missing (${missingIdRows.length} rows)`,
          detail: `Blank or missing sensor_id on rows ${missingIdRows.slice(0, 6).join(', ')}${missingIdRows.length > 6 ? '...' : ''}.`,
          howToFix: 'Assign unique sensor_id values on every row so faults can be mapped to the exact hardware probe.',
        });
      }
      const faultySensorIds = Array.from(
        new Set(
          recs
            .filter(
              (r) =>
                r.sensor_id &&
                (r.temperature_c > t.temperature_max_c ||
                  isFaultySensorStatus(r.sensor_status) ||
                  isLatencyDegradationFault(r.latency_degradation) ||
                  isLatencyTrendFault(r.latency_trend) ||
                  r.frozen_sensor_detected === true ||
                  (r.stuck_duration_seconds ?? 0) > 0 ||
                  isRootCauseLabelFault(r.root_cause_label) ||
                  r.ground_truth_anomaly)
            )
            .map((r) => r.sensor_id as string)
        )
      );
      if (faultySensorIds.length > 0) {
        findings.push({
          severity: 'critical',
          title: `Affected sensor_id (${faultySensorIds.length} sensor${faultySensorIds.length === 1 ? '' : 's'})`,
          detail: `Faults reported on sensor(s): ${faultySensorIds.slice(0, 8).join(', ')}${faultySensorIds.length > 8 ? '...' : ''}.`,
          howToFix: 'Inspect, recalibrate, or restart telemetry collectors on the listed sensor_id probes immediately.',
        });
      }
    }

    // 3. sensor_status checks
    const statusFaultRows = recs
      .map((r, i) => (isFaultySensorStatus(r.sensor_status) ? i + 1 : -1))
      .filter((n) => n > 0);
    if (statusFaultRows.length > 0) {
      const statuses = Array.from(
        new Set(statusFaultRows.map((n) => recs[n - 1]?.sensor_status).filter(Boolean))
      );
      const isCrit = statuses.some((s) => /frozen|stuck|fail|dead|offline|down|error|critical|fault/i.test(String(s)));
      findings.push({
        severity: isCrit ? 'critical' : 'warning',
        title: `sensor_status Problem (${statusFaultRows.length} rows)`,
        detail: `Status [${statuses.join(', ')}] on rows ${statusFaultRows.slice(0, 6).join(', ')}${statusFaultRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Restart the failing sensor agent, verify probe connectivity, and replace degraded hardware probes.',
      });
    }

    // 4. latency_degradation checks
    const latDegRows = recs
      .map((r, i) => (isLatencyDegradationFault(r.latency_degradation) ? i + 1 : -1))
      .filter((n) => n > 0);
    if (latDegRows.length > 0) {
      const sampleVals = Array.from(
        new Set(latDegRows.slice(0, 5).map((n) => String(recs[n - 1]?.latency_degradation)))
      );
      findings.push({
        severity: latDegRows.length >= 3 ? 'critical' : 'warning',
        title: `latency_degradation Detected (${latDegRows.length} rows)`,
        detail: `Degradation flagged (${sampleVals.join(', ')}) on rows ${latDegRows.slice(0, 6).join(', ')}${latDegRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Check slow DB/API queries, connection pool saturation, and network queue backpressure on affected nodes.',
      });
    }

    // 5. latency_trend checks
    const latTrendRows = recs
      .map((r, i) => (isLatencyTrendFault(r.latency_trend) ? i + 1 : -1))
      .filter((n) => n > 0);
    if (latTrendRows.length > 0) {
      const trends = Array.from(
        new Set(latTrendRows.map((n) => String(recs[n - 1]?.latency_trend)).filter(Boolean))
      );
      findings.push({
        severity: trends.some((v) => /critical|spik|worsen|severe/i.test(v)) ? 'critical' : 'warning',
        title: `latency_trend Rising / Degrading (${latTrendRows.length} rows)`,
        detail: `Trend [${trends.slice(0, 4).join(', ')}] detected on rows ${latTrendRows.slice(0, 6).join(', ')}${latTrendRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Investigate gradual memory leaks, lock contention, or growing request queues before latency hits SLA timeouts.',
      });
    }

    // 6. frozen_sensor_detected flag checks
    const frozenFlagRows = recs
      .map((r, i) => (r.frozen_sensor_detected === true ? i + 1 : -1))
      .filter((n) => n > 0);
    if (frozenFlagRows.length > 0) {
      const frozenSensors = Array.from(
        new Set(frozenFlagRows.map((n) => recs[n - 1]?.sensor_id).filter((id): id is string => Boolean(id)))
      );
      findings.push({
        severity: 'critical',
        title: `frozen_sensor_detected (${frozenFlagRows.length} rows)`,
        detail: `Frozen sensor explicitly flagged on rows ${frozenFlagRows.slice(0, 6).join(', ')}${frozenFlagRows.length > 6 ? '...' : ''}${frozenSensors.length > 0 ? ` · Sensors: ${frozenSensors.slice(0, 5).join(', ')}` : ''}.`,
        howToFix: 'Restart the telemetry collector daemon on the frozen probe and quarantine stale readings from alerting rules.',
      });
    }

    // 7. stuck_duration_seconds checks
    const stuckDurRows = recs
      .map((r, i) => ((r.stuck_duration_seconds ?? 0) > 0 ? i + 1 : -1))
      .filter((n) => n > 0);
    if (stuckDurRows.length > 0) {
      const maxDur = safeArrayMax(recs.map((r) => r.stuck_duration_seconds ?? 0));
      const sensors = Array.from(
        new Set(stuckDurRows.map((n) => recs[n - 1]?.sensor_id).filter((id): id is string => Boolean(id)))
      );
      findings.push({
        severity: maxDur >= 30 ? 'critical' : 'warning',
        title: `stuck_duration_seconds > 0 (${stuckDurRows.length} rows)`,
        detail: `Max stuck duration ${maxDur.toFixed(0)}s on rows ${stuckDurRows.slice(0, 6).join(', ')}${stuckDurRows.length > 6 ? '...' : ''}${sensors.length > 0 ? ` · Sensors: ${sensors.slice(0, 5).join(', ')}` : ''}.`,
        howToFix: 'Check probe polling intervals and daemon hang logs; clear stuck collectors and validate fresh incoming timestamps.',
      });
    }

    // 8. root_cause_label checks
    const rcFaultRows = recs
      .map((r, i) => (isRootCauseLabelFault(r.root_cause_label) ? i + 1 : -1))
      .filter((n) => n > 0);
    if (rcFaultRows.length > 0) {
      const counts = new Map<string, number>();
      for (const n of rcFaultRows) {
        const lbl = recs[n - 1]?.root_cause_label || 'unknown';
        counts.set(lbl, (counts.get(lbl) ?? 0) + 1);
      }
      const labelSummary = Array.from(counts.entries())
        .map(([lbl, cnt]) => `${lbl} (${cnt})`)
        .join(', ');
      findings.push({
        severity: 'critical',
        title: `root_cause_label Faults (${rcFaultRows.length} rows)`,
        detail: `Reported root cause label(s): ${labelSummary} on rows ${rcFaultRows.slice(0, 6).join(', ')}${rcFaultRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Review the labeled failure mechanism in Investigation & Recommendations panels to mitigate the underlying cause.',
      });
    }

    const lossRows = recs.map((r, i) => (r.packet_loss > t.packet_loss_max ? i + 1 : -1)).filter((n) => n > 0);
    if (lossRows.length > 0) {
      const peak = safeArrayMax(recs.map((r) => r.packet_loss));
      findings.push({
        severity: peak > 10 ? 'critical' : 'warning',
        title: `Packet Loss Spike (${lossRows.length} rows)`,
        detail: `Peak ${peak.toFixed(2)}% (>${t.packet_loss_max}% cutoff) on rows ${lossRows.slice(0, 6).join(', ')}${lossRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Check NIC ring buffers, switch port CRC errors, and shift ingress off unstable links.',
      });
    }

    const rpsRows = recs.map((r, i) => (r.throughput_rps < t.throughput_min_rps ? i + 1 : -1)).filter((n) => n > 0);
    if (rpsRows.length > 0) {
      const low = safeArrayMin(recs.map((r) => r.throughput_rps));
      findings.push({
        severity: low < 120 ? 'critical' : 'warning',
        title: `Throughput Collapse (${rpsRows.length} rows)`,
        detail: `Dropped to ${low.toFixed(1)} rps (<${t.throughput_min_rps} rps cutoff) on rows ${rpsRows.slice(0, 6).join(', ')}${rpsRows.length > 6 ? '...' : ''}.`,
        howToFix: 'Clear downstream lock/queue contention and scale worker replicas to restore throughput.',
      });
    }

    if (recs.length >= t.stuck_window) {
      const stuckChannels: string[] = [];
      for (const ch of ['cpu_usage', 'memory_usage', 'temperature_c'] as const) {
        let stuckFound = false;
        for (let i = t.stuck_window - 1; i < recs.length; i++) {
          let wMax = -Infinity;
          let wMin = Infinity;
          for (let j = i - (t.stuck_window - 1); j <= i; j++) {
            const v = recs[j][ch];
            if (v > wMax) wMax = v;
            if (v < wMin) wMin = v;
          }
          if (wMax - wMin <= t.stuck_epsilon) {
            stuckFound = true;
            break;
          }
        }
        if (stuckFound) stuckChannels.push(ch);
      }
      if (stuckChannels.length > 0) {
        findings.push({
          severity: 'critical',
          title: `Frozen / Stuck Sensor (${stuckChannels.join(', ')})`,
          detail: `Identical readings across ${t.stuck_window}+ consecutive rows suggest a dead sensor or collector freeze.`,
          howToFix: 'Restart the node telemetry daemon and replace repeated stale readings before relying on sensor alerts.',
        });
      }
    }

    const tsSeen = new Set<string>();
    let dupCount = 0;
    let outOfOrder = 0;
    let prevMs = -Infinity;
    for (const r of recs) {
      if (tsSeen.has(r.timestamp)) dupCount++;
      tsSeen.add(r.timestamp);
      const ms = Date.parse(r.timestamp);
      if (Number.isFinite(ms)) {
        if (ms < prevMs) outOfOrder++;
        prevMs = ms;
      }
    }
    if (dupCount > 0 || outOfOrder > 0) {
      findings.push({
        severity: 'info',
        title: 'Timestamp Quality Notice',
        detail: `Detected ${dupCount} duplicate timestamp(s) and ${outOfOrder} out-of-order row(s).`,
        howToFix: 'Click "Auto-Clean & Fix Dataset" to sort rows chronologically and deduplicate timestamps automatically.',
      });
    }

    if (recs.length < 12) {
      findings.push({
        severity: 'info',
        title: `Small Sample Window (${recs.length} rows)`,
        detail: 'Providing 12+ rows improves Isolation Forest statistical baseline separation.',
        howToFix: 'Add more rows to your file or uncheck "Replace current active window" to append onto existing telemetry.',
      });
    }

    return findings;
  }, [parsedResult.records, thresholds]);

  return (
    <div className="flex flex-col gap-6">
      {/* Header & Quick Templates */}
      <div className="glass-panel rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-amber-50 tracking-tight">
            Dataset Upload & Batch Telemetry Studio
          </h2>
          <p className="text-sm text-stone-400 mt-1">
            Auto-detects and parses {SUPPORTED_FORMATS_LABEL} (plus SQL scripts) with schema inference, missing/duplicate detection, 150,000+ row support, and anomaly detection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={csvInputRef}
            type="file"
            accept={FILE_ACCEPT_ATTR}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              e.target.value = '';
            }}
          />

          <input
            ref={zipInputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            disabled={csvProcessing}
            onClick={() => csvInputRef.current?.click()}
            className="btn-metallic-gold px-3.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {csvProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {csvProcessing ? 'Processing...' : 'Upload Dataset'}
          </button>

          <button
            type="button"
            disabled={csvProcessing}
            onClick={() => zipInputRef.current?.click()}
            className="px-3 py-1.5 rounded-lg border border-amber-200/40 bg-amber-200/12 text-amber-100 hover:bg-amber-200/20 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <FolderArchive className="w-3.5 h-3.5 text-amber-200" />
            Upload ZIP
          </button>

          <button
            type="button"
            disabled={csvProcessing}
            onClick={() => {
              const sampleBlob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8' });
              void handleDatasetBlob(sampleBlob, 'sample_telemetry_dataset.csv');
            }}
            className="px-3 py-1.5 rounded-lg border border-amber-200/30 bg-amber-200/10 text-amber-100 hover:bg-amber-200/15 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Sample CSV
          </button>

          <button
            type="button"
            disabled={csvProcessing}
            onClick={() => {
              const xmlContent = buildXmlFromRecords(parseDatasetText(SAMPLE_CSV));
              const sampleBlob = new Blob([xmlContent], { type: 'application/xml;charset=utf-8' });
              void handleDatasetBlob(sampleBlob, 'sample_telemetry_dataset.xml');
            }}
            className="px-3 py-1.5 rounded-lg border border-amber-200/25 bg-black/55 text-amber-200 hover:bg-amber-200/10 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Sample XML
          </button>

          <button
            type="button"
            onClick={() => {
              setCsvDataset(null);
              lastFileRef.current = null;
              setFileName('sample_telemetry_dataset.sql');
              setRawText(buildSqlFromRecords(parseDatasetText(SAMPLE_CSV)));
              setCleanNotice(null);
              setCleanError(null);
            }}
            className="px-3 py-1.5 rounded-lg border border-amber-200/25 bg-black/55 text-amber-200 hover:bg-amber-200/10 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            Sample SQL
          </button>

          <button
            type="button"
            onClick={() => downloadTemplate('csv')}
            className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-black/60 text-stone-300 hover:text-amber-200 hover:border-amber-200/40 text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>

          <button
            type="button"
            onClick={() => downloadTemplate('json')}
            className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-black/60 text-stone-300 hover:text-amber-200 hover:border-amber-200/40 text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            JSON
          </button>

          <button
            type="button"
            onClick={() => downloadTemplate('xml')}
            className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-black/60 text-stone-300 hover:text-amber-200 hover:border-amber-200/40 text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            XML
          </button>

          <button
            type="button"
            onClick={() => downloadTemplate('sql')}
            className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-black/60 text-stone-300 hover:text-amber-200 hover:border-amber-200/40 text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            SQL
          </button>
        </div>
      </div>

      {/* Dropzone + Direct Text Paste */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 glass-panel-cyan rounded-2xl p-5 flex flex-col gap-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleFile(file);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded-xl border-2 border-dashed p-6 flex flex-col items-center justify-center text-center gap-2.5 transition-all ${
              dragActive
                ? 'border-amber-200 bg-amber-200/10'
                : 'border-amber-200/20 bg-black/55 hover:border-amber-200/55'
            }`}
          >
            <Upload className="w-7 h-7 text-amber-200" />
            <div className="text-sm font-medium text-amber-50">
              {fileName ? `Loaded: ${fileName}` : 'Click to choose or drop any dataset file'}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
              {['CSV', 'XLSX', 'XLS', 'JSON', 'XML', 'TXT', 'TSV', 'Parquet', 'SQLite', 'ZIP'].map((fmt) => (
                <span
                  key={fmt}
                  className="px-1.5 py-0.5 rounded border border-amber-200/20 bg-amber-200/[0.06] font-mono text-[10px] text-amber-200/90"
                >
                  {fmt}
                </span>
              ))}
            </div>
            <div className="text-[11px] text-stone-400">
              Auto-detects format · 150,000+ rows supported (CSV/TSV/TXT up to{' '}
              <span className="text-amber-200 font-mono">{MAX_CSV_RECORDS.toLocaleString()}</span>)
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept={FILE_ACCEPT_ATTR}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
                e.target.value = '';
              }}
            />
          </div>

          {csvProcessing && csvProgress && (
            <div className="rounded-xl border border-amber-200/35 bg-amber-200/[0.07] p-3.5 flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs font-mono text-amber-100 gap-2">
                <span className="flex items-center gap-2 truncate">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-amber-200" />
                  <span className="truncate">
                    {csvProgress.formatLabel ? `[${csvProgress.formatLabel}] ` : ''}
                    {csvProgress.stage || 'Processing dataset...'}
                  </span>
                </span>
                <span className="tabular-nums shrink-0 text-amber-200">{csvProgress.percent}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-black/75 overflow-hidden border border-amber-200/15">
                <div
                  className="h-full bg-gradient-to-r from-[#b88b3f] via-[#fde68a] to-[#fef3c7] transition-all duration-150"
                  style={{ width: `${Math.max(2, csvProgress.percent)}%` }}
                />
              </div>
              <div className="text-[11px] font-mono tabular-nums text-stone-400">
                {csvProgress.rowsProcessed.toLocaleString()} rows processed ·{' '}
                {formatBytes(csvProgress.bytesProcessed)} / {formatBytes(csvProgress.totalBytes)}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2.5 text-xs text-stone-300 pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={replaceBuffer}
                onChange={(e) => setReplaceBuffer(e.target.checked)}
                className="rounded border-white/25 bg-black text-amber-300 accent-amber-300"
              />
              Replace current active window ({currentBufferSize} rows) with uploaded dataset
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={refitBaseline}
                onChange={(e) => setRefitBaseline(e.target.checked)}
                className="rounded border-white/25 bg-black text-amber-300 accent-amber-300"
              />
              Re-fit Isolation Forest baseline on dataset normal samples
            </label>
          </div>

          <div className="rounded-xl border border-amber-200/15 bg-black/65 p-3 text-[11px] font-mono text-stone-400 leading-relaxed">
            <div className="text-amber-200 mb-1 font-semibold">Accepted Columns (11+ supported)</div>
            cpu_usage, memory_usage, latency_ms, temperature_c, packet_loss, throughput_rps, error_rate,
            sensor_id, sensor_status, latency_degradation, latency_trend, frozen_sensor_detected,
            stuck_duration_seconds, root_cause_label, ground_truth_anomaly, node_id, timestamp, plus any custom columns
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={
                busy ||
                csvProcessing ||
                (csvDataset
                  ? csvDataset.analysisRecords.length === 0
                  : parsedResult.records.length === 0 || Boolean(parsedResult.error))
              }
              onClick={() => {
                if (csvDataset) {
                  void onImportDataset(csvDataset.analysisRecords, {
                    replaceBuffer,
                    refitBaseline,
                  });
                } else {
                  void onImportDataset(parsedResult.records, { replaceBuffer, refitBaseline });
                }
              }}
              className="btn-metallic-gold flex-1 px-4 py-2.5 rounded-xl text-xs disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              {busy
                ? 'Running Anomaly Detection...'
                : csvDataset
                  ? `Detect Anomalies (${csvDataset.totalRows.toLocaleString()} Rows)`
                  : `Analyze ${parsedResult.records.length} Rows & Run Pipeline`}
            </button>

            {(rawText || csvDataset || cleanError) && (
              <button
                type="button"
                onClick={() => {
                  setRawText('');
                  setCsvDataset(null);
                  setCsvProgress(null);
                  lastFileRef.current = null;
                  lastFileNameRef.current = '';
                  setFileName('');
                  setCleanNotice(null);
                  setCleanError(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                  if (csvInputRef.current) csvInputRef.current.value = '';
                  if (zipInputRef.current) zipInputRef.current.value = '';
                }}
                title="Clear dataset"
                className="px-3 py-2.5 rounded-xl border border-white/15 bg-black/65 text-stone-400 hover:text-amber-200 hover:border-amber-200/40 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Paste Raw CSV / JSON / SQL Area */}
        <div className="lg:col-span-7 glass-panel-purple rounded-2xl p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-amber-50">
              Paste Dataset (CSV, JSON, or SQL)
            </span>
            <span className="text-xs font-mono tabular-nums text-amber-200">
              {csvDataset
                ? `${csvDataset.formatLabel} · ${csvDataset.totalRows.toLocaleString()} rows · ${csvDataset.totalColumns} cols (${csvDataset.anomalyCount.toLocaleString()} anomalies)`
                : parsedResult.records.length > 0
                  ? `${parsedResult.records.length} valid rows (${anomalyCount} labeled anomalies)`
                  : 'Awaiting dataset input'}
            </span>
          </div>

          <textarea
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setCleanNotice(null);
              setCleanError(null);
            }}
            spellCheck={false}
            placeholder={`Paste CSV, JSON, or SQL INSERT statements here...\nExample SQL:\nINSERT INTO telemetry_records (node_id, cpu_usage, memory_usage, latency_ms, temperature_c, packet_loss, throughput_rps, ground_truth_anomaly) VALUES\n('cluster-node-01', 42.1, 52.3, 34.5, 51.2, 0.12, 425, false),\n('cluster-node-01', 95.4, 87.5, 259.0, 79.1, 4.90, 168, true);`}
            className="w-full h-56 rounded-xl bg-[#050507]/90 border border-white/15 p-3.5 text-xs font-mono text-amber-50 placeholder:text-stone-600 focus:outline-none focus:border-amber-200/55 resize-y"
          />

          {cleanNotice && (
            <div className="rounded-xl border border-amber-200/35 bg-amber-200/[0.08] px-3 py-2 text-xs text-amber-100 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-amber-200 shrink-0" />
              <span>{cleanNotice}</span>
            </div>
          )}

          {cleanError && (
            <div className="rounded-xl border border-amber-500/45 bg-amber-950/35 px-3 py-2.5 text-xs text-amber-100 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="leading-relaxed">{cleanError}</div>
            </div>
          )}

          {parsedResult.error && (
            <div className="rounded-xl border border-amber-500/45 bg-amber-950/30 p-3.5 text-xs flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-amber-200 font-semibold">
                  Error: {parsedResult.error}
                </span>
                <button
                  type="button"
                  onClick={handleAutoClean}
                  className="btn-metallic-gold px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  Auto-Clean & Fix Dataset
                </button>
              </div>
              {parsedResult.howToFix.length > 0 && (
                <div className="text-stone-300 space-y-1 border-t border-amber-400/20 pt-2">
                  <div className="text-[11px] font-semibold text-amber-200 uppercase tracking-wide">
                    How to Clear This Error
                  </div>
                  {parsedResult.howToFix.map((step, i) => (
                    <div key={i} className="leading-relaxed">
                      {i + 1}. {step}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Unified Multi-Format Dataset Summary KPIs, Source Switcher, Schema Profiler, Charts, Audit & Preview */}
      {csvDataset && (
        <>
          {/* Source Banner & Multi-Sheet / Multi-Table Selector */}
          <div className="glass-panel rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2 py-0.5 rounded border border-amber-200/40 bg-amber-200/15 text-amber-100 font-mono font-semibold">
                {csvDataset.formatLabel}
              </span>
              <span className="text-stone-400 font-mono">
                Detected via <span className="text-amber-200">{getDetectionMethodLabel(csvDataset.detectionMethod)}</span>
              </span>
              {csvDataset.formatNotes && (
                <span className="text-stone-500 font-mono">· {csvDataset.formatNotes}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {csvDataset.archiveEntries && csvDataset.archiveEntries.length > 1 && (
                <div className="flex items-center gap-2 text-xs">
                  <FolderArchive className="w-3.5 h-3.5 text-amber-200 shrink-0" />
                  <label className="text-stone-400 font-mono whitespace-nowrap" htmlFor="dataset-archive-select">
                    Archive File:
                  </label>
                  <select
                    id="dataset-archive-select"
                    value={csvDataset.archiveEntry ?? csvDataset.archiveEntries[0]}
                    disabled={csvProcessing}
                    onChange={(e) => {
                      const nextEntry = e.target.value;
                      if (lastFileRef.current) {
                        void handleDatasetBlob(
                          lastFileRef.current,
                          csvDataset.archiveName || lastFileNameRef.current || csvDataset.fileName,
                          { selectedArchiveEntry: nextEntry }
                        );
                      }
                    }}
                    className="rounded-lg border border-amber-200/30 bg-[#08080a] px-2.5 py-1 text-xs font-mono text-amber-100 focus:outline-none focus:border-amber-200/60 max-w-[220px]"
                  >
                    {csvDataset.archiveEntries.map((entry) => (
                      <option key={entry} value={entry}>
                        {entry}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {csvDataset.availableSources && csvDataset.availableSources.length > 1 && (
                <div className="flex items-center gap-2 text-xs">
                  <Layers className="w-3.5 h-3.5 text-amber-200 shrink-0" />
                  <label className="text-stone-400 font-mono whitespace-nowrap" htmlFor="dataset-source-select">
                    {csvDataset.format === 'sqlite' ? 'Table:' : 'Sheet:'}
                  </label>
                  <select
                    id="dataset-source-select"
                    value={csvDataset.selectedSource ?? csvDataset.availableSources[0]}
                    disabled={csvProcessing}
                    onChange={(e) => {
                      const nextSource = e.target.value;
                      if (lastFileRef.current) {
                        void handleDatasetBlob(
                          lastFileRef.current,
                          csvDataset.archiveName || lastFileNameRef.current || csvDataset.fileName,
                          {
                            selectedSource: nextSource,
                            selectedArchiveEntry: csvDataset.archiveEntry,
                          }
                        );
                      }
                    }}
                    className="rounded-lg border border-amber-200/30 bg-[#08080a] px-2.5 py-1 text-xs font-mono text-amber-100 focus:outline-none focus:border-amber-200/60"
                  >
                    {csvDataset.availableSources.map((src) => (
                      <option key={src} value={src}>
                        {src}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="glass-panel rounded-xl p-3.5">
              <div className="text-[10px] font-medium text-stone-400 uppercase tracking-wide">
                Total Records
              </div>
              <div className="text-xl font-mono font-semibold tabular-nums text-amber-100 mt-1">
                {csvDataset.totalRows.toLocaleString()}
              </div>
              <div className="text-[10px] font-mono text-stone-500 mt-0.5">
                {formatBytes(csvDataset.fileSizeBytes)} · {csvDataset.totalPages.toLocaleString()} pages
              </div>
            </div>

            <div className="glass-panel-cyan rounded-xl p-3.5">
              <div className="text-[10px] font-medium text-stone-400 uppercase tracking-wide">
                Total Columns
              </div>
              <div className="text-xl font-mono font-semibold tabular-nums text-amber-200 mt-1">
                {csvDataset.totalColumns}
              </div>
              <div className="text-[10px] font-mono text-stone-500 mt-0.5">
                {csvDataset.format === 'csv' || csvDataset.format === 'tsv' || csvDataset.format === 'txt'
                  ? `Delimiter: ${
                      csvDataset.delimiter === '\t'
                        ? 'TAB'
                        : csvDataset.delimiter === ';'
                          ? ';'
                          : csvDataset.delimiter === '|'
                            ? '|'
                            : ','
                    }`
                  : csvDataset.selectedSource
                    ? `Source: ${csvDataset.selectedSource}`
                    : `Format: ${csvDataset.formatLabel}`}
              </div>
            </div>

            <div className="glass-panel rounded-xl p-3.5">
              <div className="text-[10px] font-medium text-stone-400 uppercase tracking-wide">
                Valid Rows
              </div>
              <div className="text-xl font-mono font-semibold tabular-nums text-amber-50 mt-1">
                {csvDataset.validRows.toLocaleString()}
              </div>
              <div className="text-[10px] font-mono text-stone-500 mt-0.5">
                Ready for detection
              </div>
            </div>

            <div className="glass-panel-purple rounded-xl p-3.5">
              <div className="text-[10px] font-medium text-stone-400 uppercase tracking-wide">
                Missing / Duplicates
              </div>
              <div className="text-xl font-mono font-semibold tabular-nums text-amber-300 mt-1">
                {csvDataset.missingCells.toLocaleString()} / {csvDataset.duplicateRows.toLocaleString()}
                {csvDataset.duplicateCheckCapped ? '+' : ''}
              </div>
              <div className="text-[10px] font-mono text-stone-500 mt-0.5">
                {csvDataset.invalidRows.toLocaleString()} invalid · {csvDataset.repairedCells.toLocaleString()} repaired
              </div>
            </div>

            <div className="glass-panel rounded-xl p-3.5 col-span-2 sm:col-span-1">
              <div className="text-[10px] font-medium text-stone-400 uppercase tracking-wide">
                Anomalies Found
              </div>
              <div className="text-xl font-mono font-semibold tabular-nums text-amber-400 mt-1">
                {csvDataset.anomalyCount.toLocaleString()}
              </div>
              <div className="text-[10px] font-mono text-stone-500 mt-0.5">
                Sampled {csvDataset.analysisRecords.length} for IF engine
              </div>
            </div>
          </div>

          {/* Column Schema & Data Types Profiler */}
          {csvDataset.columnProfiles.length > 0 && (
            <div className="glass-panel rounded-2xl p-5 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => setShowSchemaPanel((v) => !v)}
                className="flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-amber-200" />
                  <h3 className="text-sm font-semibold text-amber-50">
                    Column Schema & Data Types ({csvDataset.columnProfiles.length} columns)
                  </h3>
                </div>
                <span className="text-xs font-mono text-amber-200 flex items-center gap-1">
                  {showSchemaPanel ? 'Hide' : 'Show'}
                  {showSchemaPanel ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </span>
              </button>

              {showSchemaPanel && (
                <div className="overflow-x-auto max-h-72 overflow-y-auto border-t border-white/10 pt-2">
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="text-left text-amber-200/80 border-b border-white/10">
                        <th className="py-2 pr-3 font-medium">#</th>
                        <th className="py-2 pr-3 font-medium">Column</th>
                        <th className="py-2 pr-3 font-medium">Inferred Type</th>
                        <th className="py-2 pr-3 font-medium text-right">Missing</th>
                        <th className="py-2 pr-3 font-medium text-right">Unique (Sample)</th>
                        <th className="py-2 font-medium">Sample Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-stone-300">
                      {csvDataset.columnProfiles.map((col) => (
                        <tr key={`${col.index}-${col.name}`} className="hover:bg-white/[0.025] transition-colors">
                          <td className="py-1.5 pr-3 text-stone-500">{col.index + 1}</td>
                          <td className="py-1.5 pr-3 text-amber-50 font-medium">{col.name}</td>
                          <td className="py-1.5 pr-3">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[10px] uppercase tracking-wide ${getColumnTypeBadgeClass(
                                col.dataType
                              )}`}
                            >
                              {col.dataType}
                            </span>
                          </td>
                          <td
                            className={`py-1.5 pr-3 text-right ${
                              col.missingCount > 0 ? 'text-amber-300' : 'text-stone-400'
                            }`}
                          >
                            {col.missingCount.toLocaleString()} ({col.missingPct.toFixed(1)}%)
                          </td>
                          <td className="py-1.5 pr-3 text-right text-stone-300">
                            {col.uniqueSampleCount.toLocaleString()}
                          </td>
                          <td className="py-1.5 text-stone-400 max-w-[260px] truncate" title={col.sampleValue}>
                            {col.sampleValue || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {csvDataset.errorSamples.length > 0 && (
            <div className="rounded-xl border border-amber-300/35 bg-amber-950/20 p-3.5 text-xs flex flex-col gap-1">
              <div className="font-semibold text-amber-200">
                Sample Validation Warnings (safely handled — no crash)
              </div>
              {csvDataset.errorSamples.map((msg, i) => (
                <div key={i} className="font-mono text-[11px] text-stone-300">
                  {msg}
                </div>
              ))}
            </div>
          )}

          <CsvUploadCharts
            buckets={csvDataset.chartBuckets}
            totalRows={csvDataset.totalRows}
            hasErrorRateColumn={csvDataset.hasErrorRateColumn}
          />

          <div className="glass-panel rounded-2xl p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-amber-50 flex items-center gap-2">
                {csvDataset.auditFindings.some((f) => f.severity !== 'info') ? (
                  <AlertTriangle className="w-4 h-4 text-amber-300" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-amber-200" />
                )}
                Dataset Problem Audit ({csvDataset.auditFindings.length}{' '}
                {csvDataset.auditFindings.length === 1 ? 'finding' : 'findings'})
              </h3>
              <span className="text-xs font-mono text-stone-400">
                Scanned all {csvDataset.totalRows.toLocaleString()} records ({csvDataset.formatLabel})
              </span>
            </div>

            {csvDataset.auditFindings.length === 0 ? (
              <div className="rounded-xl border border-amber-200/25 bg-black/60 px-3.5 py-2.5 text-xs text-amber-100">
                Zero threshold breaches or sensor faults found across {csvDataset.totalRows.toLocaleString()} rows. Click Detect Anomalies to run Isolation Forest.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {csvDataset.auditFindings.map((item, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl border p-3 text-xs flex flex-col gap-1.5 ${
                      item.severity === 'critical'
                        ? 'border-amber-400/50 bg-amber-950/30'
                        : item.severity === 'warning'
                          ? 'border-amber-300/35 bg-amber-950/20'
                          : 'border-white/10 bg-black/60'
                    }`}
                  >
                    <div
                      className={`font-semibold ${
                        item.severity === 'critical'
                          ? 'text-amber-300'
                          : item.severity === 'warning'
                            ? 'text-amber-200'
                            : 'text-amber-100'
                      }`}
                    >
                      {item.title}
                    </div>
                    <div className="text-stone-300 leading-relaxed">{item.detail}</div>
                    <div className="text-[11px] text-amber-200/90 border-t border-white/10 pt-1.5 leading-relaxed">
                      <span className="font-semibold text-amber-200">How to clear: </span>
                      {item.howToFix}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <CsvDataTable dataset={csvDataset} thresholds={thresholds} />
        </>
      )}

      {/* Instant Dataset Problem Audit (for pasted JSON/SQL/text) */}
      {!csvDataset && parsedResult.records.length > 0 && (
        <div className="glass-panel rounded-2xl p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-amber-50 flex items-center gap-2">
              {datasetAudit.some((f) => f.severity !== 'info') ? (
                <AlertTriangle className="w-4 h-4 text-amber-300" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-amber-200" />
              )}
              Dataset Problem Audit ({datasetAudit.length} {datasetAudit.length === 1 ? 'finding' : 'findings'})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {datasetAudit.some((f) => f.title === 'Timestamp Quality Notice') && (
                <button
                  type="button"
                  onClick={handleAutoClean}
                  className="px-2.5 py-1 rounded-lg border border-amber-300/40 bg-amber-300/15 text-amber-200 hover:bg-amber-300/25 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Wrench className="w-3 h-3" />
                  Auto-Clean & Fix Timestamps
                </button>
              )}
              <span className="text-xs font-mono text-stone-400">
                Instant pre-scan across all {parsedResult.records.length} rows before full Isolation Forest run
              </span>
            </div>
          </div>

          {datasetAudit.length === 0 ? (
            <div className="rounded-xl border border-amber-200/25 bg-black/60 px-3.5 py-2.5 text-xs text-amber-100">
              Zero threshold breaches, frozen sensors, or timestamp issues found across {parsedResult.records.length} rows. Click Analyze to check multivariate Isolation Forest outliers.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {datasetAudit.map((item, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl border p-3 text-xs flex flex-col gap-1.5 ${
                    item.severity === 'critical'
                      ? 'border-amber-400/50 bg-amber-950/30'
                      : item.severity === 'warning'
                        ? 'border-amber-300/35 bg-amber-950/20'
                        : 'border-white/10 bg-black/60'
                  }`}
                >
                  <div
                    className={`font-semibold ${
                      item.severity === 'critical'
                        ? 'text-amber-300'
                        : item.severity === 'warning'
                          ? 'text-amber-200'
                          : 'text-amber-100'
                    }`}
                  >
                    {item.title}
                  </div>
                  <div className="text-stone-300 leading-relaxed">{item.detail}</div>
                  <div className="text-[11px] text-amber-200/90 border-t border-white/10 pt-1.5 leading-relaxed">
                    <span className="font-semibold text-amber-200">How to clear: </span>
                    {item.howToFix}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Parsed Dataset Preview Table (for pasted JSON/SQL/text) */}
      {!csvDataset && parsedResult.records.length > 0 && (() => {
        const showSensorId = parsedResult.records.some((r) => 'sensor_id' in r);
        const showSensorStatus = parsedResult.records.some((r) => r.sensor_status !== undefined);
        const showLatDeg = parsedResult.records.some((r) => r.latency_degradation !== undefined);
        const showLatTrend = parsedResult.records.some((r) => r.latency_trend !== undefined);
        const showFrozen = parsedResult.records.some((r) => r.frozen_sensor_detected !== undefined);
        const showStuckDur = parsedResult.records.some((r) => r.stuck_duration_seconds !== undefined);
        const showRootCause = parsedResult.records.some((r) => r.root_cause_label !== undefined);
        return (
          <div className="glass-panel rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-amber-50">
                Parsed Dataset Preview (first {Math.min(8, parsedResult.records.length)} of{' '}
                {parsedResult.records.length} rows)
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono tabular-nums">
                <thead>
                  <tr className="text-left text-amber-200/80 border-b border-white/10">
                    <th className="py-2 pr-3 font-medium">#</th>
                    <th className="py-2 pr-3 font-medium">Node</th>
                    {showSensorId && <th className="py-2 pr-3 font-medium">Sensor ID</th>}
                    {showSensorStatus && <th className="py-2 pr-3 font-medium">Status</th>}
                    <th className="py-2 pr-3 font-medium text-right">CPU %</th>
                    <th className="py-2 pr-3 font-medium text-right">Mem %</th>
                    <th className="py-2 pr-3 font-medium text-right">Lat ms</th>
                    {showLatDeg && <th className="py-2 pr-3 font-medium">Lat Deg</th>}
                    {showLatTrend && <th className="py-2 pr-3 font-medium">Lat Trend</th>}
                    <th className="py-2 pr-3 font-medium text-right">Temp °C</th>
                    {showFrozen && <th className="py-2 pr-3 font-medium">Frozen</th>}
                    {showStuckDur && <th className="py-2 pr-3 font-medium text-right">Stuck (s)</th>}
                    {showRootCause && <th className="py-2 pr-3 font-medium">Root Cause</th>}
                    <th className="py-2 pr-3 font-medium text-right">Loss %</th>
                    <th className="py-2 pr-3 font-medium text-right">RPS</th>
                    <th className="py-2 font-medium text-right">Label</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-stone-300">
                  {parsedResult.records.slice(0, 8).map((r, i) => (
                    <tr key={i} className="hover:bg-white/[0.025] transition-colors">
                      <td className="py-2 pr-3 text-stone-500">{i + 1}</td>
                      <td className="py-2 pr-3 text-amber-50">{r.node_id}</td>
                      {showSensorId && (
                        <td className={`py-2 pr-3 ${!r.sensor_id ? 'text-amber-300' : 'text-amber-100'}`}>
                          {r.sensor_id || 'MISSING'}
                        </td>
                      )}
                      {showSensorStatus && (
                        <td className={`py-2 pr-3 ${isFaultySensorStatus(r.sensor_status) ? 'text-amber-300 font-semibold' : 'text-stone-300'}`}>
                          {r.sensor_status ?? '—'}
                        </td>
                      )}
                      <td className="py-2 pr-3 text-right">{r.cpu_usage.toFixed(1)}</td>
                      <td className="py-2 pr-3 text-right">{r.memory_usage.toFixed(1)}</td>
                      <td className="py-2 pr-3 text-right">{r.latency_ms.toFixed(1)}</td>
                      {showLatDeg && (
                        <td className={`py-2 pr-3 ${isLatencyDegradationFault(r.latency_degradation) ? 'text-amber-300 font-semibold' : 'text-stone-400'}`}>
                          {r.latency_degradation === undefined || r.latency_degradation === null ? '—' : String(r.latency_degradation)}
                        </td>
                      )}
                      {showLatTrend && (
                        <td className={`py-2 pr-3 ${isLatencyTrendFault(r.latency_trend) ? 'text-amber-200 font-semibold' : 'text-stone-400'}`}>
                          {r.latency_trend === undefined || r.latency_trend === null ? '—' : String(r.latency_trend)}
                        </td>
                      )}
                      <td className={`py-2 pr-3 text-right ${r.temperature_c > (thresholds?.temperature_max_c ?? 74) ? 'text-amber-300 font-semibold' : ''}`}>
                        {r.temperature_c.toFixed(1)}
                      </td>
                      {showFrozen && (
                        <td className={`py-2 pr-3 ${r.frozen_sensor_detected ? 'text-amber-300 font-semibold' : 'text-stone-400'}`}>
                          {r.frozen_sensor_detected === undefined || r.frozen_sensor_detected === null ? '—' : r.frozen_sensor_detected ? 'YES' : 'no'}
                        </td>
                      )}
                      {showStuckDur && (
                        <td className={`py-2 pr-3 text-right ${(r.stuck_duration_seconds ?? 0) > 0 ? 'text-amber-300 font-semibold' : 'text-stone-400'}`}>
                          {r.stuck_duration_seconds ?? '—'}
                        </td>
                      )}
                      {showRootCause && (
                        <td className={`py-2 pr-3 ${isRootCauseLabelFault(r.root_cause_label) ? 'text-amber-300 font-semibold' : 'text-stone-400'}`}>
                          {r.root_cause_label ?? '—'}
                        </td>
                      )}
                      <td className="py-2 pr-3 text-right">{r.packet_loss.toFixed(2)}</td>
                      <td className="py-2 pr-3 text-right">{r.throughput_rps.toFixed(1)}</td>
                      <td className="py-2 text-right">
                        {r.ground_truth_anomaly ? (
                          <span className="text-amber-300 font-semibold">anomaly</span>
                        ) : (
                          <span className="text-amber-100/80">normal</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
