import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  Plug,
  Radio,
  Server,
  Unplug,
  Wifi,
} from 'lucide-react';
import ConnectSourcesHub from './ConnectSourcesHub';
import type { ConnectorServerType, ConnectorState, ConnectorType } from '../types/telemetry';

interface ServerTypeOption {
  id: ConnectorServerType;
  label: string;
  hint: string;
  placeholder: string;
  defaultNode: string;
  defaultTopic?: string;
}

interface ServerTypeMeta {
  id: ConnectorServerType;
  label: string;
  shortLabel: string;
  hint: string;
  nodePrefix: string;
  restPath: string;
  wsPath: string;
  mqttTopic: string;
}

const SERVER_TYPES_LIST: ServerTypeMeta[] = [
  {
    id: 'web_server',
    label: '1. Web Server',
    shortLabel: 'Web Server',
    hint: 'Nginx, Apache, IIS, or HTTP web server metrics',
    nodePrefix: 'web-server-01',
    restPath: 'https://web.yourserver.com/metrics',
    wsPath: 'wss://web.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/web/+/telemetry',
  },
  {
    id: 'app_server',
    label: '2. Application Server',
    shortLabel: 'Application Server',
    hint: 'Node.js, Python, Java, Go, or .NET backend application server',
    nodePrefix: 'app-server-01',
    restPath: 'https://app.yourserver.com/metrics',
    wsPath: 'wss://app.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/app/+/telemetry',
  },
  {
    id: 'database_server',
    label: '3. Database Server',
    shortLabel: 'Database Server',
    hint: 'PostgreSQL, MySQL, MongoDB, SQL Server, or Redis metrics',
    nodePrefix: 'db-server-01',
    restPath: 'https://db.yourserver.com/stats',
    wsPath: 'wss://db.yourserver.com/ws/stats',
    mqttTopic: 'servers/db/+/metrics',
  },
  {
    id: 'file_server',
    label: '4. File Server',
    shortLabel: 'File Server',
    hint: 'NAS, SMB/Samba, or NFS shared file storage server',
    nodePrefix: 'file-server-01',
    restPath: 'https://files.yourserver.com/metrics',
    wsPath: 'wss://files.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/file/+/telemetry',
  },
  {
    id: 'mail_server',
    label: '5. Mail Server',
    shortLabel: 'Mail Server',
    hint: 'SMTP, IMAP, POP3, Postfix, or Exchange mail server',
    nodePrefix: 'mail-server-01',
    restPath: 'https://mail.yourserver.com/metrics',
    wsPath: 'wss://mail.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/mail/+/telemetry',
  },
  {
    id: 'dns_server',
    label: '6. DNS Server',
    shortLabel: 'DNS Server',
    hint: 'BIND, CoreDNS, Unbound, or PowerDNS resolver server',
    nodePrefix: 'dns-server-01',
    restPath: 'https://dns.yourserver.com/metrics',
    wsPath: 'wss://dns.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/dns/+/telemetry',
  },
  {
    id: 'ftp_server',
    label: '7. FTP Server',
    shortLabel: 'FTP Server',
    hint: 'FTP, FTPS, or SFTP file transfer server telemetry',
    nodePrefix: 'ftp-server-01',
    restPath: 'https://ftp.yourserver.com/metrics',
    wsPath: 'wss://ftp.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/ftp/+/telemetry',
  },
  {
    id: 'proxy_server',
    label: '8. Proxy Server',
    shortLabel: 'Proxy Server',
    hint: 'Reverse proxy, Squid, HAProxy, Envoy, or load balancer',
    nodePrefix: 'proxy-server-01',
    restPath: 'https://proxy.yourserver.com/metrics',
    wsPath: 'wss://proxy.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/proxy/+/telemetry',
  },
  {
    id: 'game_server',
    label: '9. Game Server',
    shortLabel: 'Game Server',
    hint: 'Multiplayer game server tick latency, CPU, RAM, and packet loss',
    nodePrefix: 'game-server-01',
    restPath: 'https://game.yourserver.com/metrics',
    wsPath: 'wss://game.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/game/+/telemetry',
  },
  {
    id: 'cloud_server',
    label: '10. Cloud Server',
    shortLabel: 'Cloud Server',
    hint: 'AWS EC2, Google Cloud VM, Azure VM, or VPS instance',
    nodePrefix: 'cloud-server-01',
    restPath: 'https://cloud.yourserver.com/metrics',
    wsPath: 'wss://cloud.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/cloud/+/telemetry',
  },
  {
    id: 'dhcp_server',
    label: '11. DHCP Server',
    shortLabel: 'DHCP Server',
    hint: 'ISC DHCP, Kea, or Windows DHCP lease & network server',
    nodePrefix: 'dhcp-server-01',
    restPath: 'https://dhcp.yourserver.com/metrics',
    wsPath: 'wss://dhcp.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/dhcp/+/telemetry',
  },
  {
    id: 'print_server',
    label: '12. Print Server – Network Printer',
    shortLabel: 'Print Server',
    hint: 'CUPS, Windows Print Server, or network printer queue monitor',
    nodePrefix: 'print-server-01',
    restPath: 'https://print.yourserver.com/metrics',
    wsPath: 'wss://print.yourserver.com/ws/telemetry',
    mqttTopic: 'servers/print/+/telemetry',
  },
];

function buildServerOptions(protocol: ConnectorType): ServerTypeOption[] {
  return SERVER_TYPES_LIST.map((item) => ({
    id: item.id,
    label: item.label,
    hint: item.hint,
    placeholder:
      protocol === 'api_poll'
        ? item.restPath
        : protocol === 'ws_client'
          ? item.wsPath
          : 'mqtts://broker.hivemq.com:8883',
    defaultNode: item.nodePrefix,
    defaultTopic: protocol === 'mqtt' ? item.mqttTopic : undefined,
  }));
}

const SERVER_TYPE_OPTIONS: Record<ConnectorType, ServerTypeOption[]> = {
  api_poll: buildServerOptions('api_poll'),
  ws_client: buildServerOptions('ws_client'),
  mqtt: buildServerOptions('mqtt'),
};

const ALL_DEFAULT_NODES = new Set([
  'prod-server-01',
  ...SERVER_TYPES_LIST.map((item) => item.nodePrefix),
]);

const ALL_DEFAULT_TOPICS = new Set([
  'servers/+/telemetry',
  'sensors/+/telemetry',
  ...SERVER_TYPES_LIST.map((item) => item.mqttTopic),
]);

const SERVER_TYPE_SHORT_LABELS: Record<ConnectorServerType, string> = SERVER_TYPES_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item.shortLabel;
    return acc;
  },
  {} as Record<ConnectorServerType, string>
);

interface ServerConnectPanelProps {
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  connectorState: ConnectorState | null;
  activeTab?: ConnectorType;
  onTabChange?: (next: ConnectorType) => void;
  onConnectorStateChange: (next: ConnectorState) => void;
  onOpenLiveMonitor: () => void;
  workspaceId: string;
}

interface ServerTypeProfileResponse {
  id: ConnectorServerType;
  sample_payload: Record<string, string | number>;
  native_fields: {
    cpu_usage: string[];
    memory_usage: string[];
    latency_ms: string[];
    temperature_c: string[];
    packet_loss: string[];
    throughput_rps: string[];
  };
}

const DEFAULT_SAMPLE_PAYLOAD: Record<string, string | number> = {
  node_id: 'web-server-01',
  cpu_usage: 48.2,
  memory_usage: 61.5,
  latency_ms: 42.0,
  temperature_c: 51.3,
  packet_loss: 0.12,
  throughput_rps: 490,
};

export default function ServerConnectPanel({
  apiFetch,
  connectorState,
  activeTab,
  onTabChange,
  onConnectorStateChange,
  onOpenLiveMonitor,
  workspaceId,
}: ServerConnectPanelProps) {
  const [internalTab, setInternalTab] = useState<ConnectorType>(activeTab ?? 'api_poll');
  const tab = activeTab ?? internalTab;
  const [serverType, setServerType] = useState<ConnectorServerType>(
    SERVER_TYPE_OPTIONS[tab][0].id
  );
  const [endpoint, setEndpoint] = useState('');
  const [topic, setTopic] = useState(SERVER_TYPES_LIST[0].mqttTopic);
  const [intervalSec, setIntervalSec] = useState(5);
  const [defaultNodeId, setDefaultNodeId] = useState(SERVER_TYPE_OPTIONS[tab][0].defaultNode);

  const serverTypeOptions = SERVER_TYPE_OPTIONS[tab];
  const activeServerOption =
    serverTypeOptions.find((opt) => opt.id === serverType) ?? serverTypeOptions[0];

  const applyServerPreset = (nextTab: ConnectorType, option: ServerTypeOption) => {
    setServerType(option.id);
    setDefaultNodeId((prev) =>
      !prev.trim() || ALL_DEFAULT_NODES.has(prev.trim()) ? option.defaultNode : prev
    );
    if (nextTab === 'mqtt' && option.defaultTopic) {
      setTopic((prev) =>
        !prev.trim() || ALL_DEFAULT_TOPICS.has(prev.trim()) ? option.defaultTopic! : prev
      );
    }
  };

  useEffect(() => {
    const opts = SERVER_TYPE_OPTIONS[tab];
    if (!opts.some((opt) => opt.id === serverType)) {
      applyServerPreset(tab, opts[0]);
    }
  }, [tab, serverType]);

  const setTab = (next: ConnectorType) => {
    setInternalTab(next);
    onTabChange?.(next);
    const opts = SERVER_TYPE_OPTIONS[next];
    if (!opts.some((opt) => opt.id === serverType)) {
      applyServerPreset(next, opts[0]);
    }
  };
  const [authToken, setAuthToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [snippetLang, setSnippetLang] = useState<'curl' | 'node' | 'python'>('curl');
  const [testPushing, setTestPushing] = useState(false);
  const [testOkMsg, setTestOkMsg] = useState<string | null>(null);
  const [profilesById, setProfilesById] = useState<
    Partial<Record<ConnectorServerType, ServerTypeProfileResponse>>
  >({});
  const [sessionId, setSessionId] = useState<string>('');
  const formSectionRef = useState<{ el: HTMLElement | null }>({ el: null })[0];

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-app-url';
  const wsProtocol = origin.startsWith('https://') ? 'wss://' : 'ws://';
  const wsHost = origin.replace(/^https?:\/\//, '');
  const ingestUrl = sessionId
    ? `${origin}/api/connectors/ingest?session=${encodeURIComponent(sessionId)}`
    : `${origin}/api/connectors/ingest`;
  const wsPushUrl = sessionId
    ? `${wsProtocol}${wsHost}/ws/telemetry?session=${encodeURIComponent(sessionId)}`
    : `${wsProtocol}${wsHost}/ws/telemetry`;

  useEffect(() => {
    let active = true;
    const loadStatusAndProfiles = async () => {
      try {
        const [statusRes, profilesRes] = await Promise.all([
          apiFetch('/api/connectors/status'),
          apiFetch('/api/connectors/profiles'),
        ]);
        if (statusRes.ok && active) {
          const data = (await statusRes.json()) as ConnectorState & { session_id?: string };
          if (active) {
            if (typeof data.session_id === 'string' && data.session_id) {
              setSessionId(data.session_id);
            }
            onConnectorStateChange(data);
          }
        }
        if (profilesRes.ok && active) {
          const body = (await profilesRes.json()) as { profiles?: ServerTypeProfileResponse[] };
          if (Array.isArray(body.profiles) && active) {
            const nextMap: Partial<Record<ConnectorServerType, ServerTypeProfileResponse>> = {};
            for (const p of body.profiles) {
              nextMap[p.id] = p;
            }
            setProfilesById(nextMap);
          }
        }
      } catch {
        // Ignore transient status fetch errors
      }
    };
    void loadStatusAndProfiles();
    return () => {
      active = false;
    };
  }, [apiFetch, onConnectorStateChange]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard permission failures
    }
  };

  const handleConnect = async () => {
    setErrorMsg(null);
    setTestOkMsg(null);
    if (!endpoint.trim()) {
      setErrorMsg('Please enter a valid server URL before connecting.');
      return;
    }
    if (tab === 'mqtt' && !topic.trim()) {
      setErrorMsg('Please enter an MQTT topic to subscribe to.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/connectors/connect', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: tab,
          server_type: activeServerOption.id,
          endpoint: endpoint.trim(),
          topic: tab === 'mqtt' ? topic.trim() : undefined,
          interval_ms: tab === 'api_poll' ? Math.max(2, intervalSec) * 1000 : undefined,
          auth_token: authToken.trim() || undefined,
          username: tab === 'mqtt' && username.trim() ? username.trim() : undefined,
          password: tab === 'mqtt' && password ? password : undefined,
          default_node_id: defaultNodeId.trim() || activeServerOption.defaultNode,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as ConnectorState & { detail?: string };
      if (!res.ok) {
        throw new Error(body.detail || `Connection failed (HTTP ${res.status}).`);
      }
      onConnectorStateChange(body);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Could not connect to the server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisconnect = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/connectors/disconnect', { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as ConnectorState;
      if (res.ok) {
        onConnectorStateChange(body);
      }
    } catch (err) {
      setErrorMsg((err as Error).message || 'Disconnect failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeProfile = profilesById[activeServerOption.id];
  const samplePayloadObj = {
    server_type: activeServerOption.id,
    ...(activeProfile?.sample_payload ?? DEFAULT_SAMPLE_PAYLOAD),
    node_id: defaultNodeId.trim() || activeServerOption.defaultNode,
  };
  const samplePayloadJson = JSON.stringify(samplePayloadObj, null, 2);

  const handleSendSamplePush = async (overrideServerType?: ConnectorServerType) => {
    const targetType = overrideServerType ?? activeServerOption.id;
    const targetOption =
      SERVER_TYPE_OPTIONS[tab].find((opt) => opt.id === targetType) ?? activeServerOption;
    const targetProfile = profilesById[targetType];
    const bodyObj = {
      server_type: targetType,
      ...(targetProfile?.sample_payload ?? DEFAULT_SAMPLE_PAYLOAD),
      node_id:
        overrideServerType
          ? targetOption.defaultNode
          : defaultNodeId.trim() || targetOption.defaultNode,
    };

    setTestPushing(true);
    setErrorMsg(null);
    setTestOkMsg(null);
    try {
      const res = await apiFetch('/api/connectors/ingest', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bodyObj, null, 2),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        ingested?: number;
        detail?: string;
        connector?: ConnectorState;
      };
      if (!res.ok) {
        throw new Error(body.detail || `Ingest push failed (HTTP ${res.status}).`);
      }
      if (body.connector) onConnectorStateChange(body.connector);
      setTestOkMsg(
        `${SERVER_TYPE_SHORT_LABELS[targetType]} payload accepted (${body.ingested ?? 1} record) — check Live Monitor.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to push sample payload.');
    } finally {
      setTestPushing(false);
    }
  };

  const statusLabel = connectorState?.status ?? 'disconnected';
  const isConnected = statusLabel === 'connected';
  const isConnecting = statusLabel === 'connecting';
  const isError = statusLabel === 'error';

  const authHeaderLine = connectorState?.ingest_auth_required
    ? '  -H "Authorization: Bearer YOUR_INGEST_API_KEY" \\\n'
    : '';

  const snippets: Record<'curl' | 'node' | 'python', string> = {
    curl: `curl -X POST "${ingestUrl}" \\\n  -H "Content-Type: application/json" \\\n${authHeaderLine}  -d '${JSON.stringify(samplePayloadObj)}'`,
    node: `await fetch("${ingestUrl}", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",${connectorState?.ingest_auth_required ? '\n    "Authorization": "Bearer YOUR_INGEST_API_KEY",' : ''}\n  },\n  body: JSON.stringify(${samplePayloadJson}),\n});`,
    python: `import requests\n\nrequests.post(\n    "${ingestUrl}",${connectorState?.ingest_auth_required ? '\n    headers={"Authorization": "Bearer YOUR_INGEST_API_KEY"},' : ''}\n    json=${samplePayloadJson.replace(/true/g, 'True').replace(/false/g, 'False')},\n    timeout=5,\n)`,
  };

  const placeholders: Record<ConnectorType, string> = {
    api_poll: 'https://api.yourserver.com/metrics',
    ws_client: 'wss://stream.yourserver.com/telemetry',
    mqtt: 'mqtts://broker.hivemq.com:8883',
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header + Live Connection Status */}
      <section className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-amber-300 text-xs font-mono uppercase tracking-wider">
              <Plug className="w-4 h-4" />
              Server Telemetry Bridge
            </div>
            <h2 className="font-display text-lg font-semibold text-amber-50 mt-1 tracking-wide">
              Connect Live Server · API / WebSocket / MQTT
            </h2>
            <p className="text-xs text-stone-400 mt-1">
              Stream real production metrics directly into the Isolation Forest + Threshold monitor and 3D globe in real time.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="px-3 py-1.5 rounded-lg border border-amber-300/25 bg-black/60 text-xs font-mono tabular-nums flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  isConnected
                    ? 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.85)]'
                    : isConnecting
                      ? 'bg-amber-400/75 animate-pulse'
                      : isError
                        ? 'bg-amber-500'
                        : 'bg-stone-500'
                }`}
              />
              <span className="text-amber-100 capitalize">{statusLabel}</span>
            </div>

            {connectorState && connectorState.mode !== 'idle' && (
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={submitting}
                className="px-3 py-1.5 rounded-lg border border-amber-300/30 bg-black/65 text-xs font-medium text-amber-100 hover:border-amber-300/60 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Unplug className="w-3.5 h-3.5" />
                Disconnect
              </button>
            )}

            <button
              type="button"
              onClick={onOpenLiveMonitor}
              className="px-3 py-1.5 rounded-lg border border-amber-300/20 bg-black/55 text-xs font-medium text-stone-300 hover:text-amber-100 cursor-pointer"
            >
              Open Live Monitor
            </button>
          </div>
        </div>

        {/* Live Telemetry Counter Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="rounded-xl border border-white/10 bg-black/55 p-3">
            <div className="text-[10px] text-stone-400 uppercase tracking-wide">Active Protocol</div>
            <div className="text-xs font-mono text-amber-200 mt-1 truncate">
              {connectorState?.mode === 'api_poll'
                ? 'REST API Pull'
                : connectorState?.mode === 'ws_client'
                  ? 'WebSocket Stream'
                  : connectorState?.mode === 'mqtt'
                    ? 'MQTT Broker'
                    : 'Webhook / Standby'}
              {connectorState?.server_type &&
              ((connectorState.mode && connectorState.mode !== 'idle') ||
                connectorState.messages_received > 0)
                ? ` · ${SERVER_TYPE_SHORT_LABELS[connectorState.server_type]}`
                : ''}
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/55 p-3">
            <div className="text-[10px] text-stone-400 uppercase tracking-wide">Messages Received</div>
            <div className="text-sm font-mono tabular-nums text-amber-100 mt-1">
              {connectorState?.messages_received ?? 0}
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/55 p-3">
            <div className="text-[10px] text-stone-400 uppercase tracking-wide">Rejected Payloads</div>
            <div className="text-sm font-mono tabular-nums text-stone-300 mt-1">
              {connectorState?.messages_rejected ?? 0}
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/55 p-3">
            <div className="text-[10px] text-stone-400 uppercase tracking-wide">Last Packet</div>
            <div className="text-xs font-mono tabular-nums text-stone-300 mt-1 truncate">
              {connectorState?.last_message_at
                ? new Date(connectorState.last_message_at).toISOString().slice(11, 19) + 'Z'
                : 'Waiting...'}
            </div>
          </div>
        </div>

        {(errorMsg || connectorState?.last_error) && (
          <div
            role="alert"
            className="rounded-xl border border-amber-400/35 bg-amber-950/25 px-4 py-2.5 text-xs text-amber-100 font-mono"
          >
            {errorMsg || connectorState?.last_error}
          </div>
        )}
        {testOkMsg && (
          <div className="rounded-xl border border-amber-300/30 bg-black/60 px-4 py-2.5 text-xs text-amber-200 font-mono">
            {testOkMsg}
          </div>
        )}
        {connectorState?.last_payload_preview && (
          <div className="rounded-xl border border-white/10 bg-black/65 px-3.5 py-2.5">
            <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400 mb-1">
              Latest Normalized Packet
            </div>
            <pre className="text-[11px] font-mono text-amber-100/90 overflow-x-auto whitespace-pre-wrap break-all">
              {connectorState.last_payload_preview}
            </pre>
          </div>
        )}
      </section>

      {/* Protocol Selector Tabs */}
      <div className="grid grid-cols-3 gap-3">
        {(
          [
            { id: 'api_poll', label: 'REST API', sub: 'Pull & Push Webhook', icon: Globe },
            { id: 'ws_client', label: 'WebSocket', sub: 'Real-time Bi-directional', icon: Wifi },
            { id: 'mqtt', label: 'MQTT', sub: 'IoT & Server Brokers', icon: Radio },
          ] as const
        ).map(({ id, label, sub, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setErrorMsg(null);
              }}
              className={`rounded-xl border p-3.5 text-left transition-all cursor-pointer flex items-center gap-3 ${
                active
                  ? 'border-amber-300/55 bg-amber-300/10 text-amber-100'
                  : 'border-white/10 bg-black/55 text-stone-300 hover:border-amber-300/30'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-300' : 'text-stone-400'}`} />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{label}</div>
                <div className="text-[10px] text-stone-400 truncate">{sub}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Universal 6-Source Hub (Laptop/PC, Server, Database, Websites, Cloud, GitHub) */}
      <ConnectSourcesHub
        apiFetch={apiFetch}
        ingestUrl={ingestUrl}
        ingestAuthRequired={Boolean(connectorState?.ingest_auth_required)}
        onSelectProtocolAndServer={(protocol, nextServerType) => {
          setTab(protocol);
          const opt = SERVER_TYPE_OPTIONS[protocol].find((o) => o.id === nextServerType);
          if (opt) applyServerPreset(protocol, opt);
          formSectionRef.el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
        onTestServerTypePush={(srvType) => handleSendSamplePush(srvType)}
        onOpenLiveMonitor={onOpenLiveMonitor}
      />

      {/* Main Connector Form */}
      <section
        ref={(el) => {
          formSectionRef.el = el;
        }}
        className="glass-panel rounded-2xl p-5 flex flex-col gap-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-amber-50 flex items-center gap-2 tracking-wide">
            <Server className="w-4 h-4 text-amber-300" />
            {tab === 'api_poll'
              ? 'Pull Metrics from External REST API'
              : tab === 'ws_client'
                ? 'Connect to External WebSocket Server'
                : 'Subscribe to MQTT Broker Topic'}
          </h3>
          <span className="text-[10px] font-mono text-stone-400">
            Session {workspaceId || 'isolated'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
          <label className="flex flex-col gap-1.5 md:col-span-2">
            <span className="text-stone-300 font-medium">Server Type</span>
            <select
              value={activeServerOption.id}
              onChange={(e) => {
                const picked = serverTypeOptions.find((opt) => opt.id === e.target.value);
                if (picked) applyServerPreset(tab, picked);
              }}
              className="px-3.5 py-2.5 rounded-lg bg-[#090807] border border-amber-300/25 text-amber-50 text-xs focus:outline-none focus:border-amber-300/60 cursor-pointer"
            >
              {serverTypeOptions.map((opt) => (
                <option key={opt.id} value={opt.id} className="bg-[#090807] text-amber-50">
                  {opt.label}
                </option>
              ))}
            </select>
            <span className="text-[11px] text-stone-400">{activeServerOption.hint}</span>
          </label>

          <label className="flex flex-col gap-1.5 md:col-span-2">
            <span className="text-stone-300 font-medium">
              {tab === 'api_poll'
                ? 'API Endpoint URL (https:// or http://)'
                : tab === 'ws_client'
                  ? 'WebSocket URL (wss:// or ws://)'
                  : 'MQTT Broker URL (mqtts://, mqtt://, wss://, or ws://)'}
            </span>
            <input
              type="text"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder={activeServerOption.placeholder || placeholders[tab]}
              className="px-3.5 py-2.5 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono text-xs focus:outline-none focus:border-amber-300/60"
            />
          </label>

          {tab === 'mqtt' && (
            <label className="flex flex-col gap-1.5">
              <span className="text-stone-300 font-medium">MQTT Topic</span>
              <input
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="servers/+/telemetry"
                className="px-3.5 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono text-xs focus:outline-none focus:border-amber-300/60"
              />
            </label>
          )}

          {tab === 'api_poll' && (
            <label className="flex flex-col gap-1.5">
              <span className="text-stone-300 font-medium">Poll Interval (seconds, min 2)</span>
              <input
                type="number"
                min={2}
                max={300}
                value={intervalSec}
                onChange={(e) => setIntervalSec(Math.max(2, Number(e.target.value) || 5))}
                className="px-3.5 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums text-xs focus:outline-none focus:border-amber-300/60"
              />
            </label>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="text-stone-300 font-medium">Default Server / Node ID</span>
            <input
              type="text"
              value={defaultNodeId}
              onChange={(e) => setDefaultNodeId(e.target.value)}
              placeholder="prod-server-01"
              className="px-3.5 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono text-xs focus:outline-none focus:border-amber-300/60"
            />
          </label>

          {tab !== 'mqtt' ? (
            <label className="flex flex-col gap-1.5 md:col-span-2">
              <span className="text-stone-300 font-medium">
                Bearer Token / API Key (optional · kept in server memory only)
              </span>
              <input
                type="password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder="Optional authentication token"
                autoComplete="off"
                className="px-3.5 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono text-xs focus:outline-none focus:border-amber-300/60"
              />
            </label>
          ) : (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-stone-300 font-medium">Broker Username (optional)</span>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Optional username"
                  autoComplete="off"
                  className="px-3.5 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono text-xs focus:outline-none focus:border-amber-300/60"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-stone-300 font-medium">Broker Password (optional)</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Optional password"
                  autoComplete="off"
                  className="px-3.5 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono text-xs focus:outline-none focus:border-amber-300/60"
                />
              </label>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-stone-400">
            For security, cloud-side connections require a public address (TLS recommended). For private/local servers, push telemetry directly to the webhook below.
          </p>
          <button
            type="button"
            onClick={handleConnect}
            disabled={submitting}
            className="btn-metallic-gold px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Plug className="w-3.5 h-3.5" />
            {submitting ? 'Connecting...' : 'Connect Live Stream'}
          </button>
        </div>
      </section>

      {/* Push Webhook & Direct WebSocket Ingest Endpoints */}
      <section className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-amber-50 tracking-wide">
              Push Directly From Your Server
            </h3>
            <p className="text-xs text-stone-400 mt-0.5">
              Works for private LAN/local servers too — send JSON telemetry via REST POST or WebSocket.
              {connectorState?.ingest_auth_required
                ? ' Protected with INGEST_API_KEY.'
                : ' Tip: Set INGEST_API_KEY in server secrets before sharing publicly.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleSendSamplePush()}
            disabled={testPushing}
            className="px-3 py-1.5 rounded-lg border border-amber-300/35 bg-black/65 text-xs font-medium text-amber-200 hover:bg-amber-300/10 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {testPushing ? 'Sending...' : 'Test Ingest Push'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-xl border border-white/10 bg-black/65 p-3">
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider text-stone-400">
              <span>REST Push Endpoint</span>
              <button
                type="button"
                onClick={() => void handleCopy('rest', ingestUrl)}
                className="text-amber-300 hover:text-amber-100 flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'rest' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedId === 'rest' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="text-[11px] font-mono text-amber-100 mt-1.5 break-all">
              POST {ingestUrl}
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-black/65 p-3">
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider text-stone-400">
              <span>WebSocket Live Endpoint</span>
              <button
                type="button"
                onClick={() => void handleCopy('ws', wsPushUrl)}
                className="text-amber-300 hover:text-amber-100 flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'ws' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedId === 'ws' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="text-[11px] font-mono text-amber-100 mt-1.5 break-all">
              {wsPushUrl}
            </div>
          </div>
        </div>

        {/* Ready-to-copy client snippets */}
        <div className="rounded-xl border border-white/10 bg-black/75 overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/10">
            <div className="flex items-center gap-2">
              {(['curl', 'node', 'python'] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setSnippetLang(lang)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                    snippetLang === lang
                      ? 'bg-amber-300/20 text-amber-200 border border-amber-300/35'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleCopy('snippet', snippets[snippetLang])}
              className="text-[11px] font-mono text-amber-300 hover:text-amber-100 flex items-center gap-1 cursor-pointer"
            >
              {copiedId === 'snippet' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copiedId === 'snippet' ? 'Copied' : 'Copy snippet'}
            </button>
          </div>
          <pre className="p-3.5 text-[11px] font-mono text-amber-100/90 overflow-x-auto leading-relaxed">
            {snippets[snippetLang]}
          </pre>
        </div>

        <div className="text-[11px] text-stone-400 leading-relaxed flex flex-col gap-1">
          <div>
            <span className="text-amber-200 font-medium">
              Native fields for {SERVER_TYPE_SHORT_LABELS[activeServerOption.id]}:
            </span>{' '}
            {activeProfile ? (
              <span className="font-mono text-stone-300">
                {[
                  ...activeProfile.native_fields.cpu_usage.slice(4),
                  ...activeProfile.native_fields.memory_usage.slice(6),
                  ...activeProfile.native_fields.latency_ms.slice(5),
                  ...activeProfile.native_fields.temperature_c.slice(4),
                  ...activeProfile.native_fields.packet_loss.slice(4),
                  ...activeProfile.native_fields.throughput_rps.slice(4),
                ].join(', ')}
              </span>
            ) : (
              <span className="font-mono text-stone-300">
                cpu_usage, memory_usage, latency_ms, temperature_c, packet_loss, throughput_rps
              </span>
            )}
          </div>
          <div>
            Standard aliases (<code className="font-mono">cpu</code>, <code className="font-mono">ram</code>,{' '}
            <code className="font-mono">lat</code>, <code className="font-mono">temp</code>,{' '}
            <code className="font-mono">loss</code>, <code className="font-mono">rps</code>,{' '}
            <code className="font-mono">host</code>), single objects, arrays, and{' '}
            <code className="font-mono">{`{ "records": [...] }`}</code> batches are all accepted.
          </div>
        </div>
      </section>
    </div>
  );
}
