import { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  deleteConnectorPreset,
  deleteInvestigationSnapshot,
  isBridgeProtocol,
  listConnectorPresets,
  listInvestigationSnapshots,
  saveConnectorPreset,
  saveInvestigationSnapshot,
  signInWithGooglePopup,
  signOutFirebase,
  type CloudConnectorMode,
  type SavedConnectorPreset,
  type SavedInvestigationSnapshot,
} from '../firebase';
import type { ConnectorServerType, ConnectorState, ConnectorType, InvestigationReport } from '../types/telemetry';

interface FirebaseCloudPanelProps {
  user: User | null;
  authReady: boolean;
  report: InvestigationReport | null;
  dataSourceLabel: string;
  connectorState: ConnectorState | null;
  onLoadPresetToConnect: (protocol: ConnectorType) => void;
}

const SERVER_TYPE_LABELS: Record<ConnectorServerType, string> = {
  web_server: '1. Web Server',
  app_server: '2. Application Server',
  database_server: '3. Database Server',
  file_server: '4. File Server',
  mail_server: '5. Mail Server',
  dns_server: '6. DNS Server',
  ftp_server: '7. FTP Server',
  proxy_server: '8. Proxy Server',
  game_server: '9. Game Server',
  cloud_server: '10. Cloud Server',
  dhcp_server: '11. DHCP Server',
  print_server: '12. Print Server – Network Printer',
};

export default function FirebaseCloudPanel({
  user,
  authReady,
  report,
  dataSourceLabel,
  connectorState,
  onLoadPresetToConnect,
}: FirebaseCloudPanelProps) {
  const [connectors, setConnectors] = useState<SavedConnectorPreset[]>([]);
  const [snapshots, setSnapshots] = useState<SavedInvestigationSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Add Connector Preset form
  const [presetName, setPresetName] = useState('');
  const [presetMode, setPresetMode] = useState<CloudConnectorMode>('api_poll');
  const [presetServerType, setPresetServerType] = useState<ConnectorServerType>('web_server');
  const [presetEndpoint, setPresetEndpoint] = useState('');
  const [presetTopic, setPresetTopic] = useState('');
  const [presetNodeId, setPresetNodeId] = useState('web-server-01');

  const uid = user?.uid;

  const refreshCloudData = useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [cList, sList] = await Promise.all([
        listConnectorPresets(uid),
        listInvestigationSnapshots(uid),
      ]);
      setConnectors(cList);
      setSnapshots(sList);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to load Firebase data.');
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    if (!authReady || !uid) {
      setConnectors([]);
      setSnapshots([]);
      return;
    }
    void refreshCloudData();
  }, [authReady, uid, refreshCloudData]);

  useEffect(() => {
    if (connectorState && connectorState.mode !== 'idle' && !presetEndpoint) {
      setPresetMode(connectorState.mode);
      setPresetServerType(connectorState.server_type);
      setPresetEndpoint(connectorState.endpoint);
      setPresetTopic(connectorState.topic || '');
      setPresetNodeId(connectorState.default_node_id || 'web-server-01');
    }
  }, [connectorState, presetEndpoint]);

  const handleSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await signInWithGooglePopup();
      setInfoMsg('Signed in with Google. Your cloud snapshots and server presets are ready.');
    } catch (err) {
      setErrorMsg((err as Error).message || 'Google Sign-In failed.');
    }
  };

  const handleSignOut = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await signOutFirebase();
    } catch (err) {
      setErrorMsg((err as Error).message || 'Sign-out failed.');
    }
  };

  const handleSaveSnapshot = async () => {
    if (!uid || !report) return;
    setSaving(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const created = await saveInvestigationSnapshot(uid, {
        sourceLabel: dataSourceLabel || 'Live Monitor',
        rootCause: report.root_cause_classification || 'Nominal',
        status: report.status,
        severity: report.severity,
        confidence: report.confidence,
        anomalyCount: report.anomaly_count,
        windowSize: report.window_size,
        summary: report.executive_summary || '',
      });
      setSnapshots((prev) => [created, ...prev]);
      setInfoMsg('Current diagnosis snapshot saved to Firebase Firestore.');
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to save snapshot.');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePreset = async () => {
    if (!uid) return;
    if (!presetName.trim() || !presetEndpoint.trim()) {
      setErrorMsg('Enter both a preset name and endpoint URL.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const created = await saveConnectorPreset(uid, {
        name: presetName.trim(),
        mode: presetMode,
        serverType: presetServerType,
        endpoint: presetEndpoint.trim(),
        topic: presetTopic.trim(),
        defaultNodeId: presetNodeId.trim() || 'web-server-01',
        intervalMs: 5000,
      });
      setConnectors((prev) => [created, ...prev]);
      setPresetName('');
      setPresetEndpoint('');
      setPresetTopic('');
      setInfoMsg(`Saved connector "${created.name}" to Firebase (tokens/passwords are never stored).`);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to save connector preset.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePreset = async (id: string) => {
    if (!uid) return;
    setErrorMsg(null);
    try {
      await deleteConnectorPreset(uid, id);
      setConnectors((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to delete connector.');
    }
  };

  const handleDeleteSnapshot = async (id: string) => {
    if (!uid) return;
    setErrorMsg(null);
    try {
      await deleteInvestigationSnapshot(uid, id);
      setSnapshots((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to delete snapshot.');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Firebase Account & Status */}
      <section className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-amber-300 text-xs font-mono uppercase tracking-wider">
              <Cloud className="w-4 h-4" />
              Firebase Firestore & Google Auth
            </div>
            <h2 className="font-display text-lg font-semibold text-amber-50 mt-1 tracking-wide">
              Cloud Storage & Saved History
            </h2>
            <p className="text-xs text-stone-400 mt-1">
              Sign in with Google to save your investigation snapshots and server connector presets across devices (tokens and passwords are never saved to the cloud).
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {!authReady ? (
              <span className="text-xs font-mono text-stone-400">Checking auth...</span>
            ) : user ? (
              <>
                <div className="text-right">
                  <div className="text-xs font-semibold text-amber-100">
                    {user.displayName || 'Signed In'}
                  </div>
                  <div className="text-[10px] font-mono text-stone-400">{user.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshCloudData()}
                  disabled={loading}
                  className="px-3 py-2 rounded-lg border border-amber-300/25 bg-black/60 text-xs text-amber-200 hover:border-amber-300/55 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="px-3 py-2 rounded-lg border border-white/15 bg-black/60 text-xs text-stone-300 hover:text-amber-100 flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="btn-metallic-gold px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign in with Google
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="rounded-xl border border-amber-400/35 bg-amber-950/25 px-4 py-2.5 text-xs text-amber-100 font-mono break-all">
            {errorMsg}
          </div>
        )}
        {infoMsg && (
          <div className="rounded-xl border border-amber-300/30 bg-black/60 px-4 py-2.5 text-xs text-amber-200 font-mono">
            {infoMsg}
          </div>
        )}
      </section>

      {user && (
        <>
          {/* Save & View Investigation Snapshots */}
          <section className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-amber-50 tracking-wide">
                  Saved Diagnosis Snapshots ({snapshots.length})
                </h3>
                <p className="text-xs text-stone-400 mt-0.5">
                  Save the current live monitor report to Firestore so you can review it later from any device.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveSnapshot()}
                disabled={saving || !report}
                className="btn-metallic-gold px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Current Snapshot'}
              </button>
            </div>

            {snapshots.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-black/50 p-4 text-xs text-stone-400 font-mono">
                No snapshots saved yet. Click &ldquo;Save Current Snapshot&rdquo; to store the active diagnosis in Firestore.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="rounded-xl border border-white/10 bg-black/60 p-3.5 flex flex-col gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-amber-100 truncate">
                          {snap.rootCause}
                        </div>
                        <div className="text-[10px] font-mono text-stone-400 truncate mt-0.5">
                          {snap.sourceLabel}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="Delete snapshot"
                        onClick={() => void handleDeleteSnapshot(snap.id)}
                        className="p-1 rounded text-stone-400 hover:text-amber-200 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px] font-mono tabular-nums text-amber-200/90">
                      <span className="uppercase">{snap.status}</span>
                      <span>Conf {Math.round(snap.confidence * 100)}%</span>
                      <span>
                        {snap.anomalyCount}/{snap.windowSize} anomalies
                      </span>
                    </div>
                    {snap.summary && (
                      <p className="text-[11px] text-stone-300 leading-relaxed line-clamp-2">
                        {snap.summary}
                      </p>
                    )}
                    {snap.createdAt && (
                      <div className="text-[10px] font-mono text-stone-500">
                        {snap.createdAt.slice(0, 19).replace('T', ' ')}Z
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Save & Manage Server Connector Presets */}
          <section className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-amber-50 tracking-wide">
                Saved Server Connector Presets ({connectors.length})
              </h3>
              <p className="text-xs text-stone-400 mt-0.5">
                Store non-secret server endpoints in Firestore for quick reconnection across devices.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="Preset name (e.g., Prod Web API)"
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50"
              />
              <select
                value={presetMode}
                onChange={(e) => setPresetMode(e.target.value as CloudConnectorMode)}
                className="px-3 py-2 rounded-lg bg-[#090807] border border-amber-300/25 text-amber-50 cursor-pointer"
              >
                <option value="api_poll">REST API Pull</option>
                <option value="ws_client">WebSocket Stream</option>
                <option value="mqtt">MQTT Broker</option>
                <option value="website">Website Probe</option>
                <option value="github">GitHub Repo</option>
              </select>
              <select
                value={presetServerType}
                onChange={(e) => setPresetServerType(e.target.value as ConnectorServerType)}
                className="px-3 py-2 rounded-lg bg-[#090807] border border-amber-300/25 text-amber-50 cursor-pointer"
              >
                {Object.entries(SERVER_TYPE_LABELS).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={presetEndpoint}
                onChange={(e) => setPresetEndpoint(e.target.value)}
                placeholder="Endpoint URL or owner/repo"
                className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono md:col-span-2"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={presetNodeId}
                  onChange={(e) => setPresetNodeId(e.target.value)}
                  placeholder="Node ID"
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono"
                />
                <button
                  type="button"
                  onClick={() => void handleSavePreset()}
                  disabled={saving}
                  className="btn-metallic-gold px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save
                </button>
              </div>
            </div>

            {connectors.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-black/50 p-4 text-xs text-stone-400 font-mono">
                No connector presets saved yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {connectors.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-white/10 bg-black/60 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-amber-100 truncate">
                        {item.name}
                      </div>
                      <div className="text-[10px] font-mono text-amber-300/90 mt-0.5">
                        {item.mode} · {SERVER_TYPE_LABELS[item.serverType]}
                      </div>
                      <div className="text-[10px] font-mono text-stone-400 truncate mt-0.5">
                        {item.endpoint}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isBridgeProtocol(item.mode) && (
                        <button
                          type="button"
                          onClick={() => onLoadPresetToConnect(item.mode as ConnectorType)}
                          className="px-2.5 py-1 rounded border border-amber-300/30 text-[10px] text-amber-200 hover:bg-amber-300/10 cursor-pointer"
                        >
                          Open
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Delete connector preset"
                        onClick={() => void handleDeletePreset(item.id)}
                        className="p-1.5 rounded text-stone-400 hover:text-amber-200 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
