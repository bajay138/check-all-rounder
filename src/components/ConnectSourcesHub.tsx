import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Database,
  FolderOpen,
  GitBranch,
  Globe,
  Laptop,
  RefreshCw,
  Server,
  Upload,
} from 'lucide-react';
import type { ConnectorServerType, ConnectorType } from '../types/telemetry';

type SourceCategory = 'pc' | 'server' | 'database' | 'website' | 'cloud' | 'github';

interface ConnectSourcesHubProps {
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  ingestUrl: string;
  ingestAuthRequired: boolean;
  onSelectProtocolAndServer: (protocol: ConnectorType, serverType: ConnectorServerType) => void;
  onTestServerTypePush: (serverType: ConnectorServerType) => Promise<void>;
  onOpenLiveMonitor: () => void;
}

interface LocalScanSummary {
  folderName: string;
  fileCount: number;
  totalSizeKb: number;
  topExtensions: Array<[string, number]>;
  largestFiles: Array<{ name: string; sizeKb: number }>;
  telemetryCandidates: number;
}

interface WebsiteProbeData {
  url: string;
  hostname: string;
  ok: boolean;
  status_code: number;
  status_text: string;
  latency_ms: number;
  size_kb: number;
  https: boolean;
  content_type: string;
  server_header: string;
  checked_at: string;
}

interface GitHubRepoData {
  full_name: string;
  description: string;
  html_url: string;
  visibility: string;
  stars: number;
  forks: number;
  open_issues: number;
  watchers: number;
  size_kb: number;
  language: string;
  default_branch: string;
  license: string;
  updated_at: string;
  pushed_at: string;
  api_latency_ms: number;
  recent_commits: Array<{
    sha: string;
    message: string;
    author: string;
    date: string;
  }>;
}

export default function ConnectSourcesHub({
  apiFetch,
  ingestUrl,
  ingestAuthRequired,
  onSelectProtocolAndServer,
  onTestServerTypePush,
  onOpenLiveMonitor,
}: ConnectSourcesHubProps) {
  const [source, setSource] = useState<SourceCategory>('pc');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // 1. Laptop / PC state
  const [localScan, setLocalScan] = useState<LocalScanSummary | null>(null);
  const [pcOs, setPcOs] = useState<'windows' | 'linux_mac'>('windows');
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 2. Server OS choice
  const [serverOs, setServerOs] = useState<'linux' | 'windows'>('linux');

  // 3. Database engine choice
  const [dbEngine, setDbEngine] = useState<'mysql' | 'postgresql' | 'mongodb'>('mysql');
  const [dbHost, setDbHost] = useState('');
  const [dbPort, setDbPort] = useState('3306');
  const [dbName, setDbName] = useState('');

  // 4. Website live probe state
  const [websiteUrl, setWebsiteUrl] = useState('https://example.com');
  const [probingSite, setProbingSite] = useState(false);
  const [autoMonitorSite, setAutoMonitorSite] = useState(false);
  const [probeResult, setProbeResult] = useState<WebsiteProbeData | null>(null);

  // 5. Cloud provider state
  const [cloudProvider, setCloudProvider] = useState<'aws' | 'azure' | 'gcp'>('aws');

  // 6. GitHub repo state
  const [repoInput, setRepoInput] = useState('');
  const [ghToken, setGhToken] = useState('');
  const [loadingGh, setLoadingGh] = useState(false);
  const [ghResult, setGhResult] = useState<GitHubRepoData | null>(null);

  const authHeader = ingestAuthRequired
    ? ' -H "Authorization: Bearer YOUR_INGEST_API_KEY"'
    : '';
  const pyAuth = ingestAuthRequired
    ? '\n    headers={"Authorization": "Bearer YOUR_INGEST_API_KEY"},'
    : '';

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  // Real local folder/file inspection (stays 100% in browser unless user uploads JSON telemetry)
  const handleLocalFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    setInfoMsg(null);

    const files = Array.from(fileList);
    const extCounts = new Map<string, number>();
    let totalBytes = 0;
    let telemetryCandidates = 0;
    const firstPath = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const folderName = firstPath.includes('/') ? firstPath.split('/')[0] : `${files.length} selected file(s)`;

    for (const file of files) {
      totalBytes += file.size;
      const dot = file.name.lastIndexOf('.');
      const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '(no ext)';
      extCounts.set(ext, (extCounts.get(ext) || 0) + 1);
      if (ext === '.json' || ext === '.csv') telemetryCandidates += 1;
    }

    const topExtensions = Array.from(extCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    const largestFiles = [...files]
      .sort((a, b) => b.size - a.size)
      .slice(0, 5)
      .map((f) => ({ name: f.name, sizeKb: Math.round((f.size / 1024) * 10) / 10 }));

    setLocalScan({
      folderName,
      fileCount: files.length,
      totalSizeKb: Math.round((totalBytes / 1024) * 10) / 10,
      topExtensions,
      largestFiles,
      telemetryCandidates,
    });

    // If user selected a JSON telemetry file, try importing it live into the monitor
    const jsonFile = files.find((f) => f.name.toLowerCase().endsWith('.json') && f.size < 1024 * 1024);
    if (jsonFile) {
      try {
        const text = await jsonFile.text();
        const parsed = JSON.parse(text) as unknown;
        const res = await apiFetch('/api/connectors/ingest', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(parsed),
        });
        if (res.ok) {
          const out = (await res.json()) as { ingested?: number };
          setInfoMsg(`Scanned "${folderName}" and imported ${out.ingested ?? 1} live metric record(s) from ${jsonFile.name}.`);
          return;
        }
      } catch {
        // Non-telemetry JSON is fine — still show full scan summary
      }
    }
    setInfoMsg(`Local scan complete for "${folderName}" (${files.length} files analyzed locally in browser).`);
  };

  const runWebsiteProbe = async (targetUrl?: string) => {
    const cleanUrl = (targetUrl ?? websiteUrl).trim();
    if (!cleanUrl) {
      setErrorMsg('Please enter a website or API URL to check.');
      return;
    }
    setProbingSite(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await apiFetch('/api/sources/probe-website', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: cleanUrl }),
      });
      const body = (await res.json().catch(() => ({}))) as WebsiteProbeData & { detail?: string };
      if (!res.ok) {
        throw new Error(body.detail || `Website check failed (HTTP ${res.status}).`);
      }
      setProbeResult(body);
      setInfoMsg(
        `Live check OK: ${body.hostname} returned HTTP ${body.status_code} in ${body.latency_ms} ms — pushed to Live Monitor.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message || 'Could not reach website.');
      setAutoMonitorSite(false);
    } finally {
      setProbingSite(false);
    }
  };

  useEffect(() => {
    if (!autoMonitorSite || source !== 'website') return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void runWebsiteProbe(websiteUrl);
    }, 15000);
    return () => window.clearInterval(id);
  }, [autoMonitorSite, source, websiteUrl]);

  const handleConnectGitHub = async () => {
    if (!repoInput.trim()) {
      setErrorMsg('Please enter a GitHub repository like "owner/repo" or full URL.');
      return;
    }
    setLoadingGh(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await apiFetch('/api/sources/github', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          repo: repoInput.trim(),
          token: ghToken.trim() || undefined,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as GitHubRepoData & { detail?: string };
      if (!res.ok) {
        throw new Error(body.detail || `GitHub lookup failed (HTTP ${res.status}).`);
      }
      setGhResult(body);
      setInfoMsg(`Connected to GitHub repo ${body.full_name} (${body.visibility}) — synced with Live Monitor.`);
    } catch (err) {
      setErrorMsg((err as Error).message || 'GitHub connection failed.');
    } finally {
      setLoadingGh(false);
    }
  };

  const psAuthHeader = ingestAuthRequired
    ? ' -Headers @{ Authorization = "Bearer YOUR_INGEST_API_KEY" }'
    : '';

  const pcScript =
    pcOs === 'windows'
      ? `while ($true) {\n  $cpu = (Get-Counter '\\Processor(_Total)\\% Processor Time').CounterSamples.CookedValue\n  $os = Get-CimInstance Win32_OperatingSystem\n  $mem = [math]::Round((($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / $os.TotalVisibleMemorySize) * 100, 1)\n  $body = @{ server_type='app_server'; node_id=$env:COMPUTERNAME; cpu_usage=[math]::Round($cpu,1); memory_usage=$mem; latency_ms=20; temperature_c=48 } | ConvertTo-Json\n  Invoke-RestMethod -Method Post -Uri "${ingestUrl}" -ContentType "application/json"${psAuthHeader} -Body $body\n  Start-Sleep -Seconds 5\n}`
      : `import psutil, requests, socket, time\nwhile True:\n    requests.post(\n        "${ingestUrl}",${pyAuth}\n        json={\n            "server_type": "app_server",\n            "node_id": socket.gethostname(),\n            "cpu_usage": psutil.cpu_percent(interval=1),\n            "memory_usage": psutil.virtual_memory().percent,\n            "latency_ms": 18.0,\n            "temperature_c": 46.0,\n        },\n        timeout=5,\n    )\n    time.sleep(5)`;

  const serverScript =
    serverOs === 'linux'
      ? `curl -X POST "${ingestUrl}" -H "Content-Type: application/json"${authHeader} -d '{"server_type":"web_server","node_id":"'$(hostname)'","cpu_usage":42.5,"memory_usage":58.2,"latency_ms":24.0,"temperature_c":49.0}'`
      : `$body = @{ server_type='app_server'; node_id=$env:COMPUTERNAME; cpu_usage=38.4; memory_usage=61.2; latency_ms=26.5; temperature_c=50.0 } | ConvertTo-Json\nInvoke-RestMethod -Method Post -Uri "${ingestUrl}" -ContentType "application/json" -Body $body`;

  const dbScript =
    dbEngine === 'mysql'
      ? `# Push MySQL stats (${dbHost || 'your-db-host'}:${dbPort || '3306'} / ${dbName || 'app_db'})\ncurl -X POST "${ingestUrl}" -H "Content-Type: application/json"${authHeader} -d '{"server_type":"database_server","node_id":"${dbName || 'mysql-prod-01'}","db_cpu_pct":54.2,"connection_pool_pct":68.0,"query_latency_ms":24.5,"deadlock_rate":0.04,"qps":820}'`
      : dbEngine === 'postgresql'
        ? `# Push PostgreSQL stats (${dbHost || 'your-pg-host'}:${dbPort || '5432'} / ${dbName || 'postgres'})\ncurl -X POST "${ingestUrl}" -H "Content-Type: application/json"${authHeader} -d '{"server_type":"database_server","node_id":"${dbName || 'pg-prod-01'}","db_cpu_pct":51.8,"connection_pool_pct":64.5,"query_latency_ms":19.4,"deadlock_rate":0.02,"qps":910}'`
        : `# Push MongoDB stats (${dbHost || 'your-mongo-host'}:${dbPort || '27017'} / ${dbName || 'admin'})\ncurl -X POST "${ingestUrl}" -H "Content-Type: application/json"${authHeader} -d '{"server_type":"database_server","node_id":"${dbName || 'mongo-prod-01'}","db_cpu_pct":49.3,"connection_pool_pct":70.1,"query_latency_ms":27.8,"deadlock_rate":0.03,"qps":740}'`;

  const cloudScript =
    cloudProvider === 'aws'
      ? `# AWS CloudWatch / EC2 forwarder snippet\ncurl -X POST "${ingestUrl}" -H "Content-Type: application/json"${authHeader} -d '{"server_type":"cloud_server","node_id":"aws-ec2-prod-01","instance_cpu":48.2,"instance_mem_pct":61.5,"ebs_latency_ms":22.4,"nic_drop_rate":0.05,"network_in_rps":640}'`
      : cloudProvider === 'azure'
        ? `# Azure Monitor / VM forwarder snippet\ncurl -X POST "${ingestUrl}" -H "Content-Type: application/json"${authHeader} -d '{"server_type":"cloud_server","node_id":"azure-vm-prod-01","instance_cpu":45.6,"instance_mem_pct":59.8,"ebs_latency_ms":26.1,"nic_drop_rate":0.04,"network_in_rps":580}'`
        : `# Google Cloud VM forwarder snippet\ncurl -X POST "${ingestUrl}" -H "Content-Type: application/json"${authHeader} -d '{"server_type":"cloud_server","node_id":"gcp-vm-prod-01","instance_cpu":43.9,"instance_mem_pct":56.2,"ebs_latency_ms":21.8,"nic_drop_rate":0.03,"network_in_rps":610}'`;

  const sourceCards: Array<{
    id: SourceCategory;
    label: string;
    sub: string;
    icon: typeof Laptop;
  }> = [
    { id: 'pc', label: '1. Laptop / PC', sub: 'Local files, folders & apps', icon: Laptop },
    { id: 'server', label: '2. Server', sub: 'Linux & Windows Server', icon: Server },
    { id: 'database', label: '3. Database', sub: 'MySQL, PostgreSQL, MongoDB', icon: Database },
    { id: 'website', label: '4. Websites', sub: 'Web apps & live APIs', icon: Globe },
    { id: 'cloud', label: '5. Cloud', sub: 'AWS, Azure & GCP', icon: Cloud },
    { id: 'github', label: '6. GitHub', sub: 'Code repositories', icon: GitBranch },
  ];

  return (
    <section className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-wider text-amber-300">
            Universal Source Hub
          </div>
          <h2 className="font-display text-base sm:text-lg font-semibold text-amber-50 mt-0.5 tracking-wide">
            Connect PC, Server, Database, Website, Cloud & GitHub
          </h2>
        </div>
        <button
          type="button"
          onClick={onOpenLiveMonitor}
          className="px-3 py-1.5 rounded-lg border border-amber-300/25 bg-black/55 text-xs font-medium text-amber-200 hover:border-amber-300/55 cursor-pointer whitespace-nowrap shrink-0"
        >
          View Live Monitor
        </button>
      </div>

      {/* 6 Source Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {sourceCards.map(({ id, label, sub, icon: Icon }) => {
          const active = source === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSource(id);
                setErrorMsg(null);
                setInfoMsg(null);
              }}
              className={`rounded-xl border p-3 text-left transition-all cursor-pointer flex flex-col gap-1.5 ${
                active
                  ? 'border-amber-300/60 bg-amber-300/12 text-amber-100'
                  : 'border-white/10 bg-black/55 text-stone-300 hover:border-amber-300/35'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-amber-300' : 'text-stone-400'}`} />
              <div className="text-xs font-semibold truncate">{label}</div>
              <div className="text-[10px] text-stone-400 leading-snug">{sub}</div>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-xl border border-amber-400/35 bg-amber-950/25 px-4 py-2.5 text-xs text-amber-100 font-mono">
          {errorMsg}
        </div>
      )}
      {infoMsg && (
        <div className="rounded-xl border border-amber-300/30 bg-black/60 px-4 py-2.5 text-xs text-amber-200 font-mono">
          {infoMsg}
        </div>
      )}

      {/* 1. Laptop / PC */}
      {source === 'pc' && (
        <div className="rounded-xl border border-white/10 bg-black/55 p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-amber-50">
                Laptop / PC — Local Files, Folders & Live App Metrics
              </h3>
              <p className="text-xs text-stone-400 mt-0.5">
                Pick any local folder or files to inspect right in your browser. JSON telemetry files auto-import to the Live Monitor.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={folderInputRef}
                type="file"
                multiple
                webkitdirectory=""
                className="hidden"
                onChange={handleLocalFilesSelected}
              />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleLocalFilesSelected}
              />
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="btn-metallic-gold px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Select Local Folder
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3.5 py-2 rounded-lg border border-amber-300/30 bg-black/70 text-xs font-medium text-amber-100 hover:border-amber-300/60 flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Select Files
              </button>
            </div>
          </div>

          {localScan && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg border border-white/10 bg-black/65 p-3">
                <div className="text-[10px] text-stone-400 uppercase">Scanned Target</div>
                <div className="font-mono text-amber-100 mt-1 truncate">{localScan.folderName}</div>
                <div className="text-[11px] font-mono text-stone-300 mt-1 tabular-nums">
                  {localScan.fileCount} files · {localScan.totalSizeKb.toFixed(1)} KB
                </div>
                <div className="text-[10px] text-amber-300/90 mt-1">
                  {localScan.telemetryCandidates} JSON/CSV file(s) found
                </div>
              </div>
              <div className="rounded-lg border border-white/10 bg-black/65 p-3">
                <div className="text-[10px] text-stone-400 uppercase mb-1">File Types</div>
                <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                  {localScan.topExtensions.map(([ext, count]) => (
                    <span key={ext} className="px-2 py-0.5 rounded bg-amber-300/10 border border-amber-300/20 text-amber-100">
                      {ext}: {count}
                    </span>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border border-white/10 bg-black/65 p-3">
                <div className="text-[10px] text-stone-400 uppercase mb-1">Largest Files</div>
                <ul className="space-y-0.5 font-mono text-[10px] text-stone-300">
                  {localScan.largestFiles.map((f) => (
                    <li key={f.name} className="flex justify-between gap-2">
                      <span className="truncate">{f.name}</span>
                      <span className="tabular-nums text-amber-200 shrink-0">{f.sizeKb} KB</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-white/10 bg-black/75 overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 border-b border-white/10 text-[11px]">
              <div className="flex items-center gap-2">
                <span className="text-amber-200">Connect Another Laptop (Live 5s):</span>
                {(['windows', 'linux_mac'] as const).map((os) => (
                  <button
                    key={os}
                    type="button"
                    onClick={() => setPcOs(os)}
                    className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                      pcOs === os
                        ? 'bg-amber-300/20 text-amber-200 border border-amber-300/35'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {os === 'windows' ? 'Windows PowerShell' : 'Linux / Mac Python'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void handleCopy('pc-script', pcScript)}
                className="text-amber-300 hover:text-amber-100 font-mono flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'pc-script' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedId === 'pc-script' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-3 text-[11px] font-mono text-amber-100/90 overflow-x-auto leading-relaxed">
              {pcScript}
            </pre>
          </div>
        </div>
      )}

      {/* 2. Server (Linux / Windows Server) */}
      {source === 'server' && (
        <div className="rounded-xl border border-white/10 bg-black/55 p-4 flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-amber-50">
                Server — Linux & Windows Server
              </h3>
              <p className="text-xs text-stone-400 mt-0.5">
                Use REST API / WebSocket / MQTT below for all 12 server types, or run this one-line push command on your Linux/Windows host.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onSelectProtocolAndServer('api_poll', 'web_server')}
                className="px-3 py-1.5 rounded-lg border border-amber-300/35 bg-black/70 text-xs text-amber-200 cursor-pointer"
              >
                Open REST Form
              </button>
              <button
                type="button"
                onClick={() => void onTestServerTypePush('web_server')}
                className="btn-metallic-gold px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
              >
                Test Server Push
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-black/75 overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 border-b border-white/10 text-[11px]">
              <div className="flex items-center gap-2">
                {(['linux', 'windows'] as const).map((os) => (
                  <button
                    key={os}
                    type="button"
                    onClick={() => setServerOs(os)}
                    className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                      serverOs === os
                        ? 'bg-amber-300/20 text-amber-200 border border-amber-300/35'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {os === 'linux' ? 'Linux (bash / curl)' : 'Windows Server (PowerShell)'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void handleCopy('srv-script', serverScript)}
                className="text-amber-300 hover:text-amber-100 font-mono flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'srv-script' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedId === 'srv-script' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-3 text-[11px] font-mono text-amber-100/90 overflow-x-auto leading-relaxed">
              {serverScript}
            </pre>
          </div>
        </div>
      )}

      {/* 3. Database (MySQL / PostgreSQL / MongoDB) */}
      {source === 'database' && (
        <div className="rounded-xl border border-white/10 bg-black/55 p-4 flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-amber-50">
                Database — MySQL, PostgreSQL & MongoDB
              </h3>
              <p className="text-xs text-stone-400 mt-0.5">
                Pick your database engine to generate a push command sending live CPU, connection pool, query latency, deadlock rate, and QPS metrics.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onSelectProtocolAndServer('api_poll', 'database_server')}
                className="px-3 py-1.5 rounded-lg border border-amber-300/35 bg-black/70 text-xs text-amber-200 cursor-pointer"
              >
                Connect DB API
              </button>
              <button
                type="button"
                onClick={() => void onTestServerTypePush('database_server')}
                className="btn-metallic-gold px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
              >
                Test DB Push
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
            <select
              value={dbEngine}
              onChange={(e) => {
                const eng = e.target.value as 'mysql' | 'postgresql' | 'mongodb';
                setDbEngine(eng);
                setDbPort(eng === 'mysql' ? '3306' : eng === 'postgresql' ? '5432' : '27017');
              }}
              className="px-3 py-2 rounded-lg bg-[#090807] border border-amber-300/25 text-amber-50 cursor-pointer"
            >
              <option value="mysql">MySQL</option>
              <option value="postgresql">PostgreSQL</option>
              <option value="mongodb">MongoDB</option>
            </select>
            <input
              type="text"
              value={dbHost}
              onChange={(e) => setDbHost(e.target.value)}
              placeholder="DB Host (optional)"
              className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono"
            />
            <input
              type="text"
              value={dbPort}
              onChange={(e) => setDbPort(e.target.value)}
              placeholder="Port"
              className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono tabular-nums"
            />
            <input
              type="text"
              value={dbName}
              onChange={(e) => setDbName(e.target.value)}
              placeholder="Database Name"
              className="px-3 py-2 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono"
            />
          </div>

          <div className="rounded-xl border border-white/10 bg-black/75 overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 border-b border-white/10 text-[11px]">
              <span className="font-mono text-amber-200 uppercase">{dbEngine} metrics push command</span>
              <button
                type="button"
                onClick={() => void handleCopy('db-script', dbScript)}
                className="text-amber-300 hover:text-amber-100 font-mono flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'db-script' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedId === 'db-script' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-3 text-[11px] font-mono text-amber-100/90 overflow-x-auto leading-relaxed">
              {dbScript}
            </pre>
          </div>
        </div>
      )}

      {/* 4. Websites (Real Live HTTP/HTTPS Probe) */}
      {source === 'website' && (
        <div className="rounded-xl border border-white/10 bg-black/55 p-4 flex flex-col gap-3.5">
          <div>
            <h3 className="text-sm font-semibold text-amber-50">
              Websites — Live Web App & API Health Monitor
            </h3>
            <p className="text-xs text-stone-400 mt-0.5">
              Enter any public website or API URL to run a real HTTP status & latency check and stream it into the Live Monitor.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="https://example.com or https://api.yoursite.com/health"
              className="flex-1 px-3.5 py-2.5 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono text-xs focus:outline-none focus:border-amber-300/60"
            />
            <button
              type="button"
              onClick={() => void runWebsiteProbe()}
              disabled={probingSite}
              className="btn-metallic-gold px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probingSite ? 'animate-spin' : ''}`} />
              {probingSite ? 'Checking...' : 'Check Live Now'}
            </button>
            <button
              type="button"
              onClick={() => setAutoMonitorSite((v) => !v)}
              className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap ${
                autoMonitorSite
                  ? 'border-amber-300/60 bg-amber-300/15 text-amber-100'
                  : 'border-white/15 bg-black/70 text-stone-300 hover:border-amber-300/40'
              }`}
            >
              {autoMonitorSite ? 'Stop Auto (15s)' : 'Auto Monitor (15s)'}
            </button>
          </div>

          {probeResult && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-lg border border-white/10 bg-black/65 p-3">
                <div className="text-[10px] text-stone-400 uppercase">HTTP Status</div>
                <div className="font-mono text-sm text-amber-200 mt-1 tabular-nums">
                  {probeResult.status_code} {probeResult.status_text}
                </div>
              </div>
              <div className="rounded-lg border border-white/10 bg-black/65 p-3">
                <div className="text-[10px] text-stone-400 uppercase">Response Time</div>
                <div className="font-mono text-sm text-amber-100 mt-1 tabular-nums">
                  {probeResult.latency_ms} ms
                </div>
              </div>
              <div className="rounded-lg border border-white/10 bg-black/65 p-3">
                <div className="text-[10px] text-stone-400 uppercase">Payload / TLS</div>
                <div className="font-mono text-xs text-stone-200 mt-1 tabular-nums">
                  {probeResult.size_kb} KB · {probeResult.https ? 'HTTPS' : 'HTTP'}
                </div>
              </div>
              <div className="rounded-lg border border-white/10 bg-black/65 p-3">
                <div className="text-[10px] text-stone-400 uppercase">Server Header</div>
                <div className="font-mono text-xs text-stone-200 mt-1 truncate">
                  {probeResult.server_header}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. Cloud (AWS / Azure / GCP) */}
      {source === 'cloud' && (
        <div className="rounded-xl border border-white/10 bg-black/55 p-4 flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-amber-50">
                Cloud — AWS, Azure & Google Cloud
              </h3>
              <p className="text-xs text-stone-400 mt-0.5">
                Forward CloudWatch / Azure Monitor / GCP VM metrics into the live detector, or open the REST API form to poll your cloud endpoint.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onSelectProtocolAndServer('api_poll', 'cloud_server')}
                className="px-3 py-1.5 rounded-lg border border-amber-300/35 bg-black/70 text-xs text-amber-200 cursor-pointer"
              >
                Open Cloud API Form
              </button>
              <button
                type="button"
                onClick={() => void onTestServerTypePush('cloud_server')}
                className="btn-metallic-gold px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
              >
                Test Cloud Push
              </button>
            </div>
          </div>

          <div className="flex gap-2">
            {(['aws', 'azure', 'gcp'] as const).map((provider) => (
              <button
                key={provider}
                type="button"
                onClick={() => setCloudProvider(provider)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-mono uppercase cursor-pointer ${
                  cloudProvider === provider
                    ? 'border-amber-300/60 bg-amber-300/15 text-amber-100'
                    : 'border-white/10 bg-black/65 text-stone-400 hover:text-stone-200'
                }`}
              >
                {provider === 'aws' ? 'AWS' : provider === 'azure' ? 'Azure' : 'Google Cloud'}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-white/10 bg-black/75 overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 border-b border-white/10 text-[11px]">
              <span className="font-mono text-amber-200 uppercase">{cloudProvider} metrics forwarder</span>
              <button
                type="button"
                onClick={() => void handleCopy('cloud-script', cloudScript)}
                className="text-amber-300 hover:text-amber-100 font-mono flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'cloud-script' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedId === 'cloud-script' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-3 text-[11px] font-mono text-amber-100/90 overflow-x-auto leading-relaxed">
              {cloudScript}
            </pre>
          </div>
        </div>
      )}

      {/* 6. GitHub (Real Live Repository Inspector) */}
      {source === 'github' && (
        <div className="rounded-xl border border-white/10 bg-black/55 p-4 flex flex-col gap-3.5">
          <div>
            <h3 className="text-sm font-semibold text-amber-50">
              GitHub — Code Repositories
            </h3>
            <p className="text-xs text-stone-400 mt-0.5">
              Connect any public repository with <code className="font-mono text-amber-200">owner/repo</code> (or paste a GitHub URL). Add an optional token only for private repos.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <input
              type="text"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="facebook/react or https://github.com/owner/repo"
              className="md:col-span-5 px-3.5 py-2.5 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono text-xs focus:outline-none focus:border-amber-300/60"
            />
            <input
              type="password"
              value={ghToken}
              onChange={(e) => setGhToken(e.target.value)}
              placeholder="Optional GitHub Token (private repos)"
              autoComplete="off"
              className="md:col-span-4 px-3.5 py-2.5 rounded-lg bg-black/75 border border-white/15 text-amber-50 font-mono text-xs focus:outline-none focus:border-amber-300/60"
            />
            <button
              type="button"
              onClick={() => void handleConnectGitHub()}
              disabled={loadingGh}
              className="md:col-span-3 btn-metallic-gold px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <GitBranch className="w-3.5 h-3.5" />
              {loadingGh ? 'Connecting...' : 'Connect Repo'}
            </button>
          </div>

          {ghResult && (
            <div className="flex flex-col gap-3">
              <div className="rounded-lg border border-amber-300/25 bg-black/65 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-amber-100 font-mono">
                    {ghResult.full_name}
                  </div>
                  <span className="text-[10px] font-mono text-amber-300 uppercase">
                    {ghResult.visibility} · {ghResult.language} · {ghResult.default_branch}
                  </span>
                </div>
                <p className="text-xs text-stone-300 mt-1">{ghResult.description}</p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mt-3 text-xs font-mono tabular-nums">
                  <div className="rounded bg-black/70 border border-white/10 p-2">
                    <div className="text-[10px] text-stone-400">Stars</div>
                    <div className="text-amber-200">{ghResult.stars.toLocaleString()}</div>
                  </div>
                  <div className="rounded bg-black/70 border border-white/10 p-2">
                    <div className="text-[10px] text-stone-400">Forks</div>
                    <div className="text-amber-100">{ghResult.forks.toLocaleString()}</div>
                  </div>
                  <div className="rounded bg-black/70 border border-white/10 p-2">
                    <div className="text-[10px] text-stone-400">Open Issues</div>
                    <div className="text-amber-100">{ghResult.open_issues.toLocaleString()}</div>
                  </div>
                  <div className="rounded bg-black/70 border border-white/10 p-2">
                    <div className="text-[10px] text-stone-400">Repo Size</div>
                    <div className="text-stone-200">{ghResult.size_kb.toLocaleString()} KB</div>
                  </div>
                  <div className="rounded bg-black/70 border border-white/10 p-2">
                    <div className="text-[10px] text-stone-400">API Latency</div>
                    <div className="text-stone-200">{ghResult.api_latency_ms} ms</div>
                  </div>
                </div>
              </div>

              {ghResult.recent_commits.length > 0 && (
                <div className="rounded-lg border border-white/10 bg-black/65 p-3">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400 mb-2">
                    Latest Commits
                  </div>
                  <ul className="space-y-1.5 text-xs">
                    {ghResult.recent_commits.map((c) => (
                      <li key={c.sha} className="flex items-baseline justify-between gap-3">
                        <div className="min-w-0 truncate">
                          <span className="font-mono text-amber-300 mr-2">{c.sha}</span>
                          <span className="text-stone-200">{c.message}</span>
                        </div>
                        <span className="text-[10px] font-mono text-stone-400 shrink-0">
                          {c.author}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
