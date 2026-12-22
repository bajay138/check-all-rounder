import dns from 'dns/promises';
import net from 'net';
import mqtt, { type MqttClient } from 'mqtt';
import WebSocket from 'ws';
import { validateTelemetryRecord } from './engine.ts';
import type {
  ConnectorConnectionStatus,
  ConnectorServerType,
  ConnectorState,
  ConnectorType,
  TelemetryRecord,
} from '../src/types/telemetry.ts';

export interface ServerTypeProfile {
  id: ConnectorServerType;
  number: number;
  label: string;
  short_label: string;
  hint: string;
  default_node_id: string;
  rest_placeholder: string;
  ws_placeholder: string;
  default_mqtt_topic: string;
  native_fields: {
    cpu_usage: string[];
    memory_usage: string[];
    latency_ms: string[];
    temperature_c: string[];
    packet_loss: string[];
    throughput_rps: string[];
  };
  sample_payload: Record<string, string | number>;
}

const DEFAULT_CPU_KEYS = ['cpu_usage', 'cpu', 'cpu_pct', 'cpu_percent'];
const DEFAULT_MEM_KEYS = ['memory_usage', 'memory', 'ram', 'mem', 'memory_pct', 'ram_pct'];
const DEFAULT_LAT_KEYS = ['latency_ms', 'latency', 'lat', 'p95_ms', 'response_ms'];
const DEFAULT_TEMP_KEYS = ['temperature_c', 'temperature', 'temp', 'temp_c'];
const DEFAULT_LOSS_KEYS = ['packet_loss', 'loss', 'packet_loss_pct', 'error_rate'];
const DEFAULT_RPS_KEYS = ['throughput_rps', 'throughput', 'rps', 'req_per_sec'];

export const SERVER_TYPE_PROFILES: ServerTypeProfile[] = [
  {
    id: 'web_server',
    number: 1,
    label: '1. Web Server',
    short_label: 'Web Server',
    hint: 'Nginx, Apache, IIS, or HTTP web server metrics',
    default_node_id: 'web-server-01',
    rest_placeholder: 'https://web.yourserver.com/metrics',
    ws_placeholder: 'wss://web.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/web/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'worker_cpu_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'active_connections_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'response_time_ms', 'ttfb_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'http_5xx_rate', 'http_error_rate'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'requests_per_sec', 'http_rps'],
    },
    sample_payload: {
      node_id: 'web-server-01',
      worker_cpu_pct: 44.6,
      memory_usage: 58.2,
      response_time_ms: 38.4,
      temperature_c: 49.5,
      http_5xx_rate: 0.14,
      requests_per_sec: 640,
    },
  },
  {
    id: 'app_server',
    number: 2,
    label: '2. Application Server',
    short_label: 'Application Server',
    hint: 'Node.js, Python, Java, Go, or .NET backend application server',
    default_node_id: 'app-server-01',
    rest_placeholder: 'https://app.yourserver.com/metrics',
    ws_placeholder: 'wss://app.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/app/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'worker_utilization'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'heap_used_pct', 'jvm_heap_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'event_loop_lag_ms', 'gc_pause_ms', 'api_latency_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'exception_rate', 'failed_req_pct'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'app_rps', 'jobs_per_sec'],
    },
    sample_payload: {
      node_id: 'app-server-01',
      worker_utilization: 52.1,
      heap_used_pct: 66.8,
      event_loop_lag_ms: 42.7,
      temperature_c: 52.0,
      exception_rate: 0.18,
      req_per_sec: 510,
    },
  },
  {
    id: 'database_server',
    number: 3,
    label: '3. Database Server',
    short_label: 'Database Server',
    hint: 'PostgreSQL, MySQL, MongoDB, SQL Server, or Redis metrics',
    default_node_id: 'db-server-01',
    rest_placeholder: 'https://db.yourserver.com/stats',
    ws_placeholder: 'wss://db.yourserver.com/ws/stats',
    default_mqtt_topic: 'servers/db/+/metrics',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'db_cpu_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'connection_pool_pct', 'buffer_pool_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'query_latency_ms', 'db_latency_ms', 'replication_lag_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'deadlock_rate', 'lock_wait_pct'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'qps', 'queries_per_sec', 'tps'],
    },
    sample_payload: {
      node_id: 'db-server-01',
      db_cpu_pct: 59.4,
      connection_pool_pct: 71.2,
      query_latency_ms: 28.5,
      temperature_c: 54.8,
      deadlock_rate: 0.05,
      qps: 890,
    },
  },
  {
    id: 'file_server',
    number: 4,
    label: '4. File Server',
    short_label: 'File Server',
    hint: 'NAS, SMB/Samba, or NFS shared file storage server',
    default_node_id: 'file-server-01',
    rest_placeholder: 'https://files.yourserver.com/metrics',
    ws_placeholder: 'wss://files.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/file/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'disk_io_pct', 'io_wait_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'disk_usage_pct', 'storage_used_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'smb_latency_ms', 'nfs_latency_ms', 'read_latency_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS, 'drive_temp_c'],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'io_error_rate', 'smb_retry_rate'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'iops', 'transfer_mbps'],
    },
    sample_payload: {
      node_id: 'file-server-01',
      disk_io_pct: 48.0,
      disk_usage_pct: 64.5,
      smb_latency_ms: 21.3,
      drive_temp_c: 41.2,
      io_error_rate: 0.04,
      iops: 460,
    },
  },
  {
    id: 'mail_server',
    number: 5,
    label: '5. Mail Server',
    short_label: 'Mail Server',
    hint: 'SMTP, IMAP, POP3, Postfix, or Exchange mail server',
    default_node_id: 'mail-server-01',
    rest_placeholder: 'https://mail.yourserver.com/metrics',
    ws_placeholder: 'wss://mail.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/mail/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'smtp_worker_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'queue_fill_pct', 'spool_usage_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'smtp_latency_ms', 'delivery_latency_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'bounce_rate', 'deferred_rate'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'messages_per_sec', 'emails_per_min'],
    },
    sample_payload: {
      node_id: 'mail-server-01',
      smtp_worker_pct: 36.2,
      queue_fill_pct: 42.8,
      smtp_latency_ms: 54.0,
      temperature_c: 46.1,
      bounce_rate: 0.35,
      messages_per_sec: 220,
    },
  },
  {
    id: 'dns_server',
    number: 6,
    label: '6. DNS Server',
    short_label: 'DNS Server',
    hint: 'BIND, CoreDNS, Unbound, or PowerDNS resolver server',
    default_node_id: 'dns-server-01',
    rest_placeholder: 'https://dns.yourserver.com/metrics',
    ws_placeholder: 'wss://dns.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/dns/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'resolver_cpu_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'cache_usage_pct', 'cache_miss_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'query_time_ms', 'dns_latency_ms', 'lookup_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'servfail_rate', 'nxdomain_rate'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'queries_per_sec', 'qps'],
    },
    sample_payload: {
      node_id: 'dns-server-01',
      resolver_cpu_pct: 31.8,
      cache_usage_pct: 55.4,
      query_time_ms: 14.2,
      temperature_c: 44.0,
      servfail_rate: 0.08,
      queries_per_sec: 950,
    },
  },
  {
    id: 'ftp_server',
    number: 7,
    label: '7. FTP Server',
    short_label: 'FTP Server',
    hint: 'FTP, FTPS, or SFTP file transfer server telemetry',
    default_node_id: 'ftp-server-01',
    rest_placeholder: 'https://ftp.yourserver.com/metrics',
    ws_placeholder: 'wss://ftp.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/ftp/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'bandwidth_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'session_pool_pct', 'disk_usage_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'transfer_latency_ms', 'handshake_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'failed_transfer_rate', 'timeout_rate'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'transfers_per_sec', 'throughput_mbps'],
    },
    sample_payload: {
      node_id: 'ftp-server-01',
      bandwidth_pct: 41.5,
      session_pool_pct: 47.0,
      transfer_latency_ms: 46.8,
      temperature_c: 45.2,
      failed_transfer_rate: 0.11,
      transfers_per_sec: 180,
    },
  },
  {
    id: 'proxy_server',
    number: 8,
    label: '8. Proxy Server',
    short_label: 'Proxy Server',
    hint: 'Reverse proxy, Squid, HAProxy, Envoy, or load balancer',
    default_node_id: 'proxy-server-01',
    rest_placeholder: 'https://proxy.yourserver.com/metrics',
    ws_placeholder: 'wss://proxy.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/proxy/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'proxy_cpu_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'pool_usage_pct', 'conn_pool_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'upstream_latency_ms', 'backend_latency_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'bad_gateway_rate', 'http_502_rate'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'proxied_rps', 'requests_per_sec'],
    },
    sample_payload: {
      node_id: 'proxy-server-01',
      proxy_cpu_pct: 46.3,
      pool_usage_pct: 59.1,
      upstream_latency_ms: 33.6,
      temperature_c: 48.3,
      bad_gateway_rate: 0.09,
      proxied_rps: 780,
    },
  },
  {
    id: 'game_server',
    number: 9,
    label: '9. Game Server',
    short_label: 'Game Server',
    hint: 'Multiplayer game server tick latency, CPU, RAM, and packet loss',
    default_node_id: 'game-server-01',
    rest_placeholder: 'https://game.yourserver.com/metrics',
    ws_placeholder: 'wss://game.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/game/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'simulation_cpu_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'player_load_pct', 'world_mem_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'tick_ms', 'ping_ms', 'frame_time_ms', 'jitter_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS, 'gpu_temp_c'],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'udp_loss_pct'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'ticks_per_sec', 'packets_per_sec'],
    },
    sample_payload: {
      node_id: 'game-server-01',
      simulation_cpu_pct: 62.5,
      player_load_pct: 68.0,
      tick_ms: 16.4,
      temperature_c: 58.2,
      udp_loss_pct: 0.22,
      packets_per_sec: 540,
    },
  },
  {
    id: 'cloud_server',
    number: 10,
    label: '10. Cloud Server',
    short_label: 'Cloud Server',
    hint: 'AWS EC2, Google Cloud VM, Azure VM, or VPS instance',
    default_node_id: 'cloud-server-01',
    rest_placeholder: 'https://cloud.yourserver.com/metrics',
    ws_placeholder: 'wss://cloud.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/cloud/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'instance_cpu', 'steal_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'instance_mem_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'ebs_latency_ms', 'net_latency_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'nic_drop_rate'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'network_in_rps'],
    },
    sample_payload: {
      node_id: 'cloud-server-01',
      instance_cpu: 49.8,
      instance_mem_pct: 62.1,
      ebs_latency_ms: 29.5,
      temperature_c: 50.4,
      nic_drop_rate: 0.06,
      network_in_rps: 590,
    },
  },
  {
    id: 'dhcp_server',
    number: 11,
    label: '11. DHCP Server',
    short_label: 'DHCP Server',
    hint: 'ISC DHCP, Kea, or Windows DHCP lease & network server',
    default_node_id: 'dhcp-server-01',
    rest_placeholder: 'https://dhcp.yourserver.com/metrics',
    ws_placeholder: 'wss://dhcp.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/dhcp/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'service_cpu_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'lease_pool_pct', 'lease_usage_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'offer_latency_ms', 'ack_latency_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'nak_rate', 'decline_rate'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'leases_per_sec', 'discovers_per_sec'],
    },
    sample_payload: {
      node_id: 'dhcp-server-01',
      service_cpu_pct: 28.4,
      lease_pool_pct: 53.7,
      offer_latency_ms: 19.8,
      temperature_c: 42.6,
      nak_rate: 0.07,
      leases_per_sec: 140,
    },
  },
  {
    id: 'print_server',
    number: 12,
    label: '12. Print Server – Network Printer',
    short_label: 'Print Server',
    hint: 'CUPS, Windows Print Server, or network printer queue monitor',
    default_node_id: 'print-server-01',
    rest_placeholder: 'https://print.yourserver.com/metrics',
    ws_placeholder: 'wss://print.yourserver.com/ws/telemetry',
    default_mqtt_topic: 'servers/print/+/telemetry',
    native_fields: {
      cpu_usage: [...DEFAULT_CPU_KEYS, 'queue_load_pct'],
      memory_usage: [...DEFAULT_MEM_KEYS, 'spool_pct', 'toner_used_pct'],
      latency_ms: [...DEFAULT_LAT_KEYS, 'job_latency_ms', 'spool_wait_ms'],
      temperature_c: [...DEFAULT_TEMP_KEYS, 'printer_temp_c', 'fuser_temp_c'],
      packet_loss: [...DEFAULT_LOSS_KEYS, 'paper_jam_rate', 'job_error_rate'],
      throughput_rps: [...DEFAULT_RPS_KEYS, 'jobs_per_min', 'pages_per_min'],
    },
    sample_payload: {
      node_id: 'print-server-01',
      queue_load_pct: 32.0,
      spool_pct: 45.2,
      job_latency_ms: 61.5,
      printer_temp_c: 48.0,
      paper_jam_rate: 0.03,
      jobs_per_min: 95,
    },
  },
];

const SERVER_PROFILE_MAP = new Map<ConnectorServerType, ServerTypeProfile>(
  SERVER_TYPE_PROFILES.map((p) => [p.id, p])
);

export function getServerTypeProfiles(): ServerTypeProfile[] {
  return SERVER_TYPE_PROFILES;
}

export function getServerTypeProfile(raw: unknown): ServerTypeProfile {
  if (typeof raw === 'string' && SERVER_PROFILE_MAP.has(raw as ConnectorServerType)) {
    return SERVER_PROFILE_MAP.get(raw as ConnectorServerType)!;
  }
  return SERVER_TYPE_PROFILES[0];
}

export function getServerTypeLabel(raw: unknown): string {
  return getServerTypeProfile(raw).short_label;
}

export function normalizeServerType(raw: unknown): ConnectorServerType {
  return getServerTypeProfile(raw).id;
}

export interface ConnectorConnectInput {
  mode: ConnectorType;
  server_type?: ConnectorServerType;
  endpoint: string;
  topic?: string;
  interval_ms?: number;
  auth_token?: string;
  username?: string;
  password?: string;
  default_node_id?: string;
}

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB cap for external REST responses
const MAX_BATCH_RECORDS = 200;
const MIN_POLL_INTERVAL_MS = 2000;
const MAX_POLL_INTERVAL_MS = 300000;
const MAX_WS_RECONNECTS = 5;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // unspecified, RFC1918, loopback
  if (a === 169 && b === 254) return true; // link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrRestrictedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateIpv4(ip);
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) return isPrivateIpv4(mapped);
    }
    if (/^(fc|fd)/i.test(ip)) return true; // unique local IPv6
    if (/^fe[89ab]/i.test(ip)) return true; // link-local IPv6
    if (ip.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

export async function assertSafeExternalUrl(
  rawUrl: string,
  allowedProtocols: string[]
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid server URL.');
  }

  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`Unsupported protocol "${parsed.protocol}". Allowed: ${allowedProtocols.join(', ')}`);
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new Error('URL hostname is required.');
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error(
      'Local or internal addresses cannot be reached from the cloud server. Use a public URL or secure tunnel (e.g., Cloudflare Tunnel / ngrok), or push directly to the Ingest Webhook.'
    );
  }

  const bareHost = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (net.isIP(bareHost) !== 0) {
    if (isPrivateOrRestrictedIp(bareHost)) {
      throw new Error('Private, loopback, and link-local IP addresses are blocked for security.');
    }
    return parsed;
  }

  let lookups: Array<{ address: string }>;
  try {
    lookups = await dns.lookup(bareHost, { all: true });
  } catch {
    throw new Error(`Could not resolve hostname "${bareHost}". Check the URL and DNS.`);
  }

  if (!lookups.length) {
    throw new Error(`Hostname "${bareHost}" resolved to no addresses.`);
  }
  for (const entry of lookups) {
    if (isPrivateOrRestrictedIp(entry.address)) {
      throw new Error(`Hostname "${bareHost}" resolves to a restricted/private IP address.`);
    }
  }
  return parsed;
}

function readNum(obj: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '') {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function readStr(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim().slice(0, 80);
  }
  return undefined;
}

export function normalizeIncomingTelemetryPayload(
  raw: unknown,
  defaultNodeId = 'external-server-01',
  serverType?: ConnectorServerType
): TelemetryRecord[] {
  let target: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    target = JSON.parse(trimmed) as unknown;
  }

  let bodyServerType: ConnectorServerType | undefined = serverType;
  let items: unknown[] = [];
  if (Array.isArray(target)) {
    items = target;
  } else if (target && typeof target === 'object') {
    const obj = target as Record<string, unknown>;
    if (!bodyServerType && typeof obj.server_type === 'string' && SERVER_PROFILE_MAP.has(obj.server_type as ConnectorServerType)) {
      bodyServerType = obj.server_type as ConnectorServerType;
    }
    if (Array.isArray(obj.records)) {
      items = obj.records;
    } else if (Array.isArray(obj.data)) {
      items = obj.data;
    } else if (obj.data && typeof obj.data === 'object') {
      items = [obj.data];
    } else if (obj.telemetry && typeof obj.telemetry === 'object') {
      items = [obj.telemetry];
    } else if (obj.payload && typeof obj.payload === 'object') {
      items = [obj.payload];
    } else {
      items = [obj];
    }
  } else {
    throw new Error('Telemetry payload must be a JSON object or array.');
  }

  if (items.length === 0) {
    throw new Error('Telemetry payload contained no records.');
  }
  if (items.length > MAX_BATCH_RECORDS) {
    items = items.slice(-MAX_BATCH_RECORDS);
  }

  // Merge selected server type's native field aliases (plus all known aliases as fallback)
  const profile = getServerTypeProfile(bodyServerType);
  const cpuKeys = profile.native_fields.cpu_usage;
  const memKeys = profile.native_fields.memory_usage;
  const latKeys = profile.native_fields.latency_ms;
  const tempKeys = profile.native_fields.temperature_c;
  const lossKeys = profile.native_fields.packet_loss;
  const rpsKeys = profile.native_fields.throughput_rps;

  const out: TelemetryRecord[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      throw new Error('Each telemetry record must be a JSON object.');
    }
    const obj = item as Record<string, unknown>;
    const cpuVal = readNum(obj, cpuKeys);
    const memVal = readNum(obj, memKeys);
    const latVal = readNum(obj, latKeys);
    const tempVal = readNum(obj, tempKeys);
    const lossVal = readNum(obj, lossKeys);
    const rpsVal = readNum(obj, rpsKeys);

    const hasCoreMetric =
      cpuVal !== undefined ||
      memVal !== undefined ||
      latVal !== undefined ||
      tempVal !== undefined;
    if (!hasCoreMetric) {
      throw new Error(
        `Missing telemetry metric fields for ${profile.short_label}. Include at least one of: ${cpuKeys[cpuKeys.length - 1]}, ${memKeys[memKeys.length - 1]}, ${latKeys[latKeys.length - 1]}, cpu_usage, memory_usage, latency_ms, or temperature_c.`
      );
    }

    const normalized = {
      timestamp:
        readStr(obj, ['timestamp', 'ts', 'time', 'created_at']) ?? new Date().toISOString(),
      node_id:
        readStr(obj, ['node_id', 'host', 'hostname', 'node', 'server', 'device_id']) ??
        (defaultNodeId || profile.default_node_id),
      cpu_usage: Math.max(0, Math.min(100, cpuVal ?? 0)),
      memory_usage: Math.max(0, Math.min(100, memVal ?? 0)),
      latency_ms: Math.max(0, latVal ?? 0),
      temperature_c: Math.max(0, Math.min(150, tempVal ?? 45)),
      packet_loss: Math.max(0, Math.min(100, lossVal ?? 0)),
      throughput_rps: Math.max(0, rpsVal ?? 350),
      ground_truth_anomaly:
        typeof obj.ground_truth_anomaly === 'boolean' ? obj.ground_truth_anomaly : undefined,
      anomaly_type: typeof obj.anomaly_type === 'string' ? obj.anomaly_type : null,
      sensor_id: readStr(obj, ['sensor_id', 'sensor']),
    };

    out.push(validateTelemetryRecord(normalized));
  }

  return out;
}

export class SessionConnectorManager {
  private mode: ConnectorType | 'idle' = 'idle';
  private serverType: ConnectorServerType = 'web_server';
  private status: ConnectorConnectionStatus = 'disconnected';
  private endpoint = '';
  private topic = '';
  private intervalMs = 5000;
  private defaultNodeId = 'external-server-01';
  private messagesReceived = 0;
  private messagesRejected = 0;
  private lastMessageAt: string | null = null;
  private lastError: string | null = null;
  private lastPayloadPreview: string | null = null;

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private wsClient: WebSocket | null = null;
  private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private wsReconnectAttempts = 0;
  private mqttClient: MqttClient | null = null;
  private stoppedExplicitly = false;

  private readonly onRecords: (records: TelemetryRecord[], sourceLabel: string) => void;
  private readonly onStatusChange: (state: ConnectorState) => void;

  constructor(
    onRecords: (records: TelemetryRecord[], sourceLabel: string) => void,
    onStatusChange: (state: ConnectorState) => void
  ) {
    this.onRecords = onRecords;
    this.onStatusChange = onStatusChange;
  }

  getState(): ConnectorState {
    return {
      mode: this.mode,
      server_type: this.serverType,
      status: this.status,
      endpoint: this.endpoint,
      topic: this.topic,
      interval_ms: this.intervalMs,
      default_node_id: this.defaultNodeId,
      messages_received: this.messagesReceived,
      messages_rejected: this.messagesRejected,
      last_message_at: this.lastMessageAt,
      last_error: this.lastError,
      last_payload_preview: this.lastPayloadPreview,
      ingest_auth_required: Boolean(process.env.INGEST_API_KEY?.trim()),
    };
  }

  private emitStatus() {
    this.onStatusChange(this.getState());
  }

  private recordIngestSuccess(records: TelemetryRecord[], sourceLabel: string) {
    this.messagesReceived += records.length;
    this.lastMessageAt = new Date().toISOString();
    this.lastError = null;
    const sample = records[records.length - 1];
    this.lastPayloadPreview = JSON.stringify({
      node_id: sample.node_id,
      cpu_usage: sample.cpu_usage,
      memory_usage: sample.memory_usage,
      latency_ms: sample.latency_ms,
      temperature_c: sample.temperature_c,
      packet_loss: sample.packet_loss,
      throughput_rps: sample.throughput_rps,
    }).slice(0, 220);
    this.onRecords(records, sourceLabel);
    this.emitStatus();
  }

  private recordIngestFailure(message: string) {
    this.messagesRejected += 1;
    this.lastError = message.slice(0, 240);
    this.emitStatus();
  }

  notifyExternalPush(records: TelemetryRecord[], serverType?: ConnectorServerType) {
    if (serverType) {
      this.serverType = normalizeServerType(serverType);
    }
    this.recordIngestSuccess(
      records,
      `External Push · ${getServerTypeLabel(this.serverType)} (Live)`
    );
  }

  async connect(input: ConnectorConnectInput): Promise<ConnectorState> {
    this.stop(true);
    this.stoppedExplicitly = false;

    const cleanNode = (input.default_node_id || 'external-server-01').trim().slice(0, 64);
    const intervalMs = Math.max(
      MIN_POLL_INTERVAL_MS,
      Math.min(MAX_POLL_INTERVAL_MS, Number(input.interval_ms) || 5000)
    );
    this.defaultNodeId = cleanNode || 'external-server-01';
    this.intervalMs = intervalMs;
    this.mode = input.mode;
    this.serverType = normalizeServerType(input.server_type);
    this.topic = (input.topic || '').trim().slice(0, 256);
    this.messagesReceived = 0;
    this.messagesRejected = 0;
    this.lastError = null;
    this.lastMessageAt = null;
    this.lastPayloadPreview = null;

    if (input.mode === 'api_poll') {
      const parsed = await assertSafeExternalUrl(input.endpoint, ['http:', 'https:']);
      this.endpoint = parsed.origin + parsed.pathname;
      this.status = 'connecting';
      this.emitStatus();
      await this.startApiPoll(parsed, input.auth_token?.trim() || '');
      return this.getState();
    }

    if (input.mode === 'ws_client') {
      const parsed = await assertSafeExternalUrl(input.endpoint, ['ws:', 'wss:']);
      this.endpoint = parsed.origin + parsed.pathname;
      this.status = 'connecting';
      this.emitStatus();
      this.startWsClient(parsed, input.auth_token?.trim() || '');
      return this.getState();
    }

    if (input.mode === 'mqtt') {
      const parsed = await assertSafeExternalUrl(input.endpoint, [
        'mqtt:',
        'mqtts:',
        'ws:',
        'wss:',
      ]);
      if (!this.topic) {
        this.status = 'error';
        this.lastError = 'MQTT topic is required (for example: servers/+/telemetry).';
        this.emitStatus();
        throw new Error(this.lastError);
      }
      this.endpoint = `${parsed.protocol}//${parsed.host}`;
      this.status = 'connecting';
      this.emitStatus();
      this.startMqtt(parsed, this.topic, input.username?.trim(), input.password);
      return this.getState();
    }

    throw new Error('Invalid connector mode.');
  }

  private async startApiPoll(url: URL, authToken: string) {
    const runFetch = async () => {
      if (this.stoppedExplicitly || this.mode !== 'api_poll') return;
      try {
        // Re-verify DNS safely on each poll cycle to resist DNS rebinding
        await assertSafeExternalUrl(url.toString(), ['http:', 'https:']);
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (authToken) {
          headers.Authorization = authToken.toLowerCase().startsWith('bearer ')
            ? authToken
            : `Bearer ${authToken}`;
        }
        const res = await fetch(url.toString(), {
          method: 'GET',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          throw new Error(`Endpoint returned HTTP ${res.status}.`);
        }
        const text = await res.text();
        if (text.length > MAX_RESPONSE_BYTES) {
          throw new Error('Response exceeded 2 MB limit.');
        }
        const records = normalizeIncomingTelemetryPayload(
          text,
          this.defaultNodeId,
          this.serverType
        );
        this.status = 'connected';
        this.recordIngestSuccess(
          records,
          `Live REST API · ${getServerTypeLabel(this.serverType)} (${url.hostname})`
        );
      } catch (err) {
        this.status = 'error';
        this.recordIngestFailure((err as Error).message || 'REST API polling failed.');
      }
    };

    await runFetch();
    if (!this.stoppedExplicitly && this.mode === 'api_poll') {
      this.pollTimer = setInterval(() => {
        void runFetch();
      }, this.intervalMs);
    }
  }

  private startWsClient(url: URL, authToken: string) {
    const openSocket = () => {
      if (this.stoppedExplicitly || this.mode !== 'ws_client') return;
      this.status = 'connecting';
      this.emitStatus();

      const headers: Record<string, string> = {};
      if (authToken) {
        headers.Authorization = authToken.toLowerCase().startsWith('bearer ')
          ? authToken
          : `Bearer ${authToken}`;
      }

      const socket = new WebSocket(url.toString(), {
        headers,
        handshakeTimeout: 8000,
        maxPayload: 256 * 1024,
        followRedirects: false,
      });
      this.wsClient = socket;

      socket.on('open', () => {
        if (this.wsClient !== socket) return;
        this.wsReconnectAttempts = 0;
        this.status = 'connected';
        this.lastError = null;
        this.emitStatus();
      });

      socket.on('message', (data) => {
        if (this.wsClient !== socket) return;
        try {
          const text = data.toString('utf8');
          const records = normalizeIncomingTelemetryPayload(
            text,
            this.defaultNodeId,
            this.serverType
          );
          this.status = 'connected';
          this.recordIngestSuccess(
            records,
            `Live WebSocket · ${getServerTypeLabel(this.serverType)} (${url.hostname})`
          );
        } catch (err) {
          this.recordIngestFailure((err as Error).message || 'Invalid WebSocket telemetry message.');
        }
      });

      socket.on('error', (err) => {
        if (this.wsClient !== socket) return;
        this.status = 'error';
        this.lastError = (err as Error).message || 'WebSocket connection error.';
        this.emitStatus();
      });

      socket.on('close', () => {
        if (this.wsClient !== socket || this.stoppedExplicitly) return;
        this.wsClient = null;
        if (this.wsReconnectAttempts < MAX_WS_RECONNECTS) {
          this.wsReconnectAttempts += 1;
          const delay = Math.min(20000, 2000 * this.wsReconnectAttempts);
          this.status = 'connecting';
          this.lastError = `Disconnected — reconnecting (${this.wsReconnectAttempts}/${MAX_WS_RECONNECTS})...`;
          this.emitStatus();
          this.wsReconnectTimer = setTimeout(openSocket, delay);
        } else {
          this.status = 'error';
          this.lastError = 'WebSocket disconnected after repeated retries.';
          this.emitStatus();
        }
      });
    };

    openSocket();
  }

  private startMqtt(url: URL, topic: string, username?: string, password?: string) {
    const client = mqtt.connect(url.toString(), {
      username: username || undefined,
      password: password || undefined,
      reconnectPeriod: 5000,
      connectTimeout: 10000,
      clean: true,
      clientId: `car_${Math.random().toString(16).slice(2, 10)}`,
    });
    this.mqttClient = client;

    client.on('connect', () => {
      if (this.mqttClient !== client) return;
      client.subscribe(topic, { qos: 0 }, (err) => {
        if (this.mqttClient !== client) return;
        if (err) {
          this.status = 'error';
          this.lastError = `Failed to subscribe to "${topic}": ${err.message}`;
          this.emitStatus();
          return;
        }
        this.status = 'connected';
        this.lastError = null;
        this.emitStatus();
      });
    });

    client.on('message', (msgTopic, payloadBuf) => {
      if (this.mqttClient !== client) return;
      try {
        const text = payloadBuf.toString('utf8');
        const records = normalizeIncomingTelemetryPayload(
          text,
          this.defaultNodeId,
          this.serverType
        );
        this.status = 'connected';
        this.recordIngestSuccess(
          records,
          `Live MQTT · ${getServerTypeLabel(this.serverType)} (${msgTopic})`
        );
      } catch (err) {
        this.recordIngestFailure((err as Error).message || 'Invalid MQTT JSON payload.');
      }
    });

    client.on('reconnect', () => {
      if (this.mqttClient !== client || this.stoppedExplicitly) return;
      this.status = 'connecting';
      this.emitStatus();
    });

    client.on('error', (err) => {
      if (this.mqttClient !== client) return;
      this.status = 'error';
      this.lastError = (err as Error).message || 'MQTT broker connection error.';
      this.emitStatus();
    });

    client.on('close', () => {
      if (this.mqttClient !== client || this.stoppedExplicitly) return;
      if (this.status === 'connected') {
        this.status = 'connecting';
        this.emitStatus();
      }
    });
  }

  stop(silent = false): ConnectorState {
    this.stoppedExplicitly = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.wsClient) {
      try {
        this.wsClient.removeAllListeners();
        this.wsClient.close();
      } catch {
        // Ignore close errors
      }
      this.wsClient = null;
    }
    if (this.mqttClient) {
      try {
        this.mqttClient.removeAllListeners();
        this.mqttClient.end(true);
      } catch {
        // Ignore MQTT close errors
      }
      this.mqttClient = null;
    }
    this.mode = 'idle';
    this.status = 'disconnected';
    if (!silent) {
      this.lastError = null;
      this.emitStatus();
    }
    return this.getState();
  }
}
