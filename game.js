'use strict';
/* =========================================================================
   Tunnel Arena — top-down Team Deathmatch engine
   Host-authoritative for HP / kills / score / bots / respawns.
   Each human moves their own player locally and reports shots (hitscan).
   ========================================================================= */

// ---------------- config ----------------
const WORLD = { w: 1800, h: 1100 };
const PR = 16;                 // player radius
const SPEED = 225;             // px / s
// ---------------- weapons ----------------
// falloff: [distance where damage starts dropping, damage multiplier at max range]
const WEAPONS = {
  ar:     { name: 'AR-7',     short: 'AR',  dmg: 20, pellets: 1, rate: 105,  mag: 30, reload: 1700, range: 1000, spread: 0.040, moveSpread: 0.050, falloff: [500, 0.70], speed: 1.00, len: 30, zoom: 1.00, pref: 380, desc: 'All-rounder' },
  smg:    { name: 'Vector-S', short: 'SMG', dmg: 15, pellets: 1, rate: 68,   mag: 35, reload: 1400, range: 650,  spread: 0.060, moveSpread: 0.025, falloff: [280, 0.55], speed: 1.08, len: 22, zoom: 1.00, pref: 250, desc: 'Fast fire, run & gun' },
  sg:     { name: 'Pump-12',  short: 'SG',  dmg: 14, pellets: 8, rate: 820,  mag: 6,  reload: 2300, range: 420,  spread: 0.150, moveSpread: 0.020, falloff: [140, 0.30], speed: 1.00, len: 26, zoom: 1.00, pref: 140, desc: 'Close-range shredder' },
  sr:     { name: 'Longshot', short: 'SR',  dmg: 90, pellets: 1, rate: 1250, mag: 5,  reload: 2600, range: 1900, spread: 0.004, moveSpread: 0.120, falloff: null,        speed: 0.88, len: 40, zoom: 0.72, pref: 650, desc: 'Stand still, 2-tap kill' },
  pistol: { name: 'P-9',      short: 'P9',  dmg: 22, pellets: 1, rate: 210,  mag: 12, reload: 1100, range: 700,  spread: 0.035, moveSpread: 0.030, falloff: [350, 0.70], speed: 1.12, len: 16, zoom: 1.00, pref: 300, desc: 'Sidearm' },
};
const WKEYS = Object.keys(WEAPONS);
const PRIMARIES = ['ar', 'smg', 'sg', 'sr'];
const NADE = { count: 2, fuse: 1700, radius: 165, dmg: 115, friction: 2.6, maxThrow: 460 };
const dmgAt = (W, d) => {
  if (!W.falloff || d <= W.falloff[0]) return W.dmg;
  const t = clamp((d - W.falloff[0]) / (W.range - W.falloff[0]), 0, 1);
  return W.dmg * (1 - t * (1 - W.falloff[1]));
};
const RESPAWN_MS = 3000;
const MATCH_SECONDS = 300;
const SNAP_MS = 50;            // 20 Hz network
const JUMP = { ms: 520, cd: 1400, boost: 1.45, maxAir: 1100 };   // hop over crates
const TEAM = {
  blue: { c: '#3b82f6', light: '#93c5fd', dark: '#1e3a8a', helm: '#1e40af', name: 'BLUE' },
  red:  { c: '#ef4444', light: '#fca5a5', dark: '#7f1d1d', helm: '#991b1b', name: 'RED' },
};
const BOT_NAMES = ['Viper', 'Ghost', 'Rook', 'Hawk', 'Nova', 'Blaze', 'Echo', 'Frost', 'Jinx', 'Bolt', 'Raven', 'Onyx'];

// ---------------- map: "Container Yard" (mirrored, fair for both teams) ----------------
const MAP = (() => {
  const T = 30;
  const half = [
    [250, 140, 190, 64, 'cont'], [250, 896, 190, 64, 'cont'],
    [230, 425, 44, 95, 'crate'], [230, 580, 44, 95, 'crate'],
    [450, 500, 60, 100, 'crate'],
    [470, 290, 50, 50, 'crate'], [470, 760, 50, 50, 'crate'],
    [610, 250, 64, 210, 'cont'], [610, 640, 64, 210, 'cont'],
    [760, 120, 56, 56, 'crate'], [760, 924, 56, 56, 'crate'],
  ];
  const centre = [[845, 330, 110, 44, 'cont'], [845, 726, 110, 44, 'cont'], [870, 505, 60, 90, 'crate']];
  const out = [];
  half.forEach((r) => { out.push(r); out.push([WORLD.w - r[0] - r[2], r[1], r[2], r[3], r[4]]); });
  out.push(...centre);
  out.push([0, 0, WORLD.w, T, 'wall'], [0, WORLD.h - T, WORLD.w, T, 'wall'],
           [0, 0, T, WORLD.h, 'wall'], [WORLD.w - T, 0, T, WORLD.h, 'wall']);
  return out.map(([x, y, w, h, k], i) => ({ x, y, w, h, k, i }));
})();
const SPAWN = {
  blue: { x: 50, y: 280, w: 150, h: 540 },
  red:  { x: WORLD.w - 200, y: 280, w: 150, h: 540 },
};

// ---------------- geometry ----------------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
const turnTo = (a, target, maxStep) => { const d = angDiff(a, target); return a + clamp(d, -maxStep, maxStep); };

function rayRect(ox, oy, dx, dy, r) {
  let tmin = -Infinity, tmax = Infinity;
  if (dx !== 0) { const t1 = (r.x - ox) / dx, t2 = (r.x + r.w - ox) / dx; tmin = Math.max(tmin, Math.min(t1, t2)); tmax = Math.min(tmax, Math.max(t1, t2)); }
  else if (ox < r.x || ox > r.x + r.w) return Infinity;
  if (dy !== 0) { const t1 = (r.y - oy) / dy, t2 = (r.y + r.h - oy) / dy; tmin = Math.max(tmin, Math.min(t1, t2)); tmax = Math.min(tmax, Math.max(t1, t2)); }
  else if (oy < r.y || oy > r.y + r.h) return Infinity;
  if (tmax < 0 || tmin > tmax) return Infinity;
  return tmin < 0 ? 0 : tmin;
}
function rayWalls(ox, oy, dx, dy, maxT, rects = MAP) {
  let best = maxT;
  for (const r of rects) { const t = rayRect(ox, oy, dx, dy, r); if (t < best) best = t; }
  return best;
}
function rayCircle(ox, oy, dx, dy, cx, cy, r) {
  const fx = ox - cx, fy = oy - cy;
  const b = fx * dx + fy * dy, c = fx * fx + fy * fy - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : (c < 0 ? 0 : Infinity);
}
function los(ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
  if (L < 1) return true;
  return rayWalls(ax, ay, dx / L, dy / L, L) >= L - 0.5;
}
function resolve(p) {
  for (const r of MAP) {
    if (p.airborne && r.k === 'crate') continue;     // jumping clears low crates
    const nx = clamp(p.x, r.x, r.x + r.w), ny = clamp(p.y, r.y, r.y + r.h);
    const ddx = p.x - nx, ddy = p.y - ny, d2 = ddx * ddx + ddy * ddy;
    if (d2 >= PR * PR) continue;
    if (d2 > 1e-6) { const d = Math.sqrt(d2); p.x = nx + (ddx / d) * PR; p.y = ny + (ddy / d) * PR; }
    else {
      const l = p.x - r.x, rr = r.x + r.w - p.x, t = p.y - r.y, b = r.y + r.h - p.y, m = Math.min(l, rr, t, b);
      if (m === l) p.x = r.x - PR; else if (m === rr) p.x = r.x + r.w + PR; else if (m === t) p.y = r.y - PR; else p.y = r.y + r.h + PR;
    }
  }
}
function moveCircle(p, dx, dy) { p.x += dx; resolve(p); p.y += dy; resolve(p); }

// ---------------- navigation grid + A* (for bots) ----------------
const NAV = (() => {
  const cs = 20, gw = Math.ceil(WORLD.w / cs), gh = Math.ceil(WORLD.h / cs);
  const pad = PR + 3;
  const inflated = MAP.map((r) => ({ x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }));
  const block = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const x = gx * cs + cs / 2, y = gy * cs + cs / 2;
    for (const r of inflated) if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) { block[gy * gw + gx] = 1; break; }
  }
  return { cs, gw, gh, block, inflated };
})();

function walkable(ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
  if (L < 1) return true;
  return rayWalls(ax, ay, dx / L, dy / L, L, NAV.inflated) >= L;
}
function nearestFreeCell(gx, gy) {
  const { gw, gh, block } = NAV;
  for (let r = 0; r < 12; r++)
    for (let y = gy - r; y <= gy + r; y++) for (let x = gx - r; x <= gx + r; x++)
      if (x >= 0 && y >= 0 && x < gw && y < gh && !block[y * gw + x]) return [x, y];
  return [gx, gy];
}
function findPath(sx, sy, tx, ty) {
  const { cs, gw, gh, block } = NAV;
  const [s0, s1] = nearestFreeCell(clamp((sx / cs) | 0, 0, gw - 1), clamp((sy / cs) | 0, 0, gh - 1));
  const [t0, t1] = nearestFreeCell(clamp((tx / cs) | 0, 0, gw - 1), clamp((ty / cs) | 0, 0, gh - 1));
  const start = s1 * gw + s0, goal = t1 * gw + t0, N = gw * gh;
  const g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const heap = []; // [f, idx]
  const push = (f, i) => { heap.push([f, i]); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = c * 2 + 1, r = l + 1; let m = c; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
  const h = (i) => { const dx = Math.abs((i % gw) - t0), dy = Math.abs(((i / gw) | 0) - t1); return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy); };
  g[start] = 0; push(h(start), start);
  let iter = 0;
  while (heap.length && iter++ < 6000) {
    const [, cur] = pop();
    if (cur === goal) break;
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cx = cur % gw, cy = (cur / gw) | 0;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      if (!ox && !oy) continue;
      const nx = cx + ox, ny = cy + oy;
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
      const ni = ny * gw + nx;
      if (block[ni] || closed[ni]) continue;
      if (ox && oy && (block[cy * gw + nx] || block[ny * gw + cx])) continue; // no corner cutting
      const ng = g[cur] + (ox && oy ? Math.SQRT2 : 1);
      if (ng < g[ni]) { g[ni] = ng; from[ni] = cur; push(ng + h(ni), ni); }
    }
  }
  if (from[goal] === -1 && goal !== start) return null;
  const raw = [];
  for (let i = goal; i !== -1 && i !== start; i = from[i]) raw.push({ x: (i % gw) * cs + cs / 2, y: ((i / gw) | 0) * cs + cs / 2 });
  raw.reverse();
  // string-pull smoothing
  const out = []; let ax = sx, ay = sy, i = 0;
  while (i < raw.length) {
    let j = Math.min(raw.length - 1, i + 30);
    while (j > i && !walkable(ax, ay, raw[j].x, raw[j].y)) j--;
    out.push(raw[j]); ax = raw[j].x; ay = raw[j].y; i = j + 1;
  }
  return out;
}

// ---------------- sound (WebAudio, generated — no files needed) ----------------
const Sfx = {
  ctx: null, noise: null,
  init() {
    if (this.ctx) return;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const len = this.ctx.sampleRate * 0.25, buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
    } catch {}
  },
  shot(vol) {
    if (!this.ctx || vol <= 0.02) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(2400, t); f.frequency.exponentialRampToValueAtTime(300, t + 0.12);
    const g = c.createGain(); g.gain.setValueAtTime(0.35 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    src.connect(f).connect(g).connect(c.destination); src.start(t); src.stop(t + 0.15);
  },
  beep(freq, dur = 0.06, vol = 0.15) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.frequency.value = freq; o.type = 'square';
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur);
  },
};

// ---------------- state ----------------
const G = {
  role: 'none',            // 'solo' | 'host' | 'client'
  myId: null,
  myPrimary: localStorage.getItem('ta_primary') || 'ar',
  players: new Map(),
  score: { blue: 0, red: 0 },
  phase: 'idle',           // 'idle' | 'lobby' | 'playing' | 'ended'
  endAt: 0, timeLeft: MATCH_SECONDS,
  teamSize: 4, fillBots: true, killsToWin: 30,
  tracers: [], feed: [], nades: [], fx: [], parts: [], shake: 0, nadeSeq: 0,
  hitFlash: 0, hitMarker: 0, lastSnap: 0, lastSend: 0, nextPid: 0,
  winner: null, lastAlive: null, camZoom: 1,
  cb: { roster() {}, start() {}, end() {}, lobby() {}, alive() {}, hud() {} },   // UI callbacks
};
if (!PRIMARIES.includes(G.myPrimary)) G.myPrimary = 'ar';
const me = () => G.players.get(G.myId);
const isAuth = () => G.role === 'host' || G.role === 'solo';
const cur = (p) => (p.slot === 1 ? 'pistol' : p.primary);
const wOf = (p) => (G.role === 'client' && p.id !== G.myId ? (p.dispW || 'ar') : cur(p));

function newPlayer(id, name, team, bot = false) {
  return {
    id, name, team, bot, x: 0, y: 0, a: 0, rx: 0, ry: 0, ra: 0,
    hp: 100, alive: false, respawnAt: 0, k: 0, d: 0,
    primary: bot ? PRIMARIES[(Math.random() * PRIMARIES.length) | 0] : 'ar', nextPrimary: null,
    slot: 0, ammo: {}, reloadW: null, reloadUntil: 0, swapUntil: 0, nades: NADE.count, moving: false,
    lastShot: 0, lastShotHost: 0, lastHeard: 0, dispW: 'ar',
    airborne: false, air: false, jumpAt: 0, airUntil: 0, jdx: 0, jdy: 0, jh: 0,
    ai: bot ? { strafe: 1, strafeT: 0, react: 0, path: null, pi: 0, repath: 0, tgt: null, stuckT: 0, lx: 0, ly: 0, seen: null, nextNade: 0 } : null,
  };
}
function refill(p) {
  p.ammo = { [p.primary]: WEAPONS[p.primary].mag, pistol: WEAPONS.pistol.mag };
  p.slot = 0; p.reloadW = null; p.reloadUntil = 0; p.swapUntil = 0; p.nades = NADE.count;
}
const rosterList = () => [...G.players.values()].map((p) => [p.id, p.name, p.team, p.bot ? 1 : 0]);
function applyRoster(list) {
  const seen = new Set();
  for (const [id, name, team, bot] of list) {
    seen.add(id);
    let p = G.players.get(id);
    if (!p) { p = newPlayer(id, name, team, !!bot); G.players.set(id, p); }
    p.name = name; p.team = team; p.bot = !!bot;
  }
  for (const id of [...G.players.keys()]) if (!seen.has(id)) G.players.delete(id);
  G.cb.roster();
}

// ================= HOST / SOLO (authoritative) =================
function teamCounts(humansOnly) {
  const c = { blue: 0, red: 0 };
  for (const p of G.players.values()) if (!humansOnly || !p.bot) c[p.team]++;
  return c;
}
function hostSetup(role, myName) {
  Net.closeAll();
  G.role = role; G.myId = 'h'; G.players.clear(); G.nextPid = 0;
  const p = newPlayer('h', myName, 'blue');
  p.nextPrimary = G.myPrimary;
  G.players.set('h', p);
  G.phase = 'lobby';
  G.cb.roster();
}
function hostAddHuman(peer, name) {
  const id = 'p' + (++G.nextPid);
  const c = teamCounts(true);
  const p = newPlayer(id, String(name || 'Player').slice(0, 14), c.blue <= c.red ? 'blue' : 'red');
  G.players.set(id, p);
  peer.pid = id;
  Net.send(peer, { t: 'welcome', id });
  hostBroadcastRoster();
}
function hostRemove(id) {
  if (!G.players.delete(id)) return;
  hostBroadcastRoster();
  // a whole team left mid-match: nobody to fight, so end it
  if (G.phase === 'playing' && G.role === 'host') { const c = teamCounts(true); if (!c.blue || !c.red) hostEnd(); }
}
function hostToggleTeam(id) {
  const p = G.players.get(id);
  if (!p || p.bot) return;
  p.team = p.team === 'blue' ? 'red' : 'blue';
  hostBroadcastRoster();
}
function hostBroadcastRoster() {
  Net.broadcast({ t: 'roster', list: rosterList(), ts: G.teamSize, kw: G.killsToWin });
  G.cb.roster();
}
function hostStart() {
  for (const [id, p] of [...G.players]) if (p.bot) G.players.delete(id);
  if (G.fillBots && G.role === 'solo') {   // bots only in Practice; hosted matches are real players only
    const c = teamCounts(false), used = new Set([...G.players.values()].map((p) => p.name));
    const names = BOT_NAMES.filter((n) => !used.has(n));
    let n = 0;
    for (const team of ['blue', 'red'])
      while (c[team] < G.teamSize) {
        const id = 'b' + (++n);
        G.players.set(id, newPlayer(id, (names.shift() || 'Bot' + n) + ' [BOT]', team, true));
        c[team]++;
      }
  }
  G.score = { blue: 0, red: 0 };
  G.feed = []; G.tracers = []; G.nades = []; G.fx = []; G.winner = null; clearDecals();
  for (const p of G.players.values()) { p.k = 0; p.d = 0; p.alive = false; }
  G.phase = 'playing';
  G.endAt = performance.now() + MATCH_SECONDS * 1000;
  hostBroadcastRoster();
  Net.broadcast({ t: 'start', kw: G.killsToWin });
  for (const p of G.players.values()) hostSpawn(p);
  G.cb.start();
}
function pickSpawn(team) {
  const z = SPAWN[team];
  let best = null, bestScore = -1;
  for (let tries = 0; tries < 12; tries++) {
    const pt = { x: z.x + PR + Math.random() * (z.w - PR * 2), y: z.y + PR + Math.random() * (z.h - PR * 2) };
    resolve(pt);
    let nearestEnemy = 1e9;
    for (const q of G.players.values()) if (q.alive && q.team !== team) nearestEnemy = Math.min(nearestEnemy, Math.hypot(q.x - pt.x, q.y - pt.y));
    if (nearestEnemy > bestScore) { bestScore = nearestEnemy; best = pt; }
  }
  return best;
}
function hostSpawn(p) {
  if (p.nextPrimary && PRIMARIES.includes(p.nextPrimary)) p.primary = p.nextPrimary;
  const pt = pickSpawn(p.team);
  p.x = p.rx = pt.x; p.y = p.ry = pt.y;
  p.a = p.ra = p.team === 'blue' ? 0 : Math.PI;
  p.hp = 100; p.alive = true;
  refill(p);
  if (p.ai) { p.ai.path = null; p.ai.tgt = null; p.ai.seen = null; }
  Net.broadcast({ t: 'spawn', id: p.id, x: Math.round(p.x), y: Math.round(p.y), a: +p.a.toFixed(2), w: p.primary });
}
function hostDamage(v, attacker, dmg, w) {
  if (!v.alive || G.phase !== 'playing') return;
  v.hp -= dmg;
  if (v.id === G.myId) G.hitFlash = performance.now();
  if (v.hp > 0) return;
  v.hp = 0; v.alive = false; v.d++;
  if (attacker) { attacker.k++; G.score[attacker.team]++; }
  v.respawnAt = performance.now() + RESPAWN_MS;
  const msg = { t: 'kill', a: attacker ? attacker.id : v.id, v: v.id, w };
  Net.broadcast(msg);
  onKill(msg);
  if (attacker && G.score[attacker.team] >= G.killsToWin) hostEnd();
}
function hostApplyShot(shot, fromPeer) {
  const p = G.players.get(shot.id);
  if (!p || !p.alive || G.phase !== 'playing') return;
  const W = WEAPONS[shot.w];
  if (!W || (shot.w !== p.primary && shot.w !== 'pistol') || !Array.isArray(shot.r)) return;
  const now = performance.now();
  const rays = shot.r.slice(0, W.pellets);
  if (fromPeer) {
    if (now - p.lastShotHost < W.rate * 0.6) return;   // basic anti-spam
    p.lastShotHost = now;
    addTracer({ ...shot, r: rays });
  }
  Net.broadcast({ t: 'shot', id: p.id, w: shot.w, x: Math.round(shot.x), y: Math.round(shot.y),
    r: rays.map((r) => [Math.round(r[0]), Math.round(r[1])]) }, true, fromPeer);
  for (const [ex, ey, hid] of rays) {
    if (!hid) continue;
    const v = G.players.get(hid);
    if (!v || !v.alive || v.team === p.team) continue;
    if (Math.hypot(v.x - ex, v.y - ey) > 140) continue;          // reject impossible hits
    const dist = Math.hypot(v.x - p.x, v.y - p.y);
    if (dist > W.range + 80) continue;
    hostDamage(v, p, dmgAt(W, dist), shot.w);
  }
}
function hostThrow(p, x, y, vx, vy) {
  if (!p.alive || p.nades <= 0 || G.phase !== 'playing') return;
  const sp = Math.hypot(vx, vy), cap = NADE.maxThrow * NADE.friction;
  if (sp > cap) { vx *= cap / sp; vy *= cap / sp; }
  p.nades--;
  const n = { id: ++G.nadeSeq, owner: p.id, x, y, vx, vy, born: performance.now() };
  G.nades.push(n);
  Net.broadcast({ t: 'nade', id: n.id, owner: n.owner, x: Math.round(x), y: Math.round(y), vx: Math.round(vx), vy: Math.round(vy) });
}
function hostExplode(n) {
  const owner = G.players.get(n.owner);
  boomFx(n.x, n.y);
  Net.broadcast({ t: 'boom', id: n.id, x: Math.round(n.x), y: Math.round(n.y) });
  for (const q of G.players.values()) {
    if (!q.alive) continue;
    if (owner && q.team === owner.team && q !== owner) continue;   // no team damage
    const d = Math.hypot(q.x - n.x, q.y - n.y);
    if (d > NADE.radius || !los(n.x, n.y, q.x, q.y)) continue;
    let dmg = NADE.dmg * (1 - d / NADE.radius);
    if (q === owner) dmg *= 0.5;                                     // half self-damage
    hostDamage(q, q === owner ? null : owner, dmg, 'nade');
  }
}
function hostEnd() {
  if (G.phase !== 'playing') return;
  G.phase = 'ended';
  G.winner = G.score.blue === G.score.red ? 'draw' : (G.score.blue > G.score.red ? 'blue' : 'red');
  const stats = [...G.players.values()].map((p) => [p.id, p.k, p.d]);
  Net.broadcast({ t: 'end', sc: [G.score.blue, G.score.red], w: G.winner, stats });
  G.cb.end();
}
function hostBackToLobby() {
  G.phase = 'lobby';
  for (const [id, p] of [...G.players]) if (p.bot) G.players.delete(id);
  Net.broadcast({ t: 'lobby' });
  hostBroadcastRoster();
}
function hostTick(now, dt) {
  if (G.phase !== 'playing') return;
  for (const p of G.players.values()) {
    if (p.bot) { tickReload(p, now); botThink(p, now, dt); }
    if (!p.alive && now >= p.respawnAt) hostSpawn(p);
  }
  for (const n of [...G.nades]) if (now - n.born >= NADE.fuse) { G.nades.splice(G.nades.indexOf(n), 1); hostExplode(n); }
  if (G.phase !== 'playing') return;
  G.timeLeft = Math.max(0, (G.endAt - now) / 1000);
  if (G.timeLeft <= 0) { hostEnd(); return; }
  if (Net.count() && now - G.lastSnap >= SNAP_MS) {
    G.lastSnap = now;
    const ps = [];
    for (const p of G.players.values())
      ps.push([p.id, Math.round(p.x), Math.round(p.y), Math.round(p.a * 100), Math.ceil(p.hp), p.alive ? 1 : 0, p.k, p.d, WKEYS.indexOf(cur(p)), p.nades, p.air ? 1 : 0]);
    Net.broadcast({ t: 's', p: ps, sc: [G.score.blue, G.score.red], tl: Math.ceil(G.timeLeft) }, true);
  }
}
function hostOnMessage(peer, m) {
  if (m.t === 'hello') { if (G.phase === 'lobby' && !peer.pid) hostAddHuman(peer, m.name); return; }
  const p = G.players.get(peer.pid);
  if (!p) return;
  switch (m.t) {
    case 'loadout': if (PRIMARIES.includes(m.w)) p.nextPrimary = m.w; break;
    case 'me':
      if (!p.alive || G.phase !== 'playing') return;
      p.x = clamp(+m.x || 0, 0, WORLD.w); p.y = clamp(+m.y || 0, 0, WORLD.h); p.a = +m.a || 0;
      p.slot = m.s ? 1 : 0; p.moving = !!m.m; p.air = !!m.j;
      break;
    case 'shot': hostApplyShot({ id: p.id, w: m.w, x: +m.x, y: +m.y, r: m.r }, peer); break;
    case 'nade': hostThrow(p, +m.x, +m.y, +m.vx, +m.vy); break;
  }
}

// ---------------- bots ----------------
function botThink(b, now, dt) {
  if (!b.alive) return;
  const ai = b.ai, W = WEAPONS[cur(b)];
  let tgt = null, td = 1e9;
  const sight = Math.max(850, W.range * 0.9);
  for (const q of G.players.values()) {
    if (q.team === b.team || !q.alive) continue;
    const d = Math.hypot(q.x - b.x, q.y - b.y);
    if (d < sight && d < td && los(b.x, b.y, q.x, q.y)) { tgt = q; td = d; }
  }
  if (tgt !== ai.tgt) { ai.tgt = tgt; ai.react = now + 260 + Math.random() * 320 + (b.primary === 'sr' ? 250 : 0); }
  let mx = 0, my = 0;
  if (tgt) {
    ai.seen = { x: tgt.x, y: tgt.y, t: now };
    const desired = Math.atan2(tgt.y - b.y, tgt.x - b.x);
    b.a = turnTo(b.a, desired, 7 * dt);
    const fx = Math.cos(desired), fy = Math.sin(desired);
    const sniping = b.primary === 'sr' && td > 300;
    if (!sniping) {
      if (now > ai.strafeT) { ai.strafe = Math.random() < 0.5 ? -1 : 1; ai.strafeT = now + 450 + Math.random() * 900; }
      mx = -fy * ai.strafe * 0.8; my = fx * ai.strafe * 0.8;
      if (td > W.pref + 60) { mx += fx; my += fy; } else if (td < W.pref * 0.55) { mx -= fx; my -= fy; }
    }
    if (now > ai.react && td < W.range * 0.9 && Math.abs(angDiff(b.a, desired)) < 0.2)
      tryFire(b, now, b.primary === 'sr' ? 0.01 : 0.035);
    ai.path = null;
  } else {
    if (b.ammo[cur(b)] < WEAPONS[cur(b)].mag * 0.5) startReload(b, now);
    // grenade an enemy who just ducked behind cover
    if (ai.seen && now - ai.seen.t < 2500 && b.nades > 0 && now > ai.nextNade) {
      const d = Math.hypot(ai.seen.x - b.x, ai.seen.y - b.y);
      if (d > 120 && d < NADE.maxThrow && Math.random() < 0.02) {
        const ang = Math.atan2(ai.seen.y - b.y, ai.seen.x - b.x);
        b.a = ang;
        hostThrow(b, b.x + Math.cos(ang) * (PR + 6), b.y + Math.sin(ang) * (PR + 6), Math.cos(ang) * d * NADE.friction, Math.sin(ang) * d * NADE.friction);
        ai.nextNade = now + 7000;
      }
    }
    if (!ai.path || now > ai.repath || ai.pi >= ai.path.length) {
      let goal = null, gd = 1e9;
      for (const q of G.players.values()) {
        if (q.team === b.team || !q.alive) continue;
        const d = Math.hypot(q.x - b.x, q.y - b.y);
        if (d < gd) { gd = d; goal = q; }
      }
      if (!goal) goal = { x: WORLD.w / 2 + (Math.random() - 0.5) * 600, y: WORLD.h / 2 + (Math.random() - 0.5) * 500 };
      ai.path = findPath(b.x, b.y, goal.x, goal.y); ai.pi = 0;
      ai.repath = now + 900 + Math.random() * 700;
    }
    if (ai.path && ai.pi < ai.path.length) {
      const w = ai.path[ai.pi], dx = w.x - b.x, dy = w.y - b.y, d = Math.hypot(dx, dy);
      if (d < 16) ai.pi++;
      else { mx = dx / d; my = dy / d; b.a = turnTo(b.a, Math.atan2(dy, dx), 5 * dt); }
    }
  }
  const m = Math.hypot(mx, my);
  b.moving = m > 0.1;
  if (m > 0) {
    const s = (SPEED * W.speed * 0.82 * dt) / Math.max(1, m);
    moveCircle(b, mx * s, my * s);
  }
  if (now > ai.stuckT) {
    if (Math.hypot(b.x - ai.lx, b.y - ai.ly) < 6 && m > 0) { ai.repath = 0; ai.strafe *= -1; }
    ai.lx = b.x; ai.ly = b.y; ai.stuckT = now + 700;
  }
}

// ================= shared combat =================
function startReload(p, now) {
  const wk = cur(p), W = WEAPONS[wk];
  if (p.reloadW || (p.ammo[wk] ?? 0) >= W.mag || now < p.swapUntil) return;
  p.reloadW = wk; p.reloadUntil = now + W.reload;
  if (p.id === G.myId) Sfx.beep(420, 0.05, 0.08);
}
function tickReload(p, now) {
  if (p.reloadW && now >= p.reloadUntil) { p.ammo[p.reloadW] = WEAPONS[p.reloadW].mag; p.reloadW = null; }
}
function swapWeapon(p, now, slot) {
  const next = slot === undefined ? p.slot ^ 1 : slot;
  if (next === p.slot || !p.alive) return;
  p.slot = next; p.reloadW = null; p.reloadUntil = 0; p.swapUntil = now + 280;
  if (p.id === G.myId) { Sfx.beep(300, 0.04, 0.06); G.cb.hud(); }
}
function tryFire(p, now, extraSpread = 0) {
  if (!p.alive || G.phase !== 'playing' || now < p.swapUntil || p.reloadW) return;
  const wk = cur(p), W = WEAPONS[wk];
  if ((p.ammo[wk] ?? 0) <= 0) { startReload(p, now); return; }
  if (now - p.lastShot < W.rate) return;
  p.lastShot = now; p.ammo[wk]--;
  const spread = W.spread + (p.moving ? W.moveSpread : 0) + extraSpread;
  const rays = [];
  let anyHit = false;
  for (let i = 0; i < W.pellets; i++) {
    const ang = p.a + (Math.random() - 0.5) * 2 * spread;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    let best = rayWalls(p.x, p.y, dx, dy, W.range), hit = null;
    for (const q of G.players.values()) {
      if (q === p || !q.alive || q.team === p.team) continue;
      const t = rayCircle(p.x, p.y, dx, dy, q.x, q.y, PR);
      if (t < best) { best = t; hit = q; }
    }
    if (hit) anyHit = true;
    rays.push([p.x + dx * best, p.y + dy * best, hit ? hit.id : 0]);
  }
  const shot = { id: p.id, w: wk, x: p.x + Math.cos(p.a) * (PR + W.len - 6), y: p.y + Math.sin(p.a) * (PR + W.len - 6), r: rays };
  addTracer(shot);
  if (anyHit && p.id === G.myId) { G.hitMarker = now; Sfx.beep(1400, 0.04, 0.07); }
  if (p.ammo[wk] === 0) startReload(p, now);
  if (G.role === 'client') { const h = Net.first(); if (h) Net.send(h, { t: 'shot', w: wk, x: Math.round(shot.x), y: Math.round(shot.y), r: rays.map((r) => [Math.round(r[0]), Math.round(r[1]), r[2]]) }); }
  else hostApplyShot(shot, null);
}
function throwNade(p, tx, ty) {
  if (!p || !p.alive || p.nades <= 0 || G.phase !== 'playing') return;
  const dx = tx - p.x, dy = ty - p.y;
  const d = clamp(Math.hypot(dx, dy), 60, NADE.maxThrow), ang = Math.atan2(dy, dx);
  const x = p.x + Math.cos(ang) * (PR + 6), y = p.y + Math.sin(ang) * (PR + 6);
  const vx = Math.cos(ang) * d * NADE.friction, vy = Math.sin(ang) * d * NADE.friction;
  if (G.role === 'client') {
    p.nades--;                                   // optimistic; host confirms via snapshots
    const h = Net.first(); if (h) Net.send(h, { t: 'nade', x: Math.round(x), y: Math.round(y), vx: Math.round(vx), vy: Math.round(vy) });
  } else hostThrow(p, x, y, vx, vy);
  G.cb.hud();
}
function stepNades(dt) {
  const f = Math.exp(-NADE.friction * dt);
  for (const n of G.nades) {
    const nx = n.x + n.vx * dt;
    if (MAP.some((r) => nx > r.x - 5 && nx < r.x + r.w + 5 && n.y > r.y - 5 && n.y < r.y + r.h + 5)) n.vx *= -0.55; else n.x = nx;
    const ny = n.y + n.vy * dt;
    if (MAP.some((r) => n.x > r.x - 5 && n.x < r.x + r.w + 5 && ny > r.y - 5 && ny < r.y + r.h + 5)) n.vy *= -0.55; else n.y = ny;
    n.vx *= f; n.vy *= f;
  }
}
function boomFx(x, y) {
  G.fx.push({ x, y, t: performance.now() });
  emit('fire', x, y, 22, { speed: 260, life: 380, size: 11, drag: 5 });
  emit('smoke', x, y, 16, { speed: 120, life: 1500, size: 16, drag: 2.5 });
  emit('debris', x, y, 12, { speed: 420, life: 700, size: 4, drag: 3 });
  emit('spark', x, y, 18, { speed: 700, life: 350, drag: 3 });
  stamp('scorch', x, y, 70);
  const m = me();
  const d = m ? Math.hypot(x - m.x, y - m.y) : 0;
  const v = clamp(1 - d / 1600, 0, 1);
  G.shake = Math.max(G.shake, 22 * clamp(1 - d / 700, 0, 1));
  Sfx.shot(v * 2.5); Sfx.beep(70, 0.35, 0.25 * v);
}
function addTracer(s) {
  const now = performance.now();
  const shooter = G.players.get(s.id);
  for (const r of s.r) {
    G.tracers.push({ x: s.x, y: s.y, ex: r[0], ey: r[1], t: now, w: s.w });
    const back = Math.atan2(s.y - r[1], s.x - r[0]);
    let flesh = false;
    for (const q of G.players.values())
      if (q.alive && q !== shooter && Math.hypot(q.rx - r[0], q.ry - r[1]) < PR + 6) { flesh = true; break; }
    if (flesh) emit('blood', r[0], r[1], s.w === 'sg' ? 2 : 5, { a: back + Math.PI, spread: 1.2, speed: 160, life: 380, size: 2.4, drag: 6 });
    else if (Math.random() < (s.w === 'sg' ? 0.4 : 1)) {
      emit('spark', r[0], r[1], 4, { a: back, spread: 2.2, speed: 380, life: 180, drag: 6 });
      emit('dust', r[0], r[1], 2, { a: back, spread: 1.5, speed: 60, life: 450, size: 4, drag: 3 });
      stamp('hole', r[0], r[1]);
    }
  }
  if (shooter) {
    shooter.lastHeard = now; shooter.fxShot = now;
    const ea = Math.atan2(s.r[0][1] - s.y, s.r[0][0] - s.x) + Math.PI / 2;
    emit('shell', shooter.rx, shooter.ry, 1, { a: ea, spread: 0.6, speed: 170, life: 700, drag: 5 });
    if (shooter.id === G.myId) G.shake = Math.max(G.shake, s.w === 'sr' ? 6 : s.w === 'sg' ? 5 : 1.6);
  }
  const m = me();
  const d = m ? Math.hypot(s.x - m.x, s.y - m.y) : 0;
  const loud = s.w === 'sr' ? 1.8 : s.w === 'sg' ? 1.5 : s.w === 'pistol' ? 0.7 : 1;
  Sfx.shot(clamp(1 - d / 1500, 0, 1) * loud);
}
function onKill(m) {
  const a = G.players.get(m.a), v = G.players.get(m.v);
  if (!a || !v) return;
  if (v.rx || v.ry) { stamp('blood', v.rx, v.ry, 16); emit('blood', v.rx, v.ry, 10, { speed: 140, life: 450, size: 2.6, drag: 5 }); }
  const wname = m.w === 'nade' ? 'FRAG' : (WEAPONS[m.w] ? WEAPONS[m.w].short : '');
  G.feed.push({ a: a.name, at: a.team, v: v.name, vt: v.team, w: a === v ? 'SELF' : wname, t: performance.now() });
  if (G.feed.length > 6) G.feed.shift();
  if (v.id === G.myId) { v.killedBy = a === v ? 'your own grenade' : a.name + ' (' + wname + ')'; v.respawnAt = performance.now() + RESPAWN_MS; }
  if (a.id === G.myId && a !== v) Sfx.beep(880, 0.12, 0.12);
}

// ================= CLIENT =================
function clientJoined(peer, myName) {
  G.role = 'client'; G.myId = null; G.players.clear(); G.phase = 'lobby';
  Net.send(peer, { t: 'hello', name: myName });
  Net.send(peer, { t: 'loadout', w: G.myPrimary });
}
function clientOnMessage(peer, m) {
  const now = performance.now();
  switch (m.t) {
    case 'welcome': G.myId = m.id; G.cb.roster(); break;
    case 'roster': G.teamSize = m.ts; G.killsToWin = m.kw; applyRoster(m.list); break;
    case 'start':
      G.killsToWin = m.kw; G.score = { blue: 0, red: 0 }; G.feed = []; G.tracers = []; G.nades = []; G.fx = []; G.winner = null; clearDecals();
      G.phase = 'playing'; G.timeLeft = MATCH_SECONDS; G.cb.start(); break;
    case 'spawn': {
      const p = G.players.get(m.id); if (!p) break;
      p.x = p.rx = m.x; p.y = p.ry = m.y; p.a = p.ra = m.a; p.hp = 100; p.alive = true;
      if (WEAPONS[m.w]) p.primary = m.w;
      p.dispW = p.primary;
      if (p.id === G.myId) { refill(p); G.cb.hud(); }
      break;
    }
    case 's':
      for (const [id, x, y, a, hp, alive, k, d, wi, nades, air] of m.p) {
        const p = G.players.get(id); if (!p) continue;
        if (id === G.myId) { if (hp < p.hp) G.hitFlash = now; if (nades !== p.nades) { p.nades = nades; G.cb.hud(); } }
        else { p.x = x; p.y = y; p.a = a / 100; p.dispW = WKEYS[wi] || 'ar'; p.air = !!air; }
        p.hp = hp; p.alive = !!alive; p.k = k; p.d = d;
      }
      G.score.blue = m.sc[0]; G.score.red = m.sc[1]; G.timeLeft = m.tl;
      break;
    case 'shot': addTracer(m); break;
    case 'nade': G.nades.push({ id: m.id, owner: m.owner, x: m.x, y: m.y, vx: m.vx, vy: m.vy, born: now }); break;
    case 'boom': {
      const i = G.nades.findIndex((n) => n.id === m.id);
      if (i >= 0) G.nades.splice(i, 1);
      boomFx(m.x, m.y); break;
    }
    case 'kill': {
      const v = G.players.get(m.v); if (v) v.alive = false;
      onKill(m); break;
    }
    case 'end':
      G.phase = 'ended'; G.score = { blue: m.sc[0], red: m.sc[1] }; G.winner = m.w;
      for (const [id, k, d] of m.stats) { const p = G.players.get(id); if (p) { p.k = k; p.d = d; } }
      G.cb.end(); break;
    case 'lobby': G.phase = 'lobby'; G.cb.lobby(); break;
  }
}

// Screen size from the LAYOUT viewport: stays correct even if the browser has zoomed the page.
const vw = () => document.documentElement.clientWidth || innerWidth;
const vh = () => document.documentElement.clientHeight || innerHeight;

// ================= input =================
// Phone layout: fixed joystick bottom-left (moves you), drag anywhere on the right
// to aim, FIRE button (hold; drag it to aim; auto-aims at the nearest enemy you can
// see), JUMP button (hop over crates). PC: WASD + mouse, Space = jump.
const Input = {
  keys: {}, mouse: { x: 0, y: 0, down: false, active: false },
  move: null, aim: null, fire: null, jumpQ: false,
  aimAngle: 0, isTouch: false, STICK_R: 58, manualAimAt: 0, fireAt: 0,
  home() { const w = vw(), h = vh(); return [Math.max(96, w * 0.13), h - Math.max(92, h * 0.24)]; },
};
function setTouch(on) {
  Input.isTouch = on;
  document.body.classList.toggle('touch', on);
}
function setupInput(canvas) {
  if (matchMedia('(pointer: coarse)').matches) setTouch(true);
  addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;   // typing in chat
    Input.keys[e.code] = true;
    const m = me(); if (!m || G.phase !== 'playing') return;
    const now = performance.now();
    if (e.code === 'KeyR') startReload(m, now);
    if (e.code === 'Digit1') swapWeapon(m, now, 0);
    if (e.code === 'Digit2') swapWeapon(m, now, 1);
    if (e.code === 'KeyQ') swapWeapon(m, now);
    if (e.code === 'KeyG') Game.nade();
    if (e.code === 'Space' && !e.repeat) { Input.jumpQ = true; e.preventDefault(); }
  });
  addEventListener('keyup', (e) => { Input.keys[e.code] = false; });
  canvas.addEventListener('wheel', (e) => { const m = me(); if (m && G.phase === 'playing') swapWeapon(m, performance.now()); }, { passive: true });
  canvas.addEventListener('pointerdown', (e) => {
    Sfx.init();
    if (e.pointerType === 'touch') {
      setTouch(true);
      const s = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY };
      if (e.clientX < vw() * 0.45) {
        if (!Input.move) {
          // near the joystick: grab it where it is; elsewhere on the left: it jumps under your thumb
          const [hx, hy] = Input.home();
          if (Math.hypot(e.clientX - hx, e.clientY - hy) < Input.STICK_R * 1.8) { s.ox = hx; s.oy = hy; }
          Input.move = s;
        }
      } else if (!Input.aim) Input.aim = s;
    } else {
      setTouch(false); Input.mouse.down = true; Input.mouse.active = true;
      Input.mouse.x = e.clientX; Input.mouse.y = e.clientY;
    }
    e.preventDefault();
  }, { passive: false });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      for (const s of [Input.move, Input.aim]) if (s && s.id === e.pointerId) { s.x = e.clientX; s.y = e.clientY; }
    } else { Input.mouse.x = e.clientX; Input.mouse.y = e.clientY; Input.mouse.active = true; }
    e.preventDefault();
  }, { passive: false });
  const up = (e) => {
    if (e.pointerType === 'touch') {
      if (Input.move && Input.move.id === e.pointerId) Input.move = null;
      if (Input.aim && Input.aim.id === e.pointerId) Input.aim = null;
    } else Input.mouse.down = false;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // FIRE: hold to shoot; slide your thumb off-centre to aim while shooting
  const fb = document.getElementById('btnFire');
  if (fb) {
    fb.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation(); Sfx.init(); setTouch(e.pointerType !== 'mouse' || Input.isTouch);
      try { fb.setPointerCapture(e.pointerId); } catch {}
      Input.fire = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY };
      fb.classList.add('on');
    });
    fb.addEventListener('pointermove', (e) => { if (Input.fire && Input.fire.id === e.pointerId) { Input.fire.x = e.clientX; Input.fire.y = e.clientY; } });
    const fup = (e) => { if (Input.fire && Input.fire.id === e.pointerId) { Input.fire = null; fb.classList.remove('on'); } };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) fb.addEventListener(ev, fup);
  }
  const jb = document.getElementById('btnJump');
  if (jb) jb.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); Sfx.init(); Input.jumpQ = true; });
}
// nearest enemy you can actually see, within the gun's range
function autoTarget(p) {
  const R = WEAPONS[cur(p)].range * 0.85;
  let best = null, bd = R;
  for (const q of G.players.values()) {
    if (!q.alive || q.team === p.team) continue;
    const d = Math.hypot(q.rx - p.x, q.ry - p.y);
    if (d < bd && los(p.x, p.y, q.rx, q.ry)) { bd = d; best = q; }
  }
  return best;
}
// ---------------- jump ----------------
function overCrate(p) {
  for (const r of MAP) {
    if (r.k !== 'crate') continue;
    const dx = p.x - clamp(p.x, r.x, r.x + r.w), dy = p.y - clamp(p.y, r.y, r.y + r.h);
    if (dx * dx + dy * dy < PR * PR) return true;
  }
  return false;
}
function startJump(p, inp, now) {
  if (p.airborne || now - p.jumpAt < JUMP.cd) return;
  p.jumpAt = now; p.airUntil = now + JUMP.ms; p.airborne = p.air = true;
  const d = Math.hypot(inp.mx, inp.my);
  if (d > 0.2) { p.jdx = inp.mx / d; p.jdy = inp.my / d; } else { p.jdx = p.jdy = 0; }
  emit('dust', p.x, p.y, 8, { speed: 90, life: 420, size: 5, drag: 4 });
  Sfx.beep(260, 0.07, 0.1);
}
function stepJump(p, now) {
  if (!p.airborne) { p.jh = 0; return; }
  if (now >= p.airUntil) {
    // never land on top of a crate: stay up a moment longer while you clear it
    if (overCrate(p) && now - p.jumpAt < JUMP.maxAir) p.airUntil = now + 30;
    else {
      p.airborne = p.air = false; p.jh = 0; resolve(p);
      emit('dust', p.x, p.y, 10, { speed: 110, life: 480, size: 5, drag: 4 });
      Sfx.beep(120, 0.08, 0.14);
      return;
    }
  }
  p.jh = Math.max(Math.sin(Math.PI * clamp((now - p.jumpAt) / JUMP.ms, 0, 1)), now > p.jumpAt + JUMP.ms ? 0.3 : 0);
}

const toScreen = (wx, wy) => [(wx - cam.x) * cam.s + cam.cw / 2, (wy - cam.y) * cam.s + cam.ch / 2];
const toWorld = (sx, sy) => [(sx - cam.cw / 2) / cam.s + cam.x, (sy - cam.ch / 2) / cam.s + cam.y];
function readInput(p, dt, now) {
  let mx = 0, my = 0, fire = false;
  const k = Input.keys;
  if (k.KeyW || k.ArrowUp) my -= 1; if (k.KeyS || k.ArrowDown) my += 1;
  if (k.KeyA || k.ArrowLeft) mx -= 1; if (k.KeyD || k.ArrowRight) mx += 1;
  if (Input.move) {
    const dx = Input.move.x - Input.move.ox, dy = Input.move.y - Input.move.oy, d = Math.hypot(dx, dy);
    if (d > 6) { const m = Math.min(1, d / Input.STICK_R); mx = (dx / d) * m; my = (dy / d) * m; }
  }
  if (Input.isTouch) {
    let aimed = false;
    if (Input.aim) {
      const dx = Input.aim.x - Input.aim.ox, dy = Input.aim.y - Input.aim.oy;
      if (Math.hypot(dx, dy) > 10) { Input.aimAngle = Math.atan2(dy, dx); aimed = true; }
    }
    if (Input.fire) {
      fire = true; Input.fireAt = now;
      const dx = Input.fire.x - Input.fire.ox, dy = Input.fire.y - Input.fire.oy;
      if (Math.hypot(dx, dy) > 14) { Input.aimAngle = Math.atan2(dy, dx); aimed = true; }
      else if (!aimed) {
        const t = autoTarget(p);   // aim assist: swing onto the closest visible enemy
        if (t) Input.aimAngle = turnTo(Input.aimAngle, Math.atan2(t.ry - p.y, t.rx - p.x), 13 * dt);
      }
    }
    if (aimed) Input.manualAimAt = now;
    // not aiming or shooting: face where you walk
    if (!aimed && !Input.fire && Math.hypot(mx, my) > 0.3 && now - Input.manualAimAt > 600 && now - Input.fireAt > 600)
      Input.aimAngle = turnTo(Input.aimAngle, Math.atan2(my, mx), 9 * dt);
  } else if (Input.mouse.active) {
    const [sx, sy] = toScreen(p.rx, p.ry);
    Input.aimAngle = Math.atan2(Input.mouse.y - sy, Input.mouse.x - sx);
    fire = Input.mouse.down;
  }
  return { mx, my, fire };
}

// ---------------- phone button HUD (FIRE ammo ring, jump cooldown) ----------------
const pad = { key: '', el: null };
function bulletRing(ammo, mag) {
  // one tiny segment per bullet around the FIRE button: full = gold, spent = dim
  const r = 46, n = mag, gap = n > 20 ? 3.4 : 6, out = [];
  for (let i = 0; i < n; i++) {
    const a0 = (-90 + (i * 360) / n + gap / 2) * Math.PI / 180, a1 = (-90 + ((i + 1) * 360) / n - gap / 2) * Math.PI / 180;
    const x0 = 50 + r * Math.cos(a0), y0 = 50 + r * Math.sin(a0), x1 = 50 + r * Math.cos(a1), y1 = 50 + r * Math.sin(a1);
    out.push(`<path d="M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}" class="${i < ammo ? 'full' : 'spent'}"/>`);
  }
  return out.join('');
}
function updatePad(m, now) {
  if (!Input.isTouch) return;
  if (!pad.el) pad.el = { ring: document.getElementById('ammoRing'), txt: document.getElementById('ammoTxt'),
    fire: document.getElementById('btnFire'), jump: document.getElementById('btnJump'), rel: document.getElementById('btnReload') };
  const e = pad.el; if (!e.ring) return;
  const wk = cur(m), W = WEAPONS[wk], ammo = m.ammo[wk] ?? 0, rl = m.reloadW === wk;
  const key = `${wk}|${ammo}|${rl}`;
  if (key !== pad.key) {
    pad.key = key;
    e.ring.innerHTML = bulletRing(rl ? 0 : ammo, W.mag);
    e.txt.textContent = rl ? 'RELOAD' : ammo;
    e.fire.classList.toggle('empty', rl || ammo === 0);
    e.rel.classList.toggle('busy', rl);
  }
  const cd = clamp(1 - (now - m.jumpAt) / JUMP.cd, 0, 1);
  const cdv = cd > 0 ? cd.toFixed(2) : '0';
  if (e.jump.dataset.cd !== cdv) { e.jump.dataset.cd = cdv; e.jump.style.setProperty('--cd', cdv); e.jump.classList.toggle('cool', cd > 0); }
}

// ================= main loop & rendering =================
let canvas, ctx, last = 0, dpr = 1, dprCap = 2;
const perf = { acc: 0, n: 0 };
function fit() {
  if (!canvas) return;
  dpr = Math.min(dprCap, devicePixelRatio || 1);
  const w = vw(), h = vh();
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  fit.w = w; fit.h = h;
}
const cam = { x: WORLD.w / 2, y: WORLD.h / 2, s: 1, cw: 0, ch: 0 };

function init(cnv) {
  canvas = cnv; ctx = canvas.getContext('2d');
  addEventListener('resize', fit); fit();
  setupInput(canvas);
  last = performance.now();
  requestAnimationFrame(frame);
}

function frame() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const m = me();
  if (G.phase === 'playing' && m) {
    tickReload(m, now);
    if (m.alive) {
      const inp = readInput(m, dt, now);
      if (Input.jumpQ) { Input.jumpQ = false; startJump(m, inp, now); }
      stepJump(m, now);
      let mx = inp.mx, my = inp.my;
      if (m.airborne && Math.hypot(mx, my) < 0.3) { mx = m.jdx; my = m.jdy; }   // keep the jump's momentum
      const mag = Math.hypot(mx, my);
      m.moving = mag > 0.15;
      if (mag > 0) {
        const s = (SPEED * WEAPONS[cur(m)].speed * dt * (m.airborne ? JUMP.boost : 1)) / Math.max(1, mag);
        moveCircle(m, mx * s, my * s);
      }
      m.a = Input.aimAngle;
      if (inp.fire) tryFire(m, now);
    } else { m.airborne = m.air = false; m.jh = 0; Input.jumpQ = false; }
    updatePad(m, now);
    if (G.role === 'client' && now - G.lastSend >= SNAP_MS) {
      G.lastSend = now;
      const h = Net.first();
      if (h && m.alive) Net.send(h, { t: 'me', x: Math.round(m.x), y: Math.round(m.y), a: +m.a.toFixed(2), s: m.slot, m: m.moving ? 1 : 0, j: m.airborne ? 1 : 0 }, true);
    }
    if (m.alive !== G.lastAlive) { G.lastAlive = m.alive; G.cb.alive(m.alive); }
  }
  if (G.phase === 'playing' || G.phase === 'ended') {
    stepNades(dt);
    if (G.role === 'client') G.nades = G.nades.filter((n) => now - n.born < NADE.fuse + 800);
  }
  if (isAuth()) hostTick(now, dt);

  const k = Math.min(1, dt * 14);
  for (const p of G.players.values()) {
    if (p.id !== G.myId) p.jh += ((p.air ? 1 : 0) - p.jh) * Math.min(1, dt * 9);
    const local = p.id === G.myId || (isAuth() && p.bot);
    if (local || Math.hypot(p.x - p.rx, p.y - p.ry) > 150) { p.rx = p.x; p.ry = p.y; p.ra = p.a; }
    else { p.rx += (p.x - p.rx) * k; p.ry += (p.y - p.ry) * k; p.ra += angDiff(p.ra, p.a) * k; }
  }
  if (G.phase === 'playing' && !G.lowFx) {
    perf.acc += dt; perf.n++;
    if (perf.acc >= 3) {
      if (perf.acc / perf.n > 0.026) { G.lowFx = true; dprCap = 1; fit(); }   // under ~38 fps
      perf.acc = 0; perf.n = 0;
    }
  }
  render(now, dt);
  requestAnimationFrame(frame);
}

// ================= visuals =================
// Seeded random so the yard looks identical on every phone.
function rng(seed) {
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const CONT_COLORS = [['#c2410c', '#7c2d12'], ['#0f766e', '#134e4a'], ['#b7791f', '#744210'], ['#4d7c0f', '#365314'], ['#1d4ed8', '#1e3a8a'], ['#9f1239', '#4c0519']];
const LAMPS = [[300, 60], [900, 60], [1500, 60], [300, 1040], [900, 1040], [1500, 1040], [900, 550], [120, 550], [1680, 550]];
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => clamp(Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f), 0, 255);
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}
function hazard(c, x, y, w, h) {
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.fillStyle = '#1c1917'; c.fillRect(x, y, w, h);
  c.fillStyle = '#d4a017';
  for (let o = -h - w; o < w + h; o += 22) { c.beginPath(); c.moveTo(x + o, y + h); c.lineTo(x + o + 11, y + h); c.lineTo(x + o + 11 + h, y); c.lineTo(x + o + h, y); c.fill(); }
  c.restore();
}
function drawMapLayer(c) {
  const R = rng(1337);
  // concrete slabs with slight tone variation
  c.fillStyle = '#2a2e34'; c.fillRect(0, 0, WORLD.w, WORLD.h);
  for (let x = 0; x < WORLD.w; x += 150) for (let y = 0; y < WORLD.h; y += 150) {
    const v = (R() - 0.5) * 14;
    c.fillStyle = `rgb(${44 + v},${48 + v},${54 + v})`; c.fillRect(x + 1, y + 1, 148, 148);
  }
  // speckle / grit
  for (let i = 0; i < 9000; i++) {
    c.fillStyle = R() < 0.5 ? `rgba(0,0,0,${0.10 + R() * 0.15})` : `rgba(255,255,255,${0.03 + R() * 0.05})`;
    c.fillRect(R() * WORLD.w, R() * WORLD.h, 1 + R() * 2, 1 + R() * 2);
  }
  // cracks
  c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 1.4;
  for (let i = 0; i < 26; i++) {
    let x = R() * WORLD.w, y = R() * WORLD.h, a = R() * 6.28;
    c.beginPath(); c.moveTo(x, y);
    for (let k = 0; k < 6; k++) { a += (R() - 0.5) * 1.2; x += Math.cos(a) * (10 + R() * 22); y += Math.sin(a) * (10 + R() * 22); c.lineTo(x, y); }
    c.stroke();
  }
  // oil stains
  for (let i = 0; i < 16; i++) {
    const x = 80 + R() * (WORLD.w - 160), y = 80 + R() * (WORLD.h - 160), r = 20 + R() * 50;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(8,10,14,0.45)'); g.addColorStop(0.7, 'rgba(8,10,14,0.2)'); g.addColorStop(1, 'rgba(8,10,14,0)');
    c.fillStyle = g; c.beginPath(); c.ellipse(x, y, r, r * (0.5 + R() * 0.5), R() * 3, 0, 7); c.fill();
  }
  // painted lane lines
  c.strokeStyle = 'rgba(250,204,21,0.16)'; c.lineWidth = 6; c.setLineDash([30, 26]);
  c.beginPath(); c.moveTo(WORLD.w / 2, 40); c.lineTo(WORLD.w / 2, WORLD.h - 40); c.stroke(); c.setLineDash([]);
  c.strokeStyle = 'rgba(255,255,255,0.07)'; c.lineWidth = 4;
  for (const y of [215, 885]) { c.beginPath(); c.moveTo(40, y); c.lineTo(WORLD.w - 40, y); c.stroke(); }
  c.fillStyle = 'rgba(255,255,255,0.05)'; c.font = 'bold 64px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.save(); c.translate(WORLD.w / 2, WORLD.h / 2); c.fillText('YARD 7', 0, 0); c.restore();
  // spawn pads
  for (const t of ['blue', 'red']) {
    const z = SPAWN[t], col = TEAM[t].c;
    c.fillStyle = t === 'blue' ? 'rgba(59,130,246,0.13)' : 'rgba(239,68,68,0.13)'; c.fillRect(z.x, z.y, z.w, z.h);
    c.strokeStyle = col; c.globalAlpha = 0.55; c.lineWidth = 3; c.setLineDash([16, 10]); c.strokeRect(z.x + 4, z.y + 4, z.w - 8, z.h - 8); c.setLineDash([]);
    c.globalAlpha = 0.18; c.fillStyle = col; c.font = 'bold 38px system-ui, sans-serif';
    c.save(); c.translate(z.x + z.w / 2, z.y + z.h / 2); c.rotate(t === 'blue' ? -Math.PI / 2 : Math.PI / 2); c.fillText(TEAM[t].name + ' BASE', 0, 0); c.restore();
    c.globalAlpha = 1;
  }
  // soft shadows (light from the top-left lamps)
  for (const r of MAP) {
    if (r.k === 'wall') continue;
    for (let s = 3; s >= 1; s--) { c.fillStyle = `rgba(0,0,0,${0.13})`; c.fillRect(r.x + s * 5, r.y + s * 6, r.w, r.h); }
  }
  for (const r of MAP) {
    if (r.k === 'wall') {
      c.fillStyle = '#121418'; c.fillRect(r.x, r.y, r.w, r.h);
      const horiz = r.w > r.h;
      if (horiz) hazard(c, r.x + (r.x === 0 ? 30 : 0), r.y === 0 ? r.y + r.h - 9 : r.y, r.w - 60, 9);
      else hazard(c, r.x === 0 ? r.x + r.w - 9 : r.x, r.y + 30, 9, r.h - 60);
      continue;
    }
    if (r.k === 'cont') {
      const [base, dark] = CONT_COLORS[r.i % CONT_COLORS.length];
      const horiz = r.w > r.h;
      c.fillStyle = dark; c.fillRect(r.x, r.y, r.w, r.h);                        // rim
      const g = horiz ? c.createLinearGradient(0, r.y, 0, r.y + r.h) : c.createLinearGradient(r.x, 0, r.x + r.w, 0);
      g.addColorStop(0, shade(base, 0.22)); g.addColorStop(0.5, base); g.addColorStop(1, shade(base, -0.25));
      c.fillStyle = g; c.fillRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
      c.lineWidth = 2;
      for (let o = 9; o < (horiz ? r.w : r.h) - 6; o += 9) {             // corrugation
        c.strokeStyle = 'rgba(0,0,0,0.22)'; c.beginPath();
        if (horiz) { c.moveTo(r.x + o, r.y + 4); c.lineTo(r.x + o, r.y + r.h - 4); } else { c.moveTo(r.x + 4, r.y + o); c.lineTo(r.x + r.w - 4, r.y + o); }
        c.stroke();
        c.strokeStyle = 'rgba(255,255,255,0.07)'; c.beginPath();
        if (horiz) { c.moveTo(r.x + o + 2, r.y + 4); c.lineTo(r.x + o + 2, r.y + r.h - 4); } else { c.moveTo(r.x + 4, r.y + o + 2); c.lineTo(r.x + r.w - 4, r.y + o + 2); }
        c.stroke();
      }
      // door end with locking bars
      c.fillStyle = shade(base, -0.35);
      if (horiz) { c.fillRect(r.x + r.w - 12, r.y + 3, 9, r.h - 6); c.fillStyle = '#d1d5db'; c.fillRect(r.x + r.w - 9, r.y + r.h * 0.3, 3, r.h * 0.4); }
      else { c.fillRect(r.x + 3, r.y + r.h - 12, r.w - 6, 9); c.fillStyle = '#d1d5db'; c.fillRect(r.x + r.w * 0.3, r.y + r.h - 9, r.w * 0.4, 3); }
      // corner castings
      c.fillStyle = '#1f2328';
      for (const [cx, cy] of [[r.x, r.y], [r.x + r.w - 6, r.y], [r.x, r.y + r.h - 6], [r.x + r.w - 6, r.y + r.h - 6]]) c.fillRect(cx, cy, 6, 6);
      // stencil ID
      c.save(); c.translate(r.x + r.w / 2, r.y + r.h / 2); if (!horiz) c.rotate(Math.PI / 2);
      c.fillStyle = 'rgba(255,255,255,0.35)'; c.font = 'bold 11px ui-monospace, monospace'; c.fillText('TNLU ' + (200 + r.i * 37) % 1000, 0, 0);
      c.restore();
    } else {
      // wooden crate
      c.fillStyle = '#5c3a1a'; c.fillRect(r.x, r.y, r.w, r.h);
      const g = c.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
      g.addColorStop(0, '#b5824a'); g.addColorStop(1, '#7c5226');
      c.fillStyle = g; c.fillRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
      c.strokeStyle = 'rgba(60,35,12,0.55)'; c.lineWidth = 1.5;
      const horiz = r.w > r.h;
      for (let o = 10; o < (horiz ? r.h : r.w) - 4; o += 10) {
        c.beginPath();
        if (horiz) { c.moveTo(r.x + 3, r.y + o); c.lineTo(r.x + r.w - 3, r.y + o); } else { c.moveTo(r.x + o, r.y + 3); c.lineTo(r.x + o, r.y + r.h - 3); }
        c.stroke();
      }
      c.strokeStyle = '#4a2c10'; c.lineWidth = 5; c.strokeRect(r.x + 3.5, r.y + 3.5, r.w - 7, r.h - 7);
      c.lineWidth = 4; c.beginPath(); c.moveTo(r.x + 6, r.y + 6); c.lineTo(r.x + r.w - 6, r.y + r.h - 6); c.stroke();
      c.fillStyle = '#9ca3af';
      for (const [cx, cy] of [[r.x + 5, r.y + 5], [r.x + r.w - 5, r.y + 5], [r.x + 5, r.y + r.h - 5], [r.x + r.w - 5, r.y + r.h - 5]]) { c.beginPath(); c.arc(cx, cy, 1.8, 0, 7); c.fill(); }
      c.fillStyle = 'rgba(255,255,255,0.10)'; c.fillRect(r.x + 3, r.y + 3, r.w - 6, 3);
    }
  }
  // overhead lamp pools + lamp fixtures
  c.globalCompositeOperation = 'lighter';
  for (const [x, y] of LAMPS) {
    const g = c.createRadialGradient(x, y, 0, x, y, 330);
    g.addColorStop(0, 'rgba(255,214,150,0.16)'); g.addColorStop(0.5, 'rgba(255,200,130,0.06)'); g.addColorStop(1, 'rgba(255,200,130,0)');
    c.fillStyle = g; c.fillRect(x - 330, y - 330, 660, 660);
  }
  c.globalCompositeOperation = 'source-over';
  for (const [x, y] of LAMPS) {
    if (y === 550 && x === 900) continue;
    c.fillStyle = '#0d0f12'; c.fillRect(x - 14, y - 4, 28, 8);
    c.fillStyle = '#fff3d6'; c.fillRect(x - 11, y - 2, 22, 4);
  }
}
const MAP_SCALE = 1.5;
let mapCache = null, decals = null, decalCtx = null, vignette = null;
function getMapCache() {
  if (!mapCache) {
    mapCache = document.createElement('canvas');
    mapCache.width = WORLD.w * MAP_SCALE; mapCache.height = WORLD.h * MAP_SCALE;
    const c = mapCache.getContext('2d'); c.scale(MAP_SCALE, MAP_SCALE);
    drawMapLayer(c);
  }
  return mapCache;
}
function getDecals() {
  if (!decals) { decals = document.createElement('canvas'); decals.width = WORLD.w; decals.height = WORLD.h; decalCtx = decals.getContext('2d'); }
  return decalCtx;
}
function clearDecals() { getDecals().clearRect(0, 0, WORLD.w, WORLD.h); G.parts.length = 0; }
function getVignette(cw, ch) {
  if (!vignette || vignette.width !== cw || vignette.height !== ch) {
    vignette = document.createElement('canvas'); vignette.width = cw; vignette.height = ch;
    const c = vignette.getContext('2d');
    const g = c.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.35, cw / 2, ch / 2, Math.max(cw, ch) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = g; c.fillRect(0, 0, cw, ch);
  }
  return vignette;
}

// ---------- particles ----------
const MAX_PARTS = 650;
function emit(kind, x, y, n, o = {}) {
  const now = performance.now();
  if (G.lowFx) n = Math.ceil(n / 2);
  for (let i = 0; i < n && G.parts.length < (G.lowFx ? 220 : MAX_PARTS); i++) {
    const a = (o.a ?? Math.random() * Math.PI * 2) + (Math.random() - 0.5) * (o.spread ?? Math.PI * 2);
    const sp = (o.speed ?? 100) * (0.4 + Math.random() * 0.8);
    G.parts.push({ k: kind, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, born: now,
      life: (o.life ?? 400) * (0.6 + Math.random() * 0.7), size: (o.size ?? 3) * (0.6 + Math.random() * 0.8),
      rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 20, drag: o.drag ?? 4 });
  }
}
function stamp(kind, x, y, r) {
  const c = getDecals();
  if (kind === 'blood') {
    c.fillStyle = 'rgba(120,10,14,0.55)';
    for (let i = 0; i < 7; i++) { const a = Math.random() * 6.28, d = Math.random() * r; c.beginPath(); c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, 2 + Math.random() * r * 0.45, 0, 7); c.fill(); }
  } else if (kind === 'scorch') {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(10,8,6,0.75)'); g.addColorStop(0.6, 'rgba(15,12,10,0.4)'); g.addColorStop(1, 'rgba(15,12,10,0)');
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
  } else if (kind === 'hole') {
    c.fillStyle = 'rgba(10,10,10,0.6)'; c.beginPath(); c.arc(x, y, 1.8, 0, 7); c.fill();
  }
}
function stepParts(dt, now) {
  let w = 0;
  for (const p of G.parts) {
    if (now - p.born > p.life) { if (p.k === 'blood' && Math.random() < 0.35) stamp('blood', p.x, p.y, 3); continue; }
    const f = Math.exp(-p.drag * dt);
    p.vx *= f; p.vy *= f; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt * f;
    G.parts[w++] = p;
  }
  G.parts.length = w;
}
function drawParts(c, now) {
  for (const p of G.parts) {
    const t = (now - p.born) / p.life, a = 1 - t;
    switch (p.k) {
      case 'spark':
        c.strokeStyle = `rgba(255,${200 + 55 * a | 0},120,${a})`; c.lineWidth = 1.6;
        c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); c.stroke(); break;
      case 'blood':
        c.fillStyle = `rgba(170,18,24,${a})`; c.beginPath(); c.arc(p.x, p.y, p.size, 0, 7); c.fill(); break;
      case 'shell':
        c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.fillStyle = `rgba(212,170,70,${Math.min(1, a * 2)})`; c.fillRect(-2.5, -1.2, 5, 2.4); c.restore(); break;
      case 'smoke': {
        const r = p.size * (1 + t * 2.2);
        c.fillStyle = `rgba(70,72,78,${0.32 * a})`; c.beginPath(); c.arc(p.x, p.y, r, 0, 7); c.fill(); break;
      }
      case 'fire': {
        const r = p.size * (1 - t * 0.5);
        c.fillStyle = `rgba(255,${(190 * a) | 0},${(60 * a) | 0},${a})`; c.beginPath(); c.arc(p.x, p.y, r, 0, 7); c.fill(); break;
      }
      case 'dust':
        c.fillStyle = `rgba(160,150,135,${0.35 * a})`; c.beginPath(); c.arc(p.x, p.y, p.size * (1 + t), 0, 7); c.fill(); break;
      case 'debris':
        c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.fillStyle = `rgba(40,40,44,${a})`; c.fillRect(-p.size / 2, -p.size / 2, p.size, p.size); c.restore(); break;
    }
  }
}

// ---------- soldiers ----------
function drawGun(c, wk) {
  const W = WEAPONS[wk];
  c.fillStyle = '#1b2129';
  if (wk === 'sg') { c.fillRect(4, -4.5, PR + W.len - 8, 9); c.fillStyle = '#7a4f28'; c.fillRect(PR - 4, -4.5, 11, 9); c.fillStyle = '#0d1015'; c.fillRect(PR + W.len - 6, -3, 4, 6); }
  else if (wk === 'sr') { c.fillRect(4, -2.5, PR + W.len, 5); c.fillStyle = '#0b1220'; c.fillRect(PR - 2, -5.5, 18, 4); c.fillStyle = '#60a5fa'; c.fillRect(PR + 15, -5, 2, 3); }
  else if (wk === 'smg') { c.fillRect(4, -4, PR + W.len, 8); c.fillRect(PR + 2, 3, 5, 8); c.fillStyle = '#2b333d'; c.fillRect(PR + W.len - 3, -2.5, 6, 5); }
  else if (wk === 'pistol') { c.fillRect(6, -3, PR + W.len - 4, 6); c.fillStyle = '#2b333d'; c.fillRect(PR + W.len - 6, -2, 4, 4); }
  else { c.fillRect(4, -4, PR + W.len, 8); c.fillStyle = '#0d1015'; c.fillRect(PR + W.len - 4, -3, 8, 6); c.fillStyle = '#2b333d'; c.fillRect(PR + 4, 3, 5, 7); }
}
function drawSoldier(c, p, now) {
  const T = TEAM[p.team], isMe = p.id === G.myId, wk = wOf(p);
  // ground shadow + "you" ring
  const jh = p.jh || 0;   // 0 on the ground → 1 at the top of a jump
  c.fillStyle = `rgba(0,0,0,${0.38 - jh * 0.16})`;
  c.beginPath(); c.ellipse(p.rx + 5 + jh * 16, p.ry + 6 + jh * 20, PR * (1.15 - jh * 0.3), PR * (0.95 - jh * 0.25), 0, 0, 7); c.fill();
  if (isMe) {
    c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 2; c.setLineDash([6, 5]); c.lineDashOffset = -now / 40;
    c.beginPath(); c.arc(p.rx, p.ry, PR + 9, 0, 7); c.stroke(); c.setLineDash([]); c.lineDashOffset = 0;
  }
  const kick = clamp(1 - (now - (p.fxShot || 0)) / 90, 0, 1) * (wk === 'sr' || wk === 'sg' ? 6 : 3);
  const bob = p.moving ? Math.sin(now / 70 + p.rx * 0.01) * 1.2 : 0;
  c.save(); c.translate(p.rx, p.ry); c.rotate(p.ra);
  if (jh > 0.01) c.scale(1 + jh * 0.3, 1 + jh * 0.3);
  // weapon + hands
  c.save(); c.translate(-kick, 0); drawGun(c, wk);
  c.fillStyle = '#d6a77a';
  c.beginPath(); c.arc(PR * 0.55, 3.5, 3.6, 0, 7); c.fill();
  c.beginPath(); c.arc(PR + (wk === 'pistol' ? 2 : 9), -1, 3.4, 0, 7); c.fill();
  c.restore();
  // backpack
  c.fillStyle = T.dark; c.fillRect(-PR * 0.95, -PR * 0.5 + bob * 0.4, PR * 0.55, PR);
  // shoulders / body
  const g = c.createLinearGradient(0, -PR, 0, PR);
  g.addColorStop(0, T.light); g.addColorStop(0.35, T.c); g.addColorStop(1, T.dark);
  c.fillStyle = g; c.beginPath(); c.ellipse(0, bob * 0.3, PR * 0.78, PR * 1.08, 0, 0, 7); c.fill();
  c.lineWidth = isMe ? 2.5 : 1.8; c.strokeStyle = isMe ? '#ffffff' : 'rgba(0,0,0,0.6)'; c.stroke();
  // vest straps
  c.strokeStyle = 'rgba(0,0,0,0.3)'; c.lineWidth = 2.5;
  c.beginPath(); c.moveTo(-PR * 0.2, -PR * 0.95); c.lineTo(-PR * 0.2, PR * 0.95); c.stroke();
  // helmet
  c.fillStyle = T.helm; c.beginPath(); c.arc(1.5, 0, PR * 0.56, 0, 7); c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 1.5; c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.28)'; c.beginPath(); c.arc(-0.5, -3, PR * 0.22, 0, 7); c.fill();
  c.restore();

  // muzzle flash + light
  const since = now - (p.fxShot || 0);
  if (since < 55) {
    const W = WEAPONS[wk], L = PR + W.len - kick, big = wk === 'sr' || wk === 'sg' ? 1.6 : 1;
    const fx = p.rx + Math.cos(p.ra) * L, fy = p.ry + Math.sin(p.ra) * L, a = 1 - since / 55;
    c.save(); c.globalCompositeOperation = 'lighter';
    if (!G.lowFx) {
      const lg = c.createRadialGradient(fx, fy, 0, fx, fy, 90 * big);
      lg.addColorStop(0, `rgba(255,190,90,${0.35 * a})`); lg.addColorStop(1, 'rgba(255,190,90,0)');
      c.fillStyle = lg; c.fillRect(fx - 90 * big, fy - 90 * big, 180 * big, 180 * big);
    }
    c.translate(fx, fy); c.rotate(p.ra);
    c.fillStyle = `rgba(255,240,180,${a})`;
    c.beginPath(); c.moveTo(0, -4 * big); c.lineTo(16 * big, 0); c.lineTo(0, 4 * big); c.lineTo(5 * big, 0); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(2, 0); c.lineTo(6 * big, -9 * big); c.lineTo(9 * big, 0); c.lineTo(6 * big, 9 * big); c.closePath(); c.fill();
    c.restore();
  }
  // name tag + health
  if (!isMe) {
    c.font = 'bold 12px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    const w = c.measureText(p.name).width + 12, ty = p.ry - PR - 22;
    c.fillStyle = 'rgba(0,0,0,0.5)'; roundRect(c, p.rx - w / 2, ty - 8, w, 16, 6); c.fill();
    c.fillStyle = T.light; c.fillText(p.name, p.rx, ty);
    c.fillStyle = 'rgba(0,0,0,0.6)'; roundRect(c, p.rx - 19, p.ry - PR - 10, 38, 6, 3); c.fill();
    c.fillStyle = p.hp > 60 ? '#22c55e' : p.hp > 30 ? '#f59e0b' : '#ef4444';
    c.fillRect(p.rx - 18, p.ry - PR - 9, 36 * clamp(p.hp / 100, 0, 1), 4);
  }
}

function render(now, dt) {
  if (vw() !== fit.w || vh() !== fit.h) fit();   // iPhone toolbars/rotation don't always fire resize
  const cw = fit.w, ch = fit.h;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#07090c'; ctx.fillRect(0, 0, cw, ch);
  if (G.phase === 'idle' || G.phase === 'lobby') {
    // slow fly-over of the arena behind the menus
    const s = Math.max(cw / WORLD.w, ch / WORLD.h) * 1.35, t = now / 1000;
    ctx.save(); ctx.translate(cw / 2, ch / 2); ctx.scale(s, s);
    ctx.translate(-(WORLD.w / 2 + Math.sin(t * 0.07) * WORLD.w * 0.12), -(WORLD.h / 2 + Math.cos(t * 0.05) * WORLD.h * 0.1));
    ctx.drawImage(getMapCache(), 0, 0, WORLD.w, WORLD.h);
    ctx.restore();
    ctx.drawImage(getVignette(cw, ch), 0, 0, cw, ch);
    return;
  }

  const m = me();
  const targetZoom = m && m.alive ? WEAPONS[cur(m)].zoom : 1;
  G.camZoom += (targetZoom - G.camZoom) * Math.min(1, dt * 6);
  cam.cw = cw; cam.ch = ch;
  // Landscape: scale by screen AREA, so short phone screens (Safari bars leave ~290px)
  // still show soldiers at a playable size. Portrait: fit the long side.
  cam.s = (cw >= ch ? Math.min(Math.sqrt((cw * ch) / 600000) * (Input.isTouch ? 1.12 : 1), cw / 820)
                    : Math.min(ch / 1000, cw / 560)) * G.camZoom;
  if (m) { cam.x = m.rx; cam.y = m.ry; }
  // Stay inside the arena where possible (less dark void past the walls), but never
  // let you drift more than ~22% off-centre, or you'd end up under your own thumbs.
  const viewW = cw / cam.s, viewH = ch / cam.s, px = cam.x, py = cam.y;
  cam.x = viewW >= WORLD.w ? WORLD.w / 2 : clamp(cam.x, viewW / 2, WORLD.w - viewW / 2);
  cam.y = viewH >= WORLD.h ? WORLD.h / 2 : clamp(cam.y, viewH / 2, WORLD.h - viewH / 2);
  if (m) { cam.x = clamp(cam.x, px - viewW * 0.22, px + viewW * 0.22); cam.y = clamp(cam.y, py - viewH * 0.22, py + viewH * 0.22); }
  G.shake *= Math.exp(-dt * 9);
  const sx = (Math.random() - 0.5) * G.shake, sy = (Math.random() - 0.5) * G.shake;
  stepParts(dt, now);
  ctx.save();
  ctx.translate(cw / 2 + sx, ch / 2 + sy); ctx.scale(cam.s, cam.s); ctx.translate(-cam.x, -cam.y);
  ctx.drawImage(getMapCache(), 0, 0, WORLD.w, WORLD.h);
  ctx.drawImage(decals || getDecals().canvas, 0, 0);

  // grenades
  for (const n of G.nades) {
    const left = 1 - (now - n.born) / NADE.fuse;
    ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.arc(n.x + 3, n.y + 4, 7, 0, 7); ctx.fill();
    ctx.fillStyle = '#4d7c0f'; ctx.beginPath(); ctx.arc(n.x, n.y, 7, 0, 7); ctx.fill();
    ctx.strokeStyle = '#111'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#9ca3af'; ctx.fillRect(n.x - 2, n.y - 9, 4, 4);
    if (left < 0.5 && ((now / 90) | 0) % 2) {
      ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(n.x, n.y, 3, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(239,68,68,0.25)'; ctx.beginPath(); ctx.arc(n.x, n.y, 14, 0, 7); ctx.fill();
    }
    ctx.strokeStyle = `rgba(239,68,68,${0.12 + (1 - left) * 0.25})`; ctx.setLineDash([6, 8]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(n.x, n.y, NADE.radius, 0, 7); ctx.stroke(); ctx.setLineDash([]);
  }
  // players
  for (const p of G.players.values()) if (p.alive) drawSoldier(ctx, p, now);
  // particles above players (sparks, smoke)
  drawParts(ctx, now);
  // tracers
  G.tracers = G.tracers.filter((t) => now - t.t < (t.w === 'sr' ? 240 : 100));
  ctx.lineCap = 'round';
  for (const t of G.tracers) {
    const life = t.w === 'sr' ? 240 : 100, a = 1 - (now - t.t) / life;
    const col = t.w === 'sr' ? '200,230,255' : '255,226,140';
    if (G.lowFx) ctx.strokeStyle = `rgba(${col},${a * 0.8})`;
    else {
      const g = ctx.createLinearGradient(t.x, t.y, t.ex, t.ey);
      g.addColorStop(0, `rgba(${col},0)`); g.addColorStop(0.6, `rgba(${col},${a * 0.6})`); g.addColorStop(1, `rgba(${col},${a})`);
      ctx.strokeStyle = g;
    } ctx.lineWidth = t.w === 'sr' ? 3.5 : t.w === 'sg' ? 1.5 : 2.2;
    ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(t.ex, t.ey); ctx.stroke();
  }
  ctx.lineCap = 'butt';
  // explosions: fireball + shockwave ring
  G.fx = G.fx.filter((f) => now - f.t < 600);
  for (const f of G.fx) {
    const p = (now - f.t) / 600;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const r = NADE.radius * (0.3 + 0.55 * Math.min(1, p * 2.5));
    const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
    g.addColorStop(0, `rgba(255,250,220,${0.9 * (1 - p)})`); g.addColorStop(0.4, `rgba(255,160,50,${0.7 * (1 - p)})`); g.addColorStop(1, 'rgba(200,60,20,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(f.x, f.y, r, 0, 7); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = `rgba(255,255,255,${0.55 * (1 - p)})`; ctx.lineWidth = 6 * (1 - p) + 1;
    ctx.beginPath(); ctx.arc(f.x, f.y, NADE.radius * (0.2 + p * 1.0), 0, 7); ctx.stroke();
  }
  // aim guide (touch) + sniper laser
  if (m && m.alive) {
    const wk = cur(m);
    if (wk === 'sr') {
      const L = rayWalls(m.x, m.y, Math.cos(m.a), Math.sin(m.a), WEAPONS.sr.range);
      ctx.strokeStyle = 'rgba(239,68,68,0.5)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(m.rx, m.ry); ctx.lineTo(m.rx + Math.cos(m.a) * L, m.ry + Math.sin(m.a) * L); ctx.stroke();
      ctx.fillStyle = 'rgba(255,60,60,0.9)'; ctx.beginPath(); ctx.arc(m.rx + Math.cos(m.a) * L, m.ry + Math.sin(m.a) * L, 3, 0, 7); ctx.fill();
    } else if (Input.isTouch && (Input.aim || Input.fire)) {
      ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2; ctx.setLineDash([8, 10]);
      const L = Math.min(380, WEAPONS[wk].range);
      ctx.beginPath(); ctx.moveTo(m.rx, m.ry); ctx.lineTo(m.rx + Math.cos(m.a) * L, m.ry + Math.sin(m.a) * L); ctx.stroke(); ctx.setLineDash([]);
    }
  }
  ctx.restore();
  if (!G.lowFx) ctx.drawImage(getVignette(cw, ch), 0, 0, cw, ch);
  drawHud(now, cw, ch, m);
}

function fmtTime(s) { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function drawHud(now, cw, ch, m) {
  const c = ctx;
  const hf = 1 - (now - G.hitFlash) / 300;
  if (hf > 0) {
    const g = c.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.3, cw / 2, ch / 2, Math.max(cw, ch) * 0.7);
    g.addColorStop(0, 'rgba(220,0,0,0)'); g.addColorStop(1, `rgba(220,0,0,${0.45 * hf})`);
    c.fillStyle = g; c.fillRect(0, 0, cw, ch);
  }
  c.textAlign = 'center'; c.textBaseline = 'middle';
  const bx = cw / 2, by = 26;
  c.fillStyle = 'rgba(0,0,0,0.55)'; roundRect(c, bx - 150, 6, 300, 42, 10); c.fill();
  c.font = 'bold 22px system-ui, sans-serif';
  c.fillStyle = TEAM.blue.c; c.fillText(G.score.blue, bx - 95, by);
  c.fillStyle = TEAM.red.c; c.fillText(G.score.red, bx + 95, by);
  c.fillStyle = '#fff'; c.font = 'bold 18px system-ui, sans-serif'; c.fillText(fmtTime(G.timeLeft), bx, by - 4);
  c.font = '11px system-ui, sans-serif'; c.fillStyle = '#9ca3af'; c.fillText('first to ' + G.killsToWin, bx, by + 13);
  c.font = 'bold 11px system-ui, sans-serif'; c.fillStyle = TEAM.blue.light; c.fillText('BLUE', bx - 127, by);
  c.fillStyle = TEAM.red.light; c.fillText('RED', bx + 127, by);

  // minimap
  const portrait = ch > cw;
  const mmW = Math.min(170, cw * 0.2, ch * 0.5), mmS = mmW / WORLD.w, mmH = WORLD.h * mmS, mx = 10, my = portrait ? 58 : 10;
  c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(mx - 3, my - 3, mmW + 6, mmH + 6);
  c.fillStyle = '#3a3f47';
  for (const r of MAP) if (r.k !== 'wall') c.fillRect(mx + r.x * mmS, my + r.y * mmS, Math.max(1, r.w * mmS), Math.max(1, r.h * mmS));
  for (const p of G.players.values()) {
    if (!p.alive) continue;
    const ally = m && p.team === m.team;
    if (!ally && now - p.lastHeard > 1200) continue;
    c.fillStyle = p.id === G.myId ? '#fff' : TEAM[p.team].c;
    c.beginPath(); c.arc(mx + p.rx * mmS, my + p.ry * mmS, p.id === G.myId ? 3.5 : 2.5, 0, 7); c.fill();
  }

  if (G.role === 'client') {
    const h = Net.first();
    const rtt = h ? h.rtt : 0;
    c.textAlign = 'left'; c.font = 'bold 11px system-ui, sans-serif';
    c.fillStyle = !h ? '#f87171' : rtt < 90 ? '#4ade80' : rtt < 220 ? '#facc15' : '#f87171';
    c.fillText(h ? '📶 ' + rtt + ' ms' : '📶 reconnecting…', mx, my + mmH + 14);
  }
  // kill feed
  c.textAlign = 'right'; c.font = 'bold 13px system-ui, sans-serif';
  let fy = 64;
  for (const f of G.feed) {
    if (now - f.t > 6000) continue;
    const right = cw - 88, wv = c.measureText(f.v).width, ww = c.measureText(f.w).width, wa = c.measureText(f.a).width;
    c.fillStyle = 'rgba(0,0,0,0.5)'; c.fillRect(right - wv - ww - wa - 30, fy - 11, wv + ww + wa + 36, 22);
    c.fillStyle = TEAM[f.vt].light; c.fillText(f.v, right, fy);
    c.fillStyle = '#fbbf24'; c.fillText(f.w, right - wv - 10, fy);
    c.fillStyle = TEAM[f.at].light; c.fillText(f.a, right - wv - ww - 20, fy);
    fy += 26;
  }

  if (!m) return;
  // health (+ weapon cards on PC; phones get a compact line, FIRE/SWAP already show ammo & guns)
  const touchHud = Input.isTouch;
  let hcx, hw, hy;
  if (touchHud && portrait) { hw = mmW + 40; hcx = mx + hw / 2; hy = my + mmH + (G.role === 'client' ? 52 : 38); }
  else if (touchHud) {
    const left = Math.max(96, cw * 0.13) + 72, right = cw - 285;   // between joystick and button pad
    hcx = (left + right) / 2; hw = Math.max(120, Math.min(240, right - left - 20)); hy = ch - 22;
  } else { hcx = cw / 2; hw = Math.min(240, cw * 0.3); hy = ch - 26; }
  const hx = hcx - hw / 2;
  c.fillStyle = 'rgba(0,0,0,0.6)'; roundRect(c, hx - 4, hy - 4, hw + 8, 18, 6); c.fill();
  const hg = c.createLinearGradient(hx, 0, hx + hw, 0);
  if (m.hp > 40) { hg.addColorStop(0, '#22c55e'); hg.addColorStop(1, '#86efac'); } else { hg.addColorStop(0, '#b91c1c'); hg.addColorStop(1, '#f87171'); }
  c.fillStyle = hg; c.fillRect(hx, hy, hw * clamp(m.hp / 100, 0, 1), 10);
  c.font = 'bold 11px system-ui, sans-serif'; c.textAlign = touchHud ? 'center' : 'left'; c.fillStyle = '#fff';
  if (touchHud) c.fillText('✚ ' + Math.ceil(m.hp), hcx, hy + 5);
  else c.fillText('✚ ' + Math.ceil(m.hp), hx + hw + 10, hy + 5);
  if (m.alive && m.hp <= 35) {
    const beat = 0.5 + 0.5 * Math.sin(now / 160);
    const lg = c.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.35, cw / 2, ch / 2, Math.max(cw, ch) * 0.7);
    lg.addColorStop(0, 'rgba(160,0,0,0)'); lg.addColorStop(1, `rgba(160,0,0,${0.18 + 0.17 * beat})`);
    c.fillStyle = lg; c.fillRect(0, 0, cw, ch);
  }
  c.textAlign = 'center';
  if (touchHud) {
    const W = WEAPONS[cur(m)];
    c.font = 'bold 12px system-ui, sans-serif'; c.fillStyle = 'rgba(0,0,0,0.55)';
    const line = `${W.name}   •   K ${m.k}  D ${m.d}`, tw = c.measureText(line).width;
    roundRect(c, hcx - tw / 2 - 8, hy - 26, tw + 16, 18, 6); c.fill();
    c.fillStyle = m.reloadW ? '#fbbf24' : '#e5e7eb'; c.fillText(m.reloadW ? 'RELOADING…' : line, hcx, hy - 17);
  } else {
    const slots = [m.primary, 'pistol'];
    const sw = Math.min(130, cw * 0.16);
    slots.forEach((wk, i) => {
      const W = WEAPONS[wk], x = hcx + (i === 0 ? -sw - 4 : 4), y = hy - 52, active = m.slot === i;
      c.fillStyle = active ? 'rgba(245,158,11,0.25)' : 'rgba(0,0,0,0.5)'; roundRect(c, x, y, sw, 40, 8); c.fill();
      if (active) { c.strokeStyle = '#f59e0b'; c.lineWidth = 2; c.stroke(); }
      c.fillStyle = active ? '#fff' : '#9ca3af'; c.font = 'bold 12px system-ui, sans-serif';
      c.fillText(`${i + 1}  ${W.name}`, x + sw / 2, y + 13);
      const reloading = m.reloadW === wk;
      c.font = 'bold 15px system-ui, sans-serif';
      c.fillStyle = reloading ? '#fbbf24' : (m.ammo[wk] ?? 0) === 0 ? '#ef4444' : active ? '#fff' : '#9ca3af';
      c.fillText(reloading ? 'RELOADING' : `${m.ammo[wk] ?? 0} / ${W.mag}`, x + sw / 2, y + 29);
    });
    c.font = 'bold 12px system-ui, sans-serif'; c.fillStyle = '#d9f99d';
    c.fillText(`FRAG ×${m.nades}   •   K ${m.k}  D ${m.d}`, hcx, hy - 64);
  }
  // reload progress ring
  if (m.reloadW && m.alive) {
    const W = WEAPONS[m.reloadW], t = 1 - (m.reloadUntil - now) / W.reload;
    c.strokeStyle = '#fbbf24'; c.lineWidth = 4;
    c.beginPath(); c.arc(cw / 2, ch / 2, 34, -Math.PI / 2, -Math.PI / 2 + t * Math.PI * 2); c.stroke();
  }
  // hit marker
  if (now - G.hitMarker < 150) {
    const px = cw / 2 + Math.cos(m.a) * 70, py = ch / 2 + Math.sin(m.a) * 70;
    c.strokeStyle = '#fff'; c.lineWidth = 2.5; c.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { c.moveTo(px + sx * 4, py + sy * 4); c.lineTo(px + sx * 10, py + sy * 10); }
    c.stroke();
  }
  // crosshair (desktop), sized by current spread
  if (!Input.isTouch && Input.mouse.active && m.alive) {
    const W = WEAPONS[cur(m)];
    const [psx, psy] = toScreen(m.rx, m.ry);
    const dist = Math.hypot(Input.mouse.x - psx, Input.mouse.y - psy);
    const r = clamp(dist * Math.tan(W.spread + (m.moving ? W.moveSpread : 0)), 5, 80);
    c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 2;
    c.beginPath(); c.arc(Input.mouse.x, Input.mouse.y, r, 0, 7); c.stroke();
    c.fillStyle = '#fff'; c.fillRect(Input.mouse.x - 1, Input.mouse.y - 1, 2, 2);
  }
  // death screen
  if (!m.alive && G.phase === 'playing') {
    // sits just above the loadout panel (top: 56%), clear of the Leave button
    const pt = ch * 0.56, small = ch < 420;
    c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(0, pt - (small ? 62 : 80), cw, small ? 56 : 72);
    c.fillStyle = '#fca5a5'; c.font = `bold ${small ? 19 : 24}px system-ui, sans-serif`;
    c.fillText('ELIMINATED' + (m.killedBy ? ' by ' + m.killedBy : ''), cw / 2, pt - (small ? 44 : 56));
    c.fillStyle = '#e5e7eb'; c.font = `${small ? 13 : 15}px system-ui, sans-serif`;
    c.fillText('Respawning in ' + Math.max(0, (m.respawnAt - now) / 1000).toFixed(1) + 's — pick your gun below', cw / 2, pt - (small ? 20 : 26));
  }
  // touch joystick (always visible on phones) + aim thumb
  if (Input.isTouch && m.alive && G.phase === 'playing') {
    const R = Input.STICK_R, s = Input.move;
    const [hx, hy] = Input.home();
    const ox = s ? s.ox : hx, oy = s ? s.oy : hy;
    const bg = c.createRadialGradient(ox, oy, R * 0.2, ox, oy, R * 1.15);
    bg.addColorStop(0, 'rgba(255,255,255,0.04)'); bg.addColorStop(1, s ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.09)');
    c.fillStyle = bg; c.beginPath(); c.arc(ox, oy, R * 1.15, 0, 7); c.fill();
    c.strokeStyle = s ? 'rgba(245,165,36,0.75)' : 'rgba(255,255,255,0.28)'; c.lineWidth = 2.5;
    c.beginPath(); c.arc(ox, oy, R * 1.15, 0, 7); c.stroke();
    let dx = 0, dy = 0, d = 0;
    if (s) { dx = s.x - s.ox; dy = s.y - s.oy; d = Math.hypot(dx, dy); if (d > R) { dx *= R / d; dy *= R / d; } }
    // direction chevrons; the one you push lights up
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2, lit = d > 8 && Math.abs(angDiff(a, Math.atan2(dy, dx))) < Math.PI / 4;
      c.save(); c.translate(ox + Math.cos(a) * R * 0.86, oy + Math.sin(a) * R * 0.86); c.rotate(a);
      c.fillStyle = lit ? 'rgba(245,165,36,0.95)' : 'rgba(255,255,255,0.35)';
      c.beginPath(); c.moveTo(6, 0); c.lineTo(-3, -6); c.lineTo(-3, 6); c.closePath(); c.fill(); c.restore();
    }
    const kx = ox + dx, ky = oy + dy;
    const kg = c.createRadialGradient(kx - 7, ky - 8, 3, kx, ky, 27);
    kg.addColorStop(0, s ? '#fde68a' : 'rgba(255,255,255,0.7)'); kg.addColorStop(1, s ? '#d97706' : 'rgba(160,170,185,0.55)');
    c.fillStyle = 'rgba(0,0,0,0.35)'; c.beginPath(); c.arc(kx + 2, ky + 4, 26, 0, 7); c.fill();
    c.fillStyle = kg; c.beginPath(); c.arc(kx, ky, 26, 0, 7); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 1.5; c.stroke();
    if (!s) { c.fillStyle = 'rgba(255,255,255,0.55)'; c.font = 'bold 10px system-ui, sans-serif'; c.textAlign = 'center'; c.fillText('MOVE', ox, oy + R * 1.15 + 13); }
    if (Input.aim) {
      const a = Input.aim, ax = a.x - a.ox, ay = a.y - a.oy, ad = Math.hypot(ax, ay), kk = ad > R ? R / ad : 1;
      c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = 2; c.beginPath(); c.arc(a.ox, a.oy, R, 0, 7); c.stroke();
      c.fillStyle = 'rgba(255,255,255,0.3)'; c.beginPath(); c.arc(a.ox + ax * kk, a.oy + ay * kk, 20, 0, 7); c.fill();
    }
  }
}
function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

// ================= public API =================
const Game = {
  G, init, me, WEAPONS, PRIMARIES, NADE, cur,
  hostSetup, hostStart, hostEnd, hostBackToLobby, hostToggleTeam, hostRemove, hostOnMessage,
  clientJoined, clientOnMessage,
  reload() { const m = me(); if (m) startReload(m, performance.now()); },
  swap() { const m = me(); if (m && G.phase === 'playing') swapWeapon(m, performance.now()); },
  nade() {
    const m = me(); if (!m) return;
    let tx, ty;
    if (!Input.isTouch && Input.mouse.active) [tx, ty] = toWorld(Input.mouse.x, Input.mouse.y);
    else { tx = m.x + Math.cos(m.a) * 330; ty = m.y + Math.sin(m.a) * 330; }
    throwNade(m, tx, ty);
  },
  setPrimary(w) {
    if (!PRIMARIES.includes(w)) return;
    G.myPrimary = w; localStorage.setItem('ta_primary', w);
    const m = me();
    if (G.role === 'client') { const h = Net.first(); if (h) Net.send(h, { t: 'loadout', w }); }
    else if (m) m.nextPrimary = w;
    if (m && G.phase === 'lobby') m.primary = w;
  },
  leave() { Net.closeAll(); G.phase = 'idle'; G.role = 'none'; G.players.clear(); G.myId = null; G.nades = []; G.lastAlive = null; },
  _internal: { MAP, findPath, los, NAV, dmgAt, hostDamage, cam, Input },
};
window.Game = Game;
