// One-scan pairing mailbox, shared by server.mjs (production) and tools/dev-server.mjs.
// The friend POSTs its reply code under a key taken from the invite; the host's
// long-poll GET picks it up (see relayWait in net.js). Codes are tiny and expire
// after 5 minutes; nothing is stored on disk.
const box = new Map();     // key → { code, t }
const waiters = new Map(); // key → Set<res>
const HDR = { 'X-Pair': '1', 'Cache-Control': 'no-store' };
const MAX_KEYS = 2000, MAX_WAITERS = 2000, TTL = 5 * 60e3, HOLD = 25e3;
let waiting = 0;

function sweep() {
  const now = Date.now();
  for (const [k, v] of box) if (now - v.t > TTL) box.delete(k);
}

export function handlePair(req, res, url, log = () => {}) {
  const k = (url.searchParams.get('k') || '').slice(0, 64);
  if (!k || k === 'probe') { res.writeHead(204, HDR).end(); return; }
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 8000) req.destroy(); });
    req.on('end', () => {
      if (!/^[\w\-:/?#=.%&]+$/.test(body)) { res.writeHead(400, HDR).end(); return; }   // pairing links only
      log(`pair: reply posted for ${k.slice(0, 8)}…`);
      const w = waiters.get(k);
      if (w && w.size) {
        for (const r of w) r.writeHead(200, { ...HDR, 'Content-Type': 'text/plain' }).end(body);
        waiters.delete(k);
      } else {
        sweep();
        if (box.size >= MAX_KEYS) box.delete(box.keys().next().value);
        box.set(k, { code: body, t: Date.now() });
      }
      res.writeHead(204, HDR).end();
    });
    return;
  }
  if (req.method !== 'GET') { res.writeHead(405, HDR).end(); return; }
  const v = box.get(k);
  if (v) { box.delete(k); res.writeHead(200, { ...HDR, 'Content-Type': 'text/plain' }).end(v.code); return; }
  if (!url.searchParams.has('wait') || waiting >= MAX_WAITERS) { res.writeHead(204, HDR).end(); return; }
  if (!waiters.has(k)) waiters.set(k, new Set());
  waiters.get(k).add(res); waiting++;
  let done = false;
  const finish = () => {
    if (done) return; done = true; waiting--;
    const w = waiters.get(k); if (w) { w.delete(res); if (!w.size) waiters.delete(k); }
  };
  const t = setTimeout(() => { finish(); res.writeHead(204, HDR).end(); }, HOLD);
  res.on('close', () => { clearTimeout(t); finish(); });
}
