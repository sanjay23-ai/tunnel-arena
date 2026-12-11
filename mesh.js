'use strict';
/* =========================================================================
   Mesh — people nearby, channels and direct messages
   -------------------------------------------------------------------------
   One API, three ways to reach people:
   • bt  : the Android app. Bluetooth / Wi-Fi Direct (Google Nearby
           Connections), no internet. Phones link to the phones around them
           and pass messages on (up to 4 hops), so a whole carriage connects.
   • hub : the website while online. Everyone on the same Wi-Fi (server side,
           tools/hub.mjs).
   • sim : ?sim=<name> in a browser. Fakes Bluetooth between tabs, for tests.
   ========================================================================= */
const Mesh = (() => {
  const on = { people() {}, msg() {}, status() {} };
  const native = window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform();
  const simName = new URLSearchParams(location.search).get('sim');
  const kind = native ? 'bt' : simName ? 'sim' : 'hub';
  const isBt = kind !== 'hub';                       // sim behaves exactly like bt

  // ---------------- profile: the "login". Stays on this phone. ----------------
  const PKEY = 'ta_profile' + (simName ? '_sim_' + simName : '');
  const AVATARS = ['🦊', '🐼', '🐯', '🐸', '🐙', '🦄', '🐵', '🐧', '🐨', '🦁', '🐺', '🐲'];
  const COLORS = ['#f5a524', '#60a5fa', '#f87171', '#4ade80', '#c084fc', '#fb923c', '#22d3ee', '#facc15'];
  const rid = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => (b % 36).toString(36)).join('');
  let profile = null;
  try { profile = JSON.parse(localStorage.getItem(PKEY)); } catch {}
  const hasProfile = !!(profile && profile.uid && profile.n);
  if (!profile || !profile.uid) profile = { uid: 'u' + rid(9), n: '', e: AVATARS[Math.random() * AVATARS.length | 0], c: COLORS[Math.random() * COLORS.length | 0], s: '' };
  const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f<>|]/g, '').trim().slice(0, n);
  function setProfile(p) {
    profile = { ...profile, n: clean(p.n ?? profile.n, 14), e: AVATARS.includes(p.e) ? p.e : profile.e,
      c: COLORS.includes(p.c) ? p.c : profile.c, s: clean(p.s ?? profile.s, 40) };
    localStorage.setItem(PKEY, JSON.stringify(profile));
    announce();
  }
  let st = 'menu', room = null;                      // what I'm doing: menu | host | join | play
  const pub = () => ({ uid: profile.uid, n: profile.n || 'Player', e: profile.e, c: profile.c, s: profile.s, st, room: st === 'host' ? room : undefined });

  // ---------------- people ----------------
  const people = new Map();   // uid → { uid,n,e,c,s,st,room, hops, ep, t }
  let live = false, statusText = '', peopleT = 0;
  const emitPeople = () => { clearTimeout(peopleT); peopleT = setTimeout(() => { if (isBt && N && live) btStatus(); on.people(list()); }, 60); };
  function list() {
    return [...people.values()].filter((p) => p.uid !== profile.uid)
      .sort((a, b) => (b.st === 'host') - (a.st === 'host') || a.hops - b.hops || a.n.localeCompare(b.n));
  }
  function status(isLive, text) { live = isLive; statusText = text; on.status({ live, text, kind }); }

  // =====================================================================
  //  Bluetooth mesh (bt / sim)
  // =====================================================================
  const TTL = 4, MAX_LINKS = 6, PRES_MS = 15000, GONE_MS = 50000;
  const links = new Map();    // endpoint → { uid }
  const found = new Map();    // endpoint → uid (discovered, maybe not linked)
  const seenIds = new Map();  // flood message id → time (dedupe)
  const games = new Map();    // uid → Net peer (a game running over this link)
  let N = null;               // the Nearby plugin (real or simulated)

  const epOf = (uid) => { for (const [ep, l] of links) if (l.uid === uid) return ep; return null; };
  const uidFromName = (name) => String(name || '').split('|')[0];
  function wire(ep, obj) { if (N) N.send({ ids: [ep], data: JSON.stringify(obj) }).catch(() => {}); }
  function flood(d, to = null, except = null) {
    const id = rid(10);
    seenIds.set(id, Date.now());
    const f = { k: 'f', id, ttl: TTL, o: profile.uid, d };
    if (to) f.to = to;
    const ids = [...links.keys()].filter((e) => e !== except);
    if (!ids.length) return false;
    N.send({ ids, data: JSON.stringify(f) }).catch(() => {});
    return true;
  }
  function presence() { if (links.size) flood({ k: 'pres', p: pub() }); }
  function seePerson(p, hops, ep) {
    if (!p || typeof p.uid !== 'string' || p.uid === profile.uid) return;
    const old = people.get(p.uid);
    // keep the shortest route we know
    if (old && old.hops < hops && Date.now() - old.t < GONE_MS && !(old.ep && !links.has(old.ep))) { old.t = Date.now(); return; }
    people.set(p.uid, { uid: p.uid, n: clean(p.n, 14) || 'Player', e: AVATARS.includes(p.e) ? p.e : '🙂', c: COLORS.includes(p.c) ? p.c : '#94a0b2',
      s: clean(p.s, 40), st: ['menu', 'host', 'join', 'play'].includes(p.st) ? p.st : 'menu', room: /^\d{4}$/.test(p.room) ? p.room : null,
      hops, ep: hops === 1 ? ep : null, t: Date.now() });
    emitPeople();
  }
  function onFrame(ep, raw) {
    let f; try { f = JSON.parse(raw); } catch { return; }
    if (!f || typeof f !== 'object') return;
    const link = links.get(ep);
    if (f.k === 'hi') {                                  // first thing a new neighbour says
      if (link) link.uid = f.p && f.p.uid;
      seePerson(f.p, 1, ep);
      return;
    }
    if (f.k === 'g') {                                   // game traffic, neighbour to neighbour
      const peer = link && games.get(link.uid);
      if (peer && typeof f.s === 'string') peer.onMsg({ data: f.s });
      return;
    }
    if (f.k !== 'f' || typeof f.id !== 'string' || seenIds.has(f.id)) return;
    seenIds.set(f.id, Date.now());
    if (seenIds.size > 3000) for (const k of [...seenIds.keys()].slice(0, 1000)) seenIds.delete(k);
    const hops = TTL - (f.ttl | 0) + 1;
    const d = f.d || {};
    if (d.k === 'pres') seePerson(d.p, hops, ep);
    else if (!f.to || f.to === profile.uid) {
      const from = people.get(f.o) || { uid: f.o, n: 'Someone', e: '🙂', c: '#94a0b2' };
      on.msg(from, d, !f.to);
    }
    if (f.to === profile.uid) return;                    // it was for me: don't pass it on
    if ((f.ttl | 0) > 1) {
      const ids = [...links.keys()].filter((e) => e !== ep);
      if (ids.length) N.send({ ids, data: JSON.stringify({ ...f, ttl: (f.ttl | 0) - 1 }) }).catch(() => {});
    }
  }
  function linkUp(ep, name) {
    links.set(ep, { uid: uidFromName(name) });
    wire(ep, { k: 'hi', p: pub() });
    setTimeout(presence, 300);
    btStatus();
  }
  function linkDown(ep) {
    const l = links.get(ep);
    links.delete(ep);
    if (l) {
      const g = games.get(l.uid);
      if (g) { games.delete(l.uid); g.kill(); }
      const p = people.get(l.uid);
      if (p && p.ep === ep) people.delete(l.uid);      // they'll come back via presence if still reachable
    }
    emitPeople(); btStatus();
  }
  function maybeConnect(ep, uid) {
    if (links.has(ep) || links.size >= MAX_LINKS || !uid || uid === profile.uid) return;
    // Both phones see each other; the smaller id asks, the other one waits a bit.
    const delay = profile.uid < uid ? 0 : 4000 + Math.random() * 2000;
    setTimeout(() => { if (found.get(ep) === uid && !links.has(ep) && links.size < MAX_LINKS) N.connect({ id: ep }).catch(() => {}); }, delay);
  }
  function btStatus() {
    const n = list().length;
    status(true, n ? `Bluetooth · ${n} nearby` : 'Bluetooth · searching…');
  }
  const BT_ERR = {
    PERMISSION: 'Allow "Nearby devices" so the app can find people around you.',
    BLUETOOTH_OFF: 'Turn on Bluetooth to find people nearby.',
  };
  async function startBt() {
    N = kind === 'bt' ? Capacitor.registerPlugin('Nearby') : SimNearby;
    N.addListener('found', (e) => { found.set(e.id, uidFromName(e.name)); maybeConnect(e.id, uidFromName(e.name)); });
    N.addListener('lost', (e) => { found.delete(e.id); });
    N.addListener('connected', (e) => linkUp(e.id, e.name || ''));
    N.addListener('disconnected', (e) => linkDown(e.id));
    N.addListener('failed', () => {});
    N.addListener('message', (e) => onFrame(e.id, e.data));
    N.addListener('state', (e) => { if (e.error) status(false, BT_ERR[e.error] || 'Bluetooth: ' + e.error); });
    try {
      status(false, 'Starting Bluetooth…');
      await N.start({ name: profile.uid + '|' + (profile.n || 'Player') });
      btStatus();
    } catch (e) {
      status(false, BT_ERR[e && e.code] || BT_ERR[e && e.message] || ('Bluetooth unavailable: ' + (e && e.message || e)));
      return false;
    }
    setInterval(() => {                                // presence + forget people who left
      presence();
      const now = Date.now();
      for (const [uid, p] of people) if (!p.ep && now - p.t > GONE_MS) people.delete(uid);
      for (const [id, t] of seenIds) if (now - t > 120000) seenIds.delete(id);
      for (const [ep, uid] of found) maybeConnect(ep, uid);   // retry a failed connect or a dropped link
      emitPeople(); btStatus();
    }, PRES_MS);
    return true;
  }

  // =====================================================================
  //  Online hub (website)
  // =====================================================================
  function startHub() {
    if (typeof Hub === 'undefined') return false;
    Hub.on('status', (ok) => { status(ok, ok ? 'Online · people on this Wi-Fi' : 'Offline · use a hotspot + QR to play'); emitPeople(); });
    Hub.on('room', (r) => { room = r; on.status({ live, text: statusText, kind }); });
    Hub.on('list', (l) => {
      people.clear();
      for (const p of l) {
        const x = p.p || {};
        people.set(p.id, { uid: p.id, n: p.n || 'Player', e: AVATARS.includes(x.e) ? x.e : '🙂', c: COLORS.includes(x.c) ? x.c : '#94a0b2',
          s: clean(x.s, 40), st: p.st, room: p.room, hops: 1, ep: null, t: Date.now() });
      }
      emitPeople();
    });
    Hub.on('msg', (m) => {
      const from = people.get(m.from) || { uid: m.from, n: m.n || 'Someone', e: '🙂', c: '#94a0b2' };
      on.msg(from, m.d, !!m.all);
    });
    Hub.start();
    announce();
    return true;
  }

  // ---------------- shared API ----------------
  function announce() {
    if (kind === 'hub') { if (typeof Hub !== 'undefined') Hub.set({ n: profile.n || 'Player', st, p: { e: profile.e, c: profile.c, s: profile.s } }); return; }
    if (N && links.size) { for (const ep of links.keys()) wire(ep, { k: 'hi', p: pub() }); presence(); }
  }
  let started = false;
  async function start() {
    if (started) return; started = true;
    if (isBt) return startBt();
    return startHub();
  }
  function setState(s) {
    if (s === st) return;
    st = s;
    // Bluetooth: the host makes its own 4-digit room code (kept for this visit); the website gets one from the server.
    if (isBt && s === 'host' && !room) room = String(1000 + Math.floor(Math.random() * 9000));
    announce();
  }
  async function send(uid, d) {
    if (kind === 'hub') return Hub.send(uid, d);
    if (!N || !links.size) return false;
    const ep = epOf(uid);
    if (ep) { wire(ep, { k: 'f', id: rid(10), ttl: 1, o: profile.uid, to: uid, d }); return true; }
    return flood(d, uid);                               // further away: pass it along the mesh
  }
  async function broadcast(d) {
    if (kind === 'hub') return Hub.chat(d);
    return N ? flood(d) : false;
  }
  // Games over Bluetooth run neighbour to neighbour (lowest lag).
  const canGame = (uid) => kind === 'hub' || !!epOf(uid);
  function gameAttach(uid, peer) {
    games.set(uid, peer);
    return (s) => { const ep = epOf(uid); if (ep) wire(ep, { k: 'g', s }); };
  }
  function gameDetach(uid, peer) { if (games.get(uid) === peer) games.delete(uid); }

  return {
    kind, isBt, AVATARS, COLORS, hasProfile,
    get profile() { return { ...profile }; }, setProfile,
    on(ev, fn) { on[ev] = fn; }, start, setState, send, broadcast, canGame, gameAttach, gameDetach,
    get people() { return list(); }, get live() { return live; }, get statusText() { return statusText; },
    get room() { return room; },
    sendRoom: (code, d) => (kind === 'hub' ? Hub.sendRoom(code, d) : Promise.resolve(false)),
    _links: links,
  };
})();

/* Fake Nearby plugin for tests (?sim=<name>): tabs of the same browser find and
   connect to each other through a BroadcastChannel, like phones over Bluetooth.
   ?sim=<name>&near=<a>,<b> limits who this tab can "hear" (to test hops). */
const SimNearby = (() => {
  if (typeof BroadcastChannel === 'undefined') return null;
  const qs = new URLSearchParams(location.search);
  const me = qs.get('sim');
  const near = qs.get('near') ? qs.get('near').split(',') : null;
  const ep = 'E' + Math.random().toString(36).slice(2, 7);
  const bc = new BroadcastChannel('ta-sim-nearby');
  const L = {};
  const emit = (ev, o) => (L[ev] || []).forEach((f) => f(o));
  let name = '', running = false;
  const conn = new Set(), seen = new Set();
  const hears = (sim) => !near || near.includes(sim);
  const post = (m) => bc.postMessage({ ...m, from: ep, sim: me });
  bc.onmessage = ({ data: m }) => {
    if (!running || m.from === ep || !hears(m.sim)) return;
    if (m.t === 'adv') { if (!seen.has(m.from)) { seen.add(m.from); emit('found', { id: m.from, name: m.name }); } if (!m.reply) post({ t: 'adv', name, reply: true }); }
    if (m.to !== ep) return;
    if (m.t === 'req') { conn.add(m.from); post({ t: 'ok', to: m.from, name }); emit('connected', { id: m.from, name: m.name }); }
    if (m.t === 'ok') { conn.add(m.from); emit('connected', { id: m.from, name: m.name }); }
    if (m.t === 'data' && conn.has(m.from)) emit('message', { id: m.from, data: m.data });
    if (m.t === 'bye' && conn.delete(m.from)) emit('disconnected', { id: m.from });
  };
  addEventListener('pagehide', () => { for (const c of conn) post({ t: 'bye', to: c }); });
  return {
    addListener(ev, f) { (L[ev] = L[ev] || []).push(f); },
    async start(o) { name = o.name; running = true; post({ t: 'adv', name }); setInterval(() => post({ t: 'adv', name, reply: true }), 3000); return { running: true }; },
    async connect(o) { post({ t: 'req', to: o.id, name }); },
    async disconnect(o) { if (conn.delete(o.id)) { post({ t: 'bye', to: o.id }); emit('disconnected', { id: o.id }); } },
    async send(o) { for (const id of o.ids) if (conn.has(id)) bc.postMessage({ t: 'data', from: ep, sim: me, to: id, data: o.data }); },
  };
})();
