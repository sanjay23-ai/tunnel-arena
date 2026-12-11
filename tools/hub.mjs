// Online helpers, shared by server.mjs (production) and tools/dev-server.mjs.
//
// /__hub   "Nearby" presence. Everyone who opens the game while online shows up to
//          the others on the same network (same public IP, or the same LAN for the
//          dev server). They can see each other, chat, and ask to join a game.
//          A host also gets a 4-digit room code that works from any network.
// /__pipe  Game-traffic relay for networks that block phone-to-phone traffic
//          (venue/office Wi-Fi "client isolation"). Two sides, h and f, per key:
//          what one side POSTs, the other receives on its event stream.
// Nothing is stored on disk; everything lives in memory and expires.
import { randomBytes } from 'node:crypto';

const SSE = { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' };
const NO = { 'Cache-Control': 'no-store' };
const sse = (res, obj) => { try { res.write('data: ' + (typeof obj === 'string' ? obj : JSON.stringify(obj)) + '\n\n'); } catch {} };
function openStream(req, res) {
  req.socket.setTimeout(0); req.socket.setNoDelay(true);
  res.writeHead(200, SSE);
  res.write('retry: 1500\n\n');
}
function readBody(req, max, cb) {
  let body = '', over = false;
  req.on('data', (d) => { body += d; if (body.length > max) { over = true; req.destroy(); } });
  req.on('end', () => { if (!over) cb(body); });
}
const bad = (res, code = 400) => res.writeHead(code, NO).end();

// Group key = the network you're on. Behind a proxy the real address is the last
// X-Forwarded-For entry (added by the proxy itself, so it can't be faked).
function netOf(req) {
  let ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const priv = (a) => /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(a);
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim().replace(/^::ffff:/, '')).filter(Boolean);
  if (priv(ip) && xff.length) ip = xff[xff.length - 1];
  if (priv(ip)) return 'lan';                                    // dev server: every phone on the LAN
  if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':'); // IPv6: same /64 = same network
  return ip;
}

// ------------------------------------------------------------------ hub
// The id a phone connects with is its private secret. Others only ever see `pid`,
// a random public id, so nobody can connect as someone else.
const clients = new Map();   // secret id → { id, pid, g, res, n, st, room, links:Set<pid>, last, gone }
const byPid = new Map();     // public id → client
const rooms = new Map();     // code → id
const MAX_CLIENTS = 5000;
const ID_RE = /^[\w-]{8,40}$/;
const STATES = new Set(['menu', 'host', 'join', 'play']);

function groupList(g) {
  const l = [];
  for (const c of clients.values()) if (c.g === g && c.res) l.push({ id: c.pid, n: c.n, p: c.p, st: c.st, room: c.st === 'host' ? c.room : undefined });
  return l;
}
function pushList(g) {
  const msg = JSON.stringify({ t: 'list', l: groupList(g) });
  for (const c of clients.values()) if (c.g === g && c.res) sse(c.res, msg);
}
function newRoom(id) {
  for (let i = 0; i < 50; i++) {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    if (!rooms.has(code)) { rooms.set(code, id); return code; }   // value: public id
  }
  return null;
}
function drop(c) {
  if (c.room && rooms.get(c.room) === c.pid) rooms.delete(c.room);
  clients.delete(c.id); byPid.delete(c.pid);
  pushList(c.g);
}

export function handleHub(req, res, url) {
  const id = url.searchParams.get('id') || '';
  if (!ID_RE.test(id)) return bad(res);
  const g = netOf(req);
  if (req.method === 'GET') {
    let c = clients.get(id);
    if (!c) {
      if (clients.size >= MAX_CLIENTS) return bad(res, 503);
      c = { id, pid: 'p' + randomBytes(9).toString('base64url'), g, res: null, n: '', st: 'menu', room: null, links: new Set(), last: 0, gone: 0 };
      clients.set(id, c); byPid.set(c.pid, c);
    }
    if (c.res) try { c.res.end(); } catch {}
    clearTimeout(c.gone);
    const moved = c.g !== g; const oldG = c.g; c.g = g;
    openStream(req, res); c.res = res;
    sse(res, { t: 'me', room: c.room, pid: c.pid });
    pushList(g); if (moved) pushList(oldG);
    const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch {} }, 20000);
    res.on('close', () => {
      clearInterval(hb);
      if (c.res !== res) return;
      c.res = null;
      pushList(c.g);
      c.gone = setTimeout(() => { if (!c.res) drop(c); }, 30000);   // page reloads / short drops keep the room
    });
    return;
  }
  if (req.method !== 'POST') return bad(res, 405);
  const c = clients.get(id);
  if (!c) return bad(res, 404);
  readBody(req, 6000, (body) => {
    let m; try { m = JSON.parse(body); } catch { return bad(res); }
    if (!m || typeof m !== 'object') return bad(res);
    if (m.set) {
      if (typeof m.set.n === 'string') c.n = m.set.n.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14);
      if (STATES.has(m.set.st)) c.st = m.set.st;
      const pp = m.set.p;
      if (pp && typeof pp === 'object') c.p = {          // avatar emoji, colour, status line
        e: typeof pp.e === 'string' ? [...pp.e].slice(0, 2).join('') : '',
        c: /^#[0-9a-f]{6}$/i.test(pp.c) ? pp.c : '',
        s: typeof pp.s === 'string' ? pp.s.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) : '',
      };
      if (c.st === 'host' && !c.room) c.room = newRoom(c.pid);     // kept for the whole visit
      pushList(c.g);
      res.writeHead(200, { ...NO, 'Content-Type': 'application/json' }).end(JSON.stringify({ room: c.room }));
      return;
    }
    const d = m.d;
    if (d === undefined || JSON.stringify(d).length > 4000) return bad(res);
    const now = Date.now();
    if (now - c.last < 150) return bad(res, 429);                  // flood guard
    c.last = now;
    const out = JSON.stringify({ t: 'msg', from: c.pid, n: c.n, all: m.all ? 1 : undefined, d });
    if (m.all) {                                                    // nearby chat: everyone on this network
      for (const o of clients.values()) if (o.g === c.g && o.res && o !== c) sse(o.res, out);
      return res.writeHead(204, NO).end();
    }
    let to = null;
    if (typeof m.room === 'string') {
      to = byPid.get(rooms.get(m.room) || '');
      if (to && to.st !== 'host') to = null;                        // only while they're in their lobby
    }
    else if (typeof m.to === 'string') {
      const o = byPid.get(m.to);
      if (o && (o.g === c.g || c.links.has(o.pid))) to = o;
    }
    if (!to || !to.res) return bad(res, 404);
    c.links.add(to.pid); to.links.add(c.pid);                        // a room join lets the two talk back
    sse(to.res, out);
    res.writeHead(204, NO).end();
  });
}

// ------------------------------------------------------------------ pipe
const pipes = new Map();      // key → { h:{res,q,qb}, f:{res,q,qb}, t }
// Queues only bridge short reconnects, so they stay small: 3000 × 2 × 32 KB ≈ 200 MB worst case.
const MAX_PIPES = 3000, MAX_QB = 32 * 1024;
const KEY_RE = /^[\w-]{16,64}$/;
setInterval(() => {
  const now = Date.now();
  for (const [k, p] of pipes) if (!p.h.res && !p.f.res && now - p.t > 120e3) pipes.delete(k);
}, 30e3).unref();

export function handlePipe(req, res, url) {
  const k = url.searchParams.get('k') || '', s = url.searchParams.get('s');
  if (!KEY_RE.test(k) || (s !== 'h' && s !== 'f')) return bad(res);
  const o = s === 'h' ? 'f' : 'h';
  let p = pipes.get(k);
  if (!p) {
    if (req.method !== 'GET') return bad(res, 404);              // only an open stream creates a pipe
    if (pipes.size >= MAX_PIPES) return bad(res, 503);
    p = { h: { res: null, q: [], qb: 0 }, f: { res: null, q: [], qb: 0 }, t: Date.now() };
    pipes.set(k, p);
  }
  p.t = Date.now();
  if (req.method === 'GET') {
    if (p[s].res) try { p[s].res.end(); } catch {}
    openStream(req, res); p[s].res = res;
    for (const b of p[s].q) sse(res, b);
    p[s].q = []; p[s].qb = 0;
    if (p[o].res) { sse(res, { _: 'up' }); sse(p[o].res, { _: 'up' }); }
    const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch {} }, 15000);
    res.on('close', () => {
      clearInterval(hb);
      if (p[s].res !== res) return;
      p[s].res = null; p.t = Date.now();
      if (p[o].res) sse(p[o].res, { _: 'down' });
    });
    return;
  }
  if (req.method !== 'POST') return bad(res, 405);
  readBody(req, 32000, (body) => {
    if (body[0] !== '[' || /[\r\n]/.test(body)) return bad(res);
    try { if (!Array.isArray(JSON.parse(body))) return bad(res); } catch { return bad(res); }
    if (p[o].res) sse(p[o].res, body);
    else {
      const q = p[o];
      q.q.push(body); q.qb += body.length;
      while (q.qb > MAX_QB) q.qb -= q.q.shift().length;            // drop the oldest
    }
    res.writeHead(204, NO).end();
  });
}
