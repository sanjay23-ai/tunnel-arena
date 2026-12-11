// Dev server for testing on real phones over the LAN.
//   node tools/dev-server.mjs <cert.pem> <key.pem> [port] [logfile]
// • Serves the game over HTTPS (phones only allow the camera on https).
// • Injects /__devlog.js, which reports errors, camera, WebRTC and on-screen
//   status messages from every phone to POST /__log → printed + saved here.
// • Replaces sw.js with a worker that removes itself, so phones never run
//   stale cached code while you're testing.
// • /__pair mailbox: hands the friend's reply code to the host automatically, so
//   pairing needs one scan (useful when the host is a PC with no usable camera).
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handlePair } from './pair.mjs';
import { handleHub, handlePipe } from './hub.mjs';

const [, , certPath, keyPath, portArg, logArg] = process.argv;
if (!certPath || !keyPath) { console.error('usage: node tools/dev-server.mjs <cert.pem> <key.pem> [port] [logfile]'); process.exit(1); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +portArg || 3443;
const LOG = logArg || path.join(ROOT, 'tools', 'phone-log.jsonl');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.css': 'text/css', '.svg': 'image/svg+xml' };
const KILL_SW = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);
})()));`;
const devlog = fs.readFileSync(path.join(ROOT, 'tools', 'devlog.js'), 'utf8');

https.createServer({ cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) }, (req, res) => {
  const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
  const url = new URL(req.url, 'https://x');
  if (url.pathname === '/__pair') { handlePair(req, res, url, (m) => console.log(`[${ip}] ${m}`)); return; }
  if (url.pathname === '/__hub') { handleHub(req, res, url); return; }
  if (url.pathname === '/__pipe') { handlePipe(req, res, url); return; }
  if (req.method === 'POST' && url.pathname === '/__log') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try {
        for (const e of JSON.parse(body)) {
          const line = { ip, ...e };
          fs.appendFileSync(LOG, JSON.stringify(line) + '\n');
          console.log(`[${ip} ${e.dev || ''}] ${e.kind}: ${typeof e.msg === 'string' ? e.msg : JSON.stringify(e.msg)}`);
        }
      } catch {}
      res.writeHead(204).end();
    });
    return;
  }
  const noCache = { 'Cache-Control': 'no-store' };
  if (url.pathname === '/__devlog.js') { res.writeHead(200, { 'Content-Type': MIME['.js'], ...noCache }).end(devlog); return; }
  if (url.pathname === '/sw.js') { res.writeHead(200, { 'Content-Type': MIME['.js'], ...noCache }).end(KILL_SW); return; }
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(ROOT, '.' + rel);
  const top = path.relative(ROOT, file).split(path.sep)[0];
  if (!file.startsWith(ROOT + path.sep) || ['node_modules', 'tools', 'src', '.trigger'].includes(top) || path.basename(file).startsWith('.')) {
    res.writeHead(404).end('not found'); return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('not found'); return; }
    if (rel === '/index.html') data = Buffer.from(String(data).replace('<script src="vendor/qrcode.js">', '<script src="/__devlog.js"></script>\n<script src="vendor/qrcode.js">'));
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', ...noCache }).end(data);
  });
}).listen(PORT, '0.0.0.0', () => console.log(`dev server: https://<this-pc-ip>:${PORT}  (log → ${LOG})`));
