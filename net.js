'use strict';
/* =========================================================================
   Net — offline peer-to-peer networking (WebRTC data channels, no server)
   -------------------------------------------------------------------------
   • No STUN/TURN servers: only local "host" candidates, so it works on a
     phone hotspot with zero internet and zero mobile signal.
   • Signalling is done by hand: the host shows an "invite" QR code, the
     friend scans it and shows back a "reply" QR code. That's it.
   • Two channels per peer: "rel" (reliable, ordered) for events and
     "fast" (unreliable) for 20 Hz position snapshots.
   ========================================================================= */
const Net = (() => {
  const RTC_CFG = { iceServers: [] };          // offline: no STUN, no TURN
  const TAG_V1 = 'TA1';                        // old format: deflated full SDP
  const TAG_V2 = 'TA2';                        // compact format: ~110 chars
  const CODE_RE = /TA[12][A-Za-z0-9_-]{20,}/;  // finds a code inside a link or text
  const peers = new Map();                     // key -> peer (open peers only)
  let seq = 0;
  const handlers = { message() {}, open() {}, close() {}, state() {} };

  function on(ev, fn) { handlers[ev] = fn; }

  // Shared by every transport: ping, open, close. `virtual` peers have no WebRTC
  // connection; their bytes travel some other way (Bluetooth in the app).
  function wirePeer(peer) {
    const key = peer.key;

    const onMsg = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      peer.lastSeen = performance.now();
      if (m.t === '_p') { send(peer, { t: '_q', ts: m.ts }); return; }     // ping → pong
      if (m.t === '_q') { peer.rtt = Math.round(performance.now() - m.ts); return; }
      if (m.t === '_bye') { peer.kill(); return; }
      handlers.message(peer, m);
    };
    peer.onMsg = onMsg;
    const opened = () => {
      if (peer.open || peer.closed) return;
      peer.open = true; peer.lastSeen = performance.now(); peers.set(key, peer);
      if (!peer.viaRelay) closePipe(peer, false);        // direct link works: the relay isn't needed
      send(peer, { t: '_p', ts: performance.now() });
      peer.pingT = setInterval(() => {
        send(peer, { t: '_p', ts: performance.now() });
        // relay / Bluetooth: no answer for 15 s → give up
        if ((peer.viaRelay || peer.virtual) && performance.now() - peer.lastSeen > 15000) dead();
      }, 2000);
      handlers.open(peer);
    };
    peer.opened = opened;

    const dead = () => {
      if (peer.closed) return;
      if (peer.virtual) { try { peer.rel.send(JSON.stringify({ t: '_bye' })); } catch {} }
      peer.closed = true;
      clearInterval(peer.pingT);
      peers.delete(key);
      closePipe(peer, true);
      try { if (peer.pc) peer.pc.close(); } catch {}
      if (peer.onDead) peer.onDead();
      if (peer.open) handlers.close(peer);
    };
    peer.kill = dead;
    return peer;
  }

  function makePeer() {
    const key = 'k' + (++seq);
    const pc = new RTCPeerConnection(RTC_CFG);
    const rel = pc.createDataChannel('rel', { negotiated: true, id: 0 });
    const fast = pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    const peer = wirePeer({ key, pc, rel, fast, open: false, closed: false, pid: null, code: '', rtt: 0, lastSeen: 0, pingT: 0, viaRelay: false, pipe: null });
    const dead = peer.kill;
    rel.onmessage = peer.onMsg;
    fast.onmessage = peer.onMsg;
    rel.onopen = peer.opened;
    // While a relay is on standby a failed direct link isn't the end: the relay takes over.
    const standby = () => peer.pipe && !peer.open;
    rel.onclose = () => { if (!standby() && !peer.viaRelay) dead(); };
    let dcTimer = null;
    pc.onconnectionstatechange = () => {
      if (peer.viaRelay) return;
      const s = pc.connectionState;
      handlers.state(peer, s);
      if (standby() && (s === 'failed' || s === 'disconnected')) return;
      if (s === 'failed' || s === 'closed') dead();
      else if (s === 'disconnected') {
        clearTimeout(dcTimer);           // tunnel blips / hotspot hiccups: give it 10 s to recover
        dcTimer = setTimeout(() => { if (pc.connectionState === 'disconnected') dead(); }, 10000);
      }
    };
    return peer;
  }

  function waitIce(pc, ms = 2500) {
    return new Promise((res) => {
      if (pc.iceGatheringState === 'complete') return res();
      const t = setTimeout(res, ms);
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); }
      });
    });
  }

  // Browsers hide the phone's real LAN address behind a random "xxxx.local"
  // name unless the page is using the camera. Phone hotspots often can't
  // resolve those names, so we keep the camera on while gathering addresses.
  async function withCamera(fn) {
    let stream = null;
    // The QR scanner's camera is still running right after a scan: reuse it.
    // (Stopping and restarting the camera instantly fails on some Androids.)
    const live = typeof QR !== 'undefined' && QR._stream && QR._stream.active;
    if (!live && window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      const ask = navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      stream = await Promise.race([ask.catch(() => null), new Promise((r) => setTimeout(r, 8000, null))]);
      if (!stream) ask.then((s) => s && s.getTracks().forEach((t) => t.stop())).catch(() => {});
    }
    try { return await fn(); }
    finally { if (stream) stream.getTracks().forEach((t) => t.stop()); }
  }

  // ---------- base64url ----------
  function b64u(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // ---------- compact codec: keep only what a data channel needs ----------
  // ice-ufrag, ice-pwd, DTLS fingerprint, setup role, mid and host candidates.
  // The rest of the SDP is rebuilt from a fixed template on the other phone.
  const SETUPS = ['actpass', 'active', 'passive'];
  function ip6Bytes(a) {
    const [h, t] = a.split('::');
    const hp = h ? h.split(':') : [], tp = t !== undefined ? (t ? t.split(':') : []) : null;
    const parts = tp ? [...hp, ...Array(8 - hp.length - tp.length).fill('0'), ...tp] : hp;
    if (parts.length !== 8) return null;
    const out = [];
    for (const p of parts) { const v = parseInt(p || '0', 16); out.push(v >> 8, v & 255); }
    return out;
  }
  function ip6Str(b) {
    const w = [];
    for (let i = 0; i < 16; i += 2) w.push(((b[i] << 8) | b[i + 1]).toString(16));
    return w.join(':');
  }
  function pack(type, sdp) {
    const L = sdp.split(/\r?\n/);
    const get = (p) => { const l = L.find((x) => x.startsWith(p)); return l ? l.slice(p.length).trim() : null; };
    const ufrag = get('a=ice-ufrag:'), pwd = get('a=ice-pwd:'), fp = get('a=fingerprint:'), setup = get('a=setup:'), mid = get('a=mid:');
    if (!ufrag || !pwd || !fp || !setup || mid === null) return null;
    const [algo, hex] = fp.split(' ');
    if (!hex || algo.toLowerCase() !== 'sha-256') return null;
    const fpb = hex.split(':').map((h) => parseInt(h, 16));
    const si = SETUPS.indexOf(setup);
    if (fpb.length !== 32 || si < 0) return null;

    const out = [(type === 'answer' ? 1 : 0) | (si << 1)];
    const str = (s) => { const b = new TextEncoder().encode(s); if (b.length > 255) throw new Error('long'); out.push(b.length, ...b); };
    str(ufrag); str(pwd); str(mid);
    out.push(...fpb);

    const seen = new Set(), cands = [];
    for (const l of L) {
      if (!l.startsWith('a=candidate:')) continue;
      const f = l.slice(12).split(' ');
      if (f[1] !== '1' || (f[2] || '').toLowerCase() !== 'udp' || f[7] !== 'host') continue;
      const k = f[4] + ' ' + f[5];
      if (seen.has(k)) continue;
      seen.add(k); cands.push([f[4], +f[5]]);
    }
    // IPv4 first: that's what phone hotspots hand out.
    cands.sort((a, b) => (/^\d+\.\d+\.\d+\.\d+$/.test(b[0]) ? 1 : 0) - (/^\d+\.\d+\.\d+\.\d+$/.test(a[0]) ? 1 : 0));
    const use = cands.slice(0, 6);
    out.push(use.length);
    for (const [addr, port] of use) {
      let m;
      if ((m = addr.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/))) out.push(4, +m[1], +m[2], +m[3], +m[4]);
      else if ((m = addr.match(/^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/i))) {
        out.push(1);
        const h = m.slice(1).join('');
        for (let i = 0; i < 32; i += 2) out.push(parseInt(h.slice(i, i + 2), 16));
      } else if (addr.includes(':') && ip6Bytes(addr)) out.push(6, ...ip6Bytes(addr));
      else { out.push(0); str(addr); }
      out.push(port >> 8, port & 255);
    }
    return { bytes: new Uint8Array(out), candidates: use.length };
  }
  function unpack(b) {
    let i = 0;
    const b0 = b[i++];
    const type = b0 & 1 ? 'answer' : 'offer', setup = SETUPS[(b0 >> 1) & 3];
    const str = () => { const n = b[i++]; const s = new TextDecoder().decode(b.slice(i, i + n)); i += n; return s; };
    const ufrag = str(), pwd = str(), mid = str();
    const fp = [...b.slice(i, i + 32)].map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join(':'); i += 32;
    const n = b[i++];
    const cands = [];
    for (let k = 0; k < n; k++) {
      const kind = b[i++];
      let addr;
      if (kind === 4) { addr = [b[i], b[i + 1], b[i + 2], b[i + 3]].join('.'); i += 4; }
      else if (kind === 1) {
        const h = [...b.slice(i, i + 16)].map((x) => x.toString(16).padStart(2, '0')).join(''); i += 16;
        addr = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`;
      } else if (kind === 6) { addr = ip6Str(b.slice(i, i + 16)); i += 16; }
      else addr = str();
      const port = (b[i] << 8) | b[i + 1]; i += 2;
      cands.push(`a=candidate:${k + 1} 1 udp ${2122260223 - k} ${addr} ${port} typ host generation 0`);
    }
    if (i > b.length) throw new Error('Code is cut off. Scan it again.');
    const sid = String(Date.now()) + String((Math.random() * 1e6) | 0);
    const sdp = [
      'v=0', `o=- ${sid} 2 IN IP4 127.0.0.1`, 's=-', 't=0 0', `a=group:BUNDLE ${mid}`,
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
      ...cands,
      `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${fp}`,
      `a=setup:${setup}`, `a=mid:${mid}`, 'a=sctp-port:5000', 'a=max-message-size:262144', '',
    ].join('\r\n');
    return { t: type === 'offer' ? 'o' : 'a', s: sdp };
  }

  // Fallback for browsers whose SDP doesn't fit the compact format.
  function slimSdp(sdp) {
    return sdp.split('\r\n').filter((l) =>
      !l.startsWith('a=extmap-allow-mixed') && !l.startsWith('a=msid-semantic') &&
      !(l.startsWith('a=candidate') && / tcp /i.test(l))).join('\r\n');
  }
  async function encode(type, sdp) {
    let packed = null;
    try { packed = pack(type, sdp); } catch {}
    if (packed) {
      if (!packed.candidates) throw new Error('NO_NETWORK');
      return TAG_V2 + b64u(packed.bytes);
    }
    const json = JSON.stringify({ t: type === 'offer' ? 'o' : 'a', s: slimSdp(sdp) });
    if ('CompressionStream' in window) {
      const cs = new CompressionStream('deflate-raw');
      const buf = await new Response(new Blob([json]).stream().pipeThrough(cs)).arrayBuffer();
      return TAG_V1 + 'Z' + b64u(new Uint8Array(buf));
    }
    return TAG_V1 + 'P' + b64u(new TextEncoder().encode(json));
  }
  function extract(text) {
    const m = String(text || '').replace(/\s+/g, '').match(CODE_RE);
    return m ? m[0] : null;
  }
  async function decode(text) {
    const code = extract(text);
    if (!code) throw new Error('That is not a Tunnel Arena code.');
    if (code.startsWith(TAG_V2)) {
      try { return unpack(unb64u(code.slice(3))); }
      catch { throw new Error('That code is damaged or incomplete. Scan it again.'); }
    }
    const kind = code[3];
    const bytes = unb64u(code.slice(4));
    let json;
    if (kind === 'Z') {
      const ds = new DecompressionStream('deflate-raw');
      json = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).text();
    } else if (kind === 'P') json = new TextDecoder().decode(bytes);
    else throw new Error('Unknown code format.');
    return JSON.parse(json);
  }
  async function kindOf(text) { try { return (await decode(text)).t; } catch { return null; } }

  const noNet = (e) => (e && e.message === 'NO_NETWORK'
    ? new Error('This phone is not on any Wi-Fi. Turn on the hotspot (host) or join it (friends), then try again.')
    : e);

  // ---------- signalling steps ----------
  // HOST step 1: create an invite for ONE friend
  async function createInvite() {
    const peer = makePeer();
    try {
      await withCamera(async () => {
        await peer.pc.setLocalDescription(await peer.pc.createOffer());
        await waitIce(peer.pc);
      });
      peer.code = await encode('offer', peer.pc.localDescription.sdp);
    } catch (e) { peer.kill(); throw noNet(e); }
    return peer;
  }
  // FRIEND step 2: read the invite, produce a reply
  async function acceptInvite(text) {
    const o = await decode(text);
    if (o.t !== 'o') throw new Error('That is a reply code. Scan the HOST\'s invite instead.');
    const peer = makePeer();
    try {
      await peer.pc.setRemoteDescription({ type: 'offer', sdp: o.s });
      await withCamera(async () => {
        // Make the HOST start the secure (DTLS) handshake. Otherwise this phone
        // starts it as soon as it can reach the host, before the host even has
        // our reply; the host drops it and the retries back off to 10–60 s.
        const ans = await peer.pc.createAnswer();
        try { await peer.pc.setLocalDescription({ type: 'answer', sdp: ans.sdp.replace(/a=setup:active/g, 'a=setup:passive') }); }
        catch { await peer.pc.setLocalDescription(ans); }
        await waitIce(peer.pc);
      });
      peer.code = await encode('answer', peer.pc.localDescription.sdp);
      peer.inviteCode = extract(text);
    } catch (e) { peer.kill(); throw noNet(e); }
    return peer;
  }
  // HOST step 3: read the friend's reply → connection opens
  async function acceptReply(peer, text) {
    const a = await decode(text);
    if (a.t !== 'a') throw new Error('That is an invite code. Scan your friend\'s REPLY instead.');
    await peer.pc.setRemoteDescription({ type: 'answer', sdp: a.s });
  }

  // A link the phone's normal camera app can open too (fallback when the
  // in-game camera is blocked). The code rides in the #hash, never sent anywhere.
  function link(code) {
    if (!/^https?:$/.test(location.protocol)) return code;
    return location.origin + location.pathname + '#c=' + code;
  }

  // ---------- optional relay (one-scan pairing) ----------
  // When the game is loaded from a server that answers ./__pair (tools/dev-server.mjs
  // does), the friend's reply is passed to the host through that server, so only the
  // friend has to scan. Offline in the tunnel there is no server: the probe fails and
  // the normal two-way QR flow is used.
  let relayOk = null;
  // never let a dead network (tunnel, no internet) hang the pairing screens
  const withTimeout = (ms) => {
    if (AbortSignal.timeout) return { signal: AbortSignal.timeout(ms) };
    const c = new AbortController(); setTimeout(() => c.abort(), ms); return { signal: c.signal };
  };
  const relayUrl = (code) => './__pair?k=' + encodeURIComponent(code.slice(-24));
  async function relayAvailable() {
    if (relayOk === null) {
      try {
        const r = await fetch('./__pair?k=probe', { cache: 'no-store', ...withTimeout(3000) });
        relayOk = r.headers.get('x-pair') === '1';
      } catch { relayOk = false; }
    }
    return relayOk;
  }
  async function relayPost(inviteCode, replyCode) {
    if (!inviteCode || !(await relayAvailable())) return false;
    try { return (await fetch(relayUrl(inviteCode), { method: 'POST', body: replyCode, ...withTimeout(5000) })).ok; } catch { return false; }
  }
  // HOST: wait for the reply to the given invite. Returns a stop() function.
  function relayWait(inviteCode, onReply) {
    let stopped = false;
    (async () => {
      if (!(await relayAvailable())) return;
      while (!stopped) {
        try {
          const r = await fetch(relayUrl(inviteCode) + '&wait=1', { cache: 'no-store', ...withTimeout(30000) });
          if (r.status === 200) {
            const code = await r.text();
            if (!stopped) { stopped = true; onReply(code); }
            return;
          }
          await new Promise((res) => setTimeout(res, 300));
        } catch { await new Promise((res) => setTimeout(res, 2000)); }
      }
    })();
    return () => { stopped = true; };
  }

  // ---------- internet relay fallback ----------
  // Some Wi-Fi (trains, cafés, offices) blocks phones from talking to each other,
  // so the direct link never opens even though both phones are "on the same Wi-Fi".
  // While online, the game then travels through our server instead:
  //  • the friend keeps a standby stream open from the moment it replies,
  //  • if the host's direct link isn't up after a few seconds the host joins the
  //    same stream; the server tells both sides "up" and both switch over.
  const pipeKey = (inviteCode) => inviteCode.slice(4, 44).replace(/[^\w-]/g, '');
  const pipeUrl = (p) => './__pipe?k=' + encodeURIComponent(p.key) + '&s=' + p.side;
  function openPipe(peer, inviteCode, side) {
    if (peer.pipe || peer.closed || typeof EventSource === 'undefined') return false;
    const p = peer.pipe = { key: pipeKey(inviteCode), side, q: [], busy: false, downT: 0, es: null };
    if (p.key.length < 16) { peer.pipe = null; return false; }
    p.es = new EventSource(pipeUrl(p));
    p.es.onmessage = (e) => {
      let d; try { d = JSON.parse(e.data); } catch { return; }
      if (Array.isArray(d)) {
        if (peer.viaRelay) for (const s of d) if (typeof s === 'string') peer.onMsg({ data: s });
        return;
      }
      if (d._ === 'up') {
        clearTimeout(p.downT);
        if (!peer.viaRelay && !peer.closed) switchToRelay(peer);
      } else if (d._ === 'down' && peer.viaRelay) {
        clearTimeout(p.downT);                       // friend's stream dropped: 10 s to come back
        p.downT = setTimeout(() => peer.kill(), 10000);
      }
    };
    return true;
  }
  function switchToRelay(peer) {
    const wasOpen = peer.open;
    peer.viaRelay = true;
    try { peer.pc.close(); } catch {}
    const chan = (fast) => ({
      readyState: 'open',
      send(s) {
        const p = peer.pipe; if (!p) return;
        // unreliable channel: only the newest message of each kind matters
        if (fast) { const t = s.slice(0, 12); p.q = p.q.filter((b) => !(b.fast && b.s.slice(0, 12) === t)); }
        p.q.push({ s, fast });
        if (p.q.length > 400) p.q.splice(0, p.q.length - 400);
        flushPipe(peer);
      },
    });
    peer.rel = chan(false); peer.fast = chan(true);
    handlers.state(peer, 'relay');
    if (!wasOpen) peer.opened();
  }
  async function flushPipe(peer) {
    const p = peer.pipe;
    if (!p || p.busy || !p.q.length) return;
    p.busy = true;
    const batch = p.q; p.q = [];
    try {
      const r = await fetch(pipeUrl(p), { method: 'POST', body: JSON.stringify(batch.map((b) => b.s)), ...withTimeout(8000) });
      if (!r.ok) throw new Error(r.status);
    } catch {
      if (peer.pipe !== p) return;
      p.q = batch.filter((b) => !b.fast).concat(p.q);             // resend the important ones
      await new Promise((r) => setTimeout(r, 500));
    }
    p.busy = false;
    if (peer.pipe === p) flushPipe(peer);
  }
  function closePipe(peer, bye) {
    const p = peer.pipe; if (!p) return;
    peer.pipe = null;
    clearTimeout(p.downT);
    try { p.es.close(); } catch {}
    if (bye && peer.viaRelay) fetch(pipeUrl(p), { method: 'POST', body: JSON.stringify([JSON.stringify({ t: '_bye' })]), keepalive: true }).catch(() => {});
  }
  // FRIEND: right after replying, wait on the relay in case the direct link is blocked.
  async function relayStandby(peer) {
    if (!peer.inviteCode || !(await relayAvailable())) return false;
    return openPipe(peer, peer.inviteCode, 'f');
  }
  // HOST: the direct link didn't open in time → move this friend onto the relay.
  async function relayFallback(peer) {
    if (peer.open || peer.closed || !peer.code || !(await relayAvailable())) return false;
    return openPipe(peer, peer.code, 'h');
  }
  const isRelayed = (peer) => !!(peer && peer.viaRelay);

  // ---------- a peer over any other link (Bluetooth mesh in the app) ----------
  // sendFn(text) carries the bytes; feed what arrives into peer.onMsg({data}).
  // Call peer.opened() once both sides are ready.
  function attach(sendFn, onDead) {
    const ch = { readyState: 'open', send: sendFn };
    return wirePeer({ key: 'v' + (++seq), pc: null, rel: ch, fast: ch, virtual: true, onDead, open: false, closed: false,
      pid: null, code: '', rtt: 0, lastSeen: 0, pingT: 0, viaRelay: false, pipe: null });
  }

  // ---------- sending ----------
  function send(peer, msg, fast = false) {
    const ch = fast ? peer.fast : peer.rel;
    if (ch.readyState === 'open') { try { ch.send(JSON.stringify(msg)); } catch {} }
  }
  function broadcast(msg, fast = false, except = null) {
    if (!peers.size) return;
    const s = JSON.stringify(msg);
    for (const p of peers.values()) {
      if (p === except) continue;
      const ch = fast ? p.fast : p.rel;
      if (ch.readyState === 'open') { try { ch.send(s); } catch {} }
    }
  }
  function first() { return peers.values().next().value || null; }
  function count() { return peers.size; }
  function byPid(pid) { for (const p of peers.values()) if (p.pid === pid) return p; return null; }
  function closeAll() {
    for (const p of [...peers.values()]) {
      if (p.virtual) { try { p.rel.send(JSON.stringify({ t: '_bye' })); } catch {} if (p.onDead) p.onDead(); }
      p.closed = true; clearInterval(p.pingT); closePipe(p, true); try { if (p.pc) p.pc.close(); } catch {}
    }
    peers.clear();
  }

  return { on, createInvite, acceptInvite, acceptReply, attach, send, broadcast, first, count, byPid, closeAll, peers,
    extract, kindOf, link, relayAvailable, relayPost, relayWait, relayStandby, relayFallback, isRelayed, get relayOk() { return relayOk === true; }, _codec: { pack, unpack, encode, decode } };
})();

/* =========================================================================
   QR helpers — draw (qrcode-generator) and scan (BarcodeDetector + jsQR)
   ========================================================================= */
const QR = {
  draw(canvas, text) {
    let qr;
    for (const ec of ['M', 'L']) {            // M survives glare/scratches better; L if it won't fit
      try { qr = qrcode(0, ec); qr.addData(text, 'Byte'); qr.make(); break; } catch { qr = null; }
    }
    if (!qr) throw new Error('Code too long for a QR. Use Share or Copy instead.');
    const n = qr.getModuleCount(), margin = 4, cell = Math.max(6, Math.ceil(720 / (n + margin * 2)));
    const size = (n + margin * 2) * cell;
    canvas.width = canvas.height = size;
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, size, size);
    c.fillStyle = '#000';
    for (let r = 0; r < n; r++)
      for (let col = 0; col < n; col++)
        if (qr.isDark(r, col)) c.fillRect((col + margin) * cell, (r + margin) * cell, cell, cell);
  },

  canUseCamera() {
    return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  },

  _stream: null, _raf: 0,
  async scan(video, onResult, onError) {
    this.stop();
    if (!this.canUseCamera()) {
      onError(window.isSecureContext
        ? 'This browser has no camera access. Use the phone\'s camera app, or Share / paste the code.'
        : 'The camera only works on the https:// version of the game. Use the phone\'s camera app, or Share / paste the code.');
      return;
    }
    try {
      this._stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
      });
    } catch (e) {
      onError(e && e.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow it in the browser\'s site settings, or Share / paste the code.'
        : 'Could not start the camera. Use the phone\'s camera app, or Share / paste the code.');
      return;
    }
    const track = this._stream.getVideoTracks()[0];
    try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch {}
    video.srcObject = this._stream;
    video.setAttribute('playsinline', '');
    video.muted = true;
    await video.play().catch(() => {});

    // BarcodeDetector exists on many Androids but sometimes can't read QR codes
    // (no Play Services). Only trust it if it says so, and run jsQR as backup anyway.
    let detector = null;
    if ('BarcodeDetector' in window) {
      try {
        const f = await BarcodeDetector.getSupportedFormats();
        if (f.includes('qr_code')) detector = new BarcodeDetector({ formats: ['qr_code'] });
      } catch {}
    }
    const cv = document.createElement('canvas');
    const cx = cv.getContext('2d', { willReadFrequently: true });
    let busy = false, frame = 0;
    const readJsQR = (crop) => {
      if (!window.jsQR) return null;
      const w = video.videoWidth, h = video.videoHeight;
      if (!w || !h) return null;
      let sx = 0, sy = 0, sw = w, sh = h;
      if (crop) { const s = Math.min(w, h) * 0.75; sx = (w - s) / 2; sy = (h - s) / 2; sw = sh = s; }
      const scale = Math.min(1, 720 / Math.max(sw, sh));
      cv.width = Math.round(sw * scale); cv.height = Math.round(sh * scale);
      cx.drawImage(video, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      const img = cx.getImageData(0, 0, cv.width, cv.height);
      const r = jsQR(img.data, cv.width, cv.height, { inversionAttempts: 'attemptBoth' });
      return r ? r.data : null;
    };
    const tick = async () => {
      if (!this._stream) return;
      if (!busy && video.readyState >= 2) {
        busy = true; frame++;
        try {
          let text = null;
          if (detector) { const r = await detector.detect(video); if (r.length) text = r[0].rawValue; }
          if (!text && (!detector || frame % 3 === 0)) text = readJsQR(frame % 2 === 0);
          const code = text && Net.extract(text);
          if (code && this._stream) { if (navigator.vibrate) navigator.vibrate(60); onResult(code); return; }
        } catch {}
        busy = false;
      }
      this._raf = requestAnimationFrame(tick);
    };
    tick();
  },
  stop() {
    cancelAnimationFrame(this._raf);
    if (this._stream) { this._stream.getTracks().forEach((t) => t.stop()); this._stream = null; }
  },
};

/* =========================================================================
   Hub — "Nearby players" while online (server: tools/hub.mjs)
   -------------------------------------------------------------------------
   Everyone with the game open on the same Wi-Fi (same public address) sees
   each other: name, what they're doing, a room code when hosting. They can
   wave, chat, and ask to join. Offline (in the tunnel) this simply stays off
   and the hotspot + QR flow is used.
   ========================================================================= */
const Hub = (() => {
  const on = { list() {}, msg() {}, room() {}, status() {} };
  let id = sessionStorage.getItem('ta_hub');
  if (!id) { id = 'u' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join(''); sessionStorage.setItem('ta_hub', id); }
  let es = null, live = false, list = [], room = null, pid = null;   // pid: our public id
  const state = { n: '', st: 'menu' };
  const url = './__hub?id=' + id;
  const post = (body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  async function start() {
    if (es || typeof EventSource === 'undefined' || location.protocol === 'file:') return;
    if (!(await Net.relayAvailable())) { on.status(false); return; }
    es = new EventSource(url);
    es.onopen = () => { live = true; on.status(true); push(); };
    es.onerror = () => { if (live) { live = false; on.status(false); } };
    es.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'list') { list = m.l.filter((p) => p.id !== pid); on.list(list); }
      else if (m.t === 'me') { room = m.room; pid = m.pid; list = list.filter((p) => p.id !== pid); on.room(room); }
      else if (m.t === 'msg' && m.d && typeof m.d === 'object') on.msg(m);
    };
  }
  let pushT = 0;
  function push() {
    clearTimeout(pushT);
    pushT = setTimeout(async () => {
      if (!live) return;
      try {
        const r = await post({ set: state });
        if (r.ok) { const j = await r.json(); if (j.room !== room) { room = j.room; on.room(room); } }
      } catch {}
    }, 120);
  }
  function set(patch) {
    let changed = false;
    for (const k in patch) if (state[k] !== patch[k]) { state[k] = patch[k]; changed = true; }
    if (changed) push();
  }
  async function send(to, d) { if (!live) return false; try { return (await post({ to, d })).ok; } catch { return false; } }
  async function sendRoom(code, d) { if (!live) return false; try { return (await post({ room: String(code), d })).ok; } catch { return false; } }
  async function chat(d) { if (!live) return false; try { return (await post({ all: 1, d })).ok; } catch { return false; } }
  return {
    on(ev, fn) { on[ev] = fn; }, start, set, send, sendRoom, chat,
    get live() { return live; }, get list() { return list; }, get room() { return room; }, get pid() { return pid; },
  };
})();
