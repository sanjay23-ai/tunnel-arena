// Injected by tools/dev-server.mjs only. Reports what happens on a phone back to the PC.
(() => {
  const dev = sessionStorage.ta_dev || (sessionStorage.ta_dev = Math.random().toString(36).slice(2, 6));
  const q = [];
  const log = (kind, msg) => { q.push({ dev, t: Math.round(performance.now()), kind, msg }); };
  const flush = () => {
    if (!q.length) return;
    const body = JSON.stringify(q.splice(0));
    fetch('/__log', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'application/json' } }).catch(() => {});
  };
  setInterval(flush, 1000);
  addEventListener('pagehide', flush);

  log('env', {
    ua: navigator.userAgent, screen: `${screen.width}x${screen.height}`, view: `${innerWidth}x${innerHeight}`, dpr: devicePixelRatio,
    secure: isSecureContext, gum: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    barcode: 'BarcodeDetector' in window, standalone: matchMedia('(display-mode: standalone)').matches,
    swControlled: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
  });
  if ('BarcodeDetector' in window) BarcodeDetector.getSupportedFormats().then((f) => log('barcodeFormats', f.join(','))).catch((e) => log('barcodeFormats', 'ERR ' + e));

  addEventListener('error', (e) => log('ERROR', `${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno}:${e.colno}`));
  addEventListener('unhandledrejection', (e) => log('REJECTION', String(e.reason && (e.reason.stack || e.reason.message) || e.reason)));
  addEventListener('orientationchange', () => setTimeout(() => log('orientation', `${innerWidth}x${innerHeight}`), 300));

  // camera
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      const t0 = performance.now();
      log('camera.request', JSON.stringify(c && c.video));
      try {
        const s = await gum(c);
        const tr = s.getVideoTracks()[0];
        const st = tr && tr.getSettings ? tr.getSettings() : {};
        log('camera.ok', `${Math.round(performance.now() - t0)}ms ${tr && tr.label} ${st.width}x${st.height} facing=${st.facingMode}`);
        return s;
      } catch (e) { log('camera.FAIL', `${e.name}: ${e.message} after ${Math.round(performance.now() - t0)}ms`); throw e; }
    };
  }

  // WebRTC
  const kindOf = (addr) => /\.local$/.test(addr) ? 'mdns' : /^\d+\.\d+\.\d+\.\d+$/.test(addr) ? 'v4:' + addr : addr.includes(':') ? 'v6' : addr;
  const candSummary = (sdp) => (sdp.match(/a=candidate:[^\r\n]+/g) || []).map((l) => { const f = l.split(' '); return `${f[2]}/${f[7]}/${kindOf(f[4])}`; }).join(' ');
  const PC = window.RTCPeerConnection;
  if (PC) {
    let n = 0;
    window.RTCPeerConnection = function (...a) {
      const pc = new PC(...a), id = 'pc' + (++n);
      log('rtc.new', id);
      pc.addEventListener('icecandidate', (e) => { if (e.candidate && e.candidate.candidate) { const f = e.candidate.candidate.split(' '); log('rtc.cand', `${id} ${f[2]}/${f[7]}/${kindOf(f[4])}`); } });
      pc.addEventListener('icegatheringstatechange', () => log('rtc.gather', `${id} ${pc.iceGatheringState}`));
      pc.addEventListener('iceconnectionstatechange', () => log('rtc.ice', `${id} ${pc.iceConnectionState}`));
      pc.addEventListener('connectionstatechange', () => log('rtc.conn', `${id} ${pc.connectionState}`));
      const srd = pc.setRemoteDescription.bind(pc);
      pc.setRemoteDescription = async (d) => {
        log('rtc.remote', `${id} ${d.type} cands: ${candSummary(d.sdp || '') || 'NONE'}`);
        try { return await srd(d); } catch (e) { log('rtc.remote.FAIL', `${id} ${e.name}: ${e.message}`); throw e; }
      };
      const sld = pc.setLocalDescription.bind(pc);
      pc.setLocalDescription = async (d) => { try { return await sld(d); } catch (e) { log('rtc.local.FAIL', `${id} ${e.name}: ${e.message}`); throw e; } };
      return pc;
    };
    window.RTCPeerConnection.prototype = PC.prototype;
  }

  addEventListener('DOMContentLoaded', () => {
    // every on-screen status line the player sees
    const seen = new WeakMap();
    new MutationObserver(() => {
      document.querySelectorAll('.status').forEach((el) => {
        if (el.offsetParent === null) return;
        const txt = el.textContent.trim();
        if (txt && seen.get(el) !== txt) { seen.set(el, txt); log('status', `#${el.id} [${el.className}] ${txt}`); }
      });
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    document.addEventListener('click', (e) => { const b = e.target.closest('button, summary'); if (b) log('tap', b.id || b.textContent.trim().slice(0, 30)); }, true);
  });

  addEventListener('load', () => {
    // QR scanning: count decode attempts so we can tell "no frames" from "frames but no code"
    let jsq = 0, jsqHits = 0, bd = 0, bdHits = 0;
    if (window.jsQR) { const f = window.jsQR; window.jsQR = (...a) => { jsq++; const r = f(...a); if (r) jsqHits++; return r; }; }
    if (window.BarcodeDetector) { const d = BarcodeDetector.prototype.detect; BarcodeDetector.prototype.detect = async function (...a) { bd++; const r = await d.apply(this, a); if (r.length) bdHits++; return r; }; }
    if (window.QR) {
      const scan = QR.scan.bind(QR);
      QR.scan = (video, ok, err) => {
        log('scan.start', '');
        const t = setInterval(() => {
          if (!QR._stream) { clearInterval(t); return; }
          log('scan.progress', `video ${video.videoWidth}x${video.videoHeight} ready=${video.readyState} jsQR ${jsq} tries/${jsqHits} hits, detector ${bd}/${bdHits}`);
        }, 3000);
        return scan(video, (c) => { log('scan.FOUND', c.slice(0, 24) + '… len ' + c.length); ok(c); }, (m) => { log('scan.ERR', m); err(m); });
      };
    }
    // frame rate while playing
    let frames = 0;
    const count = () => { frames++; requestAnimationFrame(count); };
    requestAnimationFrame(count);
    setInterval(() => {
      const G = window.Game && Game.G;
      if (G && G.phase === 'playing') log('fps', `${(frames / 5).toFixed(0)} fps view ${innerWidth}x${innerHeight} role=${G.role} peers=${window.Net ? Net.count() : 0} lowFx=${!!G.lowFx} zoom=${window.visualViewport ? visualViewport.scale.toFixed(2) : '?'}`);
      frames = 0;
    }, 5000);
  });
})();
