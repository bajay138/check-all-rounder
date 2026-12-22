import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BrainCircuit,
  Cloud,
  FileSearch,
  FlaskConical,
  Globe,
  Info,
  Lightbulb,
  Lock,
  Menu,
  Pause,
  Play,
  Plug,
  Radio,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import {
  BottomEvidenceTrio,
  CombinedOverviewAndAlert,
  SixStepAgentFlow,
  SparklineMetricStrip,
} from './components/DashboardFeatures';
import { onAuthStateChanged, type User } from 'firebase/auth';
import ErrorBoundary from './components/ErrorBoundary';
import { auth, syncUserProfile } from './firebase';
import IntelligencePanel from './components/IntelligencePanel';
import InvestigationPanel from './components/InvestigationPanel';
import LiveDiagnosisCard from './components/LiveDiagnosisCard';
import ShieldBackground from './components/ShieldBackground';
import TelemetryCharts from './components/TelemetryCharts';
import TelemetryScene3D from './components/TelemetryScene3D';
import type {
  ConnectorState,
  ConnectorType,
  DataSourceMode,
  DetectorConfig,
  FeatureKey,
  InvestigationHistoryEntry,
  InvestigationReport,
  LiveTelemetryState,
  ScenarioEvidence,
  ScenarioMetadata,
  ScoredRecord,
  TelemetryRecord,
} from './types/telemetry';

const AboutPanel = lazy(() => import('./components/AboutPanel'));
const DatasetPanel = lazy(() => import('./components/DatasetPanel'));
const EvidenceDashboard = lazy(() => import('./components/EvidenceDashboard'));
const FirebaseCloudPanel = lazy(() => import('./components/FirebaseCloudPanel'));
const ModelConfigPanel = lazy(() => import('./components/ModelConfigPanel'));
const RecommendationsPanel = lazy(() => import('./components/RecommendationsPanel'));
const ScenarioLab = lazy(() => import('./components/ScenarioLab'));
const ServerConnectPanel = lazy(() => import('./components/ServerConnectPanel'));

type ActiveView =
  | 'monitor'
  | 'intelligence'
  | 'pipeline'
  | 'evidence'
  | 'recommendations'
  | 'scenarios'
  | 'dataset'
  | 'connect'
  | 'firebase'
  | 'config'
  | 'about';

export default function App() {
  const [view, setView] = useState<ActiveView>('monitor');
  const [scored, setScored] = useState<ScoredRecord[]>([]);
  const [report, setReport] = useState<InvestigationReport | null>(null);
  const [config, setConfig] = useState<DetectorConfig | null>(null);
  const [scenarios, setScenarios] = useState<ScenarioMetadata[]>([]);
  const [results, setResults] = useState<ScenarioEvidence[]>([]);
  const [history, setHistory] = useState<InvestigationHistoryEntry[]>([]);
  const [markdownSummary, setMarkdownSummary] = useState<string>('');
  const [dataSource, setDataSource] = useState<DataSourceMode>('simulated_stream');
  const [dataSourceLabel, setDataSourceLabel] = useState<string>(
    'Simulated Streaming Data (Read-Only)'
  );
  const [selectedChannel, setSelectedChannel] = useState<FeatureKey>('cpu_usage');
  const [streaming, setStreaming] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string>('');
  const [sessionReady, setSessionReady] = useState<boolean>(false);
  const [connectorState, setConnectorState] = useState<ConnectorState | null>(null);
  const [connectTab, setConnectTab] = useState<ConnectorType>('api_poll');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const sessionIdRef = useRef<string | null>(null);
  const lastFingerprintRef = useRef<string>('');
  const requestSeqRef = useRef<number>(0);
  const busyRef = useRef<boolean>(false);
  const wsOpenRef = useRef<boolean>(false);
  busyRef.current = busy;

  const apiFetch = useCallback(async (input: string, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers || undefined);
    headers.set('X-Requested-With', 'CheckAllRounder');
    if (sessionIdRef.current) {
      headers.set('X-Workspace-Session', sessionIdRef.current);
    }
    const res = await fetch(input, {
      ...init,
      headers,
      credentials: 'same-origin',
    });
    const nextSession = res.headers.get('X-Workspace-Session');
    if (nextSession) {
      sessionIdRef.current = nextSession;
    }
    return res;
  }, []);

  const computeFingerprint = useCallback(
    (
      nextScored: ScoredRecord[],
      nextReport: InvestigationReport | null,
      nextSource?: DataSourceMode,
      nextSourceLabel?: string
    ) => {
      const last = nextScored[nextScored.length - 1]?.record;
      return [
        nextScored.length,
        nextSource ?? '',
        nextSourceLabel ?? '',
        nextReport?.window_size ?? 0,
        nextReport?.anomaly_count ?? 0,
        nextReport?.root_cause_classification ?? '',
        last?.timestamp ?? '',
        last?.cpu_usage ?? '',
        last?.memory_usage ?? '',
        last?.latency_ms ?? '',
        last?.temperature_c ?? '',
        last?.packet_loss ?? '',
        last?.throughput_rps ?? '',
        last?.sensor_id ?? '',
        last?.sensor_status ?? '',
        last?.frozen_sensor_detected ?? '',
        last?.stuck_duration_seconds ?? '',
        last?.root_cause_label ?? '',
      ].join('|');
    },
    []
  );

  const loadInitialState = useCallback(async (attempt = 0) => {
    const seq = ++requestSeqRef.current;
    try {
      // Fetch live state first so the server assigns a single isolated session token before parallel calls
      const liveRes = await apiFetch('/api/telemetry/live');
      if (!liveRes.ok) {
        if ((liveRes.status === 429 || liveRes.status >= 500) && attempt < 2) {
          window.setTimeout(() => {
            if (seq === requestSeqRef.current) {
              void loadInitialState(attempt + 1);
            }
          }, 1500 * (attempt + 1));
          return;
        }
        throw new Error(`Failed to load telemetry state (HTTP ${liveRes.status}).`);
      }
      const liveData = (await liveRes.json()) as LiveTelemetryState;
      if (seq !== requestSeqRef.current) return;
      setScored(liveData.scored);
      setReport(liveData.report);
      setConfig(liveData.config);
      if (liveData.workspace_id) setWorkspaceId(liveData.workspace_id);
      if (liveData.data_source) setDataSource(liveData.data_source);
      if (liveData.data_source_label) setDataSourceLabel(liveData.data_source_label);
      if (Array.isArray(liveData.history)) setHistory(liveData.history);
      lastFingerprintRef.current = computeFingerprint(
        liveData.scored,
        liveData.report,
        liveData.data_source,
        liveData.data_source_label
      );
      setSessionReady(true);

      const [scRes, resRes] = await Promise.all([
        apiFetch('/api/scenarios'),
        apiFetch('/api/results'),
      ]);
      if (seq !== requestSeqRef.current) return;
      if (scRes.ok) {
        setScenarios((await scRes.json()) as ScenarioMetadata[]);
      }
      if (resRes.ok) {
        const resData = (await resRes.json()) as {
          results: ScenarioEvidence[];
          markdown_summary: string;
        };
        setResults(resData.results || []);
        setMarkdownSummary(resData.markdown_summary || '');
      }
      setErrorMsg(null);
    } catch (err) {
      if (seq === requestSeqRef.current) {
        if (attempt < 2) {
          window.setTimeout(() => {
            if (seq === requestSeqRef.current) {
              void loadInitialState(attempt + 1);
            }
          }, 1500 * (attempt + 1));
          return;
        }
        setErrorMsg((err as Error).message || 'Unable to connect to telemetry server.');
      }
    }
  }, [apiFetch, computeFingerprint]);

  useEffect(() => {
    void loadInitialState();
  }, [loadInitialState]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        void syncUserProfile(user).catch((err) => {
          console.error('Failed to sync Firebase user profile:', err);
        });
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!streaming || !sessionReady) return;
    let active = true;
    let timerId: number | null = null;
    let controller: AbortController | null = null;
    let consecutiveFailures = 0;

    const scheduleNext = (delayMs: number) => {
      if (!active) return;
      timerId = window.setTimeout(runTick, delayMs);
    };

    const runTick = async () => {
      if (!active) return;
      if (document.visibilityState === 'hidden' || busyRef.current) {
        scheduleNext(1000);
        return;
      }

      const seq = ++requestSeqRef.current;
      controller = new AbortController();
      try {
        const res = await apiFetch('/api/telemetry/tick', {
          method: 'POST',
          signal: controller.signal,
        });
        if (!active || seq !== requestSeqRef.current) return;
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { detail?: string };
          throw new Error(errBody.detail || `Live stream HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          scored: ScoredRecord[];
          report: InvestigationReport;
          data_source?: DataSourceMode;
          data_source_label?: string;
          workspace_id?: string;
          history?: InvestigationHistoryEntry[];
        };
        if (!active || seq !== requestSeqRef.current) return;
        consecutiveFailures = 0;
        setScored(data.scored);
        setReport(data.report);
        if (data.workspace_id) setWorkspaceId(data.workspace_id);
        if (data.data_source) setDataSource(data.data_source);
        if (data.data_source_label) setDataSourceLabel(data.data_source_label);
        if (Array.isArray(data.history)) setHistory(data.history);
        lastFingerprintRef.current = computeFingerprint(
          data.scored,
          data.report,
          data.data_source,
          data.data_source_label
        );
        setErrorMsg(null);
        scheduleNext(6000);
      } catch (err) {
        if (!active || (err as DOMException)?.name === 'AbortError') return;
        if (seq !== requestSeqRef.current) return;
        const msg = (err as Error).message || 'Network error';
        const isRateLimit = /429|rate/i.test(msg);
        consecutiveFailures += 1;
        if (isRateLimit) {
          scheduleNext(Math.min(30000, 10000 * consecutiveFailures));
          return;
        }
        if (consecutiveFailures >= 3) {
          setStreaming(false);
          setErrorMsg(
            `Live stream paused after repeated errors: ${msg}.`
          );
          return;
        }
        scheduleNext(5000);
      }
    };

    scheduleNext(800);

    return () => {
      active = false;
      if (timerId !== null) window.clearTimeout(timerId);
      controller?.abort();
    };
  }, [streaming, sessionReady, apiFetch, computeFingerprint]);

  // Real-time WebSocket stream for instant updates from REST API, WebSocket, and MQTT connectors
  useEffect(() => {
    if (!sessionReady) return;
    let active = true;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempts = 0;

    const applyLiveState = (liveData: LiveTelemetryState) => {
      if (!active || !liveData?.scored || !liveData?.report) return;
      const nextFp = computeFingerprint(
        liveData.scored,
        liveData.report,
        liveData.data_source,
        liveData.data_source_label
      );
      if (nextFp === lastFingerprintRef.current) return;
      lastFingerprintRef.current = nextFp;
      setScored(liveData.scored);
      setReport(liveData.report);
      if (liveData.workspace_id) setWorkspaceId(liveData.workspace_id);
      if (liveData.config) setConfig(liveData.config);
      if (liveData.data_source) setDataSource(liveData.data_source);
      if (liveData.data_source_label) setDataSourceLabel(liveData.data_source_label);
      if (Array.isArray(liveData.history)) setHistory(liveData.history);
    };

    const connectWs = () => {
      if (!active || typeof window === 'undefined') return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = sessionIdRef.current
        ? `?session=${encodeURIComponent(sessionIdRef.current)}`
        : '';
      try {
        socket = new WebSocket(`${proto}//${window.location.host}/ws/telemetry${qs}`);
      } catch {
        return;
      }

      socket.onopen = () => {
        if (!active) return;
        wsOpenRef.current = true;
        attempts = 0;
      };

      socket.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            data?: LiveTelemetryState;
            connector?: ConnectorState;
          };
          if ((msg.type === 'init' || msg.type === 'telemetry:update') && msg.data) {
            applyLiveState(msg.data);
          }
          if (msg.connector) {
            setConnectorState(msg.connector);
            if (msg.connector.status === 'connected') {
              setStreaming(false);
            }
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      socket.onclose = () => {
        wsOpenRef.current = false;
        if (!active) return;
        if (attempts < 6) {
          attempts += 1;
          reconnectTimer = window.setTimeout(connectWs, Math.min(20000, 2500 * attempts));
        }
      };

      socket.onerror = () => {
        wsOpenRef.current = false;
      };
    };

    connectWs();

    return () => {
      active = false;
      wsOpenRef.current = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      try {
        socket?.close();
      } catch {
        // Ignore close errors
      }
    };
  }, [sessionReady, computeFingerprint]);

  // Passive HTTP fallback sync (only runs when live WebSocket is closed)
  useEffect(() => {
    if (streaming || !sessionReady) return;
    let active = true;
    let inFlight = false;
    let controller: AbortController | null = null;

    const id = window.setInterval(async () => {
      if (document.visibilityState === 'hidden' || busyRef.current || inFlight || wsOpenRef.current) return;
      inFlight = true;
      const seq = ++requestSeqRef.current;
      controller = new AbortController();
      try {
        const res = await apiFetch('/api/telemetry/live', { signal: controller.signal });
        if (!res.ok || !active || seq !== requestSeqRef.current) return;
        const liveData = (await res.json()) as LiveTelemetryState;
        if (!active || seq !== requestSeqRef.current) return;
        const nextFp = computeFingerprint(
          liveData.scored,
          liveData.report,
          liveData.data_source,
          liveData.data_source_label
        );
        if (nextFp === lastFingerprintRef.current) return;
        lastFingerprintRef.current = nextFp;
        setScored(liveData.scored);
        setReport(liveData.report);
        if (liveData.workspace_id) setWorkspaceId(liveData.workspace_id);
        if (liveData.config) setConfig(liveData.config);
        if (liveData.data_source) setDataSource(liveData.data_source);
        if (liveData.data_source_label) setDataSourceLabel(liveData.data_source_label);
        if (Array.isArray(liveData.history)) setHistory(liveData.history);
      } catch {
        // Ignore transient background sync errors
      } finally {
        inFlight = false;
      }
    }, 10000);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(id);
    };
  }, [streaming, sessionReady, apiFetch, computeFingerprint]);

  const handleResetSession = async () => {
    const seq = ++requestSeqRef.current;
    setBusy(true);
    setStreaming(false);
    try {
      const res = await apiFetch('/api/session/reset', { method: 'POST' });
      if (!res.ok) throw new Error('Failed to start a fresh private session.');
      const liveData = (await res.json()) as LiveTelemetryState;
      if (seq !== requestSeqRef.current) return;
      setScored(liveData.scored);
      setReport(liveData.report);
      setConfig(liveData.config);
      if (liveData.workspace_id) setWorkspaceId(liveData.workspace_id);
      if (liveData.data_source) setDataSource(liveData.data_source);
      if (liveData.data_source_label) setDataSourceLabel(liveData.data_source_label);
      if (Array.isArray(liveData.history)) setHistory(liveData.history);
      lastFingerprintRef.current = computeFingerprint(
        liveData.scored,
        liveData.report,
        liveData.data_source,
        liveData.data_source_label
      );
      setSessionReady(true);
      setView('monitor');
      setErrorMsg(null);
    } catch (err) {
      if (seq === requestSeqRef.current) setErrorMsg((err as Error).message);
    } finally {
      if (seq === requestSeqRef.current) setBusy(false);
    }
  };

  const handleRunPipeline = async () => {
    const seq = ++requestSeqRef.current;
    setBusy(true);
    try {
      const res = await apiFetch('/api/pipeline/run', { method: 'POST' });
      if (!res.ok) throw new Error('Pipeline execution failed.');
      const data = (await res.json()) as {
        scored: ScoredRecord[];
        report: InvestigationReport;
        data_source?: DataSourceMode;
        data_source_label?: string;
        workspace_id?: string;
        history?: InvestigationHistoryEntry[];
      };
      if (seq !== requestSeqRef.current) return;
      setScored(data.scored);
      setReport(data.report);
      if (data.workspace_id) setWorkspaceId(data.workspace_id);
      if (data.data_source) setDataSource(data.data_source);
      if (data.data_source_label) setDataSourceLabel(data.data_source_label);
      if (Array.isArray(data.history)) setHistory(data.history);
      lastFingerprintRef.current = computeFingerprint(
        data.scored,
        data.report,
        data.data_source,
        data.data_source_label
      );
      setErrorMsg(null);
    } catch (err) {
      if (seq === requestSeqRef.current) setErrorMsg((err as Error).message);
    } finally {
      if (seq === requestSeqRef.current) setBusy(false);
    }
  };

  const handleInjectScenario = async (scenarioId: string) => {
    const seq = ++requestSeqRef.current;
    setBusy(true);
    setStreaming(false);
    try {
      const res = await apiFetch(`/api/scenarios/${encodeURIComponent(scenarioId)}/inject`, {
        method: 'POST',
      });
      if (!res.ok) throw new Error(`Failed to inject scenario ${scenarioId}`);
      const data = (await res.json()) as {
        evidence: ScenarioEvidence;
        scored: ScoredRecord[];
        report: InvestigationReport;
        data_source?: DataSourceMode;
        data_source_label?: string;
        workspace_id?: string;
        history?: InvestigationHistoryEntry[];
      };
      if (seq !== requestSeqRef.current) return;
      setScored(data.scored);
      setReport(data.report);
      if (data.workspace_id) setWorkspaceId(data.workspace_id);
      if (data.data_source) setDataSource(data.data_source);
      if (data.data_source_label) setDataSourceLabel(data.data_source_label);
      if (Array.isArray(data.history)) setHistory(data.history);
      lastFingerprintRef.current = computeFingerprint(
        data.scored,
        data.report,
        data.data_source,
        data.data_source_label
      );
      setResults((prev) => {
        const others = prev.filter((item) => item.scenario_id !== data.evidence.scenario_id);
        return [...others, data.evidence].sort((a, b) =>
          a.scenario_id.localeCompare(b.scenario_id)
        );
      });
      setView('monitor');
      setErrorMsg(null);
    } catch (err) {
      if (seq === requestSeqRef.current) setErrorMsg((err as Error).message);
    } finally {
      if (seq === requestSeqRef.current) setBusy(false);
    }
  };

  const handleRunAllScenarios = async () => {
    setBusy(true);
    try {
      const res = await apiFetch('/api/scenarios/run-all', { method: 'POST' });
      if (!res.ok) throw new Error('Failed to run scenario verification suite.');
      const data = (await res.json()) as {
        results: ScenarioEvidence[];
        markdown_summary: string;
      };
      setResults(data.results || []);
      setMarkdownSummary(data.markdown_summary || '');
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async (next: DetectorConfig) => {
    const seq = ++requestSeqRef.current;
    setBusy(true);
    try {
      const res = await apiFetch('/api/config', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(next),
      });
      if (!res.ok) throw new Error('Failed to update detector configuration.');
      const data = (await res.json()) as {
        config: DetectorConfig;
        scored: ScoredRecord[];
        report: InvestigationReport;
        workspace_id?: string;
        history?: InvestigationHistoryEntry[];
      };
      if (seq !== requestSeqRef.current) return;
      setConfig(data.config);
      setScored(data.scored);
      setReport(data.report);
      if (data.workspace_id) setWorkspaceId(data.workspace_id);
      if (Array.isArray(data.history)) setHistory(data.history);
      lastFingerprintRef.current = computeFingerprint(
        data.scored,
        data.report,
        dataSource,
        dataSourceLabel
      );
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleIngestRecord = async (record: {
    node_id: string;
    cpu_usage: number;
    memory_usage: number;
    latency_ms: number;
    temperature_c: number;
    packet_loss: number;
    throughput_rps: number;
    ground_truth_anomaly: boolean;
  }) => {
    const seq = ++requestSeqRef.current;
    setBusy(true);
    try {
      const res = await apiFetch('/api/telemetry', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(record),
      });
      if (!res.ok) throw new Error('Telemetry validation error.');
      const data = (await res.json()) as {
        scored: ScoredRecord[];
        report: InvestigationReport;
        data_source?: DataSourceMode;
        data_source_label?: string;
        workspace_id?: string;
        history?: InvestigationHistoryEntry[];
      };
      if (seq !== requestSeqRef.current) return;
      setScored(data.scored);
      setReport(data.report);
      if (data.workspace_id) setWorkspaceId(data.workspace_id);
      if (data.data_source) setDataSource(data.data_source);
      if (data.data_source_label) setDataSourceLabel(data.data_source_label);
      if (Array.isArray(data.history)) setHistory(data.history);
      lastFingerprintRef.current = computeFingerprint(
        data.scored,
        data.report,
        data.data_source,
        data.data_source_label
      );
      setView('monitor');
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleImportDataset = async (
    records: TelemetryRecord[],
    options: { replaceBuffer: boolean; refitBaseline: boolean }
  ) => {
    const seq = ++requestSeqRef.current;
    setBusy(true);
    setStreaming(false);
    try {
      const res = await apiFetch('/api/telemetry/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          records,
          replace_buffer: options.replaceBuffer,
          refit_baseline: options.refitBaseline,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(errBody.detail || 'Dataset batch ingestion failed.');
      }
      const data = (await res.json()) as {
        scored: ScoredRecord[];
        report: InvestigationReport;
        data_source?: DataSourceMode;
        data_source_label?: string;
        workspace_id?: string;
        history?: InvestigationHistoryEntry[];
      };
      if (seq !== requestSeqRef.current) return;
      setScored(data.scored);
      setReport(data.report);
      if (data.workspace_id) setWorkspaceId(data.workspace_id);
      if (data.data_source) setDataSource(data.data_source);
      if (data.data_source_label) setDataSourceLabel(data.data_source_label);
      if (Array.isArray(data.history)) setHistory(data.history);
      lastFingerprintRef.current = computeFingerprint(
        data.scored,
        data.report,
        data.data_source,
        data.data_source_label
      );
      setView('monitor');
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const peakIf = scored.length > 0 ? Math.max(...scored.map((s) => s.if_score)) : 0;
  const healthPct =
    report && report.window_size > 0
      ? report.anomaly_count <= 0
        ? 100
        : report.anomaly_count >= report.window_size
          ? 0
          : Math.max(
              1,
              Math.min(
                99,
                Math.round(((report.window_size - report.anomaly_count) / report.window_size) * 100)
              )
            )
      : null;
  const healthyCount =
    report && report.window_size > 0
      ? Math.max(0, report.window_size - report.anomaly_count)
      : 0;
  const healthRingRadius = 18;
  const healthRingCircumference = 2 * Math.PI * healthRingRadius;
  const healthRingOffset =
    healthPct !== null
      ? healthRingCircumference * (1 - healthPct / 100)
      : healthRingCircumference;
  const healthRingColor =
    report?.status === 'critical'
      ? '#f59e0b'
      : report?.status === 'warning'
        ? '#fbbf24'
        : '#fde68a';
  const combinedEval = report?.evaluation.combined;
  const isSimulated = dataSource === 'simulated_stream' || dataSource === 'scenario_simulation';
  const alertCount = report?.active_alerts?.length ?? 0;
  const lastUpdated = (() => {
    if (!report?.generated_at) return '—';
    const d = new Date(report.generated_at);
    return Number.isNaN(d.getTime()) ? '—' : d.toISOString().slice(11, 19);
  })();

  const navItems: Array<{ id: ActiveView; label: string; icon: typeof Activity; badge?: number }> = [
    { id: 'monitor', label: 'Live Monitor', icon: Activity },
    { id: 'intelligence', label: 'AI Intelligence', icon: BrainCircuit },
    { id: 'pipeline', label: 'Investigation Agent', icon: ShieldCheck },
    { id: 'evidence', label: 'Evidence Dashboard', icon: FileSearch, badge: alertCount > 0 ? alertCount : undefined },
    { id: 'recommendations', label: 'AI Recommendations', icon: Lightbulb },
    { id: 'scenarios', label: 'Scenario Lab', icon: FlaskConical },
    { id: 'dataset', label: 'Dataset Upload', icon: Upload },
    {
      id: 'connect',
      label: 'Connect Server',
      icon: Plug,
      badge: connectorState?.status === 'connected' ? 1 : undefined,
    },
    { id: 'firebase', label: 'Firebase Cloud', icon: Cloud },
    { id: 'config', label: 'Model & Config', icon: SlidersHorizontal },
    { id: 'about', label: 'About', icon: Info },
  ];

  const renderSidebarLinks = (closeOnSelect: boolean) => (
    <nav className="flex flex-col gap-1">
      {navItems.map((item) => {
        const Icon = item.icon;
        const active = view === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setView(item.id);
              if (closeOnSelect) setMenuOpen(false);
            }}
            className={`w-full text-left px-3 py-2.5 rounded-lg text-xs font-medium flex items-center justify-between gap-2 transition-all whitespace-nowrap ${
              active
                ? 'bg-gradient-to-r from-amber-300/18 via-amber-400/10 to-transparent text-amber-200 border border-amber-300/35 shadow-[0_0_18px_-10px_rgba(251,191,36,0.55)]'
                : 'text-stone-300 hover:text-amber-200 hover:bg-amber-300/[0.05] border border-transparent'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-200' : 'text-stone-400'}`} />
              <span className="truncate">{item.label}</span>
            </span>
            {item.badge !== undefined && (
              <span className="px-1.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-300/40 text-amber-200 text-[10px] font-mono tabular-nums shrink-0">
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="relative min-h-screen bg-[#050507] text-slate-100 flex flex-col">
      <ShieldBackground status={report?.status || 'nominal'} />

      {/* Premium Obsidian Glass Top Navigation Bar */}
      <header className="border-b border-amber-300/12 bg-[#070605]/80 backdrop-blur-xl sticky top-0 z-30 shadow-[0_8px_30px_-20px_rgba(0,0,0,0.95)]">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
              className="xl:hidden p-2 -ml-2 rounded-lg text-amber-200 hover:text-amber-100 hover:bg-amber-300/[0.06] transition-colors"
            >
              {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                setView('monitor');
              }}
              className="font-display text-base sm:text-lg font-bold tracking-wider bg-gradient-to-r from-amber-100 via-amber-200 to-amber-400 bg-clip-text text-transparent whitespace-nowrap shrink-0"
            >
              Check All Rounder
            </a>
          </div>

          {/* Unboxed Clean Provenance Metadata */}
          <div className="hidden md:flex items-center gap-3 text-[11px] font-mono text-stone-400 min-w-0">
            <span className={`truncate ${isSimulated ? 'text-amber-200' : 'text-amber-100'}`}>
              {isSimulated ? 'Simulated' : 'Uploaded Data'} · {dataSourceLabel}
            </span>
            <span aria-hidden="true" className="text-stone-600">/</span>
            <span className="hidden lg:inline tabular-nums whitespace-nowrap">
              Updated {lastUpdated}Z
            </span>
            <span aria-hidden="true" className="hidden lg:inline text-stone-600">/</span>
            <span className="text-amber-200/85 flex items-center gap-1 whitespace-nowrap">
              <Lock className="w-3 h-3" />
              Read-Only
            </span>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleRunPipeline}
            className="btn-metallic-gold px-4 py-2 rounded-lg font-semibold text-xs disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {busy ? 'Investigating...' : 'Run Investigation'}
          </button>
        </div>
      </header>

      {/* Mobile / Tablet Slide-Out Navigation Drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 flex xl:hidden">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 max-w-[82vw] h-full bg-[#090807]/95 backdrop-blur-2xl border-r border-amber-300/12 p-5 flex flex-col gap-5">
            <div className="flex items-center justify-between pb-3 border-b border-amber-300/12">
              <span className="text-base font-bold bg-gradient-to-r from-amber-100 to-amber-300 bg-clip-text text-transparent">
                Check All Rounder
              </span>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMenuOpen(false)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-amber-200 hover:bg-amber-300/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebarLinks(true)}
            <div className="mt-auto rounded-xl border border-amber-300/20 bg-black/55 p-3 text-[11px] font-mono text-stone-400 flex flex-col gap-1.5">
              <div className="text-amber-200 font-semibold flex items-center gap-1.5">
                <Lock className="w-3 h-3" />
                Read-Only Mode
              </div>
              <div className="leading-relaxed">
                {isSimulated ? 'Simulated data active.' : 'User dataset loaded.'} Isolated private session.
              </div>
              {workspaceId && (
                <div className="text-amber-200/85">Session: {workspaceId}</div>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  handleResetSession();
                  setMenuOpen(false);
                }}
                className="mt-1 px-2 py-1 rounded-md border border-amber-300/20 text-[10px] text-amber-200 hover:border-amber-200/50 hover:text-amber-100 transition-colors disabled:opacity-50"
              >
                New Private Session
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Layout: Modern Glassmorphism Sidebar + Responsive Workspace */}
      <div className="relative z-10 flex-1 max-w-[1600px] w-full mx-auto flex items-start">
        <aside className="hidden xl:flex flex-col w-60 shrink-0 sticky top-16 h-[calc(100vh-4rem)] border-r border-amber-300/12 bg-[#080706]/72 backdrop-blur-xl p-4 gap-5">
          <div className="text-[11px] font-medium text-amber-200/70 px-1 tracking-wide">
            Navigation
          </div>
          {renderSidebarLinks(false)}
          <div className="mt-auto rounded-xl border border-amber-300/20 bg-gradient-to-br from-[#12100c]/75 to-black/75 p-3.5 text-[11px] font-mono text-stone-400 flex flex-col gap-1.5">
            <div className="text-amber-200 font-semibold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              Strict Read-Only
            </div>
            <div className="leading-relaxed">
              Source: {isSimulated ? 'Simulated stream' : 'Uploaded dataset'}
            </div>
            {workspaceId && (
              <div className="text-amber-200/90">Session: {workspaceId}</div>
            )}
            <div className="text-stone-500">History: {history.length} saved run(s)</div>
            <button
              type="button"
              disabled={busy}
              onClick={handleResetSession}
              className="mt-1 px-2.5 py-1 rounded-md border border-amber-300/20 text-[10px] text-amber-200 hover:border-amber-200/50 hover:text-amber-100 transition-colors disabled:opacity-50"
            >
              New Private Session
            </button>
          </div>
        </aside>

        <main className="flex-1 min-w-0 px-4 sm:px-6 py-6 flex flex-col gap-6">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300/40 bg-[#14110c]/85 backdrop-blur-xl px-4 py-3 text-xs text-amber-100 flex items-center justify-between gap-3"
            >
              <span className="min-w-0 break-words">{errorMsg}</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    void loadInitialState();
                  }}
                  className="px-2.5 py-1 rounded-md border border-amber-300/30 bg-amber-300/10 text-[11px] font-medium text-amber-100 hover:bg-amber-300/20 flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
                <button
                  type="button"
                  aria-label="Dismiss error"
                  onClick={() => setErrorMsg(null)}
                  className="p-1 rounded-md border border-amber-300/20 text-amber-200/80 hover:border-amber-300/45 hover:text-amber-50 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Workspace Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-xl sm:text-[24px] font-semibold tracking-wider text-amber-50 text-balance">
                Telemetry anomaly monitor
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setStreaming((s) => !s)}
                className={`px-3.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 backdrop-blur-xl ${
                  streaming
                    ? 'border-amber-300/50 bg-amber-300/15 text-amber-100 shadow-[0_0_18px_-8px_rgba(253,230,138,0.5)]'
                    : 'border-amber-300/20 bg-black/55 text-amber-100 hover:border-amber-300/45 hover:text-amber-50'
                }`}
              >
                {streaming ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {streaming ? 'Pause Live Stream' : 'Start Live Stream'}
              </button>

              <button
                type="button"
                onClick={() => setView('dataset')}
                className={`px-3.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 backdrop-blur-xl ${
                  view === 'dataset'
                    ? 'border-amber-300/55 bg-amber-400/18 text-amber-100'
                    : 'border-amber-300/25 bg-black/55 text-amber-200 hover:border-amber-300/55 hover:text-amber-100'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Dataset
              </button>

              <button
                type="button"
                onClick={() => void loadInitialState()}
                className="px-3.5 py-2 rounded-lg border border-amber-300/20 bg-black/55 backdrop-blur-xl text-amber-100 hover:border-amber-300/45 hover:text-amber-50 text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </button>

              {(
                [
                  { id: 'api_poll', label: 'REST API', icon: Globe },
                  { id: 'ws_client', label: 'WebSocket', icon: Wifi },
                  { id: 'mqtt', label: 'MQTT', icon: Radio },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const isActive = view === 'connect' && connectTab === id;
                const isLive =
                  connectorState?.status === 'connected' && connectorState?.mode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setConnectTab(id);
                      setView('connect');
                    }}
                    className={`px-3.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 backdrop-blur-xl cursor-pointer ${
                      isActive
                        ? 'border-amber-300/55 bg-amber-400/18 text-amber-100 shadow-[0_0_18px_-8px_rgba(253,230,138,0.5)]'
                        : 'border-amber-300/25 bg-black/55 text-amber-200 hover:border-amber-300/55 hover:text-amber-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                    {isLive && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-amber-300 shadow-[0_0_6px_rgba(252,211,77,0.9)]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Main Workspace: Symmetrical 3-Column Hero (Left KPIs · Centered 3D Globe · Right KPIs) */}
          <div className="flex flex-col gap-5">
            {view === 'monitor' ? (
              <div className="grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)_200px] gap-4 items-stretch">
                {/* Left KPI Column: System Health + Peak IF Score */}
                <section className="grid grid-cols-2 md:flex md:flex-col gap-2.5 h-full">
                  <div className="glass-panel rounded-xl p-3 flex-1 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-medium text-stone-400 truncate">System Health</div>
                      <div className="text-lg font-mono font-semibold tabular-nums text-amber-50 mt-0.5 leading-tight whitespace-nowrap">
                        {report ? `${report.anomaly_count} / ${report.window_size}` : '—'}
                      </div>
                      <div className="text-[10px] font-mono text-stone-400 mt-0.5 truncate">
                        {report?.status === 'nominal' && (
                          <span className="text-amber-200">● Nominal</span>
                        )}
                        {report?.status === 'warning' && (
                          <span className="text-amber-300">▲ Warning</span>
                        )}
                        {report?.status === 'critical' && (
                          <span className="text-amber-400">✖ Critical</span>
                        )}
                      </div>
                    </div>

                    <div
                      className="relative w-12 h-12 shrink-0 flex items-center justify-center"
                      role="img"
                      title={
                        report && healthPct !== null
                          ? `${healthyCount} of ${report.window_size} healthy samples (${healthPct}%)`
                          : 'System health pending'
                      }
                      aria-label={healthPct !== null ? `System health ${healthPct}%` : 'System health pending'}
                    >
                      <svg className="w-12 h-12 -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
                        <circle
                          cx="22"
                          cy="22"
                          r={healthRingRadius}
                          fill="none"
                          stroke="rgba(253, 230, 138, 0.14)"
                          strokeWidth="3.5"
                        />
                        <circle
                          cx="22"
                          cy="22"
                          r={healthRingRadius}
                          fill="none"
                          stroke={healthRingColor}
                          strokeWidth="3.5"
                          strokeLinecap="round"
                          strokeDasharray={healthRingCircumference}
                          strokeDashoffset={healthRingOffset}
                          className="transition-all duration-500 ease-out"
                        />
                      </svg>
                      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-mono font-semibold tabular-nums text-amber-100">
                        {healthPct !== null ? `${healthPct}%` : '—'}
                      </span>
                    </div>
                  </div>

                  <div className="glass-panel rounded-xl p-3 flex-1 flex flex-col justify-center">
                    <div className="text-[10px] font-medium text-stone-400 truncate">Peak IF Score</div>
                    <div className="text-lg font-mono font-semibold tabular-nums text-amber-200 mt-0.5">
                      {peakIf.toFixed(3)}
                    </div>
                    <div className="text-[10px] font-mono text-stone-400 mt-0.5 truncate">
                      Cutoff {config ? config.isolation_forest.score_threshold.toFixed(2) : '0.60'} ·{' '}
                      {config ? config.isolation_forest.n_estimators : 120}t
                    </div>
                  </div>
                </section>

                {/* Center: 3D Global Telemetry Orbit */}
                <div className="min-w-0">
                  <TelemetryScene3D
                    scored={scored}
                    selectedChannel={selectedChannel}
                    onSelectChannel={setSelectedChannel}
                    status={report?.status || 'nominal'}
                  />
                </div>

                {/* Right KPI Column: Hybrid F1 Score + Agentic Diagnosis */}
                <section className="grid grid-cols-2 md:flex md:flex-col gap-2.5 h-full">
                  <div className="glass-panel rounded-xl p-3 flex-1 flex flex-col justify-center">
                    <div className="text-[10px] font-medium text-stone-400 truncate">Hybrid F1 Score</div>
                    <div className="text-lg font-mono font-semibold tabular-nums text-amber-100 mt-0.5">
                      {combinedEval && combinedEval.tp + combinedEval.fn > 0
                        ? combinedEval.f1.toFixed(3)
                        : 'Unlabeled'}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-stone-400 mt-0.5 truncate">
                      {combinedEval && combinedEval.tp + combinedEval.fn > 0
                        ? `P ${combinedEval.precision.toFixed(2)} · R ${combinedEval.recall.toFixed(2)}`
                        : report
                          ? `Agree ${(report.agreement_rate * 100).toFixed(0)}%`
                          : 'No ground truth'}
                    </div>
                  </div>

                  <div className="glass-panel rounded-xl p-3 flex-1 flex flex-col justify-center">
                    <div className="text-[10px] font-medium text-stone-400 truncate">Agentic Diagnosis</div>
                    <div className="text-xs font-semibold text-amber-300 mt-0.5 truncate">
                      {report ? report.root_cause_classification : '—'}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-amber-200/90 mt-0.5 truncate">
                      {report
                        ? `Conf ${(report.confidence * 100).toFixed(0)}% · ${report.validation_status}`
                        : '—'}
                    </div>
                  </div>

                  <div className="col-span-2 md:hidden glass-panel rounded-xl p-2.5 text-[10px] font-mono text-amber-200/85">
                    {isSimulated ? 'Simulated stream' : 'Uploaded dataset'} · Read-Only
                  </div>
                </section>
              </div>
            ) : (
              <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="glass-panel rounded-xl p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-stone-400 truncate">System Health</div>
                    <div className="text-lg font-mono font-semibold tabular-nums text-amber-50 mt-0.5 leading-tight whitespace-nowrap">
                      {report ? `${report.anomaly_count} / ${report.window_size}` : '—'}
                    </div>
                    <div className="text-[10px] font-mono text-stone-400 mt-0.5 truncate">
                      {report?.status === 'nominal' && (
                        <span className="text-amber-200">● Nominal</span>
                      )}
                      {report?.status === 'warning' && (
                        <span className="text-amber-300">▲ Warning</span>
                      )}
                      {report?.status === 'critical' && (
                        <span className="text-amber-400">✖ Critical</span>
                      )}
                    </div>
                  </div>

                  <div
                    className="relative w-12 h-12 shrink-0 flex items-center justify-center"
                    role="img"
                    title={
                      report && healthPct !== null
                        ? `${healthyCount} of ${report.window_size} healthy samples (${healthPct}%)`
                        : 'System health pending'
                    }
                    aria-label={healthPct !== null ? `System health ${healthPct}%` : 'System health pending'}
                  >
                    <svg className="w-12 h-12 -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
                      <circle
                        cx="22"
                        cy="22"
                        r={healthRingRadius}
                        fill="none"
                        stroke="rgba(253, 230, 138, 0.14)"
                        strokeWidth="3.5"
                      />
                      <circle
                        cx="22"
                        cy="22"
                        r={healthRingRadius}
                        fill="none"
                        stroke={healthRingColor}
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        strokeDasharray={healthRingCircumference}
                        strokeDashoffset={healthRingOffset}
                        className="transition-all duration-500 ease-out"
                      />
                    </svg>
                    <span className="absolute inset-0 flex items-center justify-center text-[10px] font-mono font-semibold tabular-nums text-amber-100">
                      {healthPct !== null ? `${healthPct}%` : '—'}
                    </span>
                  </div>
                </div>

                <div className="glass-panel rounded-xl p-3 flex flex-col justify-center">
                  <div className="text-[10px] font-medium text-stone-400 truncate">Peak IF Score</div>
                  <div className="text-lg font-mono font-semibold tabular-nums text-amber-200 mt-0.5">
                    {peakIf.toFixed(3)}
                  </div>
                  <div className="text-[10px] font-mono text-stone-400 mt-0.5 truncate">
                    Cutoff {config ? config.isolation_forest.score_threshold.toFixed(2) : '0.60'} ·{' '}
                    {config ? config.isolation_forest.n_estimators : 120}t
                  </div>
                </div>

                <div className="glass-panel rounded-xl p-3 flex flex-col justify-center">
                  <div className="text-[10px] font-medium text-stone-400 truncate">Hybrid F1 Score</div>
                  <div className="text-lg font-mono font-semibold tabular-nums text-amber-100 mt-0.5">
                    {combinedEval && combinedEval.tp + combinedEval.fn > 0
                      ? combinedEval.f1.toFixed(3)
                      : 'Unlabeled'}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-stone-400 mt-0.5 truncate">
                    {combinedEval && combinedEval.tp + combinedEval.fn > 0
                      ? `P ${combinedEval.precision.toFixed(2)} · R ${combinedEval.recall.toFixed(2)}`
                      : report
                        ? `Agree ${(report.agreement_rate * 100).toFixed(0)}%`
                        : 'No ground truth'}
                  </div>
                </div>

                <div className="glass-panel rounded-xl p-3 flex flex-col justify-center">
                  <div className="text-[10px] font-medium text-stone-400 truncate">Agentic Diagnosis</div>
                  <div className="text-xs font-semibold text-amber-300 mt-0.5 truncate">
                    {report ? report.root_cause_classification : '—'}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-amber-200/90 mt-0.5 truncate">
                    {report
                      ? `Conf ${(report.confidence * 100).toFixed(0)}% · ${report.validation_status}`
                      : '—'}
                  </div>
                </div>

                <div className="col-span-2 lg:hidden glass-panel rounded-xl p-2.5 text-[10px] font-mono text-amber-200/85">
                  {isSimulated ? 'Simulated stream' : 'Uploaded dataset'} · Read-Only
                </div>
              </section>
            )}

            {/* Active View Content with Smooth Page Transition */}
            <div key={view} className="view-enter flex-1 min-w-0 w-full">
              {view === 'monitor' && (
                <div className="flex flex-col gap-5">
                  <LiveDiagnosisCard
                    report={report}
                    streaming={streaming}
                    dataSource={dataSource}
                    onToggleStream={() => setStreaming((s) => !s)}
                    onOpenRecommendations={() => setView('recommendations')}
                    onOpenEvidence={() => setView('evidence')}
                    onOpenScenarios={() => setView('scenarios')}
                  />

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    <div className="order-1 lg:order-2 lg:col-span-7 flex flex-col gap-5">
                      {config && (
                        <TelemetryCharts
                          scored={scored}
                          config={config}
                          selectedChannel={selectedChannel}
                          onSelectChannel={setSelectedChannel}
                          streaming={streaming}
                        />
                      )}
                    </div>

                    <div className="order-2 lg:order-1 lg:col-span-5">
                      <InvestigationPanel report={report} detailed={false} />
                    </div>
                  </div>

                  {/* 5 Live Metric KPI Cards with Sparklines & % Trend Deltas */}
                  <SparklineMetricStrip
                    scored={scored}
                    thresholds={config?.thresholds}
                    onSelectChannel={setSelectedChannel}
                  />

                  {/* Live Performance Overview (Multi-Series Chart.js) + Anomaly Detected Card */}
                  <CombinedOverviewAndAlert
                    scored={scored}
                    report={report}
                    onInspectAlerts={() => setView('evidence')}
                  />

                  {/* 6-Step AI Investigation Agent Flow + AI Confidence Ring Diagnosis */}
                  <SixStepAgentFlow
                    report={report}
                    busy={busy}
                    onNavigate={(target) => setView(target)}
                  />

                  {/* Investigation Timeline · Tabbed Evidence Preview · AI Recommendations */}
                  <BottomEvidenceTrio
                    report={report}
                    onOpenIntelligence={() => setView('intelligence')}
                    onOpenEvidence={() => setView('evidence')}
                    onOpenRecommendations={() => setView('recommendations')}
                  />

                  <IntelligencePanel
                    report={report}
                    compact={true}
                    onOpenFull={() => setView('intelligence')}
                  />
                </div>
              )}

              {view === 'intelligence' && <IntelligencePanel report={report} />}

              {view === 'pipeline' && <InvestigationPanel report={report} detailed={true} />}

              <ErrorBoundary
                key={view}
                title="Unable to load this section"
                onReset={() => setErrorMsg(null)}
              >
                <Suspense
                  fallback={
                    <div className="glass-panel rounded-xl p-8 text-center text-xs font-mono text-amber-200/80">
                      Loading module...
                    </div>
                  }
                >
                  {view === 'evidence' && <EvidenceDashboard report={report} history={history} />}

                  {view === 'recommendations' && <RecommendationsPanel report={report} />}

                  {view === 'scenarios' && (
                    <ScenarioLab
                      scenarios={scenarios}
                      results={results}
                      markdownSummary={markdownSummary}
                      busy={busy}
                      onInjectScenario={handleInjectScenario}
                      onRunAllScenarios={handleRunAllScenarios}
                    />
                  )}

                  {view === 'dataset' && (
                    <ErrorBoundary
                      title="Dataset Upload encountered an error"
                      onReset={() => setErrorMsg(null)}
                    >
                      <DatasetPanel
                        busy={busy}
                        currentBufferSize={report?.window_size ?? scored.length}
                        thresholds={config?.thresholds}
                        onImportDataset={handleImportDataset}
                      />
                    </ErrorBoundary>
                  )}

                  {view === 'connect' && (
                    <ServerConnectPanel
                      apiFetch={apiFetch}
                      connectorState={connectorState}
                      activeTab={connectTab}
                      onTabChange={setConnectTab}
                      onConnectorStateChange={(next) => {
                        setConnectorState(next);
                        if (next.status === 'connected') setStreaming(false);
                      }}
                      onOpenLiveMonitor={() => setView('monitor')}
                      workspaceId={workspaceId}
                    />
                  )}

                  {view === 'firebase' && (
                    <FirebaseCloudPanel
                      user={firebaseUser}
                      authReady={authReady}
                      report={report}
                      dataSourceLabel={dataSourceLabel}
                      connectorState={connectorState}
                      onLoadPresetToConnect={(protocol) => {
                        setConnectTab(protocol);
                        setView('connect');
                      }}
                    />
                  )}

                  {view === 'config' && config && (
                    <ModelConfigPanel
                      config={config}
                      evaluation={report?.evaluation || null}
                      busy={busy}
                      onSaveConfig={handleSaveConfig}
                      onIngestRecord={handleIngestRecord}
                    />
                  )}

                  {view === 'about' && <AboutPanel />}
                </Suspense>
              </ErrorBoundary>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
