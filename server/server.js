// Practice hub server (local / self-hosted mode). Zero dependencies.
// Serves the app (public/) and curriculum (curriculum/), and stores the
// practice log in data/ (git-ignored). All scheduling runs in the browser,
// so this is the same app that runs as a claude.ai artifact.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFileStore } from './store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const CURRICULUM = path.join(ROOT, 'curriculum');
const store = createFileStore(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PORT = Number(process.env.PORT) || 5150;
const HOST = process.env.HOST || '0.0.0.0';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
};

function send(res, status, body, type = TYPES['.json']) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function serveFile(res, base, rel) {
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base + path.sep)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'not found' });
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const p = decodeURIComponent(url.pathname);
  try {
    if (p === '/api/ping') return send(res, 200, { ok: true });
    if (p === '/api/events' && req.method === 'GET') return send(res, 200, { events: store.readEvents() });
    if (p === '/api/events' && req.method === 'POST') {
      const body = await readBody(req);
      const recs = Array.isArray(body.records) ? body.records : [body];
      if (!recs.every((r) => r && typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date))) return send(res, 400, { error: 'every record needs a YYYY-MM-DD date' });
      for (const r of recs) store.append(r);
      return send(res, 200, { ok: true, count: recs.length });
    }
    if (p === '/api/settings' && req.method === 'GET') return send(res, 200, store.readSettings());
    if (p === '/api/settings' && req.method === 'POST') {
      store.writeSettings(await readBody(req));
      return send(res, 200, { ok: true });
    }
    if (p.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
    if (p.startsWith('/curriculum/')) return serveFile(res, CURRICULUM, p.slice('/curriculum/'.length));
    return serveFile(res, PUBLIC, p === '/' ? 'index.html' : p.slice(1));
  } catch (err) {
    const status = err.status || (err instanceof SyntaxError ? 400 : 500);
    if (status === 500) console.error(err);
    send(res, status, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  const addrs = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
  console.log('Practice hub running.');
  console.log(`  This computer:   http://localhost:${PORT}`);
  for (const a of addrs) console.log(`  On your network: http://${a}:${PORT}`);
  console.log(`Data: ${store.location} (git-ignored)`);
});
