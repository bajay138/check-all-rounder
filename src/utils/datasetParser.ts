import * as XLSX from '@e965/xlsx';
import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import { parquetMetadataAsync, parquetRead } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import type { DetectorConfig, TelemetryRecord } from '../types/telemetry';
import {
  MAX_CSV_RECORDS,
  PAGE_SIZE,
  isFaultySensorStatus,
  isLatencyDegradationFault,
  isLatencyTrendFault,
  isRootCauseLabelFault,
  parseBoolFlag,
  parseCsvFileStreaming,
  readCsvPage,
  type ChartBucketPoint,
  type CsvProgressUpdate,
  type CsvStreamResult,
  type DatasetAuditFinding,
  type ParsedRowPreview,
} from './streamingCsv';

export type SupportedDatasetFormat =
  | 'csv'
  | 'tsv'
  | 'txt'
  | 'xlsx'
  | 'xls'
  | 'json'
  | 'xml'
  | 'parquet'
  | 'sqlite'
  | 'zip'
  | 'sql';

export type InferredColumnType =
  | 'integer'
  | 'number'
  | 'boolean'
  | 'datetime'
  | 'string'
  | 'mixed'
  | 'empty';

export interface ColumnProfile {
  name: string;
  index: number;
  dataType: InferredColumnType;
  missingCount: number;
  missingPct: number;
  uniqueSampleCount: number;
  sampleValue: string;
}

export interface DatasetProgressUpdate extends CsvProgressUpdate {
  stage: string;
  formatLabel?: string;
}

export interface UnifiedDatasetResult extends CsvStreamResult {
  format: SupportedDatasetFormat;
  formatLabel: string;
  detectionMethod: 'binary-signature' | 'content-sniff' | 'extension';
  duplicateRows: number;
  duplicateCheckCapped: boolean;
  columnProfiles: ColumnProfile[];
  availableSources?: string[];
  selectedSource?: string;
  /** Present when dataset was extracted from a ZIP archive */
  archiveName?: string;
  archiveEntry?: string;
  archiveEntries?: string[];
  /** Compact pre-parsed row pages (100 rows per page) for non-CSV formats so pagination is < 1ms */
  rowPages?: ParsedRowPreview[][];
  /** Format-specific helper message (e.g., sheet/table info) */
  formatNotes?: string;
}

export const SUPPORTED_FORMATS_LABEL =
  'CSV, XLSX, XLS, JSON, XML, TXT, TSV, Parquet, SQLite DB, ZIP';

export const FILE_ACCEPT_ATTR =
  '.csv,.tsv,.txt,.xlsx,.xls,.json,.jsonl,.ndjson,.xml,.parquet,.db,.sqlite,.sqlite3,.zip,.sql,text/csv,text/tab-separated-values,text/plain,application/json,application/xml,text/xml,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/x-sqlite3,application/vnd.apache.parquet,application/zip,application/x-zip-compressed';

const MAX_DUPLICATE_HASHES = 500_000;
const MAX_NON_CSV_ROWS = 500_000;
const MAX_CHART_BUCKETS = 120;
const MAX_SAMPLE_ROW_NUMS = 8;
const MAX_UNIQUE_TRACKED = 500;
const MAX_ZIP_ARCHIVE_BYTES = 250 * 1024 * 1024;
const MAX_ZIP_ENTRY_BYTES = 200 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1000;
const MAX_ZIP_EXPANSION_RATIO = 120;
const ZIP_DATASET_EXTENSIONS = new Set([
  'csv',
  'tsv',
  'txt',
  'xlsx',
  'xls',
  'json',
  'jsonl',
  'ndjson',
  'xml',
  'parquet',
  'db',
  'sqlite',
  'sqlite3',
]);
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: (file: string) => (file.endsWith('.wasm') ? '/sql-wasm.wasm' : `/${file}`),
    }).catch((err) => {
      sqlJsPromise = null;
      throw new Error(
        `SQLite WebAssembly engine failed to load: ${(err as Error).message || 'check /sql-wasm.wasm'}`
      );
    });
  }
  return sqlJsPromise;
}

export function getFormatLabel(fmt: SupportedDatasetFormat): string {
  switch (fmt) {
    case 'csv':
      return 'CSV';
    case 'tsv':
      return 'TSV';
    case 'txt':
      return 'TXT (Delimited)';
    case 'xlsx':
      return 'Excel (XLSX)';
    case 'xls':
      return 'Excel (XLS)';
    case 'json':
      return 'JSON / JSONL';
    case 'xml':
      return 'XML';
    case 'parquet':
      return 'Apache Parquet';
    case 'sqlite':
      return 'SQLite DB';
    case 'zip':
      return 'ZIP Archive';
    case 'sql':
      return 'SQL Script';
  }
}

function getExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function startsWithAscii(bytes: Uint8Array, ascii: string): boolean {
  if (bytes.length < ascii.length) return false;
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

function endsWithAscii(bytes: Uint8Array, ascii: string): boolean {
  if (bytes.length < ascii.length) return false;
  const start = bytes.length - ascii.length;
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[start + i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

function isBinaryBuffer(bytes: Uint8Array): boolean {
  const checkLen = Math.min(bytes.length, 4096);
  let nullCount = 0;
  for (let i = 0; i < checkLen; i++) {
    if (bytes[i] === 0) nullCount++;
  }
  return nullCount > 2;
}

export async function detectFileFormat(
  file: File | Blob,
  fileName: string
): Promise<{
  format: SupportedDatasetFormat;
  method: 'binary-signature' | 'content-sniff' | 'extension';
}> {
  if (file.size === 0) {
    throw new Error(`File "${fileName}" is empty (0 bytes). Upload a file containing dataset records.`);
  }

  const ext = getExtension(fileName);
  const headLen = Math.min(file.size, 8192);
  const headBytes = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
  const tailBytes =
    file.size >= 4
      ? new Uint8Array(await file.slice(file.size - 4, file.size).arrayBuffer())
      : new Uint8Array(0);

  // 1. Binary magic byte detection (most reliable)
  if (startsWithAscii(headBytes, 'SQLite format 3\0')) {
    return { format: 'sqlite', method: 'binary-signature' };
  }
  if (startsWithAscii(headBytes, 'PAR1') || endsWithAscii(tailBytes, 'PAR1')) {
    if (startsWithAscii(headBytes, 'PAR1') && endsWithAscii(tailBytes, 'PAR1')) {
      return { format: 'parquet', method: 'binary-signature' };
    }
    throw new Error(
      `File "${fileName}" appears to be a truncated or corrupted Parquet file (missing matching PAR1 header/footer magic bytes).`
    );
  }
  if (
    headBytes.length >= 4 &&
    headBytes[0] === 0x50 &&
    headBytes[1] === 0x4b &&
    (headBytes[2] === 0x03 || headBytes[2] === 0x05 || headBytes[2] === 0x07) &&
    (headBytes[3] === 0x04 || headBytes[3] === 0x06 || headBytes[3] === 0x08)
  ) {
    if (ext === 'xlsx' || ext === 'xlsm' || ext === 'xls') {
      return { format: 'xlsx', method: 'binary-signature' };
    }
    if (ext === 'zip') {
      return { format: 'zip', method: 'binary-signature' };
    }
    // Check if an extensionless zip archive is actually an OOXML Excel workbook by inspecting ZIP entry headers
    const probe = new TextDecoder('latin1').decode(headBytes.subarray(0, Math.min(headBytes.length, 4096)));
    const firstEntryName = (() => {
      if (headBytes.length < 30) return '';
      const nameLen = headBytes[26] | (headBytes[27] << 8);
      if (nameLen === 0 || 30 + nameLen > headBytes.length) return '';
      return new TextDecoder('utf-8', { fatal: false }).decode(headBytes.subarray(30, 30 + nameLen));
    })();
    if (
      firstEntryName === '[Content_Types].xml' ||
      firstEntryName === '_rels/.rels' ||
      firstEntryName.startsWith('xl/') ||
      (probe.includes('[Content_Types].xml') && probe.includes('xl/workbook.xml'))
    ) {
      return { format: 'xlsx', method: 'binary-signature' };
    }
    return { format: 'zip', method: 'binary-signature' };
  }
  if (
    headBytes.length >= 4 &&
    headBytes[0] === 0xd0 &&
    headBytes[1] === 0xcf &&
    headBytes[2] === 0x11 &&
    headBytes[3] === 0xe0
  ) {
    return { format: 'xls', method: 'binary-signature' };
  }

  // Reject well-known unsupported binary files clearly
  if (
    startsWithAscii(headBytes, '%PDF-') ||
    (headBytes[0] === 0x89 && startsWithAscii(headBytes.subarray(1), 'PNG')) ||
    (headBytes[0] === 0xff && headBytes[1] === 0xd8 && headBytes[2] === 0xff) ||
    startsWithAscii(headBytes, 'GIF8') ||
    startsWithAscii(headBytes, 'ID3') ||
    startsWithAscii(headBytes, '\x1f\x8b')
  ) {
    throw new Error(
      `Unsupported binary file format for "${fileName}". Upload one of: ${SUPPORTED_FORMATS_LABEL}.`
    );
  }

  // If extension claims a binary format but header bytes didn't match, flag corruption clearly
  if (ext === 'parquet') {
    throw new Error(`File "${fileName}" has a .parquet extension but does not contain a valid Apache Parquet header (PAR1).`);
  }
  if (ext === 'db' || ext === 'sqlite' || ext === 'sqlite3') {
    throw new Error(`File "${fileName}" has a SQLite extension but is missing the valid "SQLite format 3" header.`);
  }
  if (ext === 'xlsx') {
    throw new Error(`File "${fileName}" has an .xlsx extension but is corrupted or not a valid OOXML Excel workbook.`);
  }
  if (ext === 'zip') {
    throw new Error(`File "${fileName}" has a .zip extension but is corrupted or not a valid ZIP archive.`);
  }

  // 2. Check if text sample contains binary garbage
  if (isBinaryBuffer(headBytes)) {
    throw new Error(
      `File "${fileName}" contains unrecognized binary data and cannot be parsed. Supported formats: ${SUPPORTED_FORMATS_LABEL}.`
    );
  }

  // 3. Text content sniffing
  const sample = new TextDecoder('utf-8', { fatal: false }).decode(headBytes).replace(/^\uFEFF/, '').trimStart();
  if (!sample) {
    throw new Error(`File "${fileName}" is empty or contains only whitespace.`);
  }

  if (ext === 'xml' || sample.startsWith('<?xml') || (/^<[a-zA-Z_][\w:.-]*[\s>]/.test(sample) && !sample.toLowerCase().startsWith('<!doctype html') && !sample.toLowerCase().startsWith('<html'))) {
    if (sample.toLowerCase().startsWith('<!doctype html') || sample.toLowerCase().startsWith('<html')) {
      throw new Error(`File "${fileName}" looks like an HTML web page rather than an XML dataset.`);
    }
    return { format: 'xml', method: 'content-sniff' };
  }

  if (ext === 'json' || ext === 'jsonl' || ext === 'ndjson') {
    return { format: 'json', method: 'extension' };
  }
  if (sample.startsWith('[') || sample.startsWith('{')) {
    return { format: 'json', method: 'content-sniff' };
  }

  if (ext === 'sql' || /\b(INSERT\s+(?:IGNORE\s+)?INTO|CREATE\s+TABLE)\b/i.test(sample)) {
    return { format: 'sql', method: 'content-sniff' };
  }

  if (ext === 'xls' && /^<\?xml|^<Workbook/i.test(sample)) {
    return { format: 'xml', method: 'content-sniff' };
  }

  const firstLine = sample.split(/\r?\n/)[0] || '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const pipeCount = (firstLine.match(/\|/g) || []).length;

  if (ext === 'tsv' || (tabCount >= 1 && tabCount >= commaCount && tabCount >= semiCount)) {
    return { format: 'tsv', method: ext === 'tsv' ? 'extension' : 'content-sniff' };
  }
  if (ext === 'csv') {
    return { format: 'csv', method: 'extension' };
  }
  if (ext === 'txt') {
    if (commaCount > 0 || semiCount > 0 || tabCount > 0 || pipeCount > 0) {
      return { format: 'txt', method: 'extension' };
    }
    // Check if multi-line whitespace-delimited table
    const lines = sample.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length >= 2) {
      return { format: 'txt', method: 'extension' };
    }
    throw new Error(`Text file "${fileName}" has no recognizable delimiter or tabular rows.`);
  }

  if (commaCount >= 1 || semiCount >= 1 || pipeCount >= 1) {
    return { format: 'csv', method: 'content-sniff' };
  }

  throw new Error(
    `Unsupported or unrecognized file format for "${fileName}". Supported formats: ${SUPPORTED_FORMATS_LABEL}.`
  );
}

/** Dual 32-bit rolling hash (FNV-1a + DJB2) for low-memory duplicate row detection on 150k–1M rows */
function hashRowSignature(cells: string[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < cells.length; i++) {
    const s = cells[i] ?? '';
    for (let j = 0; j < s.length; j++) {
      const c = s.charCodeAt(j);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 = Math.imul(h2, 33) ^ c;
    }
    // Column separator
    h1 ^= 0x1f;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2, 33) ^ 0x1f;
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

function isBlankValue(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return s === '' || s === 'null' || s === 'nan' || s === 'n/a' || s === 'na' || s === 'none' || s === '-';
  }
  if (typeof v === 'number') return !Number.isFinite(v);
  return false;
}

function formatCellValue(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString();
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v);
    } catch {
      return '[Object]';
    }
  }
  return String(v);
}

const ISO_DATE_RE =
  /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

const INT_RE = /^[-+]?\d+$/;
const FLOAT_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const BOOL_RE = /^(true|false|yes|no)$/i;

interface TypeTracker {
  intCount: number;
  floatCount: number;
  boolCount: number;
  dateCount: number;
  strCount: number;
  missingCount: number;
  sampleValue: string;
  uniqueValues: Set<string>;
}

function createTypeTracker(): TypeTracker {
  return {
    intCount: 0,
    floatCount: 0,
    boolCount: 0,
    dateCount: 0,
    strCount: 0,
    missingCount: 0,
    sampleValue: '',
    uniqueValues: new Set<string>(),
  };
}

function recordTypeSample(tracker: TypeTracker, raw: string) {
  const s = raw.trim();
  if (
    !s ||
    s.toLowerCase() === 'null' ||
    s.toLowerCase() === 'nan' ||
    s.toLowerCase() === 'n/a' ||
    s.toLowerCase() === 'na' ||
    s === '-'
  ) {
    tracker.missingCount++;
    return;
  }
  if (!tracker.sampleValue) tracker.sampleValue = s.slice(0, 48);
  if (tracker.uniqueValues.size < MAX_UNIQUE_TRACKED) tracker.uniqueValues.add(s);

  if (BOOL_RE.test(s)) {
    tracker.boolCount++;
  } else if (INT_RE.test(s)) {
    tracker.intCount++;
  } else if (FLOAT_RE.test(s)) {
    tracker.floatCount++;
  } else if (ISO_DATE_RE.test(s) && !Number.isNaN(Date.parse(s))) {
    tracker.dateCount++;
  } else {
    tracker.strCount++;
  }
}

function finalizeColumnType(t: TypeTracker): InferredColumnType {
  const nonEmpty = t.intCount + t.floatCount + t.boolCount + t.dateCount + t.strCount;
  if (nonEmpty === 0) return 'empty';
  const ratio = (n: number) => n / nonEmpty;
  if (ratio(t.intCount) >= 0.92) return 'integer';
  if (ratio(t.intCount + t.floatCount) >= 0.92) return 'number';
  if (ratio(t.boolCount) >= 0.92) return 'boolean';
  if (ratio(t.dateCount) >= 0.85) return 'datetime';
  if (ratio(t.strCount) >= 0.75) return 'string';
  // If numeric + string are both notable, mark mixed
  if (ratio(t.intCount + t.floatCount) >= 0.15 && ratio(t.strCount + t.dateCount + t.boolCount) >= 0.15) {
    return 'mixed';
  }
  return 'string';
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

interface ColIndexes {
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

function mapColumnIndexes(headers: string[]): ColIndexes {
  const idx: ColIndexes = {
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
    if (norm in idx && idx[norm as keyof ColIndexes] === -1) {
      idx[norm as keyof ColIndexes] = i;
    }
  }
  return idx;
}

function parseNumSafe(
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
    n = Number(s.replace(/[%ms°c\s]/gi, ''));
    if (!Number.isFinite(n)) {
      return { val: fallback, missing: false, invalid: true, clamped: false };
    }
  }
  if (n < min) return { val: min, missing: false, invalid: false, clamped: true };
  if (n > max) return { val: max, missing: false, invalid: false, clamped: true };
  return { val: n, missing: false, invalid: false, clamped: false };
}

function rowToTelemetryRecord(cols: string[], colIdx: ColIndexes, rowNum: number): TelemetryRecord {
  const tsRaw = colIdx.timestamp >= 0 ? cols[colIdx.timestamp] : '';
  const timestamp =
    tsRaw && tsRaw.trim().length > 0
      ? tsRaw.trim()
      : new Date(Date.now() - Math.max(0, 400 - rowNum) * 5000).toISOString();
  const nodeRaw = colIdx.node_id >= 0 ? cols[colIdx.node_id] : '';
  const node_id = nodeRaw && nodeRaw.trim().length > 0 ? nodeRaw.trim().slice(0, 64) : 'cluster-node-01';

  const cpu = parseNumSafe(colIdx.cpu_usage >= 0 ? cols[colIdx.cpu_usage] : undefined, 42, 0, 100).val;
  const mem = parseNumSafe(colIdx.memory_usage >= 0 ? cols[colIdx.memory_usage] : undefined, 52, 0, 100).val;
  const lat = parseNumSafe(colIdx.latency_ms >= 0 ? cols[colIdx.latency_ms] : undefined, 35, 0, 60000).val;
  const temp = parseNumSafe(colIdx.temperature_c >= 0 ? cols[colIdx.temperature_c] : undefined, 51, -20, 150).val;
  const loss = parseNumSafe(colIdx.packet_loss >= 0 ? cols[colIdx.packet_loss] : undefined, 0.15, 0, 100).val;
  const rps = parseNumSafe(colIdx.throughput_rps >= 0 ? cols[colIdx.throughput_rps] : undefined, 420, 0, 1_000_000).val;

  const sensorId =
    colIdx.sensor_id >= 0
      ? isBlankValue(cols[colIdx.sensor_id])
        ? null
        : cols[colIdx.sensor_id].trim().slice(0, 64)
      : undefined;
  const sensorStatus =
    colIdx.sensor_status >= 0
      ? isBlankValue(cols[colIdx.sensor_status])
        ? null
        : cols[colIdx.sensor_status].trim().slice(0, 64)
      : undefined;
  const latDegRaw = colIdx.latency_degradation >= 0 ? cols[colIdx.latency_degradation] : undefined;
  const latDeg =
    latDegRaw !== undefined && !isBlankValue(latDegRaw)
      ? (() => {
          const b = parseBoolFlag(latDegRaw);
          if (b !== null) return b;
          const n = Number(latDegRaw.replace(/[%ms\s]/gi, ''));
          return Number.isFinite(n) ? n : latDegRaw.trim().slice(0, 64);
        })()
      : undefined;
  const latTrendRaw = colIdx.latency_trend >= 0 ? cols[colIdx.latency_trend] : undefined;
  const latTrend =
    latTrendRaw !== undefined && !isBlankValue(latTrendRaw) ? latTrendRaw.trim().slice(0, 64) : undefined;
  const frozen =
    colIdx.frozen_sensor_detected >= 0 ? parseBoolFlag(cols[colIdx.frozen_sensor_detected]) : undefined;
  const stuckRaw = colIdx.stuck_duration_seconds >= 0 ? cols[colIdx.stuck_duration_seconds] : undefined;
  const stuckDur =
    stuckRaw !== undefined && !isBlankValue(stuckRaw)
      ? Math.max(0, Number(stuckRaw.replace(/[s\s]/gi, '')) || 0)
      : undefined;
  const rcLabel =
    colIdx.root_cause_label >= 0
      ? isBlankValue(cols[colIdx.root_cause_label])
        ? null
        : cols[colIdx.root_cause_label].trim().slice(0, 96)
      : undefined;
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
      anomTypeRaw && !isBlankValue(anomTypeRaw)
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
 * Streaming collector that ingests tabular rows from ANY format (XLSX, XLS, JSON, XML, Parquet, SQLite)
 * while maintaining low memory, accurate data-type inference, duplicate detection, missing counts,
 * anomaly auditing, chart bucketing, and pre-chunked 100-row preview pages!
 */
class UnifiedRowCollector {
  headers: string[];
  colIdx: ColIndexes;
  totalColumns: number;
  t: NonNullable<DetectorConfig['thresholds']>;
  trackers: TypeTracker[];
  rowPages: ParsedRowPreview[][] = [];
  totalRows = 0;
  validRows = 0;
  invalidRows = 0;
  missingCells = 0;
  repairedCells = 0;
  anomalyCount = 0;
  duplicateRows = 0;
  duplicateCheckCapped = false;
  truncatedAtLimit = false;
  seenHashes = new Set<string>();
  errorSamples: string[] = [];

  private cpuBreachCount = 0;
  private cpuPeak = -Infinity;
  private cpuRows: number[] = [];
  private memBreachCount = 0;
  private memPeak = -Infinity;
  private memRows: number[] = [];
  private latBreachCount = 0;
  private latPeak = -Infinity;
  private latRows: number[] = [];
  private tempHighCount = 0;
  private tempPeak = -Infinity;
  private tempHighRows: number[] = [];
  private tempLowCount = 0;
  private tempLow = Infinity;
  private tempLowRows: number[] = [];
  private lossBreachCount = 0;
  private lossPeak = -Infinity;
  private lossRows: number[] = [];
  private rpsLowCount = 0;
  private rpsLow = Infinity;
  private rpsRows: number[] = [];
  private errHighCount = 0;
  private errPeak = -Infinity;

  private missingSensorIdCount = 0;
  private missingSensorIdRows: number[] = [];
  private affectedSensors = new Set<string>();
  private statusFaultCount = 0;
  private statusFaultVals = new Set<string>();
  private statusFaultRows: number[] = [];
  private latDegCount = 0;
  private latDegVals = new Set<string>();
  private latDegRows: number[] = [];
  private latTrendCount = 0;
  private latTrendVals = new Set<string>();
  private latTrendRows: number[] = [];
  private frozenCount = 0;
  private frozenSensors = new Set<string>();
  private frozenRows: number[] = [];
  private stuckCount = 0;
  private stuckMax = 0;
  private stuckSensors = new Set<string>();
  private stuckRows: number[] = [];
  private rcFaultCount = 0;
  private rcCounts = new Map<string, number>();
  private rcRows: number[] = [];

  private bucketAgg: Array<{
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

  private anomSample: TelemetryRecord[] = [];
  private normalSample: TelemetryRecord[] = [];
  private normalStride = 1;
  private anomStride = 1;
  private seenAnom = 0;
  private seenNormal = 0;

  constructor(headers: string[], thresholds?: DetectorConfig['thresholds']) {
    this.headers = headers.map((h, i) => {
      const cleaned = String(h ?? '').replace(/^\uFEFF/, '').trim();
      return cleaned.length > 0 ? cleaned : `column_${i + 1}`;
    });
    this.totalColumns = this.headers.length;
    this.colIdx = mapColumnIndexes(this.headers);
    this.trackers = this.headers.map(() => createTypeTracker());
    this.t = thresholds ?? {
      cpu_max: 82,
      memory_max: 84,
      latency_max_ms: 145,
      temperature_max_c: 74,
      packet_loss_max: 3.5,
      throughput_min_rps: 220,
      stuck_window: 6,
      stuck_epsilon: 0.0001,
    };
  }

  private pushBucket(
    rowNum: number,
    tsLabel: string,
    cpu: number | null,
    mem: number | null,
    lat: number | null,
    rps: number | null,
    errRate: number | null,
    temp: number | null,
    isAnom: boolean
  ) {
    const last = this.bucketAgg[this.bucketAgg.length - 1];
    if (!last || this.bucketAgg.length < MAX_CHART_BUCKETS) {
      this.bucketAgg.push({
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
      this.maybeCompressBuckets();
      return;
    }

    last.endRow = rowNum;
    last.count += 1;
    if (cpu !== null) { last.cpu += cpu; last.cpuCount += 1; }
    if (mem !== null) { last.memory += mem; last.memCount += 1; }
    if (lat !== null) { last.latency += lat; last.latCount += 1; }
    if (rps !== null) { last.throughput += rps; last.rpsCount += 1; }
    if (errRate !== null) { last.errorRate += errRate; last.errCount += 1; }
    if (temp !== null) { last.temperature += temp; last.tempCount += 1; }
    if (isAnom) last.anomalies += 1;

    const avgCount = Math.max(2, Math.floor(rowNum / MAX_CHART_BUCKETS));
    if (last.count >= avgCount) {
      this.maybeCompressBuckets();
      this.bucketAgg.push({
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
  }

  private maybeCompressBuckets() {
    if (this.bucketAgg.length < MAX_CHART_BUCKETS * 2 - 2) return;
    const merged: typeof this.bucketAgg = [];
    for (let i = 0; i < this.bucketAgg.length; i += 2) {
      const a = this.bucketAgg[i];
      const b = this.bucketAgg[i + 1];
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
    this.bucketAgg = merged;
  }

  addRow(rawCells: unknown[]) {
    if (this.totalRows >= MAX_NON_CSV_ROWS) {
      this.truncatedAtLimit = true;
      return;
    }

    const cells: string[] = new Array(this.totalColumns);
    let rowHasMissing = false;
    for (let c = 0; c < this.totalColumns; c++) {
      const formatted = formatCellValue(rawCells[c]);
      cells[c] = formatted;
      recordTypeSample(this.trackers[c], formatted);
      if (isBlankValue(formatted)) {
        rowHasMissing = true;
        this.missingCells++;
      }
    }

    this.totalRows++;
    const rowNum = this.totalRows;

    // Duplicate detection via low-memory dual 32-bit hash
    if (this.seenHashes.size < MAX_DUPLICATE_HASHES) {
      const sig = hashRowSignature(cells);
      if (this.seenHashes.has(sig)) {
        this.duplicateRows++;
      } else {
        this.seenHashes.add(sig);
      }
    } else {
      this.duplicateCheckCapped = true;
    }

    const ci = this.colIdx;
    const cpuR = parseNumSafe(ci.cpu_usage >= 0 ? cells[ci.cpu_usage] : undefined, 42, 0, 100);
    const memR = parseNumSafe(ci.memory_usage >= 0 ? cells[ci.memory_usage] : undefined, 52, 0, 100);
    const latR = parseNumSafe(ci.latency_ms >= 0 ? cells[ci.latency_ms] : undefined, 35, 0, 60000);
    const tempR = parseNumSafe(ci.temperature_c >= 0 ? cells[ci.temperature_c] : undefined, 51, -20, 150);
    const lossR = parseNumSafe(ci.packet_loss >= 0 ? cells[ci.packet_loss] : undefined, 0.15, 0, 100);
    const rpsR = parseNumSafe(ci.throughput_rps >= 0 ? cells[ci.throughput_rps] : undefined, 420, 0, 1_000_000);
    const errR =
      ci.error_rate >= 0
        ? parseNumSafe(cells[ci.error_rate], 0, 0, 100)
        : { val: Math.min(100, lossR.val * 0.9), missing: false, invalid: false, clamped: false };

    let rowHasInvalid = false;
    for (const [hasCol, res] of [
      [ci.cpu_usage >= 0, cpuR],
      [ci.memory_usage >= 0, memR],
      [ci.latency_ms >= 0, latR],
      [ci.temperature_c >= 0, tempR],
      [ci.packet_loss >= 0, lossR],
      [ci.throughput_rps >= 0, rpsR],
      [ci.error_rate >= 0, errR],
    ] as const) {
      if (!hasCol) continue;
      if (res.invalid) {
        rowHasInvalid = true;
        this.repairedCells++;
      }
      if (res.clamped) this.repairedCells++;
    }

    if (rowHasInvalid) {
      this.invalidRows++;
      if (this.errorSamples.length < 5) {
        this.errorSamples.push(`Row ${rowNum}: contained invalid numeric cell(s), auto-repaired safely.`);
      }
    } else {
      this.validRows++;
    }

    const sensorId = ci.sensor_id >= 0 ? cells[ci.sensor_id] : '';
    const hasSensorId = ci.sensor_id >= 0 && !isBlankValue(sensorId);
    if (ci.sensor_id >= 0 && !hasSensorId) {
      this.missingSensorIdCount++;
      if (this.missingSensorIdRows.length < MAX_SAMPLE_ROW_NUMS) this.missingSensorIdRows.push(rowNum);
    }

    const sensorStatus = ci.sensor_status >= 0 ? cells[ci.sensor_status] : '';
    const statusFault = isFaultySensorStatus(sensorStatus);
    if (statusFault) {
      this.statusFaultCount++;
      if (this.statusFaultVals.size < 8) this.statusFaultVals.add(sensorStatus);
      if (this.statusFaultRows.length < MAX_SAMPLE_ROW_NUMS) this.statusFaultRows.push(rowNum);
      if (hasSensorId && this.affectedSensors.size < 12) this.affectedSensors.add(sensorId);
    }

    const latDegRaw = ci.latency_degradation >= 0 ? cells[ci.latency_degradation] : '';
    const latDegFault = isLatencyDegradationFault(latDegRaw);
    if (latDegFault) {
      this.latDegCount++;
      if (this.latDegVals.size < 8) this.latDegVals.add(latDegRaw);
      if (this.latDegRows.length < MAX_SAMPLE_ROW_NUMS) this.latDegRows.push(rowNum);
      if (hasSensorId && this.affectedSensors.size < 12) this.affectedSensors.add(sensorId);
    }

    const latTrendRaw = ci.latency_trend >= 0 ? cells[ci.latency_trend] : '';
    const latTrendFault = isLatencyTrendFault(latTrendRaw);
    if (latTrendFault) {
      this.latTrendCount++;
      if (this.latTrendVals.size < 8) this.latTrendVals.add(latTrendRaw);
      if (this.latTrendRows.length < MAX_SAMPLE_ROW_NUMS) this.latTrendRows.push(rowNum);
      if (hasSensorId && this.affectedSensors.size < 12) this.affectedSensors.add(sensorId);
    }

    const frozenFlag =
      ci.frozen_sensor_detected >= 0 && parseBoolFlag(cells[ci.frozen_sensor_detected]) === true;
    if (frozenFlag) {
      this.frozenCount++;
      if (this.frozenRows.length < MAX_SAMPLE_ROW_NUMS) this.frozenRows.push(rowNum);
      if (hasSensorId && this.frozenSensors.size < 8) this.frozenSensors.add(sensorId);
      if (hasSensorId && this.affectedSensors.size < 12) this.affectedSensors.add(sensorId);
    }

    let stuckDur = 0;
    if (ci.stuck_duration_seconds >= 0 && !isBlankValue(cells[ci.stuck_duration_seconds])) {
      const parsedD = Number(cells[ci.stuck_duration_seconds].replace(/[s\s]/gi, ''));
      if (Number.isFinite(parsedD) && parsedD > 0) {
        stuckDur = parsedD;
        this.stuckCount++;
        if (parsedD > this.stuckMax) this.stuckMax = parsedD;
        if (this.stuckRows.length < MAX_SAMPLE_ROW_NUMS) this.stuckRows.push(rowNum);
        if (hasSensorId && this.stuckSensors.size < 8) this.stuckSensors.add(sensorId);
        if (hasSensorId && this.affectedSensors.size < 12) this.affectedSensors.add(sensorId);
      }
    }

    const rcLabel = ci.root_cause_label >= 0 ? cells[ci.root_cause_label] : '';
    const rcFault = isRootCauseLabelFault(rcLabel);
    if (rcFault) {
      this.rcFaultCount++;
      this.rcCounts.set(rcLabel, (this.rcCounts.get(rcLabel) ?? 0) + 1);
      if (this.rcRows.length < MAX_SAMPLE_ROW_NUMS) this.rcRows.push(rowNum);
      if (hasSensorId && this.affectedSensors.size < 12) this.affectedSensors.add(sensorId);
    }

    const cpuValid = ci.cpu_usage >= 0 && !cpuR.missing && !cpuR.invalid;
    const memValid = ci.memory_usage >= 0 && !memR.missing && !memR.invalid;
    const latValid = ci.latency_ms >= 0 && !latR.missing && !latR.invalid;
    const tempValid = ci.temperature_c >= 0 && !tempR.missing && !tempR.invalid;
    const lossValid = ci.packet_loss >= 0 && !lossR.missing && !lossR.invalid;
    const rpsValid = ci.throughput_rps >= 0 && !rpsR.missing && !rpsR.invalid;
    const errValid = ci.error_rate >= 0 && !errR.missing && !errR.invalid;

    if (cpuValid && cpuR.val > this.t.cpu_max) {
      this.cpuBreachCount++;
      if (cpuR.val > this.cpuPeak) this.cpuPeak = cpuR.val;
      if (this.cpuRows.length < MAX_SAMPLE_ROW_NUMS) this.cpuRows.push(rowNum);
    }
    if (memValid && memR.val > this.t.memory_max) {
      this.memBreachCount++;
      if (memR.val > this.memPeak) this.memPeak = memR.val;
      if (this.memRows.length < MAX_SAMPLE_ROW_NUMS) this.memRows.push(rowNum);
    }
    if (latValid && latR.val > this.t.latency_max_ms) {
      this.latBreachCount++;
      if (latR.val > this.latPeak) this.latPeak = latR.val;
      if (this.latRows.length < MAX_SAMPLE_ROW_NUMS) this.latRows.push(rowNum);
    }
    if (tempValid) {
      if (tempR.val > this.t.temperature_max_c) {
        this.tempHighCount++;
        if (tempR.val > this.tempPeak) this.tempPeak = tempR.val;
        if (this.tempHighRows.length < MAX_SAMPLE_ROW_NUMS) this.tempHighRows.push(rowNum);
        if (hasSensorId && this.affectedSensors.size < 12) this.affectedSensors.add(sensorId);
      } else if (tempR.val < -5) {
        this.tempLowCount++;
        if (tempR.val < this.tempLow) this.tempLow = tempR.val;
        if (this.tempLowRows.length < MAX_SAMPLE_ROW_NUMS) this.tempLowRows.push(rowNum);
      }
    }
    if (lossValid && lossR.val > this.t.packet_loss_max) {
      this.lossBreachCount++;
      if (lossR.val > this.lossPeak) this.lossPeak = lossR.val;
      if (this.lossRows.length < MAX_SAMPLE_ROW_NUMS) this.lossRows.push(rowNum);
    }
    if (rpsValid && rpsR.val < this.t.throughput_min_rps) {
      this.rpsLowCount++;
      if (rpsR.val < this.rpsLow) this.rpsLow = rpsR.val;
      if (this.rpsRows.length < MAX_SAMPLE_ROW_NUMS) this.rpsRows.push(rowNum);
    }
    if (errValid && errR.val > 1) {
      this.errHighCount++;
      if (errR.val > this.errPeak) this.errPeak = errR.val;
    }

    const explicitAnom =
      ci.ground_truth_anomaly >= 0 && parseBoolFlag(cells[ci.ground_truth_anomaly]) === true;
    const isAnomaly =
      explicitAnom ||
      statusFault ||
      latDegFault ||
      latTrendFault ||
      frozenFlag ||
      stuckDur > 0 ||
      rcFault ||
      (cpuValid && cpuR.val > this.t.cpu_max) ||
      (memValid && memR.val > this.t.memory_max) ||
      (latValid && latR.val > this.t.latency_max_ms) ||
      (tempValid && (tempR.val > this.t.temperature_max_c || tempR.val < -5)) ||
      (lossValid && lossR.val > this.t.packet_loss_max) ||
      (rpsValid && rpsR.val < this.t.throughput_min_rps);

    if (isAnomaly) this.anomalyCount++;

    const rawTs = ci.timestamp >= 0 ? cells[ci.timestamp] : '';
    const tsLabel = rawTs ? (rawTs.length > 19 ? rawTs.slice(11, 19) : rawTs) : `#${rowNum}`;
    const errForBucket = ci.error_rate >= 0
      ? (errValid ? errR.val : null)
      : (lossValid ? Math.min(100, lossR.val * 0.9) : null);
    this.pushBucket(
      rowNum,
      tsLabel,
      cpuValid ? cpuR.val : null,
      memValid ? memR.val : null,
      latValid ? latR.val : null,
      rpsValid ? rpsR.val : null,
      errForBucket,
      tempValid ? tempR.val : null,
      isAnomaly
    );

    // Append to 100-row page store for instant <1ms pagination
    const pageIdx = Math.floor((rowNum - 1) / PAGE_SIZE);
    if (!this.rowPages[pageIdx]) this.rowPages[pageIdx] = [];
    const hasDisplayMissing =
      rowHasMissing &&
      cells.some((c, idx) => idx !== ci.anomaly_type && isBlankValue(c));
    this.rowPages[pageIdx].push({
      rowNumber: rowNum,
      cells,
      isAnomaly,
      isInvalid: rowHasInvalid,
      hasMissing: hasDisplayMissing,
    });

    // Stratified 400-row sample for backend Isolation Forest pipeline
    if (isAnomaly) {
      this.seenAnom++;
      if (this.anomSample.length >= 180) {
        for (let k = this.anomSample.length - 1; k >= 0; k -= 2) this.anomSample.splice(k, 1);
        this.anomStride *= 2;
      }
      if (this.seenAnom % this.anomStride === 0 || this.anomSample.length < 40) {
        this.anomSample.push(rowToTelemetryRecord(cells, ci, rowNum));
      }
    } else {
      this.seenNormal++;
      if (this.normalSample.length >= 220) {
        for (let k = this.normalSample.length - 1; k >= 0; k -= 2) this.normalSample.splice(k, 1);
        this.normalStride *= 2;
      }
      if (this.seenNormal % this.normalStride === 0 || this.normalSample.length < 60) {
        this.normalSample.push(rowToTelemetryRecord(cells, ci, rowNum));
      }
    }
  }

  finalize(params: {
    file: File | Blob;
    fileName: string;
    format: SupportedDatasetFormat;
    detectionMethod: 'binary-signature' | 'content-sniff' | 'extension';
    availableSources?: string[];
    selectedSource?: string;
    formatNotes?: string;
  }): UnifiedDatasetResult {
    if (this.totalRows === 0) {
      throw new Error(`No data rows were found in "${params.fileName}". Verify the file is not empty or header-only.`);
    }

    const columnProfiles: ColumnProfile[] = this.headers.map((name, index) => {
      const tr = this.trackers[index];
      const missingPct = this.totalRows > 0 ? Number(((tr.missingCount / this.totalRows) * 100).toFixed(1)) : 0;
      return {
        name,
        index,
        dataType: finalizeColumnType(tr),
        missingCount: tr.missingCount,
        missingPct,
        uniqueSampleCount: tr.uniqueValues.size,
        sampleValue: tr.sampleValue,
      };
    });

    const chartBuckets: ChartBucketPoint[] = this.bucketAgg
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

    const findings: DatasetAuditFinding[] = [];
    const ci = this.colIdx;
    const t = this.t;

    if (this.cpuBreachCount > 0) {
      findings.push({
        severity: this.cpuPeak > 90 ? 'critical' : 'warning',
        title: `CPU Overload (${this.cpuBreachCount.toLocaleString()} rows)`,
        detail: `Peak ${this.cpuPeak.toFixed(1)}% (>${t.cpu_max}%) e.g. rows ${this.cpuRows.join(', ')}.`,
        howToFix: 'Throttle runaway CPU jobs, scale workers, or adjust cpu_max in Model & Config.',
      });
    }
    if (this.memBreachCount > 0) {
      findings.push({
        severity: this.memPeak > 92 ? 'critical' : 'warning',
        title: `Memory Saturation (${this.memBreachCount.toLocaleString()} rows)`,
        detail: `Peak ${this.memPeak.toFixed(1)}% (>${t.memory_max}%) e.g. rows ${this.memRows.join(', ')}.`,
        howToFix: 'Inspect memory leaks, recycle saturated workers, or enforce cache limits.',
      });
    }
    if (this.latBreachCount > 0) {
      findings.push({
        severity: this.latPeak > 250 ? 'critical' : 'warning',
        title: `Latency Degradation (${this.latBreachCount.toLocaleString()} rows)`,
        detail: `Peak ${this.latPeak.toFixed(0)}ms (>${t.latency_max_ms}ms) e.g. rows ${this.latRows.join(', ')}.`,
        howToFix: 'Check slow DB queries, clear connection pool queues, or reroute traffic.',
      });
    }
    if (this.tempHighCount > 0) {
      findings.push({
        severity: this.tempPeak > 82 ? 'critical' : 'warning',
        title: `temperature_c Overheat (${this.tempHighCount.toLocaleString()} rows)`,
        detail: `Peak ${this.tempPeak.toFixed(1)}°C (>${t.temperature_max_c}°C) on rows ${this.tempHighRows.join(', ')}.`,
        howToFix: 'Check cooling/airflow and verify thermal sensor calibration.',
      });
    }
    if (this.tempLowCount > 0) {
      findings.push({
        severity: 'warning',
        title: `temperature_c Low / Sensor Fault (${this.tempLowCount.toLocaleString()} rows)`,
        detail: `Dropped to ${this.tempLow.toFixed(1)}°C (<-5°C) on rows ${this.tempLowRows.join(', ')}.`,
        howToFix: 'Verify probe wiring and unit conversion (°C vs raw ADC).',
      });
    }
    if (this.missingSensorIdCount > 0) {
      findings.push({
        severity: 'warning',
        title: `sensor_id Missing (${this.missingSensorIdCount.toLocaleString()} rows)`,
        detail: `Blank sensor_id on rows ${this.missingSensorIdRows.join(', ')}.`,
        howToFix: 'Assign unique sensor_id values on every row for hardware traceability.',
      });
    }
    if (this.affectedSensors.size > 0) {
      findings.push({
        severity: 'critical',
        title: `Affected sensor_id (${this.affectedSensors.size} probe${this.affectedSensors.size === 1 ? '' : 's'})`,
        detail: `Faults reported on sensor(s): ${Array.from(this.affectedSensors).join(', ')}.`,
        howToFix: 'Inspect, recalibrate, or restart collectors on these sensor probes immediately.',
      });
    }
    if (this.statusFaultCount > 0) {
      findings.push({
        severity: 'critical',
        title: `sensor_status Problem (${this.statusFaultCount.toLocaleString()} rows)`,
        detail: `Status [${Array.from(this.statusFaultVals).join(', ')}] e.g. rows ${this.statusFaultRows.join(', ')}.`,
        howToFix: 'Restart failing sensor agent and check probe connectivity.',
      });
    }
    if (this.latDegCount > 0) {
      findings.push({
        severity: this.latDegCount >= 3 ? 'critical' : 'warning',
        title: `latency_degradation Detected (${this.latDegCount.toLocaleString()} rows)`,
        detail: `Values [${Array.from(this.latDegVals).join(', ')}] e.g. rows ${this.latDegRows.join(', ')}.`,
        howToFix: 'Check slow DB/API queries and queue backpressure.',
      });
    }
    if (this.latTrendCount > 0) {
      findings.push({
        severity: 'warning',
        title: `latency_trend Rising / Degrading (${this.latTrendCount.toLocaleString()} rows)`,
        detail: `Trend [${Array.from(this.latTrendVals).join(', ')}] e.g. rows ${this.latTrendRows.join(', ')}.`,
        howToFix: 'Investigate gradual memory leaks or growing request queues.',
      });
    }
    if (this.frozenCount > 0) {
      findings.push({
        severity: 'critical',
        title: `frozen_sensor_detected (${this.frozenCount.toLocaleString()} rows)`,
        detail: `Flagged on rows ${this.frozenRows.join(', ')}${this.frozenSensors.size > 0 ? ` · Sensors: ${Array.from(this.frozenSensors).join(', ')}` : ''}.`,
        howToFix: 'Restart collector daemon on the frozen probe and quarantine stale readings.',
      });
    }
    if (this.stuckCount > 0) {
      findings.push({
        severity: this.stuckMax >= 30 ? 'critical' : 'warning',
        title: `stuck_duration_seconds > 0 (${this.stuckCount.toLocaleString()} rows)`,
        detail: `Max stuck ${this.stuckMax.toFixed(0)}s e.g. rows ${this.stuckRows.join(', ')}${this.stuckSensors.size > 0 ? ` · Sensors: ${Array.from(this.stuckSensors).join(', ')}` : ''}.`,
        howToFix: 'Check probe polling intervals and daemon hang logs.',
      });
    }
    if (this.rcFaultCount > 0) {
      const topLabels = Array.from(this.rcCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([lbl, cnt]) => `${lbl} (${cnt.toLocaleString()})`)
        .join(', ');
      findings.push({
        severity: 'critical',
        title: `root_cause_label Faults (${this.rcFaultCount.toLocaleString()} rows)`,
        detail: `Reported label(s): ${topLabels} e.g. rows ${this.rcRows.join(', ')}.`,
        howToFix: 'Review labeled failure causes in Investigation & Recommendations panels.',
      });
    }
    if (this.lossBreachCount > 0) {
      findings.push({
        severity: this.lossPeak > 10 ? 'critical' : 'warning',
        title: `Packet Loss Spike (${this.lossBreachCount.toLocaleString()} rows)`,
        detail: `Peak ${this.lossPeak.toFixed(2)}% (>${t.packet_loss_max}%) e.g. rows ${this.lossRows.join(', ')}.`,
        howToFix: 'Check NIC ring buffers and switch port errors.',
      });
    }
    if (this.rpsLowCount > 0) {
      findings.push({
        severity: this.rpsLow < 120 ? 'critical' : 'warning',
        title: `Throughput Collapse (${this.rpsLowCount.toLocaleString()} rows)`,
        detail: `Lowest ${this.rpsLow.toFixed(1)} rps (<${t.throughput_min_rps} rps) e.g. rows ${this.rpsRows.join(', ')}.`,
        howToFix: 'Clear downstream lock/queue contention and scale replicas.',
      });
    }
    if (this.errHighCount > 0) {
      findings.push({
        severity: this.errPeak > 5 ? 'critical' : 'warning',
        title: `Error Rate Elevated (${this.errHighCount.toLocaleString()} rows)`,
        detail: `Peak ${this.errPeak.toFixed(2)}% error rate (>1%).`,
        howToFix: 'Inspect API 5xx logs and upstream timeout thresholds.',
      });
    }
    if (this.duplicateRows > 0) {
      findings.push({
        severity: 'warning',
        title: `Duplicate Rows Detected (${this.duplicateRows.toLocaleString()}${this.duplicateCheckCapped ? '+' : ''})`,
        detail: `Found ${this.duplicateRows.toLocaleString()} exact duplicate record(s) across ${this.totalRows.toLocaleString()} rows.`,
        howToFix: 'Deduplicate your source table or check retry logic in your telemetry collector.',
      });
    }
    if (this.missingCells > 0 || this.invalidRows > 0) {
      findings.push({
        severity: 'info',
        title: `Missing & Invalid Summary (${this.missingCells.toLocaleString()} missing · ${this.invalidRows.toLocaleString()} invalid rows)`,
        detail: `Detected across all ${this.totalColumns} column(s); safely handled without crashing (${this.repairedCells.toLocaleString()} auto-repaired).`,
        howToFix: 'Review column missing % inside the Schema & Data Types panel below.',
      });
    }
    if (this.truncatedAtLimit) {
      findings.push({
        severity: 'info',
        title: `Reached ${MAX_NON_CSV_ROWS.toLocaleString()}-row safety limit`,
        detail: `Loaded the first ${MAX_NON_CSV_ROWS.toLocaleString()} records cleanly in browser memory.`,
        howToFix: 'Convert files larger than 500,000 rows to CSV/TSV to stream up to 1,000,000 rows.',
      });
    }

    const totalPages = Math.max(1, this.rowPages.length);
    const analysisRecords = [...this.normalSample, ...this.anomSample].slice(0, 400);

    return {
      fileName: params.fileName,
      fileSizeBytes: params.file.size,
      format: params.format,
      formatLabel: getFormatLabel(params.format),
      detectionMethod: params.detectionMethod,
      delimiter: params.format === 'tsv' ? '\t' : ',',
      headers: this.headers,
      totalColumns: this.totalColumns,
      totalRows: this.totalRows,
      validRows: this.validRows,
      invalidRows: this.invalidRows,
      missingCells: this.missingCells,
      repairedCells: this.repairedCells,
      duplicateRows: this.duplicateRows,
      duplicateCheckCapped: this.duplicateCheckCapped,
      anomalyCount: this.anomalyCount,
      truncatedAtLimit: this.truncatedAtLimit,
      hasErrorRateColumn: ci.error_rate >= 0,
      columnSummary: {
        hasCpu: ci.cpu_usage >= 0,
        hasMemory: ci.memory_usage >= 0,
        hasLatency: ci.latency_ms >= 0,
        hasTemp: ci.temperature_c >= 0,
        hasLoss: ci.packet_loss >= 0,
        hasThroughput: ci.throughput_rps >= 0,
        hasErrorRate: ci.error_rate >= 0,
        hasSensorId: ci.sensor_id >= 0,
        hasSensorStatus: ci.sensor_status >= 0,
        hasLatDeg: ci.latency_degradation >= 0,
        hasLatTrend: ci.latency_trend >= 0,
        hasFrozen: ci.frozen_sensor_detected >= 0,
        hasStuckDur: ci.stuck_duration_seconds >= 0,
        hasRootCause: ci.root_cause_label >= 0,
      },
      columnProfiles,
      availableSources: params.availableSources,
      selectedSource: params.selectedSource,
      formatNotes: params.formatNotes,
      pageByteOffsets: new Float64Array(0),
      rowPages: this.rowPages,
      fileRef: params.file,
      totalPages,
      chartBuckets,
      analysisRecords,
      auditFindings: findings,
      errorSamples: this.errorSamples,
    };
  }
}

async function yieldToPaint() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function collectObjectRowsInto(
  objects: Record<string, unknown>[],
  collector: UnifiedRowCollector,
  progress?: {
    totalBytes: number;
    formatLabel: string;
    onProgress?: (p: DatasetProgressUpdate) => void;
    stage: string;
  }
) {
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    const row = new Array<unknown>(collector.totalColumns);
    for (let c = 0; c < collector.totalColumns; c++) {
      const k = collector.headers[c];
      row[c] = Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : '';
    }
    collector.addRow(row);
    if (progress && i > 0 && i % 25000 === 0) {
      progress.onProgress?.({
        percent: Math.min(96, 40 + Math.round((i / Math.max(1, objects.length)) * 55)),
        rowsProcessed: i,
        bytesProcessed: Math.round((i / Math.max(1, objects.length)) * progress.totalBytes),
        totalBytes: progress.totalBytes,
        stage: progress.stage,
        formatLabel: progress.formatLabel,
      });
    }
  }
}

function flattenObjectShallow(obj: Record<string, unknown>, prefix = '', out = new Map<string, unknown>()): Map<string, unknown> {
  for (const [key, val] of Object.entries(obj)) {
    if (UNSAFE_KEYS.has(key)) continue;
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
      const entries = Object.keys(val);
      if (entries.length > 0 && entries.length <= 12 && prefix.split('.').length < 2) {
        flattenObjectShallow(val as Record<string, unknown>, fullKey, out);
      } else {
        out.set(fullKey, JSON.stringify(val));
      }
    } else if (Array.isArray(val)) {
      out.set(fullKey, JSON.stringify(val));
    } else {
      out.set(fullKey, val);
    }
  }
  return out;
}

function collectSafeHeaders(items: Record<string, unknown>[]): string[] {
  const headerSet = new Set<string>();
  // Scan first 500 rows + evenly spaced samples so late optional keys are discovered too
  const scanCount = Math.min(items.length, 500);
  for (let i = 0; i < scanCount; i++) {
    for (const k of Object.keys(items[i])) {
      if (!UNSAFE_KEYS.has(k)) headerSet.add(k);
    }
  }
  if (items.length > 500) {
    const stride = Math.max(1, Math.floor(items.length / 200));
    for (let i = 500; i < items.length; i += stride) {
      for (const k of Object.keys(items[i])) {
        if (!UNSAFE_KEYS.has(k)) headerSet.add(k);
      }
    }
  }
  return Array.from(headerSet);
}

/**
 * Parse XLSX / XLS Excel workbooks via patched @e965/xlsx (0.20.3) with dense mode for 150k+ rows.
 */
async function parseExcelFile(
  file: File | Blob,
  fileName: string,
  format: 'xlsx' | 'xls',
  detectionMethod: 'binary-signature' | 'content-sniff' | 'extension',
  thresholds?: DetectorConfig['thresholds'],
  onProgress?: (p: DatasetProgressUpdate) => void,
  preferredSheet?: string
): Promise<UnifiedDatasetResult> {
  const formatLabel = getFormatLabel(format);
  onProgress?.({
    percent: 12,
    rowsProcessed: 0,
    bytesProcessed: 0,
    totalBytes: file.size,
    stage: `Reading ${formatLabel} workbook...`,
    formatLabel,
  });
  await yieldToPaint();

  let wb: XLSX.WorkBook;
  try {
    const ab = await file.arrayBuffer();
    wb = XLSX.read(ab, { type: 'array', dense: true, cellDates: true, cellNF: false, cellStyles: false });
  } catch (err) {
    throw new Error(
      `Could not open ${formatLabel} file "${fileName}": ${(err as Error).message || 'corrupted or password-protected workbook'}.`
    );
  }

  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error(`${formatLabel} file "${fileName}" contains no worksheets.`);
  }

  // Pick requested sheet or auto-select the largest non-empty worksheet
  let selectedSheet = preferredSheet && wb.SheetNames.includes(preferredSheet) ? preferredSheet : '';
  if (!selectedSheet) {
    let bestRows = -1;
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      if (!ws) continue;
      const ref = ws['!ref'];
      const approxRows = ref ? XLSX.utils.decode_range(ref).e.r + 1 : 0;
      if (approxRows > bestRows) {
        bestRows = approxRows;
        selectedSheet = name;
      }
    }
    if (!selectedSheet) selectedSheet = wb.SheetNames[0];
  }

  const ws = wb.Sheets[selectedSheet];
  if (!ws) {
    throw new Error(`Worksheet "${selectedSheet}" in "${fileName}" is empty or unreadable.`);
  }

  onProgress?.({
    percent: 42,
    rowsProcessed: 0,
    bytesProcessed: Math.round(file.size * 0.45),
    totalBytes: file.size,
    stage: `Extracting sheet "${selectedSheet}"...`,
    formatLabel,
  });
  await yieldToPaint();

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: true,
    defval: '',
    blankrows: false,
  });

  if (matrix.length < 2) {
    throw new Error(
      `Worksheet "${selectedSheet}" in "${fileName}" needs a header row and at least one data row.`
    );
  }

  const rawHeaders = (matrix[0] || []).map((cell, i) => {
    const s = formatCellValue(cell);
    return s.length > 0 ? s : `column_${i + 1}`;
  });
  // Find widest row among first 50 rows so extra unlabeled columns aren't missed
  let maxCols = rawHeaders.length;
  for (let i = 1; i < Math.min(matrix.length, 50); i++) {
    if ((matrix[i]?.length ?? 0) > maxCols) maxCols = matrix[i].length;
  }
  while (rawHeaders.length < maxCols) {
    rawHeaders.push(`column_${rawHeaders.length + 1}`);
  }

  const collector = new UnifiedRowCollector(rawHeaders, thresholds);
  const totalDataRows = matrix.length - 1;
  let lastPaint = performance.now();

  for (let i = 1; i < matrix.length; i++) {
    collector.addRow(matrix[i] || []);
    if (collector.truncatedAtLimit) break;
    if (i % 10000 === 0 && performance.now() - lastPaint > 45) {
      lastPaint = performance.now();
      onProgress?.({
        percent: Math.min(97, 45 + Math.round((i / Math.max(1, totalDataRows)) * 52)),
        rowsProcessed: i,
        bytesProcessed: Math.round((i / Math.max(1, totalDataRows)) * file.size),
        totalBytes: file.size,
        stage: `Analyzing rows in "${selectedSheet}"...`,
        formatLabel,
      });
      await yieldToPaint();
    }
  }

  onProgress?.({
    percent: 100,
    rowsProcessed: collector.totalRows,
    bytesProcessed: file.size,
    totalBytes: file.size,
    stage: 'Complete',
    formatLabel,
  });

  return collector.finalize({
    file,
    fileName,
    format,
    detectionMethod,
    availableSources: wb.SheetNames,
    selectedSource: selectedSheet,
    formatNotes:
      wb.SheetNames.length > 1
        ? `Workbook has ${wb.SheetNames.length} sheets; displaying "${selectedSheet}".`
        : undefined,
  });
}

/**
 * Parse JSON arrays, wrapper objects ({ records/data/rows/items: [...] }), or streaming JSONL/NDJSON.
 */
async function parseJsonFile(
  file: File | Blob,
  fileName: string,
  detectionMethod: 'binary-signature' | 'content-sniff' | 'extension',
  thresholds?: DetectorConfig['thresholds'],
  onProgress?: (p: DatasetProgressUpdate) => void
): Promise<UnifiedDatasetResult> {
  const formatLabel = 'JSON / JSONL';
  onProgress?.({
    percent: 15,
    rowsProcessed: 0,
    bytesProcessed: 0,
    totalBytes: file.size,
    stage: 'Reading JSON dataset...',
    formatLabel,
  });
  await yieldToPaint();

  const text = (await file.text()).replace(/^\uFEFF/, '').trim();
  if (!text) {
    throw new Error(`JSON file "${fileName}" is empty.`);
  }

  const normalizedRows: Record<string, unknown>[] = [];
  let isJsonl = false;

  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      let arr: unknown[] | null = null;
      if (Array.isArray(parsed)) {
        arr = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        for (const candidate of ['records', 'data', 'rows', 'items', 'results', 'telemetry', 'events', 'metrics']) {
          if (Array.isArray(obj[candidate])) {
            arr = obj[candidate] as unknown[];
            break;
          }
        }
        if (!arr) {
          // Pick the first array-of-objects property
          for (const [k, v] of Object.entries(obj)) {
            if (!UNSAFE_KEYS.has(k) && Array.isArray(v) && v.length > 0 && typeof v[0] === 'object') {
              arr = v;
              break;
            }
          }
        }
        if (!arr) {
          // Single flat record object
          arr = [parsed];
        }
      }
      if (!arr || arr.length === 0) {
        throw new Error('JSON contains an empty array with zero records.');
      }
      for (let i = 0; i < arr.length && normalizedRows.length < MAX_NON_CSV_ROWS; i++) {
        const item = arr[i];
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const flat = flattenObjectShallow(item as Record<string, unknown>);
          const safeObj: Record<string, unknown> = Object.create(null);
          flat.forEach((v, k) => {
            safeObj[k] = v;
          });
          normalizedRows.push(safeObj);
        }
      }
    } catch (jsonErr) {
      // Fallback: try JSONL / NDJSON line-by-line
      if (text.startsWith('{')) {
        isJsonl = true;
      } else {
        throw new Error(
          `Invalid JSON syntax in "${fileName}": ${(jsonErr as Error).message}. Check quotes, braces, and trailing commas.`
        );
      }
    }
  } else {
    isJsonl = true;
  }

  if (isJsonl) {
    const lines = text.split(/\r?\n/);
    let parseFailures = 0;
    for (let i = 0; i < lines.length && normalizedRows.length < MAX_NON_CSV_ROWS; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const item = JSON.parse(line) as unknown;
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const flat = flattenObjectShallow(item as Record<string, unknown>);
          const safeObj: Record<string, unknown> = Object.create(null);
          flat.forEach((v, k) => {
            safeObj[k] = v;
          });
          normalizedRows.push(safeObj);
        } else {
          parseFailures++;
        }
      } catch {
        parseFailures++;
      }
      if (i > 0 && i % 25000 === 0) {
        onProgress?.({
          percent: Math.min(48, 15 + Math.round((i / Math.max(1, lines.length)) * 33)),
          rowsProcessed: normalizedRows.length,
          bytesProcessed: Math.round((i / Math.max(1, lines.length)) * file.size),
          totalBytes: file.size,
          stage: 'Parsing JSONL records...',
          formatLabel,
        });
        await yieldToPaint();
      }
    }
    if (normalizedRows.length === 0) {
      throw new Error(
        `Could not parse JSON/JSONL records from "${fileName}" (${parseFailures} invalid lines). Verify each record is a valid JSON object.`
      );
    }
  }

  if (normalizedRows.length === 0) {
    throw new Error(`No object records found in JSON file "${fileName}".`);
  }

  const headers = collectSafeHeaders(normalizedRows);
  const collector = new UnifiedRowCollector(headers, thresholds);
  collectObjectRowsInto(normalizedRows, collector, {
    totalBytes: file.size,
    formatLabel,
    onProgress,
    stage: 'Validating schema & detecting anomalies...',
  });

  onProgress?.({
    percent: 100,
    rowsProcessed: collector.totalRows,
    bytesProcessed: file.size,
    totalBytes: file.size,
    stage: 'Complete',
    formatLabel,
  });

  return collector.finalize({
    file,
    fileName,
    format: 'json',
    detectionMethod,
    formatNotes: isJsonl ? 'Parsed as line-delimited JSONL/NDJSON.' : 'Parsed as structured JSON array.',
  });
}

/**
 * Safely parse XML datasets using DOMParser after blocking DTD/ENTITY declarations (prevents XXE/entity expansion).
 */
async function parseXmlFile(
  file: File | Blob,
  fileName: string,
  detectionMethod: 'binary-signature' | 'content-sniff' | 'extension',
  thresholds?: DetectorConfig['thresholds'],
  onProgress?: (p: DatasetProgressUpdate) => void
): Promise<UnifiedDatasetResult> {
  const formatLabel = 'XML';
  onProgress?.({
    percent: 18,
    rowsProcessed: 0,
    bytesProcessed: 0,
    totalBytes: file.size,
    stage: 'Validating XML safety & structure...',
    formatLabel,
  });
  await yieldToPaint();

  const text = (await file.text()).replace(/^\uFEFF/, '').trim();
  if (!text) {
    throw new Error(`XML file "${fileName}" is empty.`);
  }

  // Block DOCTYPE / ENTITY definitions to prevent external entity resolution and billion-laughs expansion
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(text)) {
    throw new Error(
      `XML file "${fileName}" contains DTD/ENTITY declarations, which are rejected for safety. Export plain element-based XML data instead.`
    );
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'application/xml');
  const parseError = doc.getElementsByTagName('parsererror')[0];
  if (parseError) {
    const errText = (parseError.textContent || 'Malformed XML markup').slice(0, 180);
    throw new Error(`Invalid XML syntax in "${fileName}": ${errText}`);
  }

  const root = doc.documentElement;
  if (!root) {
    throw new Error(`XML file "${fileName}" has no root element.`);
  }

  // Auto-locate repeating record nodes (direct children or nested 1–2 levels like <dataset><records><record>)
  let candidateParent: Element = root;
  const countChildTags = (el: Element): { tag: string; count: number } => {
    const counts = new Map<string, number>();
    for (let i = 0; i < el.children.length; i++) {
      const tag = el.children[i].tagName;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    let bestTag = '';
    let bestCount = 0;
    counts.forEach((cnt, tag) => {
      if (cnt > bestCount) {
        bestCount = cnt;
        bestTag = tag;
      }
    });
    return { tag: bestTag, count: bestCount };
  };

  let best = countChildTags(root);
  if (best.count <= 1 && root.children.length > 0) {
    // Check nested container nodes (e.g., <root><rows><row>...)
    for (let i = 0; i < root.children.length; i++) {
      const sub = countChildTags(root.children[i]);
      if (sub.count > best.count) {
        best = sub;
        candidateParent = root.children[i];
      }
    }
  }

  const rowNodes: Element[] = [];
  if (best.tag && best.count >= 1) {
    for (let i = 0; i < candidateParent.children.length; i++) {
      const child = candidateParent.children[i];
      if (child.tagName === best.tag) rowNodes.push(child);
    }
  } else {
    rowNodes.push(root);
  }

  const objects: Record<string, unknown>[] = [];
  for (let i = 0; i < rowNodes.length && objects.length < MAX_NON_CSV_ROWS; i++) {
    const node = rowNodes[i];
    const safeObj: Record<string, unknown> = Object.create(null);
    // Capture attributes too
    for (let a = 0; a < node.attributes.length; a++) {
      const attr = node.attributes[a];
      if (!UNSAFE_KEYS.has(attr.name)) safeObj[attr.name] = attr.value;
    }
    // Capture child elements
    if (node.children.length > 0) {
      for (let c = 0; c < node.children.length; c++) {
        const el = node.children[c];
        const key = el.tagName;
        if (UNSAFE_KEYS.has(key)) continue;
        if (el.children.length === 0) {
          safeObj[key] = el.textContent?.trim() ?? '';
        } else {
          // One extra level flatten
          for (let g = 0; g < el.children.length; g++) {
            const sub = el.children[g];
            const subKey = `${key}.${sub.tagName}`;
            if (!UNSAFE_KEYS.has(subKey)) safeObj[subKey] = sub.textContent?.trim() ?? '';
          }
        }
      }
    } else if (Object.keys(safeObj).length === 0) {
      safeObj[node.tagName] = node.textContent?.trim() ?? '';
    }
    objects.push(safeObj);
    if (i > 0 && i % 15000 === 0) {
      onProgress?.({
        percent: Math.min(55, 20 + Math.round((i / Math.max(1, rowNodes.length)) * 35)),
        rowsProcessed: objects.length,
        bytesProcessed: Math.round((i / Math.max(1, rowNodes.length)) * file.size),
        totalBytes: file.size,
        stage: `Extracting <${best.tag || root.tagName}> records...`,
        formatLabel,
      });
      await yieldToPaint();
    }
  }

  if (objects.length === 0) {
    throw new Error(`No data records found inside XML file "${fileName}".`);
  }

  const headers = collectSafeHeaders(objects);
  if (headers.length === 0) {
    throw new Error(`XML records in "${fileName}" contain no fields or attributes.`);
  }

  const collector = new UnifiedRowCollector(headers, thresholds);
  collectObjectRowsInto(objects, collector, {
    totalBytes: file.size,
    formatLabel,
    onProgress,
    stage: 'Analyzing XML columns & anomalies...',
  });

  onProgress?.({
    percent: 100,
    rowsProcessed: collector.totalRows,
    bytesProcessed: file.size,
    totalBytes: file.size,
    stage: 'Complete',
    formatLabel,
  });

  return collector.finalize({
    file,
    fileName,
    format: 'xml',
    detectionMethod,
    formatNotes: `Extracted ${objects.length.toLocaleString()} <${best.tag || root.tagName}> record elements.`,
  });
}

/**
 * Parse binary Apache Parquet files via hyparquet + hyparquet-compressors (supports SNAPPY/GZIP/ZSTD/BROTLI/LZ4).
 */
async function parseParquetFile(
  file: File | Blob,
  fileName: string,
  detectionMethod: 'binary-signature' | 'content-sniff' | 'extension',
  thresholds?: DetectorConfig['thresholds'],
  onProgress?: (p: DatasetProgressUpdate) => void
): Promise<UnifiedDatasetResult> {
  const formatLabel = 'Apache Parquet';
  onProgress?.({
    percent: 10,
    rowsProcessed: 0,
    bytesProcessed: 0,
    totalBytes: file.size,
    stage: 'Reading Parquet footer metadata...',
    formatLabel,
  });
  await yieldToPaint();

  const arrayBuffer = await file.arrayBuffer();
  const asyncBuf = {
    byteLength: arrayBuffer.byteLength,
    slice: async (start: number, end?: number) => arrayBuffer.slice(start, end),
  };

  let metadata: Awaited<ReturnType<typeof parquetMetadataAsync>>;
  try {
    metadata = await parquetMetadataAsync(asyncBuf);
  } catch (err) {
    throw new Error(
      `Invalid or corrupted Apache Parquet file "${fileName}": ${(err as Error).message || 'unreadable footer metadata'}.`
    );
  }

  const numRowsTotal = Number(metadata.num_rows ?? 0);
  if (numRowsTotal <= 0) {
    throw new Error(`Parquet file "${fileName}" contains 0 rows.`);
  }

  const headers = (metadata.schema ?? [])
    .slice(1)
    .filter((s) => !s.num_children)
    .map((s, i) => s.name || `column_${i + 1}`);

  if (headers.length === 0) {
    throw new Error(`Parquet file "${fileName}" has no readable data columns in its schema.`);
  }

  const targetRows = Math.min(numRowsTotal, MAX_NON_CSV_ROWS);
  const collector = new UnifiedRowCollector(headers, thresholds);
  const BATCH = 20_000;

  for (let rowStart = 0; rowStart < targetRows; rowStart += BATCH) {
    const rowEnd = Math.min(targetRows, rowStart + BATCH);
    await parquetRead({
      file: asyncBuf,
      metadata,
      compressors,
      rowStart,
      rowEnd,
      onComplete: (rows) => {
        for (let i = 0; i < rows.length; i++) {
          collector.addRow(rows[i] as unknown[]);
        }
      },
    });
    onProgress?.({
      percent: Math.min(98, 15 + Math.round((rowEnd / targetRows) * 82)),
      rowsProcessed: rowEnd,
      bytesProcessed: Math.round((rowEnd / targetRows) * file.size),
      totalBytes: file.size,
      stage: `Decoding Parquet row batch (${rowEnd.toLocaleString()} / ${targetRows.toLocaleString()})...`,
      formatLabel,
    });
    await yieldToPaint();
  }

  onProgress?.({
    percent: 100,
    rowsProcessed: collector.totalRows,
    bytesProcessed: file.size,
    totalBytes: file.size,
    stage: 'Complete',
    formatLabel,
  });

  return collector.finalize({
    file,
    fileName,
    format: 'parquet',
    detectionMethod,
    formatNotes: `Decoded ${collector.totalRows.toLocaleString()} rows from ${metadata.row_groups?.length ?? 1} Parquet row group(s).`,
  });
}

/**
 * Parse binary SQLite databases via sql.js WebAssembly (safe read-only query, quoted identifiers, parameterized LIMIT/OFFSET).
 */
async function parseSqliteFile(
  file: File | Blob,
  fileName: string,
  detectionMethod: 'binary-signature' | 'content-sniff' | 'extension',
  thresholds?: DetectorConfig['thresholds'],
  onProgress?: (p: DatasetProgressUpdate) => void,
  preferredTable?: string
): Promise<UnifiedDatasetResult> {
  const formatLabel = 'SQLite DB';
  onProgress?.({
    percent: 10,
    rowsProcessed: 0,
    bytesProcessed: 0,
    totalBytes: file.size,
    stage: 'Initializing SQLite WebAssembly engine...',
    formatLabel,
  });
  await yieldToPaint();

  const SQL = await getSqlJs();
  let db: Database | null = null;

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    db = new SQL.Database(bytes);

    const tableRes = db.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;"
    );
    const tables: string[] = (tableRes[0]?.values ?? []).map((r) => String(r[0]));
    if (tables.length === 0) {
      throw new Error(`SQLite database "${fileName}" contains no user tables.`);
    }

    const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

    // Determine row counts across discovered tables (auto-pick largest if none preferred)
    const tableCounts = new Map<string, number>();
    for (const tbl of tables) {
      const cntRes = db.exec(`SELECT COUNT(*) FROM ${quoteIdent(tbl)};`);
      const count = Number(cntRes[0]?.values?.[0]?.[0] ?? 0);
      tableCounts.set(tbl, Number.isFinite(count) ? count : 0);
    }

    let selectedTable = preferredTable && tables.includes(preferredTable) ? preferredTable : '';
    if (!selectedTable) {
      let best = -1;
      for (const tbl of tables) {
        const c = tableCounts.get(tbl) ?? 0;
        if (c > best) {
          best = c;
          selectedTable = tbl;
        }
      }
      if (!selectedTable) selectedTable = tables[0];
    }

    const totalInTable = tableCounts.get(selectedTable) ?? 0;
    if (totalInTable === 0) {
      throw new Error(`Table "${selectedTable}" in "${fileName}" is empty (0 rows).`);
    }

    const colInfo = db.exec(`PRAGMA table_info(${quoteIdent(selectedTable)});`);
    const headers = (colInfo[0]?.values ?? []).map((r, i) => String(r[1] ?? `column_${i + 1}`));
    if (headers.length === 0) {
      throw new Error(`Table "${selectedTable}" in "${fileName}" has no columns.`);
    }

    const targetRows = Math.min(totalInTable, MAX_NON_CSV_ROWS);
    const collector = new UnifiedRowCollector(headers, thresholds);
    const BATCH = 10_000;
    const stmt = db.prepare(`SELECT * FROM ${quoteIdent(selectedTable)} LIMIT ? OFFSET ?;`);

    try {
      for (let offset = 0; offset < targetRows; offset += BATCH) {
        stmt.bind([BATCH, offset]);
        while (stmt.step()) {
          collector.addRow(stmt.get());
        }
        stmt.reset();
        const done = Math.min(targetRows, offset + BATCH);
        onProgress?.({
          percent: Math.min(98, 22 + Math.round((done / targetRows) * 76)),
          rowsProcessed: done,
          bytesProcessed: Math.round((done / targetRows) * file.size),
          totalBytes: file.size,
          stage: `Reading table "${selectedTable}" (${done.toLocaleString()} / ${targetRows.toLocaleString()})...`,
          formatLabel,
        });
        await yieldToPaint();
      }
    } finally {
      stmt.free();
    }

    onProgress?.({
      percent: 100,
      rowsProcessed: collector.totalRows,
      bytesProcessed: file.size,
      totalBytes: file.size,
      stage: 'Complete',
      formatLabel,
    });

    return collector.finalize({
      file,
      fileName,
      format: 'sqlite',
      detectionMethod,
      availableSources: tables,
      selectedSource: selectedTable,
      formatNotes:
        tables.length > 1
          ? `Database contains ${tables.length} tables; displaying "${selectedTable}" (${totalInTable.toLocaleString()} rows).`
          : `Read table "${selectedTable}" (${totalInTable.toLocaleString()} rows).`,
    });
  } catch (err) {
    const msg = (err as Error).message || 'corrupted SQLite file';
    if (msg.includes('SQLite database') || msg.includes('Table "')) throw err;
    throw new Error(`Could not read SQLite database "${fileName}": ${msg}`);
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}

/**
 * Enrich streaming CSV / TSV / TXT results with column data-type inference & duplicate counts
 * by sampling up to 20,000 rows from the Blob quickly (zero RAM bloat on 1,000,000-row files).
 */
async function enrichCsvWithProfilesAndDuplicates(
  csvRes: CsvStreamResult,
  format: 'csv' | 'tsv' | 'txt',
  detectionMethod: 'binary-signature' | 'content-sniff' | 'extension'
): Promise<UnifiedDatasetResult> {
  const trackers = csvRes.headers.map(() => createTypeTracker());
  const seenHashes = new Set<string>();
  let duplicateRows = 0;
  let duplicateCheckCapped = false;

  // Read up to 200 pages (20,000 rows) evenly sampled across file for fast type inference & dup check
  const pagesToInspect = Math.min(csvRes.totalPages, 150);
  const stride = Math.max(1, Math.floor(csvRes.totalPages / pagesToInspect));

  for (let p = 0; p < csvRes.totalPages; p += stride) {
    const rows = await readCsvPage(csvRes, p);
    for (let r = 0; r < rows.length; r++) {
      const cells = rows[r].cells;
      for (let c = 0; c < trackers.length; c++) {
        recordTypeSample(trackers[c], cells[c] ?? '');
      }
      if (seenHashes.size < MAX_DUPLICATE_HASHES) {
        const sig = hashRowSignature(cells);
        if (seenHashes.has(sig)) duplicateRows++;
        else seenHashes.add(sig);
      } else {
        duplicateCheckCapped = true;
      }
    }
  }

  const sampledRowTotal = Math.max(
    1,
    trackers[0]
      ? trackers[0].intCount +
          trackers[0].floatCount +
          trackers[0].boolCount +
          trackers[0].dateCount +
          trackers[0].strCount +
          trackers[0].missingCount
      : 1
  );

  const columnProfiles: ColumnProfile[] = csvRes.headers.map((name, index) => {
    const tr = trackers[index];
    const missingPct = Number(((tr.missingCount / sampledRowTotal) * 100).toFixed(1));
    return {
      name,
      index,
      dataType: finalizeColumnType(tr),
      missingCount: tr.missingCount,
      missingPct,
      uniqueSampleCount: tr.uniqueValues.size,
      sampleValue: tr.sampleValue,
    };
  });

  const auditFindings = [...csvRes.auditFindings];
  if (duplicateRows > 0) {
    auditFindings.unshift({
      severity: 'warning',
      title: `Duplicate Rows Detected (${duplicateRows.toLocaleString()}${pagesToInspect < csvRes.totalPages ? '+ in sample' : ''})`,
      detail: `Detected ${duplicateRows.toLocaleString()} duplicate row signature(s) while scanning ${sampledRowTotal.toLocaleString()} representative records.`,
      howToFix: 'Deduplicate repeated rows in your export pipeline or collector.',
    });
  }

  return {
    ...csvRes,
    format,
    formatLabel: getFormatLabel(format),
    detectionMethod,
    duplicateRows,
    duplicateCheckCapped,
    columnProfiles,
    auditFindings,
    formatNotes:
      csvRes.totalPages > pagesToInspect
        ? `Streamed all ${csvRes.totalRows.toLocaleString()} rows; column types & duplicates profiled on ${sampledRowTotal.toLocaleString()} evenly sampled rows.`
        : undefined,
  };
}

function isSafeZipEntryPath(name: string): boolean {
  if (!name || name.endsWith('/') || name.endsWith('\\')) return false;
  if (name.includes('\0')) return false;
  // Block absolute paths and Windows drive prefixes
  if (name.startsWith('/') || name.startsWith('\\') || /^[a-zA-Z]:/.test(name)) return false;
  // Normalize separators and block path traversal segments
  const parts = name.split(/[/\\]+/);
  if (parts.some((p) => p === '..' || p === '' || p === '.')) return false;
  // Skip macOS archive metadata and hidden dotfiles
  if (parts[0] === '__MACOSX') return false;
  const base = parts[parts.length - 1];
  if (base.startsWith('._') || base === '.DS_Store') return false;
  return true;
}

function getZipBaseName(entryPath: string): string {
  const parts = entryPath.split(/[/\\]+/);
  return parts[parts.length - 1] || entryPath;
}

function getZipEntryMimeType(ext: string): string {
  switch (ext) {
    case 'csv':
      return 'text/csv;charset=utf-8';
    case 'tsv':
      return 'text/tab-separated-values;charset=utf-8';
    case 'txt':
      return 'text/plain;charset=utf-8';
    case 'json':
    case 'jsonl':
    case 'ndjson':
      return 'application/json';
    case 'xml':
      return 'application/xml;charset=utf-8';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'xls':
      return 'application/vnd.ms-excel';
    case 'parquet':
      return 'application/vnd.apache.parquet';
    case 'db':
    case 'sqlite':
    case 'sqlite3':
      return 'application/x-sqlite3';
    default:
      return 'application/octet-stream';
  }
}

interface ZipCandidateEntry {
  name: string;
  ext: string;
  originalSize: number;
  compressedSize: number;
}

/**
 * Safely inspect and selectively stream-extract a dataset entry from a ZIP archive in memory.
 * Defends against zip bombs (header + live byte caps), path traversal, and nested archives.
 */
async function parseZipFile(
  file: File | Blob,
  fileName: string,
  detectionMethod: 'binary-signature' | 'content-sniff' | 'extension',
  thresholds?: DetectorConfig['thresholds'],
  onProgress?: (p: DatasetProgressUpdate) => void,
  options?: { selectedSource?: string; selectedArchiveEntry?: string }
): Promise<UnifiedDatasetResult> {
  const formatLabel = 'ZIP Archive';
  if (file.size > MAX_ZIP_ARCHIVE_BYTES) {
    throw new Error(
      `ZIP archive "${fileName}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 250 MB archive limit.`
    );
  }

  onProgress?.({
    percent: 4,
    rowsProcessed: 0,
    bytesProcessed: 0,
    totalBytes: file.size,
    stage: 'Inspecting ZIP archive entries...',
    formatLabel,
  });

  const zipBytes = new Uint8Array(await file.arrayBuffer());

  // Pass 1: list entries without inflating file contents
  const candidates: ZipCandidateEntry[] = [];
  let entryCount = 0;
  let skippedNestedZip = 0;

  try {
    const lister = new Unzip((entry) => {
      entryCount++;
      if (entryCount > MAX_ZIP_ENTRIES) return;
      if (!isSafeZipEntryPath(entry.name)) return;
      const ext = getExtension(entry.name);
      if (ext === 'zip') {
        skippedNestedZip++;
        return;
      }
      if (!ZIP_DATASET_EXTENSIONS.has(ext)) return;
      candidates.push({
        name: entry.name,
        ext,
        originalSize: typeof entry.originalSize === 'number' ? entry.originalSize : 0,
        compressedSize: typeof entry.size === 'number' ? entry.size : 0,
      });
    });
    lister.register(UnzipInflate);
    lister.register(UnzipPassThrough);
    lister.push(zipBytes, true);
  } catch (err) {
    throw new Error(
      `Could not read ZIP archive "${fileName}": ${(err as Error)?.message || 'archive may be corrupted or encrypted'}.`
    );
  }

  if (candidates.length === 0) {
    const hint =
      skippedNestedZip > 0
        ? ' Nested .zip archives inside a ZIP are not extracted automatically—please extract and upload the inner dataset file.'
        : '';
    throw new Error(
      `ZIP archive "${fileName}" does not contain any supported dataset files (${SUPPORTED_FORMATS_LABEL.replace(', ZIP', '')}).${hint}`
    );
  }

  // Pick requested archive entry or auto-select the largest valid dataset file
  const sorted = [...candidates].sort((a, b) => b.originalSize - a.originalSize);
  const requestedEntry = options?.selectedArchiveEntry;
  const chosen =
    (requestedEntry ? candidates.find((c) => c.name === requestedEntry) : undefined) ?? sorted[0];

  // Validate declared header sizes before inflating
  if (chosen.originalSize > MAX_ZIP_ENTRY_BYTES) {
    throw new Error(
      `Dataset "${chosen.name}" inside "${fileName}" is too large (${(chosen.originalSize / (1024 * 1024)).toFixed(1)} MB uncompressed; max 200 MB per file).`
    );
  }
  if (
    chosen.originalSize > 10 * 1024 * 1024 &&
    chosen.originalSize / Math.max(1, chosen.compressedSize) > MAX_ZIP_EXPANSION_RATIO
  ) {
    throw new Error(
      `Rejected "${chosen.name}" inside "${fileName}" because its compression ratio exceeds safe limits.`
    );
  }

  onProgress?.({
    percent: 12,
    rowsProcessed: 0,
    bytesProcessed: 0,
    totalBytes: Math.max(file.size, chosen.originalSize || 1),
    stage: `Extracting ${getZipBaseName(chosen.name)}...`,
    formatLabel,
  });

  // Pass 2: stream-inflate ONLY the chosen entry with strict live byte cap (defeats spoofed headers)
  const chunks: Uint8Array[] = [];
  let inflatedBytes = 0;
  let foundTarget = false;
  let extractError: Error | null = null;

  const extractor = new Unzip((entry) => {
    if (entry.name !== chosen.name) return;
    foundTarget = true;
    entry.ondata = (err, chunk, _final) => {
      if (err) {
        extractError = new Error(
          `Failed to decompress "${chosen.name}" from "${fileName}": ${err.message || 'corrupted or password-protected entry'}.`
        );
        return;
      }
      if (chunk && chunk.length > 0) {
        inflatedBytes += chunk.length;
        if (inflatedBytes > MAX_ZIP_ENTRY_BYTES) {
          extractError = new Error(
            `Decompression stopped for "${chosen.name}": uncompressed data exceeded the 200 MB safety limit.`
          );
          return;
        }
        chunks.push(chunk);
      }
    };
    entry.start();
  });
  extractor.register(UnzipInflate);
  extractor.register(UnzipPassThrough);
  try {
    extractor.push(zipBytes, true);
  } catch (err) {
    throw new Error(
      `ZIP decompression failed for "${fileName}": ${(err as Error)?.message || 'archive may be corrupted or encrypted'}.`
    );
  }

  if (extractError) throw extractError;
  if (!foundTarget || inflatedBytes === 0) {
    throw new Error(
      `Extracted file "${chosen.name}" inside "${fileName}" is empty (0 bytes) or could not be decompressed.`
    );
  }

  const blobParts: BlobPart[] = chunks.map((c) => new Uint8Array(c));
  const extractedBlob = new Blob(blobParts, { type: getZipEntryMimeType(chosen.ext) });
  const innerName = getZipBaseName(chosen.name);

  // Prevent infinite recursion if a file inside the ZIP was actually another ZIP renamed to .csv
  const innerDetected = await detectFileFormat(extractedBlob, innerName);
  if (innerDetected.format === 'zip') {
    throw new Error(
      `Entry "${chosen.name}" inside "${fileName}" is another nested ZIP archive. Extract it locally and upload the dataset file directly.`
    );
  }

  const parsed = await parseDatasetFile(
    extractedBlob,
    innerName,
    thresholds,
    (p) => {
      onProgress?.({
        ...p,
        percent: Math.min(100, Math.max(15, 15 + Math.round(p.percent * 0.85))),
        formatLabel: `ZIP → ${p.formatLabel || innerDetected.format.toUpperCase()}`,
      });
    },
    options?.selectedSource ? { selectedSource: options.selectedSource } : undefined
  );

  const archiveEntries = candidates.map((c) => c.name);
  const notesParts: string[] = [
    `Extracted "${chosen.name}" from "${fileName}" (${archiveEntries.length} dataset file${archiveEntries.length === 1 ? '' : 's'} in archive).`,
  ];
  if (parsed.formatNotes) notesParts.push(parsed.formatNotes);
  if (entryCount > MAX_ZIP_ENTRIES) {
    notesParts.push(`Listed first ${MAX_ZIP_ENTRIES} archive entries.`);
  }

  return {
    ...parsed,
    fileName: `${fileName} → ${innerName}`,
    formatLabel: `ZIP (${parsed.formatLabel})`,
    detectionMethod,
    archiveName: fileName,
    archiveEntry: chosen.name,
    archiveEntries,
    formatNotes: notesParts.join(' '),
  };
}

/**
 * Main entry point: auto-detects and parses CSV, XLSX, XLS, JSON, XML, TXT, TSV, Parquet, SQLite DB, and ZIP archives.
 */
export async function parseDatasetFile(
  file: File | Blob,
  fileName: string,
  thresholds?: DetectorConfig['thresholds'],
  onProgress?: (p: DatasetProgressUpdate) => void,
  options?: { selectedSource?: string; selectedArchiveEntry?: string }
): Promise<UnifiedDatasetResult> {
  const { format, method } = await detectFileFormat(file, fileName);
  const formatLabel = getFormatLabel(format);

  if (format === 'sql') {
    // Handled by caller text SQL parser
    throw new Error('SQL_TEXT_ROUTE');
  }

  if (format === 'zip') {
    return parseZipFile(file, fileName, method, thresholds, onProgress, options);
  }

  if (format === 'csv' || format === 'tsv' || format === 'txt') {
    const csvRes = await parseCsvFileStreaming(file, fileName, thresholds, (p) => {
      onProgress?.({
        ...p,
        stage: `Streaming ${formatLabel}...`,
        formatLabel,
      });
    });
    return enrichCsvWithProfilesAndDuplicates(csvRes, format, method);
  }

  if (format === 'xlsx' || format === 'xls') {
    return parseExcelFile(file, fileName, format, method, thresholds, onProgress, options?.selectedSource);
  }

  if (format === 'json') {
    return parseJsonFile(file, fileName, method, thresholds, onProgress);
  }

  if (format === 'xml') {
    return parseXmlFile(file, fileName, method, thresholds, onProgress);
  }

  if (format === 'parquet') {
    return parseParquetFile(file, fileName, method, thresholds, onProgress);
  }

  if (format === 'sqlite') {
    return parseSqliteFile(file, fileName, method, thresholds, onProgress, options?.selectedSource);
  }

  throw new Error(`Unsupported file format for "${fileName}". Supported formats: ${SUPPORTED_FORMATS_LABEL}.`);
}

/**
 * Unified page reader for CsvDataTable: reads from byte-offsets for CSV/TSV/TXT or instant memory page cache for XLSX/XLS/JSON/XML/Parquet/SQLite.
 */
export async function readUnifiedPage(
  dataset: UnifiedDatasetResult | CsvStreamResult,
  pageIndexZeroBased: number,
  thresholds?: DetectorConfig['thresholds']
): Promise<ParsedRowPreview[]> {
  if ('rowPages' in dataset && dataset.rowPages) {
    const safePage = Math.max(0, Math.min(dataset.rowPages.length - 1, pageIndexZeroBased));
    return dataset.rowPages[safePage] ?? [];
  }
  return readCsvPage(dataset, pageIndexZeroBased, thresholds);
}
