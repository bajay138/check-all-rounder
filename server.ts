import 'dotenv/config';
import crypto from 'crypto';
import http from 'http';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  getServerTypeProfiles,
  normalizeIncomingTelemetryPayload,
  normalizeServerType,
  SessionConnectorManager,
  type ConnectorConnectInput,
} from './server/connectors.ts';
import {
  SCENARIO_CATALOG,
  TelemetryBackendService,
  validateTelemetryRecord,
} from './server/engine.ts';
import { inspectGitHubRepo, probeWebsiteHealth } from './server/sources.ts';
import type { ConnectorState, ConnectorType } from './src/types/telemetry.ts';

const PORT = 3000;
const FASTAPI_URL = process.env.FASTAPI_URL || '';
const SESSION_COOKIE_NAME = 'car_session';
const SESSION_HEADER_NAME = 'x-workspace-session';
const SESSION_ID_RE = /^[A-Za-z0-9_-]{24,64}$/;
const SESSION_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours idle TTL
const MAX_SESSIONS = 200;

interface SessionEntry {
  service: TelemetryBackendService;
  connector: SessionConnectorManager;
  sockets: Set<WebSocket>;
  workspaceId: string;
  lastSeen: number;
}

const sessions = new Map<string, SessionEntry>();

function deriveWorkspaceId(sessionId: string): string {
  const hash = crypto.createHash('sha256').update(sessionId).digest('hex').slice(0, 6).toUpperCase();
  return `WS-${hash}`;
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      const val = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

function isHttpsRequest(req: express.Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return req.secure;
}

function setSessionCookie(req: express.Request, res: express.Response, sessionId: string) {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
    'HttpOnly',
    'Path=/',
    'Max-Age=86400',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
  res.setHeader('X-Workspace-Session', sessionId);
}

function broadcastToSession(entry: SessionEntry, payload: unknown) {
  if (entry.sockets.size === 0) return;
  const message = JSON.stringify(payload);
  for (const ws of entry.sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(message);
      } catch {
        // Ignore broken client socket
      }
    }
  }
}

function broadcastLiveTelemetry(entry: SessionEntry) {
  broadcastToSession(entry, {
    type: 'telemetry:update',
    data: {
      ...entry.service.getLiveState(),
      workspace_id: entry.workspaceId,
    },
  });
}

function broadcastConnectorStatus(entry: SessionEntry, state: ConnectorState) {
  broadcastToSession(entry, {
    type: 'connector:status',
    connector: state,
  });
}

function disposeSessionEntry(entry: SessionEntry) {
  try {
    entry.connector.stop(true);
  } catch {
    // Ignore stop errors during cleanup
  }
  for (const ws of entry.sockets) {
    try {
      ws.close();
    } catch {
      // Ignore close errors
    }
  }
  entry.sockets.clear();
}

function cleanupExpiredSessions(now: number) {
  for (const [id, entry] of sessions.entries()) {
    if (now - entry.lastSeen > SESSION_TTL_MS && entry.sockets.size === 0) {
      disposeSessionEntry(entry);
      sessions.delete(id);
    }
  }
  while (sessions.size > MAX_SESSIONS) {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [id, entry] of sessions.entries()) {
      if (entry.lastSeen < oldestTime) {
        oldestTime = entry.lastSeen;
        oldestKey = id;
      }
    }
    if (!oldestKey) break;
    const oldEntry = sessions.get(oldestKey);
    if (oldEntry) disposeSessionEntry(oldEntry);
    sessions.delete(oldestKey);
  }
}

function buildSessionEntry(sessionId: string): SessionEntry {
  const service = new TelemetryBackendService();
  const sockets = new Set<WebSocket>();
  const workspaceId = deriveWorkspaceId(sessionId);

  let entryRef!: SessionEntry;
  const connector = new SessionConnectorManager(
    (records, sourceLabel) => {
      entryRef.lastSeen = Date.now();
      entryRef.service.ingestExternalStream(records, sourceLabel);
      broadcastLiveTelemetry(entryRef);
    },
    (connectorState) => {
      broadcastConnectorStatus(entryRef, connectorState);
    }
  );

  entryRef = {
    service,
    connector,
    sockets,
    workspaceId,
    lastSeen: Date.now(),
  };
  return entryRef;
}

function createFreshSession(): { sessionId: string; entry: SessionEntry } {
  const sessionId = crypto.randomBytes(24).toString('base64url');
  const entry = buildSessionEntry(sessionId);
  sessions.set(sessionId, entry);
  cleanupExpiredSessions(entry.lastSeen);
  return { sessionId, entry };
}

function getOrCreateSession(
  req: express.Request,
  res: express.Response
): { sessionId: string; entry: SessionEntry } {
  const now = Date.now();
  cleanupExpiredSessions(now);

  const headerRaw = req.headers[SESSION_HEADER_NAME];
  const headerToken = typeof headerRaw === 'string' ? headerRaw.trim() : '';
  const queryRaw = typeof req.query?.session === 'string' ? req.query.session.trim() : '';
  const queryToken = req.path === '/connectors/ingest' && SESSION_ID_RE.test(queryRaw) ? queryRaw : '';
  const cookieToken = parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME) ?? '';

  const candidate = SESSION_ID_RE.test(headerToken)
    ? headerToken
    : queryToken
      ? queryToken
      : SESSION_ID_RE.test(cookieToken)
        ? cookieToken
        : '';

  if (candidate) {
    const existing = sessions.get(candidate);
    if (existing) {
      existing.lastSeen = now;
      if (req.path !== '/connectors/ingest' || !queryToken) {
        setSessionCookie(req, res, candidate);
      }
      return { sessionId: candidate, entry: existing };
    }
    if ((headerToken && candidate === headerToken) || (queryToken && candidate === queryToken)) {
      const entry = buildSessionEntry(candidate);
      sessions.set(candidate, entry);
      if (!queryToken) {
        setSessionCookie(req, res, candidate);
      }
      return { sessionId: candidate, entry };
    }
  }

  const fresh = createFreshSession();
  setSessionCookie(req, res, fresh.sessionId);
  return fresh;
}

function verifyMutationOrigin(req: express.Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  // External webhook push endpoints authenticate via INGEST_API_KEY (when set) instead of cookie origin
  if (req.path === '/connectors/ingest') return true;
  if (req.headers['x-requested-with'] || req.headers[SESSION_HEADER_NAME]) return true;
  const hasCookie = Boolean(parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME));
  if (!hasCookie) return true;
  const origin = req.headers.origin;
  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!origin || !expectedHost) return false;
  try {
    return new URL(origin).host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

function verifyIngestTokenValue(provided: string): boolean {
  const configured = process.env.INGEST_API_KEY?.trim();
  if (!configured) return true; // Optional in preview until secret is set
  if (!provided) return false;
  const expectedBuf = Buffer.from(configured);
  const providedBuf = Buffer.from(provided);
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function extractIngestToken(headers: http.IncomingHttpHeaders, queryToken = ''): string {
  const authHeader = typeof headers.authorization === 'string' ? headers.authorization.trim() : '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const apiKeyHeader = typeof headers['x-api-key'] === 'string' ? headers['x-api-key'].trim() : '';
  return bearer || apiKeyHeader || queryToken.trim();
}

function verifyIngestApiKey(req: express.Request): boolean {
  return verifyIngestTokenValue(extractIngestToken(req.headers));
}

async function tryProxyToFastApi(
  req: express.Request,
  res: express.Response
): Promise<boolean> {
  if (!FASTAPI_URL) return false;
  try {
    const url = `${FASTAPI_URL.replace(/\/$/, '')}${req.originalUrl}`;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const sessionHeader = req.headers[SESSION_HEADER_NAME];
    if (typeof sessionHeader === 'string' && SESSION_ID_RE.test(sessionHeader.trim())) {
      headers['X-Workspace-Session'] = sessionHeader.trim();
    }
    const init: RequestInit = {
      method: req.method,
      headers,
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      init.body = JSON.stringify(req.body ?? {});
    }
    const upstream = await fetch(url, init);
    const bodyText = await upstream.text();
    res.status(upstream.status);
    res.setHeader(
      'content-type',
      upstream.headers.get('content-type') || 'application/json'
    );
    res.send(bodyText);
    return true;
  } catch {
    return false;
  }
}

interface SessionRequest extends express.Request {
  workspaceSessionId?: string;
  workspaceEntry?: SessionEntry;
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', true);
  app.use(express.json({ limit: '25mb' }));
  app.use(
    (
      err: { type?: string } | null,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err && err.type === 'entity.parse.failed') {
        return res.status(400).json({ detail: 'Invalid JSON request body.' });
      }
      return next(err);
    }
  );

  // Seed initial readable evidence in results/ once on boot without touching user sessions
  const bootService = new TelemetryBackendService();
  if (bootService.listResults().results.length === 0) {
    bootService.runAllScenarios(true);
  }

  // Real-time WebSocket server attached on port 3000 at /ws/telemetry
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/telemetry' });
  wss.on('connection', (ws, req) => {
    try {
      const reqUrl = new URL(req.url || '/ws/telemetry', 'http://localhost');
      const querySession = (reqUrl.searchParams.get('session') || '').trim();
      const cookieSession = parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME) ?? '';
      const candidate = SESSION_ID_RE.test(querySession)
        ? querySession
        : SESSION_ID_RE.test(cookieSession)
          ? cookieSession
          : '';

      if (!candidate) {
        ws.close(1008, 'Missing valid workspace session.');
        return;
      }

      let entry = sessions.get(candidate);
      if (!entry) {
        entry = buildSessionEntry(candidate);
        sessions.set(candidate, entry);
      }

      entry.lastSeen = Date.now();
      entry.sockets.add(ws);

      // Send full initial state immediately upon connecting
      ws.send(
        JSON.stringify({
          type: 'init',
          data: {
            ...entry.service.getLiveState(),
            workspace_id: entry.workspaceId,
          },
          connector: entry.connector.getState(),
        })
      );

      const wsQueryApiKey = (reqUrl.searchParams.get('api_key') || '').trim();
      const wsIngestToken = extractIngestToken(req.headers, wsQueryApiKey);

      // Support live external telemetry pushes right over WebSocket too
      ws.on('message', (rawData) => {
        try {
          const text = rawData.toString('utf8');
          const parsed = JSON.parse(text) as {
            type?: string;
            payload?: unknown;
            server_type?: string;
            api_key?: string;
          };
          if (parsed?.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong' }));
            return;
          }
          if (parsed?.type === 'ingest' && parsed.payload !== undefined) {
            const candidateToken =
              typeof parsed.api_key === 'string' && parsed.api_key.trim()
                ? parsed.api_key.trim()
                : wsIngestToken;
            if (!verifyIngestTokenValue(candidateToken)) {
              ws.send(JSON.stringify({ type: 'error', detail: 'Invalid or missing INGEST_API_KEY.' }));
              return;
            }
            const parsedServerType =
              typeof parsed.server_type === 'string'
                ? normalizeServerType(parsed.server_type)
                : undefined;
            const records = normalizeIncomingTelemetryPayload(
              parsed.payload,
              undefined,
              parsedServerType
            );
            entry!.connector.notifyExternalPush(records, parsedServerType);
            return;
          }
        } catch {
          // Ignore malformed WS frames from client
        }
      });

      ws.on('close', () => {
        entry!.sockets.delete(ws);
      });
      ws.on('error', () => {
        entry!.sockets.delete(ws);
      });
    } catch {
      ws.close(1011, 'WebSocket initialization error.');
    }
  });

  app.use('/api', async (req: SessionRequest, res, next) => {
    if (!verifyMutationOrigin(req)) {
      return res.status(403).json({ detail: 'Cross-origin session mutation blocked.' });
    }
    if (req.path === '/health' || req.path === '/session/reset') {
      return next();
    }
    if (req.path.startsWith('/connectors/') || req.path.startsWith('/sources/')) {
      const { sessionId, entry } = getOrCreateSession(req, res);
      req.workspaceSessionId = sessionId;
      req.workspaceEntry = entry;
      return next();
    }
    if (await tryProxyToFastApi(req, res)) return;
    const { sessionId, entry } = getOrCreateSession(req, res);
    req.workspaceSessionId = sessionId;
    req.workspaceEntry = entry;
    return next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      backend: FASTAPI_URL ? 'fastapi-proxy-with-fallback' : 'node-isolation-forest-engine',
      active_sessions: sessions.size,
      session_isolation: true,
      protocols: ['rest_api', 'websocket', 'mqtt'],
    });
  });

  app.post('/api/session/reset', (req, res) => {
    const oldHeader =
      typeof req.headers[SESSION_HEADER_NAME] === 'string'
        ? req.headers[SESSION_HEADER_NAME].trim()
        : '';
    const oldCookie = parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME) ?? '';
    for (const id of [oldHeader, oldCookie]) {
      const old = sessions.get(id);
      if (old) {
        disposeSessionEntry(old);
        sessions.delete(id);
      }
    }
    const fresh = createFreshSession();
    setSessionCookie(req, res, fresh.sessionId);
    res.json({
      ...fresh.entry.service.getLiveState(),
      workspace_id: fresh.entry.workspaceId,
    });
  });

  // --- Server Connectors: REST API (Pull + Push Webhook), WebSocket Client, MQTT Broker ---
  app.get('/api/connectors/profiles', (_req, res) => {
    res.json({ profiles: getServerTypeProfiles() });
  });

  app.get('/api/connectors/status', (req: SessionRequest, res) => {
    res.json({
      ...req.workspaceEntry!.connector.getState(),
      workspace_id: req.workspaceEntry!.workspaceId,
      session_id: req.workspaceSessionId,
    });
  });

  app.post('/api/connectors/connect', async (req: SessionRequest, res) => {
    try {
      const entry = req.workspaceEntry!;
      const body = (req.body || {}) as Partial<ConnectorConnectInput>;
      const allowedModes: ConnectorType[] = ['api_poll', 'ws_client', 'mqtt'];
      if (!body.mode || !allowedModes.includes(body.mode)) {
        return res.status(422).json({ detail: 'mode must be api_poll, ws_client, or mqtt.' });
      }
      if (typeof body.endpoint !== 'string' || !body.endpoint.trim()) {
        return res.status(422).json({ detail: 'Server URL / endpoint is required.' });
      }
      const state = await entry.connector.connect({
        mode: body.mode,
        server_type: normalizeServerType(body.server_type),
        endpoint: body.endpoint.trim(),
        topic: typeof body.topic === 'string' ? body.topic : '',
        interval_ms: body.interval_ms,
        auth_token: typeof body.auth_token === 'string' ? body.auth_token : '',
        username: typeof body.username === 'string' ? body.username : '',
        password: typeof body.password === 'string' ? body.password : '',
        default_node_id: typeof body.default_node_id === 'string' ? body.default_node_id : '',
      });
      return res.json({
        ...state,
        workspace_id: entry.workspaceId,
      });
    } catch (err) {
      return res.status(400).json({ detail: (err as Error).message || 'Connection failed.' });
    }
  });

  app.post('/api/connectors/disconnect', (req: SessionRequest, res) => {
    try {
      const entry = req.workspaceEntry!;
      const state = entry.connector.stop();
      return res.json({
        ...state,
        workspace_id: entry.workspaceId,
      });
    } catch (err) {
      return res.status(500).json({ detail: (err as Error).message || 'Disconnect failed.' });
    }
  });

  app.post('/api/connectors/ingest', (req: SessionRequest, res) => {
    if (!verifyIngestApiKey(req)) {
      return res.status(401).json({ detail: 'Invalid or missing INGEST_API_KEY.' });
    }
    try {
      const entry = req.workspaceEntry!;
      const rawType =
        typeof req.body?.server_type === 'string'
          ? req.body.server_type
          : typeof req.query?.server_type === 'string'
            ? req.query.server_type
            : undefined;
      const serverType = rawType ? normalizeServerType(rawType) : undefined;
      const records = normalizeIncomingTelemetryPayload(req.body, undefined, serverType);
      entry.connector.notifyExternalPush(records, serverType);
      return res.json({
        ok: true,
        ingested: records.length,
        server_type: entry.connector.getState().server_type,
        workspace_id: entry.workspaceId,
        connector: entry.connector.getState(),
      });
    } catch (err) {
      return res.status(422).json({ detail: (err as Error).message || 'Invalid telemetry payload.' });
    }
  });

  app.post('/api/sources/probe-website', async (req: SessionRequest, res) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!url) {
        return res.status(422).json({ detail: 'Website URL is required.' });
      }
      const probe = await probeWebsiteHealth(url);
      const entry = req.workspaceEntry!;
      entry.service.ingestExternalStream(
        [probe.telemetry_record],
        `Live Website (${probe.hostname})`
      );
      broadcastLiveTelemetry(entry);
      return res.json({
        ...probe,
        workspace_id: entry.workspaceId,
      });
    } catch (err) {
      return res.status(400).json({ detail: (err as Error).message || 'Website probe failed.' });
    }
  });

  app.post('/api/sources/github', async (req: SessionRequest, res) => {
    try {
      const repo = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';
      const token = typeof req.body?.token === 'string' ? req.body.token : '';
      if (!repo) {
        return res.status(422).json({ detail: 'GitHub repository (owner/repo) is required.' });
      }
      const result = await inspectGitHubRepo(repo, token);
      const entry = req.workspaceEntry!;
      entry.service.ingestExternalStream(
        [result.telemetry_record],
        `Live GitHub (${result.full_name})`
      );
      broadcastLiveTelemetry(entry);
      return res.json({
        ...result,
        workspace_id: entry.workspaceId,
      });
    } catch (err) {
      return res.status(400).json({ detail: (err as Error).message || 'GitHub connection failed.' });
    }
  });

  app.get('/api/telemetry/live', (req: SessionRequest, res) => {
    const entry = req.workspaceEntry!;
    res.json({
      ...entry.service.getLiveState(),
      workspace_id: entry.workspaceId,
      connector: entry.connector.getState(),
    });
  });

  app.post('/api/telemetry', (req: SessionRequest, res) => {
    try {
      const entry = req.workspaceEntry!;
      const record = validateTelemetryRecord(req.body);
      const out = entry.service.ingestSingle(record);
      broadcastLiveTelemetry(entry);
      res.json({
        ...out,
        workspace_id: entry.workspaceId,
      });
    } catch (err) {
      res.status(422).json({ detail: (err as Error).message });
    }
  });

  app.post('/api/telemetry/batch', (req: SessionRequest, res) => {
    try {
      const entry = req.workspaceEntry!;
      const rawRecords = req.body?.records;
      if (!Array.isArray(rawRecords) || rawRecords.length === 0) {
        return res.status(422).json({ detail: 'records must be a non-empty array.' });
      }
      const records = rawRecords.map(validateTelemetryRecord);
      const replaceBuffer = Boolean(req.body?.replace_buffer ?? false);
      const refitBaseline = Boolean(req.body?.refit_baseline ?? false);
      const out = entry.service.ingestBatch(records, replaceBuffer, refitBaseline);
      broadcastLiveTelemetry(entry);
      return res.json({
        ...out,
        workspace_id: entry.workspaceId,
      });
    } catch (err) {
      return res.status(422).json({ detail: (err as Error).message });
    }
  });

  app.post('/api/telemetry/tick', (req: SessionRequest, res) => {
    try {
      const entry = req.workspaceEntry!;
      const out = entry.service.advanceTick();
      broadcastLiveTelemetry(entry);
      res.json({
        ...out,
        workspace_id: entry.workspaceId,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message || 'Live stream tick failed.' });
    }
  });

  app.get('/api/config', (req: SessionRequest, res) => {
    res.json(req.workspaceEntry!.service.getConfig());
  });

  app.put('/api/config', (req: SessionRequest, res) => {
    try {
      const entry = req.workspaceEntry!;
      const current = entry.service.getConfig();
      const body = req.body || {};
      const merged = {
        ...current,
        ...body,
        isolation_forest: {
          ...current.isolation_forest,
          ...(body.isolation_forest || {}),
        },
        thresholds: {
          ...current.thresholds,
          ...(body.thresholds || {}),
        },
      };
      const out = entry.service.updateConfig(merged);
      broadcastLiveTelemetry(entry);
      res.json({
        ...out,
        workspace_id: entry.workspaceId,
      });
    } catch (err) {
      res.status(422).json({ detail: (err as Error).message });
    }
  });

  app.post('/api/pipeline/run', (req: SessionRequest, res) => {
    try {
      const entry = req.workspaceEntry!;
      const out = entry.service.runPipeline();
      broadcastLiveTelemetry(entry);
      res.json({
        ...out,
        workspace_id: entry.workspaceId,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message || 'Pipeline execution failed.' });
    }
  });

  app.get('/api/scenarios', (_req, res) => {
    res.json(SCENARIO_CATALOG);
  });

  app.post('/api/scenarios/run-all', (req: SessionRequest, res) => {
    try {
      res.json(req.workspaceEntry!.service.runAllScenarios(false));
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message || 'Scenario suite execution failed.' });
    }
  });

  app.post('/api/scenarios/:scenarioId/inject', (req: SessionRequest, res) => {
    try {
      const entry = req.workspaceEntry!;
      const { evidence, scored } = entry.service.executeScenario(req.params.scenarioId, true);
      const live = entry.service.getLiveState();
      broadcastLiveTelemetry(entry);
      res.json({
        evidence,
        scored,
        report: evidence.report,
        data_source: live.data_source,
        data_source_label: live.data_source_label,
        workspace_id: entry.workspaceId,
        history: entry.service.getHistory(),
      });
    } catch (err) {
      res.status(404).json({ detail: (err as Error).message });
    }
  });

  app.get('/api/results', (req: SessionRequest, res) => {
    try {
      res.json(req.workspaceEntry!.service.listResults());
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message || 'Failed to read benchmark results.' });
    }
  });

  app.get('/api/history', (req: SessionRequest, res) => {
    try {
      res.json({
        history: req.workspaceEntry!.service.getHistory(),
        workspace_id: req.workspaceEntry!.workspaceId,
        read_only: true,
      });
    } catch (err) {
      res.status(500).json({ detail: (err as Error).message || 'Failed to read history.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`StrataWatch server listening on http://0.0.0.0:${PORT} (REST + WebSocket + MQTT)`);
  });
}

startServer();
