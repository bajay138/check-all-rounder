import { assertSafeExternalUrl } from './connectors.ts';
import type { TelemetryRecord } from '../src/types/telemetry.ts';
import { validateTelemetryRecord } from './engine.ts';

export interface WebsiteProbeResult {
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
  telemetry_record: TelemetryRecord;
}

export interface GitHubCommitSummary {
  sha: string;
  message: string;
  author: string;
  date: string;
}

export interface GitHubRepoResult {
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
  recent_commits: GitHubCommitSummary[];
  telemetry_record: TelemetryRecord;
}

const GH_PART_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function parseGitHubRepoInput(raw: string): { owner: string; repo: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Enter a GitHub repository like "owner/repo" or full GitHub URL.');
  }
  let candidate = trimmed;
  if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new Error('Invalid GitHub repository URL.');
    }
    if (parsed.hostname.toLowerCase() !== 'github.com' && parsed.hostname.toLowerCase() !== 'www.github.com') {
      throw new Error('Only github.com repository URLs are allowed.');
    }
    candidate = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  } else {
    candidate = candidate.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  }

  const parts = candidate.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error('Use the format "owner/repo" (example: vercel/next.js).');
  }
  const [owner, repo] = parts;
  if (!GH_PART_RE.test(owner) || !GH_PART_RE.test(repo) || owner === '..' || repo === '..') {
    throw new Error('Repository owner or name contains invalid characters.');
  }
  return { owner, repo };
}

export async function probeWebsiteHealth(rawUrl: string): Promise<WebsiteProbeResult> {
  const normalizedInput =
    rawUrl.trim().startsWith('http://') || rawUrl.trim().startsWith('https://')
      ? rawUrl.trim()
      : `https://${rawUrl.trim()}`;

  const parsed = await assertSafeExternalUrl(normalizedInput, ['http:', 'https:']);
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'error',
      headers: {
        'User-Agent': 'CheckAllRounder-HealthMonitor/1.0',
        Accept: 'text/html,application/json,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    const msg = (err as Error)?.message || 'Website probe failed.';
    throw new Error(`Could not reach ${parsed.hostname}: ${msg}`);
  }

  const latencyMs = Math.max(1, Date.now() - started);
  const contentLengthHeader = Number(res.headers.get('content-length') || '0');
  let byteSize = Number.isFinite(contentLengthHeader) && contentLengthHeader > 0 ? contentLengthHeader : 0;

  if (byteSize === 0 && res.body) {
    try {
      const reader = res.body.getReader();
      let read = 0;
      const cap = 256 * 1024;
      while (read < cap) {
        const chunk = await reader.read();
        if (chunk.done) break;
        read += chunk.value?.byteLength ?? 0;
      }
      byteSize = read;
      await reader.cancel().catch(() => {});
    } catch {
      // Ignore body read cancel errors
    }
  }

  const sizeKb = Math.round((byteSize / 1024) * 10) / 10;
  const isOk = res.status >= 200 && res.status < 400;
  const errorRate = res.status >= 500 ? 12.0 : res.status >= 400 ? 4.5 : 0.0;
  const derivedCpu = Math.min(98, Math.max(12, Math.round(18 + latencyMs / 25)));
  const derivedMem = Math.min(96, Math.max(20, Math.round(28 + sizeKb / 12)));
  const derivedRps = Math.max(10, Math.round(10000 / Math.max(25, latencyMs)));

  const telemetryRecord = validateTelemetryRecord({
    timestamp: new Date().toISOString(),
    node_id: parsed.hostname.slice(0, 64),
    cpu_usage: derivedCpu,
    memory_usage: derivedMem,
    latency_ms: latencyMs,
    temperature_c: Math.min(92, Math.round(36 + latencyMs / 40)),
    packet_loss: errorRate,
    throughput_rps: derivedRps,
  });

  return {
    url: parsed.origin + parsed.pathname,
    hostname: parsed.hostname,
    ok: isOk,
    status_code: res.status,
    status_text: res.statusText || (isOk ? 'OK' : 'HTTP Error'),
    latency_ms: latencyMs,
    size_kb: sizeKb,
    https: parsed.protocol === 'https:',
    content_type: (res.headers.get('content-type') || 'unknown').split(';')[0].trim(),
    server_header: (res.headers.get('server') || 'Hidden / Unknown').slice(0, 80),
    checked_at: telemetryRecord.timestamp,
    telemetry_record: telemetryRecord,
  };
}

export async function inspectGitHubRepo(
  repoInput: string,
  token?: string
): Promise<GitHubRepoResult> {
  const { owner, repo } = parseGitHubRepoInput(repoInput);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'CheckAllRounder-Telemetry/1.0',
  };
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }

  const started = Date.now();
  const repoRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    }
  );
  const apiLatencyMs = Math.max(1, Date.now() - started);

  if (repoRes.status === 404) {
    throw new Error(
      `Repository "${owner}/${repo}" not found (if it is private, add a GitHub Personal Access Token).`
    );
  }
  if (repoRes.status === 401) {
    throw new Error('GitHub token was rejected (401 Unauthorized). Check your token scopes.');
  }
  if (repoRes.status === 403) {
    throw new Error('GitHub API rate limit reached or access denied (403). Add an optional token to raise limits.');
  }
  if (!repoRes.ok) {
    throw new Error(`GitHub API returned HTTP ${repoRes.status}.`);
  }

  const data = (await repoRes.json()) as {
    full_name?: string;
    description?: string | null;
    html_url?: string;
    private?: boolean;
    stargazers_count?: number;
    forks_count?: number;
    open_issues_count?: number;
    watchers_count?: number;
    size?: number;
    language?: string | null;
    default_branch?: string;
    license?: { spdx_id?: string; name?: string } | null;
    updated_at?: string;
    pushed_at?: string;
  };

  let recentCommits: GitHubCommitSummary[] = [];
  try {
    const commitsRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?per_page=5`,
      {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      }
    );
    if (commitsRes.ok) {
      const rawCommits = (await commitsRes.json()) as Array<{
        sha?: string;
        commit?: {
          message?: string;
          author?: { name?: string; date?: string };
        };
      }>;
      if (Array.isArray(rawCommits)) {
        recentCommits = rawCommits.slice(0, 5).map((c) => ({
          sha: String(c.sha || '').slice(0, 7),
          message: String(c.commit?.message || '').split('\n')[0].slice(0, 120),
          author: String(c.commit?.author?.name || 'Unknown').slice(0, 60),
          date: String(c.commit?.author?.date || ''),
        }));
      }
    }
  } catch {
    // Non-fatal if commits fetch fails or repo is empty
  }

  const openIssues = Number(data.open_issues_count || 0);
  const sizeKb = Number(data.size || 0);
  const derivedIssuePressure = Math.min(95, Math.max(15, Math.round(18 + Math.log10(openIssues + 1) * 20)));
  const derivedRepoLoad = Math.min(95, Math.max(15, Math.round(20 + Math.log10(sizeKb + 1) * 14)));

  const telemetryRecord = validateTelemetryRecord({
    timestamp: new Date().toISOString(),
    node_id: String(data.full_name || `${owner}/${repo}`).slice(0, 64),
    cpu_usage: derivedIssuePressure,
    memory_usage: derivedRepoLoad,
    latency_ms: apiLatencyMs,
    temperature_c: Math.min(88, Math.round(35 + Math.log10(openIssues + 1) * 8)),
    packet_loss: 0,
    throughput_rps: Math.max(15, recentCommits.length * 40),
  });

  return {
    full_name: String(data.full_name || `${owner}/${repo}`),
    description: String(data.description || 'No description provided.'),
    html_url: String(data.html_url || `https://github.com/${owner}/${repo}`),
    visibility: data.private ? 'Private' : 'Public',
    stars: Number(data.stargazers_count || 0),
    forks: Number(data.forks_count || 0),
    open_issues: openIssues,
    watchers: Number(data.watchers_count || 0),
    size_kb: sizeKb,
    language: String(data.language || 'Unknown'),
    default_branch: String(data.default_branch || 'main'),
    license: String(data.license?.spdx_id || data.license?.name || 'None'),
    updated_at: String(data.updated_at || ''),
    pushed_at: String(data.pushed_at || ''),
    api_latency_ms: apiLatencyMs,
    recent_commits: recentCommits,
    telemetry_record: telemetryRecord,
  };
}
