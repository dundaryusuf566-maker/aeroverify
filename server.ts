import 'dotenv/config';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AIRFRAME_PROFILES,
  buildSampleArdupilotBin,
  buildSamplePx4Ulog,
  buildTlogBuffer,
  deleteArchivedRelease,
  disconnectExternalSitlBridge,
  formatQgcWaypointsWpl110,
  getAeroVerifyHealth,
  getExternalSitlBridgeStatus,
  getMcpErrorMessage,
  getRecentMcpAuditLog,
  handleMcpJsonRpc,
  isJsonRpcNotification,
  MCP_SERVER_INFO,
  MCP_TOOLS,
  runClosedLoopVerification,
  runSingleSitlMission,
  SCENARIO_CATALOG,
  type JsonRpcRequest,
  type MissionWaypointInput,
  type TelemetryExportSample,
} from './mcp/control_plane.ts';
import { AEROVERIFY_ROOT } from './mcp/runtime.ts';
import { L, localizeDeep, normalizeLang, withLang } from './mcp/i18n.ts';

// ---------------------------------------------------------------------------
// Configuration (all optional – see .env.example)
// ---------------------------------------------------------------------------
const IS_PRODUCTION = process.env.NODE_ENV === 'production' || process.argv.includes('--production');
const PORT = Number(process.env.PORT || 3001);
/** Loopback by default: the control plane can drive UDP bridges and mutate the archive. */
// AEROVERIFY_HOST (not HOST: some shells export HOST=<machine name>, which would silently expose the API)
const HOST = (process.env.AEROVERIFY_HOST || '127.0.0.1').trim();
const API_TOKEN = process.env.AEROVERIFY_API_TOKEN?.trim() || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
const MAX_HEAVY_JOBS = Math.max(1, Number(process.env.AEROVERIFY_MAX_CONCURRENT_JOBS || 3));
const MAX_HEAVY_QUEUE = 24;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const IS_LOOPBACK_BIND = LOOPBACK_HOSTS.has(HOST);
const EXTRA_ALLOWED_HOSTS = (process.env.AEROVERIFY_ALLOWED_HOSTS || '')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
type Body = Record<string, unknown>;

function bodyOf(req: Request): Body {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Body) : {};
}

function auditTail() {
  return getRecentMcpAuditLog().slice(0, 12);
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** Express 4 does not catch rejected promises; route them to the error handler. */
function asyncRoute(handler: (req: Request, res: Response) => Promise<void> | void): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(handler(req, res)).catch(next);
  };
}

/**
 * Bounded FIFO semaphore for CPU-heavy SITL jobs (Monte Carlo, CI matrix, swarm, …),
 * so a burst of requests queues instead of forking hundreds of kernels at once.
 */
class JobLimiter {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly limit: number,
    private readonly maxQueue: number
  ) {}

  get stats() {
    return { active: this.active, queued: this.waiting.length, limit: this.limit };
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      if (this.waiting.length >= this.maxQueue) {
        throw Object.assign(new Error(L('Server busy: too many SITL jobs at once, please try again in a few seconds.', 'Sunucu meşgul: çok fazla eşzamanlı SITL işi var, lütfen birkaç saniye sonra tekrar deneyin.')), {
          status: 429,
        });
      }
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.active += 1;
    }
    try {
      return await job();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active -= 1;
    }
  }
}

const heavyJobs = new JobLimiter(MAX_HEAVY_JOBS, MAX_HEAVY_QUEUE);

async function callTool(toolName: string, args: Body): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const rpc = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: `http-${toolName}-${Date.now()}`,
    method: 'tools/call',
    params: { name: toolName, arguments: args },
  });
  const err = getMcpErrorMessage(rpc);
  if (err) return { ok: false, error: err };
  return { ok: true, data: (rpc.result as { structuredContent?: unknown }).structuredContent };
}

interface ToolRouteOptions {
  /** Maps the HTTP request to MCP tool arguments (defaults to the JSON body). */
  args?: (req: Request) => Body;
  /** Run through the bounded heavy-job queue. */
  heavy?: boolean;
}

function toolRoute(toolName: string, options: ToolRouteOptions = {}): RequestHandler {
  return asyncRoute(async (req, res) => {
    const args = options.args ? options.args(req) : bodyOf(req);
    const exec = () => callTool(toolName, args);
    const out = options.heavy ? await heavyJobs.run(exec) : await exec();
    if (!out.ok) {
      res.status(400).json({ ok: false, error: out.error, audit: auditTail() });
      return;
    }
    res.json({ ok: true, data: out.data, audit: auditTail() });
  });
}

function safeFileStem(value: unknown, fallback: string, maxLen: number): string {
  const cleaned = String(value ?? fallback).replace(/[^a-z0-9_-]/gi, '_').slice(0, maxLen);
  return cleaned || fallback;
}

function timingSafeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

// ---------------------------------------------------------------------------
// Security middleware
// ---------------------------------------------------------------------------
function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  next();
}

function allowedHostnames(): Set<string> {
  const names = new Set<string>(EXTRA_ALLOWED_HOSTS);
  if (IS_LOOPBACK_BIND) {
    for (const h of ['localhost', '127.0.0.1', '[::1]']) names.add(h);
  }
  return names;
}

/**
 * Guards the API against DNS-rebinding and cross-site requests from other
 * browser tabs (a web page can otherwise POST to http://localhost:3001).
 */
/**
 * Runs the rest of the request in the language the console asked for (X-AeroVerify-Lang header or ?lang=,
 * English by default) and swaps fixed English texts for Turkish in JSON responses when needed.
 */
function requestLanguage(req: Request, res: Response, next: NextFunction) {
  const lang = normalizeLang(req.get('x-aeroverify-lang') ?? req.query.lang);
  res.locals.lang = lang;
  const json = res.json.bind(res);
  res.json = (body: unknown) => json(localizeDeep(body, lang));
  withLang(lang, () => next());
}

/** Body parsing runs on stream events, so re-enter the request language after it. */
function reenterLanguage(_req: Request, res: Response, next: NextFunction) {
  withLang(normalizeLang(res.locals.lang), () => next());
}

function apiGuard(req: Request, res: Response, next: NextFunction) {
  const hostHeader = String(req.headers.host || '').toLowerCase();
  const hostname = hostHeader.startsWith('[') ? hostHeader.slice(0, hostHeader.indexOf(']') + 1) : hostHeader.split(':')[0];
  const allowed = allowedHostnames();
  if (allowed.size > 0 && !allowed.has(hostname)) {
    res.status(403).json({ ok: false, error: L(`Host header rejected (${hostname}). You can allow it with AEROVERIFY_ALLOWED_HOSTS.`, `Host başlığı reddedildi (${hostname}). AEROVERIFY_ALLOWED_HOSTS ile izin verebilirsiniz.`) });
    return;
  }

  const origin = req.headers.origin;
  if (origin && req.method !== 'GET' && req.method !== 'HEAD') {
    let originHost = '';
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      originHost = '';
    }
    if (originHost !== hostHeader) {
      res.status(403).json({ ok: false, error: L('Cross-origin request rejected.', 'Çapraz kaynaklı (cross-origin) istek reddedildi.') });
      return;
    }
  }

  if (API_TOKEN && req.path !== '/health') {
    const header = String(req.headers.authorization || '');
    const supplied = header.startsWith('Bearer ') ? header.slice(7).trim() : String(req.headers['x-aeroverify-token'] || '');
    if (!supplied || !timingSafeEqual(supplied, API_TOKEN)) {
      res.status(401).json({ ok: false, error: L('Unauthorized: a valid AEROVERIFY_API_TOKEN is required.', 'Yetkisiz: geçerli bir AEROVERIFY_API_TOKEN gerekli.') });
      return;
    }
  }
  next();
}

// ---------------------------------------------------------------------------
// Gemini (optional, server-side only)
// ---------------------------------------------------------------------------
async function generateWithGemini(prompt: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw Object.assign(new Error(L('GEMINI_API_KEY is not set.', 'GEMINI_API_KEY tanımlı değil.')), { status: 503 });
  // Lazy import keeps startup fast and lets the app run without the SDK being reachable.
  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({ apiKey, httpOptions: { headers: { 'User-Agent': 'aeroverify-standalone' } } });
  const response = await ai.models.generateContent({ model: GEMINI_MODEL, contents: prompt });
  return (response.text ?? '').trim();
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------
export function createApiRouter(): express.Router {
  const api = express.Router();
  api.use(requestLanguage);
  api.use(apiGuard);
  api.use(express.json({ limit: '8mb' }));
  api.use(reenterLanguage);

  api.get('/health', (_req, res) => {
    res.json({ ok: true, service: MCP_SERVER_INFO.name, version: MCP_SERVER_INFO.version, jobs: heavyJobs.stats, publicDemo: process.env.AEROVERIFY_PUBLIC_DEMO === '1' });
  });

  api.get('/status', (_req, res) => {
    res.json({ ...getAeroVerifyHealth(), tools: MCP_TOOLS, recentAudit: getRecentMcpAuditLog(), jobs: heavyJobs.stats });
  });

  api.get('/scenarios', (_req, res) => {
    res.json({ ok: true, scenarios: SCENARIO_CATALOG });
  });

  api.get('/airframes', (_req, res) => {
    res.json({ ok: true, airframes: AIRFRAME_PROFILES });
  });

  // Raw JSON-RPC 2.0 MCP endpoint (Streamable-HTTP style, single message per POST)
  api.post(
    '/mcp',
    asyncRoute(async (req, res) => {
      const body = req.body as unknown;
      if (!body || typeof body !== 'object' || Array.isArray(body) || typeof (body as JsonRpcRequest).method !== 'string') {
        res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
        return;
      }
      const rpcReq = body as JsonRpcRequest;
      const isHeavy = rpcReq.method === 'tools/call';
      const rpcResponse = isHeavy ? await heavyJobs.run(() => handleMcpJsonRpc(rpcReq)) : await handleMcpJsonRpc(rpcReq);
      if (isJsonRpcNotification(rpcReq)) {
        res.status(202).end();
        return;
      }
      res.json(rpcResponse);
    })
  );

  api.post(
    '/run',
    asyncRoute(async (req, res) => {
      try {
        const result = await heavyJobs.run(() => runSingleSitlMission(bodyOf(req)));
        res.json({ ok: true, data: result, audit: auditTail() });
      } catch (err) {
        const status = (err as { status?: number }).status ?? 500;
        res.status(status).json({ ok: false, error: errorMessage(err, 'SITL execution failed') });
      }
    })
  );

  api.post(
    '/verify',
    asyncRoute(async (req, res) => {
      try {
        const result = await heavyJobs.run(() => runClosedLoopVerification(bodyOf(req)));
        res.json({ ok: true, data: result, audit: auditTail() });
      } catch (err) {
        const status = (err as { status?: number }).status ?? 500;
        res.status(status).json({ ok: false, error: errorMessage(err, 'Closed-loop verification failed') });
      }
    })
  );

  // MCP tool-backed REST endpoints
  api.post('/montecarlo', toolRoute('run_monte_carlo_stress', { heavy: true }));
  api.post('/tlog/analyze', toolRoute('analyze_tlog_binary', { args: (req) => ({ base64: String(bodyOf(req).base64 ?? '') }) }));
  api.post('/mavlink/command', toolRoute('send_mavlink_command'));
  api.post('/udp/stream', toolRoute('stream_mavlink_udp'));
  api.post('/mission/verify', toolRoute('verify_mission_plan', { heavy: true }));
  api.post('/sitl-bridge/connect', toolRoute('bridge_external_sitl', { args: (req) => ({ ...bodyOf(req), operation: 'connect' }) }));
  api.post('/sitl-bridge/command', toolRoute('bridge_external_sitl', { args: (req) => ({ ...bodyOf(req), operation: 'send_command' }) }));
  api.post(
    '/logs/analyze',
    toolRoute('analyze_flight_log_binary', {
      args: (req) => {
        const b = bodyOf(req);
        return { base64: String(b.base64 ?? ''), filename: typeof b.filename === 'string' ? b.filename : undefined };
      },
    })
  );
  api.post('/ci-gate/run', toolRoute('run_ci_verification_gate', { heavy: true }));
  api.post('/pipeline/run', toolRoute('run_autonomous_pipeline', { heavy: true }));
  api.post('/swarm/verify', toolRoute('verify_swarm_coordination', { heavy: true }));
  api.post('/params/px4', toolRoute('export_px4_params'));
  api.post('/compare', toolRoute('compare_flight_versions', { heavy: true }));
  api.post('/frequency/analyze', toolRoute('analyze_frequency_and_notch'));
  // Real ArduCopter SITL firmware-in-the-loop flight test (≈ 1–2 minutes, loopback only)
  api.post('/ardupilot/flight-test', toolRoute('run_ardupilot_sitl_flight_test', { heavy: true }));
  // Internal kernel vs real ArduCopter fidelity benchmark (≈ 60–75 s per scenario)
  api.post('/ardupilot/fidelity', toolRoute('run_sitl_fidelity_benchmark', { heavy: true }));
  api.post('/terrain/verify', toolRoute('verify_terrain_obstacles'));
  api.post('/archive/record', toolRoute('record_release_snapshot'));
  api.post('/archive/diff', toolRoute('diff_archived_releases'));
  api.get(
    '/archive/list',
    toolRoute('query_regression_archive', {
      args: (req) => ({
        scenarioId: typeof req.query.scenarioId === 'string' ? req.query.scenarioId : undefined,
        airframeType: typeof req.query.airframeType === 'string' ? req.query.airframeType : undefined,
        verdict: typeof req.query.verdict === 'string' ? req.query.verdict : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      }),
    })
  );

  api.get('/sitl-bridge/status', (_req, res) => {
    res.json({ ok: true, data: getExternalSitlBridgeStatus(), audit: auditTail() });
  });

  api.post(
    '/sitl-bridge/disconnect',
    asyncRoute(async (_req, res) => {
      const out = await callTool('bridge_external_sitl', { operation: 'disconnect' });
      res.json({ ok: true, data: out.ok ? out.data : getExternalSitlBridgeStatus(), audit: auditTail() });
    })
  );

  api.delete('/archive/:id', (req, res) => {
    if (process.env.AEROVERIFY_PUBLIC_DEMO === '1') {
      res.status(403).json({ ok: false, error: L('Deleting archive records is switched off in the online demo.', 'Arşiv kaydı silmek çevrimiçi demoda kapalı.') });
      return;
    }
    try {
      const result = deleteArchivedRelease(String(req.params.id ?? ''));
      res.json({ ok: true, data: result, audit: auditTail() });
    } catch (err) {
      res.status(400).json({ ok: false, error: errorMessage(err, L('Could not delete the archive record.', 'Arşiv kaydı silinemedi.')) });
    }
  });

  // Binary / file downloads
  api.post('/tlog/export', (req, res) => {
    try {
      const body = bodyOf(req);
      const frames = Array.isArray(body.frames) ? (body.frames as Array<{ hex: string; timestampMs?: number }>) : [];
      if (frames.length === 0) {
        res.status(400).json({ ok: false, error: L('No MAVLink v2 frame to export.', 'Dışa aktarılacak MAVLink v2 çerçevesi bulunamadı.') });
        return;
      }
      const tlogBuf = buildTlogBuffer(frames.slice(0, 400));
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="aeroverify_${safeFileStem(body.scenarioId, 'mission', 48)}.tlog"`);
      res.send(tlogBuf);
    } catch (err) {
      res.status(400).json({ ok: false, error: errorMessage(err, L('Could not generate the .tlog.', '.tlog üretilemedi.')) });
    }
  });

  api.post('/mission/export-wpl', (req, res) => {
    try {
      const body = bodyOf(req);
      const waypoints = Array.isArray(body.waypoints) ? (body.waypoints as MissionWaypointInput[]).slice(0, 64) : [];
      if (waypoints.length === 0) {
        res.status(400).json({ ok: false, error: L('The waypoint list to export is empty.', 'Dışa aktarılacak waypoint listesi boş.') });
        return;
      }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="aeroverify_mission.waypoints"');
      res.send(formatQgcWaypointsWpl110(waypoints));
    } catch (err) {
      res.status(400).json({ ok: false, error: errorMessage(err, L('Could not generate the .waypoints file.', '.waypoints üretilemedi.')) });
    }
  });

  api.post('/logs/sample', (req, res) => {
    try {
      const body = bodyOf(req);
      const fmt = String(body.format ?? 'bin').toLowerCase() === 'ulg' ? 'ulg' : 'bin';
      const telemetry = Array.isArray(body.telemetry) ? (body.telemetry as TelemetryExportSample[]).slice(0, 5000) : [];
      const events = Array.isArray(body.events) ? (body.events as Array<{ message?: string; code?: string }>).slice(0, 500) : [];
      const binBuf = fmt === 'ulg' ? buildSamplePx4Ulog(telemetry, events) : buildSampleArdupilotBin(telemetry, events);
      const filename = `aeroverify_${safeFileStem(body.scenarioId, 'flight', 40)}.${fmt}`;
      if (body.asBase64) {
        res.json({ ok: true, filename, format: fmt, byteLength: binBuf.length, base64: binBuf.toString('base64') });
        return;
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(binBuf);
    } catch (err) {
      res.status(400).json({ ok: false, error: errorMessage(err, L('Could not generate the sample flight log.', 'Örnek uçuş kaydı üretilemedi.')) });
    }
  });

  // Optional Gemini syntheses (fully local deterministic fallbacks without a key)
  api.post(
    '/brief',
    asyncRoute(async (req, res) => {
      if (!process.env.GEMINI_API_KEY?.trim()) {
        res.status(503).json({
          error: L('GEMINI_API_KEY is not set; add a key to the .env file or use the local C++/Python summary.', 'GEMINI_API_KEY tanımlı değil; .env dosyasına anahtar ekleyebilir veya yerel C++/Python özetini kullanabilirsiniz.'),
        });
        return;
      }
      const report = bodyOf(req).report as Body | undefined;
      if (!report || typeof report !== 'object') {
        res.status(400).json({ error: L('A valid verification report is required.', 'Geçerli bir doğrulama raporu (report) gerekli.') });
        return;
      }
      const compactContext = JSON.stringify({
        scenario: report.scenario,
        converged: report.converged,
        iterationsRun: report.iterationsRun,
        initialVerdict: report.initialVerdict,
        finalVerdict: report.finalVerdict,
        initialMetrics: report.initialMetrics,
        finalMetrics: report.finalMetrics,
        improvementDelta: report.improvementDelta,
        mavlinkAuditSummary: report.mavlinkAuditSummary,
      }).slice(0, 20_000);
      try {
        const brief = await generateWithGemini(
          L(`You are a senior autonomous flight control (GNC / MAVLink / ArduCopter) verification engineer. Analyze the real C++20 400 Hz SITL and Python closed-loop verification report below and write a short, clear "Flight Readiness Brief" in English. Use 3 short sections: 1) Root cause and physical finding, 2) Numerical effect of the applied revision, 3) Checks to do before a field test. Use only the real numbers in the report.\n\nREPORT:\n${compactContext}`, `Sen kıdemli bir otonom uçuş kontrol (GNC / MAVLink / ArduCopter) doğrulama mühendisisin. Aşağıdaki gerçek C++20 400 Hz SITL ve Python kapalı-döngü doğrulama raporunu analiz ederek Türkçe kısa ve net bir "Uçuşa Elverişlilik Özeti (Flight Readiness Brief)" yaz. 3 kısa bölüm kullan: 1) Kök Neden ve Fiziksel Bulgu, 2) Uygulanan Revizyonun Sayısal Etkisi, 3) Saha Testi Öncesi Kontrol Önerisi. Yalnızca rapordaki gerçek sayıları kullan.\n\nRAPOR:\n${compactContext}`)
        );
        res.json({ brief, model: GEMINI_MODEL });
      } catch (err) {
        res.status(502).json({ error: errorMessage(err, L('Could not generate the flight brief.', 'Uçuş özeti üretilemedi.')) });
      }
    })
  );

  api.post(
    '/agent-turn',
    asyncRoute(async (req, res) => {
      const body = bodyOf(req);
      const userPrompt = String(body.prompt ?? '').slice(0, 1000);
      const toolName = String(body.toolName ?? 'run_closed_loop_verify').slice(0, 64);
      const toolSummary = String(body.toolSummary ?? '').slice(0, 6000);
      const memoryContext = String(body.memoryContext ?? '').slice(0, 1500);
      const fallbackAnswer = String(body.fallbackAnswer ?? '').slice(0, 3000);

      if (!process.env.GEMINI_API_KEY?.trim()) {
        res.json({ ok: true, mode: 'deterministic-local', reply: fallbackAnswer || L('MCP tool ran successfully.', 'MCP aracı başarıyla çalıştırıldı.') });
        return;
      }
      try {
        const reply = await generateWithGemini(
          [
            L('You are the AeroVerify autonomous MAVLink/SITL verification agent. Give a short engineering answer in English, based only on the numbers in the real MCP tool output below.', 'Sen AeroVerify otonom MAVLink/SITL doğrulama ajanısın. Yalnızca aşağıdaki gerçek MCP araç çıktısındaki sayılara dayanarak Türkçe kısa mühendislik yanıtı ver.'),
            L(`Operator command: ${userPrompt}`, `Operatör Komutu: ${userPrompt}`),
            L(`MCP tool: ${toolName}`, `MCP Aracı: ${toolName}`),
            L(`Tool output:\n${toolSummary}`, `Araç Çıktısı:\n${toolSummary}`),
            memoryContext ? L(`Flight memory:\n${memoryContext}`, `Uçuş Hafızası:\n${memoryContext}`) : '',
          ]
            .filter(Boolean)
            .join('\n')
        );
        res.json({ ok: true, mode: 'gemini-mcp-grounded', model: GEMINI_MODEL, reply: reply || fallbackAnswer });
      } catch {
        res.json({ ok: true, mode: 'deterministic-fallback', reply: fallbackAnswer });
      }
    })
  );

  // Unknown API routes must not fall through to the SPA's index.html
  api.use((req, res) => {
    res.status(404).json({ ok: false, error: L(`Unknown API endpoint: ${req.method} ${req.originalUrl}`, `Bilinmeyen API uç noktası: ${req.method} ${req.originalUrl}`) });
  });

  // Central error handler (body-parser errors, limiter 429s, unexpected exceptions)
  api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number; statusCode?: number }).status ?? (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) console.error('[aeroverify] API error:', err);
    res.status(status).json({ ok: false, error: errorMessage(err, L('Server error', 'Sunucu hatası')) });
  });

  return api;
}

/**
 * @param httpServer When given (dev mode), Vite's HMR WebSocket shares this server's port,
 *                   so the browser no longer tries a separate ws://localhost:24678 socket.
 */
export async function createApp(httpServer?: http.Server): Promise<express.Express> {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use('/api/aeroverify', createApiRouter());

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      root: AEROVERIFY_ROOT,
      server: { middlewareMode: true, hmr: httpServer ? { server: httpServer } : false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // AEROVERIFY_ROOT (not __dirname) so the bundled server of the portable package finds the UI too
    const distDir = path.resolve(AEROVERIFY_ROOT, 'dist');
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => {
      const idx = path.join(distDir, 'index.html');
      if (fs.existsSync(idx)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(idx);
      } else {
        res.status(404).send(L('Build not found. Run `npm run build` first.', 'Build bulunamadı. Önce `npm run build` çalıştırın.'));
      }
    });
  }
  return app;
}

async function startStandaloneServer() {
  const server = http.createServer();
  // Real-firmware flight tests can legitimately take a few minutes
  server.requestTimeout = 10 * 60 * 1000;
  const app = await createApp(server);
  server.on('request', app);
  server.listen(PORT, HOST, () => {
    const shownHost = HOST === '0.0.0.0' || HOST === '::' ? 'localhost' : HOST;
    console.log(`AeroVerify Standalone Mission Control running on http://${shownHost}:${PORT} (${IS_PRODUCTION ? 'production' : 'development'})`);
    const health = getAeroVerifyHealth() as { hints?: string[] };
    for (const hint of health.hints ?? []) console.warn(`  ⚠ ${hint}`);
    if (!IS_LOOPBACK_BIND && !API_TOKEN) {
      console.warn(
        L(`  ⚠ The server is open on ${HOST} without authentication. For network access set AEROVERIFY_API_TOKEN and AEROVERIFY_ALLOWED_HOSTS.`, `  ⚠ Sunucu ${HOST} adresine kimlik doğrulamasız açıldı. Ağ erişimi için AEROVERIFY_API_TOKEN ve AEROVERIFY_ALLOWED_HOSTS tanımlayın.`)
      );
    }
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(L(`Port ${PORT} is in use. Set another PORT in .env (e.g. PORT=3002).`, `Port ${PORT} kullanımda. .env içinde farklı bir PORT tanımlayın (ör. PORT=3002).`));
    } else {
      console.error(err);
    }
    process.exit(1);
  });

  const shutdown = (signal: string) => {
    console.log(L(`\n${signal} received, shutting AeroVerify down…`, `\n${signal} alındı, AeroVerify kapatılıyor…`));
    try {
      disconnectExternalSitlBridge();
    } catch {
      /* ignore */
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

function isEntryPoint(): boolean {
  if (!process.argv[1]) return false;
  const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(process.argv[1]) === norm(fileURLToPath(import.meta.url));
}

if (isEntryPoint()) {
  void startStandaloneServer();
}
