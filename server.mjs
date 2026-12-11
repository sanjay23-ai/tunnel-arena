// Production server for Tunnel Arena.
//   PORT=8000 node server.mjs
// Plain HTTP: put it behind an HTTPS proxy (exe.dev, Caddy, nginx…). Phones only
// allow the camera, and therefore QR scanning, on https.
// • Serves ONLY the game's own files (allow-list below).
// • /__pair: one-scan pairing while phones are online. Offline in the tunnel the
//   game falls back to the two-way QR scan by itself.
// • /__hub: "Nearby players" + room codes; /__pipe: relays game traffic when the
//   Wi-Fi blocks phones from talking to each other (see tools/hub.mjs).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handlePair } from './tools/pair.mjs';
import { handleHub, handlePipe } from './tools/hub.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 8000;
const PUBLIC = new Set(['/index.html', '/game.js', '/net.js', '/mesh.js', '/ui.js', '/tunnel-arena.apk', '/sw.js', '/manifest.webmanifest',
  '/vendor/qrcode.js', '/vendor/jsQR.js', '/icons/icon-192.png', '/icons/icon-512.png']);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.apk': 'application/vnd.android.package-archive' };
// The service worker does the offline caching; make sure browsers always see the latest.
const FRESH = new Set(['/index.html', '/sw.js', '/manifest.webmanifest']);
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()' };

const cache = new Map();
function file(rel) {
  if (!cache.has(rel)) cache.set(rel, fs.readFileSync(path.join(ROOT, rel)));
  return cache.get(rel);
}

http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400).end(); return; }
  if (url.pathname === '/__pair') { handlePair(req, res, url); return; }
  if (url.pathname === '/__hub') { handleHub(req, res, url); return; }
  if (url.pathname === '/__pipe') { handlePipe(req, res, url); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, SECURITY).end(); return; }
  if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok'); return; }
  const rel = url.pathname === '/' ? '/index.html' : url.pathname;
  if (!PUBLIC.has(rel)) { res.writeHead(404, { 'Content-Type': 'text/plain', ...SECURITY }).end('not found'); return; }
  let data;
  try { data = file(rel); } catch { res.writeHead(404, SECURITY).end('not found'); return; }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(rel)] || 'application/octet-stream',
    'Cache-Control': FRESH.has(rel) ? 'no-cache' : 'public, max-age=3600',
    ...SECURITY,
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}).listen(PORT, '0.0.0.0', () => console.log(`Tunnel Arena on http://0.0.0.0:${PORT}`));
