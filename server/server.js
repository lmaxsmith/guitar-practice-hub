// Practice hub server. Zero dependencies: Node's http module, static files
// from public/, a small JSON API under /api.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFileStore } from './store.js';
import { loadCurriculum } from './curriculum.js';
import { buildToday, buildHistory } from './scheduler.js';
import { isDate, localToday } from './dates.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const DEFAULTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'defaults.json'), 'utf8'));
const store = createFileStore(process.env.DATA_DIR || path.join(ROOT, 'data'));
let curriculum = loadCurriculum(path.join(ROOT, 'curriculum'));

const MARKS = new Set(['nailed', 'ok', 'struggled']);
const SETTINGS_KEYS = ['startDate', 'schedule', 'spacedRepetition', 'catchUp', 'monthlyTrack'];

function config() {
  return deepMerge(DEFAULTS, store.readSettings());
}

function deepMerge(a, b) {
  if (Array.isArray(a) || Array.isArray(b) || typeof a !== 'object' || typeof b !== 'object' || !a || !b) {
    return b === undefined ? a : b;
  }
  const out = { ...a };
  for (const k of Object.keys(b)) out[k] = deepMerge(a[k], b[k]);
  return out;
}

function dateParam(v) {
  return isDate(v) ? v : localToday();
}

function ensureSession(date, kind) {
  const cfg = config();
  const events = store.readEvents();
  const today = buildToday(curriculum, cfg, events, date, kind);
  if (!today.session && today.kind !== 'not-started') {
    store.append({ t: new Date().toISOString(), type: 'session', date, kind: today.kind, slots: today.slots });
  }
}

const routes = {
  'GET /api/today': ({ query }) => {
    const cfg = config();
    if (!cfg.startDate) return { needsSetup: true, suggestedStart: dateParam(query.date) };
    const kind = ['daily', 'weekend', 'review'].includes(query.kind) ? query.kind : undefined;
    return buildToday(curriculum, cfg, store.readEvents(), dateParam(query.date), kind);
  },

  'POST /api/session/start': ({ body }) => {
    ensureSession(dateParam(body.date), body.kind);
    return { ok: true };
  },

  'POST /api/session/minutes': ({ body }) => {
    const minutes = Number(body.minutes);
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 600) throw httpError(400, 'minutes must be 0-600');
    const date = dateParam(body.date);
    ensureSession(date, body.kind);
    store.append({ t: new Date().toISOString(), type: 'session', date, minutes: Math.round(minutes) });
    return { ok: true };
  },

  'POST /api/mark': ({ body }) => {
    if (!curriculum.byId.has(body.item)) throw httpError(400, 'unknown item');
    if (!MARKS.has(body.mark)) throw httpError(400, 'mark must be nailed, ok or struggled');
    const date = dateParam(body.date);
    ensureSession(date, body.kind);
    const value = body.value === '' || body.value == null ? null : Number(body.value);
    if (value != null && !Number.isFinite(value)) throw httpError(400, 'value must be a number');
    const ev = { t: new Date().toISOString(), type: 'mark', date, item: body.item, mark: body.mark };
    if (value != null) ev.value = value;
    if (body.note) ev.note = String(body.note).slice(0, 500);
    store.append(ev);
    return { ok: true };
  },

  'POST /api/unmark': ({ body }) => {
    store.append({ t: new Date().toISOString(), type: 'unmark', date: dateParam(body.date), item: body.item });
    return { ok: true };
  },

  'GET /api/history': ({ query }) => buildHistory(curriculum, config(), store.readEvents(), dateParam(query.date)),

  'GET /api/curriculum': () => ({
    plan: curriculum.plan,
    items: curriculum.items,
    progressions: curriculum.progressions,
    slots: curriculum.slots,
  }),

  'GET /api/settings': () => ({ effective: config(), overrides: store.readSettings(), defaults: DEFAULTS }),

  'POST /api/settings': ({ body }) => {
    const current = store.readSettings();
    for (const k of Object.keys(body)) {
      if (!SETTINGS_KEYS.includes(k)) throw httpError(400, `unknown setting ${k}`);
    }
    if (body.startDate !== undefined && body.startDate !== null && !isDate(body.startDate)) {
      throw httpError(400, 'startDate must be YYYY-MM-DD');
    }
    store.writeSettings(deepMerge(current, body));
    return { ok: true, effective: config() };
  },

  'POST /api/reload': () => {
    curriculum = loadCurriculum(path.join(ROOT, 'curriculum'));
    return { ok: true, items: curriculum.items.length, slots: curriculum.slots.length };
  },
};

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'forbidden');
  fs.readFile(file, (err, data) => {
    if (err) {
      // SPA fallback
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, html) =>
        e2 ? send(res, 404, 'not found') : send(res, 200, html, TYPES['.html']));
    }
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const key = `${req.method} ${url.pathname}`;
  const handler = routes[key];
  if (!handler) {
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
    return send(res, 404, JSON.stringify({ error: 'not found' }), TYPES['.json']);
  }
  try {
    let body = {};
    if (req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? JSON.parse(raw) : {};
    }
    const query = Object.fromEntries(url.searchParams);
    const out = handler({ body, query });
    send(res, 200, JSON.stringify(out), TYPES['.json']);
  } catch (err) {
    const status = err.status || (err instanceof SyntaxError ? 400 : 500);
    if (status === 500) console.error(err);
    send(res, status, JSON.stringify({ error: err.message }), TYPES['.json']);
  }
});

const cfg = config();
const port = Number(process.env.PORT) || cfg.port;
server.listen(port, cfg.host, () => {
  const addrs = Object.values(os.networkInterfaces()).flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
  console.log(`Practice hub running.`);
  console.log(`  This computer:  http://localhost:${port}`);
  for (const a of addrs) console.log(`  On your network: http://${a}:${port}`);
  console.log(`  (On a Mac you can also use http://${os.hostname().replace(/\.local$/, '')}.local:${port})`);
  console.log(`Data: ${store.location}  (git-ignored)`);
});
