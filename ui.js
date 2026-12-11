'use strict';
/* UI glue: menus, lobby, QR pairing, end screen */
(() => {
  const $ = (id) => document.getElementById(id);
  const screens = ['scrMenu', 'scrHelp', 'scrLobby', 'scrInvite', 'scrJoin', 'scrScan', 'scrRelay', 'scrEnd', 'scrChat', 'scrProfile'];
  let current = 'scrMenu';
  const show = (id) => {
    current = id;
    if (id !== null) document.getElementById('tapPlay').classList.add('hidden');
    screens.forEach((s) => $(s).classList.toggle('hidden', s !== id));
    $('hudBtns').classList.toggle('hidden', id !== null);
    document.body.classList.toggle('ingame', id === null);
    setTimeout(syncHub, 0);
  };
  const G = Game.G;
  const myName = () => ($('inpName').value.trim() || 'Player').slice(0, 14);

  $('inpName').value = localStorage.getItem('ta_name') || '';
  $('inpName').addEventListener('change', () => localStorage.setItem('ta_name', $('inpName').value.trim()));
  $('inpName').addEventListener('input', () => setTimeout(syncHub, 0));
  Game.init($('game'));

  // ---------------- keep the page from zooming ----------------
  // iPhone Safari ignores user-scalable=no, and two thumbs on the screen (joystick +
  // FIRE) look like a pinch, so the page zoomed in and stayed zoomed.
  const zoomed = () => window.visualViewport && visualViewport.scale > 1.05;   // then let them pinch back out
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend'])
    document.addEventListener(ev, (e) => { if (!zoomed()) e.preventDefault(); }, { passive: false });
  document.addEventListener('touchmove', (e) => {
    const inChat = e.target.closest && e.target.closest('#chatBox');
    if (inChat || zoomed()) return;
    if (e.touches.length > 1 || document.body.classList.contains('ingame')) e.preventDefault();
  }, { passive: false });
  // If it is zoomed anyway (e.g. from before this fix), say how to undo it.
  const vv = window.visualViewport;
  if (vv) {
    const zoomCheck = () => $('zoomHint').classList.toggle('hidden', vv.scale < 1.05);
    vv.addEventListener('resize', zoomCheck);
    setInterval(zoomCheck, 1500);
  }

  function goFullscreen() {
    const el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen().catch(() => {});
    if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
  }

  // ---------------- small helpers ----------------
  const setStatus = (el, cls, msg) => { el.className = 'status ' + (cls || ''); el.textContent = msg; };
  function setSteps(id, idx) {
    [...$(id).children].forEach((d, i) => { d.className = i < idx ? 'done' : i === idx ? 'on' : ''; });
  }
  async function copyText(text, area) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    try { area.value = text; area.select(); return document.execCommand('copy'); } catch { return false; }
  }
  async function shareText(text, title, area) {
    if (navigator.share) {
      try { await navigator.share({ title, text }); return 'shared'; }
      catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
    }
    return (await copyText(text, area)) ? 'copied' : 'failed';
  }
  const signal = (rtt) => {
    const q = rtt < 90 ? 3 : rtt < 220 ? 2 : 1;
    return `<span class="bars q${q}"><i></i><i></i><i></i></span>${rtt} ms`;
  };

  // ---------------- roster rendering ----------------
  function renderTeams(blueEl, redEl, canSwap) {
    blueEl.innerHTML = ''; redEl.innerHTML = '';
    for (const p of G.players.values()) {
      const d = document.createElement('div');
      d.className = 'pl' + (canSwap && !p.bot && p.id !== G.myId ? ' swap' : '');
      let tag = '';
      if (p.id === G.myId) tag = 'you';
      else if (p.bot) tag = 'bot';
      else {
        const peer = G.role === 'host' ? Net.byPid(p.id) : (p.id === 'h' ? Net.first() : null);
        tag = peer ? signal(peer.rtt) : p.id === 'h' ? 'host' : '';
      }
      d.innerHTML = `<span></span><small>${tag}</small>`;
      d.firstChild.textContent = p.name;
      if (canSwap && !p.bot) d.onclick = () => Game.hostToggleTeam(p.id);
      (p.team === 'blue' ? blueEl : redEl).appendChild(d);
    }
  }
  function lobbyCount() {
    const n = Net.count();
    $('lobbyCount').textContent = n === 1 ? '1 friend' : n + ' friends';
    $('lobbyCount').className = 'chip' + (n ? ' ok' : '');
  }
  G.cb.roster = () => {
    if (G.role === 'client') {
      $('joinRoster').classList.remove('hidden');
      renderTeams($('jListBlue'), $('jListRed'), false);
    } else {
      renderTeams($('listBlue'), $('listRed'), true);
      lobbyCount(); updateStart();
      if (lastJoined && lastJoined.pid) {
        const p = G.players.get(lastJoined.pid);
        if (p) $('invDoneName').textContent = p.name + ' joined!';
      }
    }
  };
  // live signal bars while a lobby is on screen
  setInterval(() => { if (current === 'scrLobby' || current === 'scrJoin' || current === 'scrInvite') G.cb.roster(); }, 2000);

  // Phones: fullscreen + landscape lock are only allowed straight after a tap.
  // A friend's match starts from a network message, so ask for one tap.
  const touchy = matchMedia('(pointer: coarse)').matches;
  function needsTap() {
    const canFs = !!document.documentElement.requestFullscreen;
    return touchy && ((canFs && !document.fullscreenElement) || innerHeight > innerWidth);
  }
  $('tapPlay').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    goFullscreen();
    $('tapPlay').classList.add('hidden');
  });
  G.cb.start = () => {
    show(null); goFullscreen(); G.lastAlive = null;
    setTimeout(() => {
      if (current === null && needsTap()) {
        $('tapPlaySub').textContent = document.documentElement.requestFullscreen
          ? 'Goes fullscreen. Turn your phone sideways for the best view.'
          : 'Turn your phone sideways for the best view.';
        $('tapPlay').classList.remove('hidden');
      }
    }, 250);
  };
  G.cb.end = showEnd;
  G.cb.lobby = () => { if (G.role === 'client') { show('scrJoin'); setStatus($('joinStatus'), 'ok', 'Back in the lobby. Waiting for the host to start…'); } };

  // ---------------- main menu ----------------
  $('btnPractice').onclick = () => {
    Game.hostSetup('solo', myName());
    G.teamSize = 4; G.fillBots = true; G.killsToWin = 30;
    Game.hostStart();
  };
  $('btnHost').onclick = () => {
    Game.hostSetup('host', myName());
    chatReset();
    lobbyCount();
    show('scrLobby');
  };
  $('btnJoin').onclick = () => openJoin();
  $('btnHelp').onclick = () => show('scrHelp');
  $('btnHelpBack').onclick = () => show('scrMenu');

  if (!QR.canUseCamera()) {
    const w = $('secureWarn');
    w.classList.remove('hidden');
    w.innerHTML = location.protocol === 'http:'
      ? '⚠️ <b>In-game camera is off</b> because this page was opened with <b>http://</b>. Browsers only allow the camera on <b>https://</b>. Open the https link, or pair with <b>Share / Copy</b>.'
      : '⚠️ <b>In-game camera unavailable</b> in this browser. Pair with your phone\'s camera app or <b>Share / Copy</b>.';
  }

  // ---------------- host lobby ----------------
  $('selKills').onchange = () => { G.killsToWin = +$('selKills').value; };
  // Real players only: Start unlocks once both teams have someone on them.
  function updateStart() {
    const c = { blue: 0, red: 0 };
    for (const p of G.players.values()) if (!p.bot) c[p.team]++;
    const ready = c.blue > 0 && c.red > 0;
    $('btnStart').disabled = !ready;
    $('startHint').textContent = ready ? `Blue ${c.blue} v ${c.red} Red` + (c.blue !== c.red ? ' (uneven teams)' : '')
      : !Net.count() ? 'Invite at least one friend to start.' : 'Put at least one player on each team (tap a name to move them).';
  }
  $('btnStart').onclick = () => {
    updateStart(); if ($('btnStart').disabled) return;
    G.killsToWin = +$('selKills').value; G.fillBots = false;
    Game.hostStart();
  };
  $('btnLobbyBack').onclick = () => {
    if (Net.count() && !confirm('Leave the lobby? Your friends will be disconnected.')) return;
    Game.leave(); show('scrMenu');
  };

  // ---------------- host: invite flow ----------------
  let pendingInvite = null, lastJoined = null, stopRelay = () => {};
  const invStatus = (cls, msg) => setStatus($('inviteStatus'), cls, msg);
  async function newInvite() {
    stopRelay();
    show('scrInvite');
    $('invMain').classList.remove('hidden'); $('invDone').classList.add('hidden');
    $('txtReply').value = ''; $('txtInvite').value = '';
    $('qrInvite').getContext('2d').clearRect(0, 0, $('qrInvite').width, $('qrInvite').height);
    setSteps('invSteps', 0);
    invStatus('busy', 'Preparing invite… If the browser asks for the camera, tap Allow. It helps phones find each other on the hotspot.');
    if (pendingInvite && !pendingInvite.open) pendingInvite.kill();
    pendingInvite = null;
    try {
      const inv = await Net.createInvite();
      if (current !== 'scrInvite') { inv.kill(); return; }
      pendingInvite = inv;
      QR.draw($('qrInvite'), Net.link(inv.code));
      $('txtInvite').value = Net.link(inv.code);
      invStatus('busy', 'Waiting for your friend to scan…');
      // Served from a local server? Then the friend's reply comes back by itself.
      stopRelay = Net.relayWait(inv.code, (reply) => {
        if (pendingInvite !== inv) return;
        if (current === 'scrScan') QR.stop();
        show('scrInvite');
        applyReply(reply);
      });
      if (await Net.relayAvailable() && pendingInvite === inv)
        invStatus('busy', 'Waiting for your friend to scan… Their reply comes back here automatically, no second scan needed.');
    } catch (e) { invStatus('err', e.message); }
  }
  async function applyReply(text) {
    if (!pendingInvite) { invStatus('err', 'No invite open. Tap "Invite a friend" first.'); return false; }
    try {
      setSteps('invSteps', 2);
      invStatus('busy', 'Connecting…');
      const inv = pendingInvite;
      await Net.acceptReply(inv, text);
      hostFallback(inv, () => { if (pendingInvite === inv) invStatus('busy', 'This Wi-Fi blocks phones from talking directly. Connecting through the internet relay…'); });
      setTimeout(() => {
        if (!inv.open && pendingInvite === inv)
          invStatus('err', 'Still not connected. With no internet both phones must be on YOUR hotspot. Tap Back and invite again.');
      }, 15000);
      return true;
    } catch (e) { setSteps('invSteps', 1); invStatus('err', e.message); return false; }
  }
  // HOST: if the direct link isn't up within 4 s (or fails), switch this friend to
  // the internet relay. Works only while online; offline nothing changes.
  function hostFallback(inv, onSwitch) {
    const t0 = Date.now();
    const iv = setInterval(async () => {
      if (inv.open || inv.closed) { clearInterval(iv); return; }
      if (Date.now() - t0 < 4000 && inv.pc.connectionState !== 'failed') return;
      clearInterval(iv);
      if (await Net.relayFallback(inv) && onSwitch) onSwitch();
    }, 400);
  }
  $('btnInvite').onclick = newInvite;
  $('btnInviteNext').onclick = newInvite;
  $('btnApplyReply').onclick = () => applyReply($('txtReply').value);
  $('btnScanReply').onclick = () => { setSteps('invSteps', 1); openScanner('scrInvite', applyReply); };
  $('btnShareInvite').onclick = async () => {
    const r = await shareText($('txtInvite').value, 'Tunnel Arena invite', $('txtInvite'));
    if (r === 'copied') invStatus('ok', 'Invite copied. Send it to your friend, then paste their reply below.');
  };
  $('btnCopyInvite').onclick = async () => {
    if (await copyText($('txtInvite').value, $('txtInvite'))) invStatus('ok', 'Invite copied.');
  };
  $('btnInviteClose').onclick = () => {
    stopRelay();
    if (pendingInvite && !pendingInvite.open) pendingInvite.kill();
    pendingInvite = null; lobbyCount(); show('scrLobby');
  };

  // Reply arriving from another tab: the host scanned the friend's reply
  // with the phone's camera app, which opened the game in a new tab.
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('tunnel-arena-pair') : null;
  if (bc) bc.onmessage = async (e) => {
    const d = e.data || {};
    if (d.reply && G.role === 'host' && pendingInvite) {
      show('scrInvite');
      if (await applyReply(d.reply)) bc.postMessage({ ack: true });
    }
    if (d.ack && current === 'scrRelay') setStatus($('relayStatus'), 'ok', '✓ Your lobby got it. Close this tab and switch back to the game.');
  };

  // ---------------- join flow ----------------
  let joinPeer = null;
  const joinStatus = (cls, msg) => setStatus($('joinStatus'), cls, msg);
  function openJoin() {
    Game.leave(); chatReset();
    joinPeer = null;
    $('joinStep1').classList.remove('hidden'); $('joinStep2').classList.add('hidden');
    $('joinRoster').classList.add('hidden'); $('txtJoinInvite').value = '';
    setSteps('joinSteps', 0);
    joinStatus('', 'Join the host\'s hotspot, then scan their invite QR.');
    show('scrJoin');
  }
  async function applyInvite(text) {
    try {
      joinStatus('busy', 'Reading invite… If the browser asks for the camera, tap Allow.');
      if (joinPeer) joinPeer.kill();
      joinPeer = await Net.acceptInvite(text);
      QR.draw($('qrReply'), Net.link(joinPeer.code));
      $('txtJoinReply').value = Net.link(joinPeer.code);
      $('joinStep1').classList.add('hidden'); $('joinStep2').classList.remove('hidden');
      setSteps('joinSteps', 1);
      joinStatus('busy', 'Waiting for the host to scan your reply…');
      const p = joinPeer;
      if (await Net.relayPost(p.inviteCode, p.code) && p === joinPeer && !p.open) {
        joinStatus('busy', 'Reply sent to the host automatically. Connecting…');
        Net.relayStandby(p);           // if this Wi-Fi blocks direct links, the host moves us to the relay
      }
      setTimeout(() => {
        if (p === joinPeer && !p.open && !p.closed)
          joinStatus('busy', 'Still waiting… Has the host scanned this code? With no internet you must be on the host\'s hotspot.');
      }, 30000);
    } catch (e) { joinStatus('err', e.message); }
  }
  $('btnApplyInvite').onclick = () => applyInvite($('txtJoinInvite').value);
  $('btnScanInvite').onclick = () => openScanner('scrJoin', applyInvite);
  $('btnShareReply').onclick = async () => {
    const r = await shareText($('txtJoinReply').value, 'Tunnel Arena reply', $('txtJoinReply'));
    if (r === 'copied') joinStatus('ok', 'Reply copied. Send it to the host.');
  };
  $('btnCopyReply').onclick = async () => {
    if (await copyText($('txtJoinReply').value, $('txtJoinReply'))) joinStatus('ok', 'Reply copied. Send it to the host.');
  };
  $('btnJoinBack').onclick = () => { Game.leave(); joinPeer = null; show('scrMenu'); };

  // ---------------- scanner ----------------
  function openScanner(returnTo, onCode) {
    show('scrScan');
    setStatus($('scanStatus'), 'busy', 'Point the camera at the other phone\'s QR code.');
    const back = () => { QR.stop(); show(returnTo); };
    $('btnScanCancel').onclick = back;
    QR.scan($('scanVideo'), async (code) => {
      show(returnTo);                                  // camera keeps running until the code is handled
      try { await onCode(code); } finally { QR.stop(); }
    }, (err) => setStatus($('scanStatus'), 'err', err));
  }

  // ---------------- network events ----------------
  Net.on('open', (peer) => {
    if (G.role === 'host') {
      if (peer === pendingInvite) {
        pendingInvite = null; lastJoined = peer;
        if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
        if (current === 'scrInvite') {
          setSteps('invSteps', 3);
          $('invMain').classList.add('hidden'); $('invDone').classList.remove('hidden');
          $('invDoneName').textContent = 'Friend connected!';
          invStatus('ok', Net.isRelayed(peer) ? 'Connected through the internet relay ✓ (this Wi-Fi blocks direct links)' : 'Connected directly ✓');
        }
        lobbyCount();
      } else if (S.autoInv.has(peer)) {
        const n = S.autoInv.get(peer); S.autoInv.delete(peer);
        if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
        toast(`${n} joined your game` + (Net.isRelayed(peer) ? ' (through the internet relay)' : peer.virtual ? ' over Bluetooth ✓' : ' ✓'));
        lobbyCount();
      }
    } else if (peer === joinPeer) {
      $('joinStep2').classList.add('hidden');
      setSteps('joinSteps', 3);
      if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
      joinStatus('ok', (Net.isRelayed(peer) ? 'Connected through the internet relay ✓' : peer.virtual ? 'Connected over Bluetooth ✓' : 'Connected directly ✓') + ' Waiting for the host to start…');
      Game.clientJoined(peer, myName());
    }
  });
  Net.on('state', (peer, s) => {
    const mine = G.role === 'host' && peer === pendingInvite;
    if (mine && s === 'connecting') invStatus('busy', 'Found your friend, securing the connection…');
    if (s === 'relay') {
      if (mine) invStatus('busy', 'This Wi-Fi blocks direct links. Switching to the internet relay…');
      if (peer === joinPeer) joinStatus('busy', 'This Wi-Fi blocks direct links. Switching to the internet relay…');
    }
    if (s !== 'failed') return;
    if (mine) invStatus(Net.relayOk ? 'busy' : 'err', Net.relayOk ? 'Direct link blocked. Trying the internet relay…'
      : 'Connection failed. With no internet both phones must be on the same hotspot. Try a new invite.');
    if (peer === joinPeer) joinStatus(peer.pipe ? 'busy' : 'err', peer.pipe ? 'Direct link blocked. Waiting for the host to switch to the internet relay…'
      : 'Connection failed. With no internet you must be on the host\'s hotspot. Scan a fresh invite.');
  });
  Net.on('message', (peer, m) => {
    if (m && m.t === 'chat') { chatReceive(peer, m); return; }
    if (G.role === 'host') Game.hostOnMessage(peer, m);
    else if (G.role === 'client') Game.clientOnMessage(peer, m);
  });
  Net.on('close', (peer) => {
    if (G.role === 'host') { if (peer.pid) Game.hostRemove(peer.pid); lobbyCount(); }
    else if (G.role === 'client') {
      Game.leave();
      alert('Lost connection to the host. Check you are still on their hotspot, then join again.');
      show('scrMenu');
    }
  });

  // ---------------- chat: lobby + in game, over the same hotspot link ----------------
  // Friends type or tap a quick phrase; the host passes every message on to everyone.
  const chat = { unread: 0, open: false };
  const QUICK = ['👋 Hi!', 'GG', 'Nice shot!', 'Help me!', 'Wait for me', 'Ready?', 'Rematch?', '😂', '🔥', 'Next station!'];
  const chatTeam = () => { const m = Game.me(); return m ? m.team : ''; };
  function chatLine(e, parent) {
    const d = document.createElement('div');
    d.className = 'cmsg' + (e.mine ? ' mine' : '');
    const n = document.createElement('b'); n.textContent = e.name; if (e.team) n.className = e.team;
    const t = document.createElement('span'); t.textContent = e.text;
    d.append(n, t); parent.appendChild(d);
    return d;
  }
  function chatAdd(name, team, text, mine) {
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!text) return;
    const e = { name: String(name || 'Friend').slice(0, 14), team: team === 'red' || team === 'blue' ? team : '', text, mine };
    const log = $('chatLog');
    chatLine(e, log);
    while (log.children.length > 80) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
    if (mine || chat.open) return;
    chat.unread++; chatBadge();
    if (navigator.vibrate) navigator.vibrate(15);
    const box = $('chatToasts'), tt = chatLine(e, box);
    tt.onclick = openChat;
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => { tt.classList.add('bye'); setTimeout(() => tt.remove(), 400); }, 5000);
  }
  function chatSend(text) {
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!text || !Net.count()) return;
    if (G.role === 'host') Net.broadcast({ t: 'chat', n: myName(), tm: chatTeam(), x: text });
    else Net.send(Net.first(), { t: 'chat', x: text });
    chatAdd(myName(), chatTeam(), text, true);
  }
  function chatReceive(peer, m) {
    if (G.role === 'host') {
      const p = peer.pid ? G.players.get(peer.pid) : null;
      const n = p ? p.name : 'Friend', tm = p ? p.team : '', x = String(m.x || '').slice(0, 120);
      Net.broadcast({ t: 'chat', n, tm, x }, false, peer);
      chatAdd(n, tm, x, false);
    } else chatAdd(m.n, m.tm, m.x, false);
  }
  function chatBadge() {
    $('chatBadge').textContent = chat.unread > 9 ? '9+' : chat.unread;
    $('chatBadge').classList.toggle('hidden', !chat.unread);
  }
  function openChat() {
    chat.open = true; chat.unread = 0; chatBadge();
    $('chatBox').classList.remove('hidden'); $('chatToasts').innerHTML = '';
    $('chatLog').scrollTop = $('chatLog').scrollHeight;
    const n = Net.count();
    $('chatWho').textContent = n ? (G.role === 'host' ? `you + ${n} friend${n > 1 ? 's' : ''}` : 'everyone in the lobby') : 'nobody connected';
  }
  function closeChat() { chat.open = false; $('chatBox').classList.add('hidden'); $('chatInput').blur(); }
  function chatReset() { $('chatLog').innerHTML = ''; $('chatToasts').innerHTML = ''; chat.unread = 0; chatBadge(); closeChat(); }
  QUICK.forEach((q) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = q;
    b.onclick = () => chatSend(q);
    $('chatQuick').appendChild(b);
  });
  $('chatBtn').onclick = () => (chat.open ? closeChat() : openChat());
  $('chatClose').onclick = closeChat;
  $('chatForm').onsubmit = (e) => { e.preventDefault(); chatSend($('chatInput').value); $('chatInput').value = ''; };
  // the chat button shows up as soon as anyone is connected
  setInterval(() => {
    const on = Net.count() > 0 && current !== 'scrScan';
    $('chatBtn').classList.toggle('hidden', !on);
    if (!on && chat.open) closeChat();
  }, 700);

  // ---------------- loadout picker ----------------
  function renderLoadouts() {
    document.querySelectorAll('.loadout').forEach((box) => {
      box.innerHTML = '';
      for (const k of Game.PRIMARIES) {
        const W = Game.WEAPONS[k];
        const b = document.createElement('button');
        b.type = 'button';
        b.className = k === G.myPrimary ? 'on' : '';
        b.innerHTML = `${W.name}<small>${W.desc}</small>`;
        b.onclick = (e) => { e.stopPropagation(); Game.setPrimary(k); renderLoadouts(); };
        box.appendChild(b);
      }
    });
  }
  renderLoadouts();

  // ---------------- in-game buttons ----------------
  const tap = (id, fn) => $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
  tap('btnReload', () => Game.reload());
  tap('btnSwap', () => Game.swap());
  tap('btnNade', () => Game.nade());
  function refreshHud() {
    const m = Game.me(); if (!m) return;
    $('nadeCount').textContent = m.nades;
    $('swapLabel').textContent = Game.WEAPONS[m.slot === 0 ? 'pistol' : m.primary].short;
  }
  G.cb.hud = refreshHud;
  G.cb.alive = (alive) => { $('deathPanel').classList.toggle('hidden', alive); $('pad').classList.toggle('dead', !alive); refreshHud(); };
  $('btnMenu').onclick = () => {
    if (!confirm('Leave this match?')) return;
    if (G.role === 'host' && Net.count()) { Game.hostEnd(); return; }   // ends for everyone, host returns via end screen
    Game.leave(); show('scrMenu');
  };

  // ---------------- end screen ----------------
  function showEnd() {
    show('scrEnd');
    const w = G.winner;
    const mine = Game.me();
    $('endWinner').textContent = w === 'draw' ? 'DRAW' : (w.toUpperCase() + ' WINS');
    $('endWinner').style.color = w === 'blue' ? '#60a5fa' : w === 'red' ? '#f87171' : '#e5e7eb';
    if (mine && w !== 'draw') $('endWinner').textContent += mine.team === w ? ' · VICTORY' : ' · DEFEAT';
    $('endScore').textContent = `Blue ${G.score.blue} – ${G.score.red} Red`;
    const rows = [...G.players.values()].sort((a, b) => (a.team > b.team ? 1 : a.team < b.team ? -1 : b.k - a.k));
    const t = $('endTable');
    t.innerHTML = '<tr><th>Player</th><th>K</th><th>D</th></tr>';
    for (const p of rows) {
      const tr = document.createElement('tr');
      tr.className = p.team + (p.id === G.myId ? ' me' : '');
      tr.innerHTML = '<td></td><td>' + p.k + '</td><td>' + p.d + '</td>';
      tr.firstChild.textContent = p.name;
      t.appendChild(tr);
    }
    const auth = G.role === 'host' || G.role === 'solo';
    $('btnRematch').classList.toggle('hidden', !auth);
    $('btnEndLobby').classList.toggle('hidden', G.role !== 'host');
    $('endWait').classList.toggle('hidden', auth);
  }
  $('btnRematch').onclick = () => Game.hostStart();
  $('btnEndLobby').onclick = () => { Game.hostBackToLobby(); show('scrLobby'); };
  $('btnEndMenu').onclick = () => { Game.leave(); show('scrMenu'); };

  // ======================================================================
  //  Social: profile, Nearby, Channels, direct messages, joining games.
  //  Runs on Mesh (mesh.js): Bluetooth in the Android app, the online hub on
  //  the website. Game joins: tap Join → host taps "Let in" → connected.
  // ======================================================================
  const S = { tab: Mesh.isBt ? 'Nearby' : 'Play', wantHost: null, invited: new Set(), autoInv: new Map(), waved: new Map(), open: null };
  const ST_TXT = { menu: 'on the menu', host: 'hosting a game', join: 'joining a game', play: 'in a match' };
  const hubState = () => current === null ? 'play' : G.role === 'host' ? 'host' : (G.role === 'client' || current === 'scrJoin') ? 'join' : 'menu';
  function syncHub() {
    if (G.role !== 'host') { S.invited.clear(); $('joinReqs').innerHTML = ''; }
    Mesh.setState(hubState());
    renderNearby();
  }
  function avatar(p, cls = 'av') {
    const d = document.createElement('div'); d.className = cls;
    d.style.background = p.c || '#94a0b2'; d.textContent = p.e || '🙂';
    return d;
  }
  function toast(text, actions = [], ms = 8000) {
    const box = $('nbToasts');
    while (box.children.length >= 3) box.firstChild.remove();
    const d = document.createElement('div'); d.className = 'tst';
    const sp = document.createElement('span'); sp.textContent = text; d.appendChild(sp);
    for (const [label, fn, cls] of actions) {
      const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls;
      b.onclick = () => { d.remove(); if (fn) fn(); };
      d.appendChild(b);
    }
    const x = document.createElement('button'); x.className = 'x'; x.textContent = '✕'; x.onclick = () => d.remove(); d.appendChild(x);
    box.appendChild(d);
    setTimeout(() => d.remove(), ms);
  }
  function personRow(p, sub, buttons, subCls = '') {
    const d = document.createElement('div'); d.className = 'nbP';
    const who = document.createElement('div'); who.className = 'who';
    const b = document.createElement('b'); b.textContent = p.n || 'Player';
    const sm = document.createElement('small'); sm.textContent = sub; if (subCls) sm.className = subCls;
    who.append(b, sm); d.append(avatar(p), who);
    for (const [label, fn, cls, dis] of buttons) {
      const btn = document.createElement('button'); btn.textContent = label; if (cls) btn.className = cls;
      btn.disabled = !!dis; btn.onclick = fn; d.appendChild(btn);
    }
    return d;
  }

  // ---------------- tabs ----------------
  function setTab(t) {
    S.tab = t;
    for (const x of ['Nearby', 'Channels', 'Play', 'Me']) $('tab' + x).classList.toggle('hidden', x !== t);
    for (const b of $('tabbar').children) b.classList.toggle('on', b.dataset.tab === t);
    if (t === 'Channels') renderChannels();
    if (t === 'Me') renderMe();
    $('scrMenu').scrollTop = 0;
  }
  for (const b of $('tabbar').children) b.onclick = () => setTab(b.dataset.tab);

  // ---------------- profile ("log in") ----------------
  let draft = Mesh.profile;
  function renderProfile() {
    $('profAv').textContent = draft.e; $('profAv').style.background = draft.c;
    $('pickEmoji').innerHTML = ''; $('pickColor').innerHTML = ''; $('pickColor').className = 'pick col';
    for (const e of Mesh.AVATARS) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = e; b.className = e === draft.e ? 'on' : '';
      b.onclick = () => { draft.e = e; renderProfile(); }; $('pickEmoji').appendChild(b);
    }
    for (const c of Mesh.COLORS) {
      const b = document.createElement('button'); b.type = 'button'; b.style.background = c; b.className = c === draft.c ? 'on' : '';
      b.onclick = () => { draft.c = c; renderProfile(); }; $('pickColor').appendChild(b);
    }
  }
  function openProfile(first) {
    draft = Mesh.profile;
    if (!draft.n) draft.n = $('inpName').value.trim();
    $('profName').value = draft.n; $('profStatus').value = draft.s || '';
    $('btnProfileSave').textContent = first ? 'Find people nearby →' : 'Save';
    renderProfile(); show('scrProfile');
  }
  $('btnProfileSave').onclick = async () => {
    const n = $('profName').value.trim();
    if (!n) { $('profName').focus(); toast('Pick a name so people know who you are.', [], 2500); return; }
    Mesh.setProfile({ ...draft, n, s: $('profStatus').value });
    $('inpName').value = n; localStorage.setItem('ta_name', n);
    show('scrMenu'); setTab(Mesh.isBt ? 'Nearby' : S.tab); renderMe();
    Mesh.start();
  };
  $('btnEditProfile').onclick = () => openProfile(false);
  $('inpName').addEventListener('input', () => { const n = $('inpName').value.trim(); if (n) Mesh.setProfile({ n }); });
  function renderMe() {
    const p = Mesh.profile;
    $('meAv').textContent = p.e; $('meAv').style.background = p.c; $('tbMeAv').textContent = p.e; $('radarMe').textContent = p.e;
    $('meName').textContent = p.n || myName(); $('meStatus').textContent = p.s || 'No status';
    $('meHow').innerHTML = Mesh.isBt
      ? '📡 <b>Bluetooth mesh:</b> phones within about 10–30 m link up by themselves and pass messages along, up to 4 phones away. No internet or hotspot needed. Keep the app open.'
      : '🌐 On the website, <b>Nearby</b> shows people on the same Wi-Fi while you are online. Get the Android app to find people over <b>Bluetooth with no internet</b>.';
    $('getApp').classList.toggle('hidden', Mesh.isBt);
  }
  $('btnHelp2').onclick = () => show('scrHelp');

  // ---------------- Nearby ----------------
  function renderNearby() {
    const list = Mesh.people, live = Mesh.live;
    $('nbLive').classList.toggle('on', live);
    $('meshTxt').textContent = Mesh.statusText || (live ? 'Online' : 'Offline');
    document.querySelector('.radar').classList.toggle('off', !live);
    $('nbCount').textContent = list.length ? `${list.length}` : '0';
    $('nbCount').className = 'chip' + (list.length ? ' ok' : '');
    $('nbSub').textContent = Mesh.isBt ? 'People around you with the app open, found over Bluetooth.' : 'People on this Wi-Fi with the game open.';
    const el = $('nbList'); el.innerHTML = '';
    if (!list.length) {
      const e = document.createElement('div'); e.className = 'nbEmpty';
      e.textContent = !live ? (Mesh.statusText || 'Offline.') + (Mesh.isBt ? '' : ' With no internet, play over a hotspot: Play → Host match, and friends use Join with QR.')
        : Mesh.isBt ? 'Looking for people… Anyone within Bluetooth range with the app open appears here. Keep Bluetooth on (and Location, on Android 11 or older).'
          : 'No one else here yet. Anyone on this Wi-Fi who opens the game appears here. Or host a game and share your room code.';
      el.appendChild(e);
    }
    for (const p of list) {
      const host = p.st === 'host';
      const where = Mesh.isBt ? (p.hops > 1 ? ` · ${p.hops} phones away` : ' · close by') : '';
      const sub = (p.s ? p.s + ' · ' : '') + (host ? (p.room ? `hosting · room ${p.room}` : 'hosting a game') : ST_TXT[p.st] || '') + where;
      const btns = [['💬', () => openThread('dm:' + p.uid, p), 'wave']];
      if (host) btns.push(['Join', () => askJoin(p.uid, p.n)]);
      else btns.push(['👋', () => wave(p), 'wave']);
      el.appendChild(personRow(p, sub, btns, host ? 'host' : ''));
    }
    // lobby: invite people nearby, room code
    const hosting = G.role === 'host' && current !== null;
    $('roomLine').classList.toggle('hidden', !(hosting && Mesh.room));
    $('roomCode').textContent = Mesh.room || '';
    $('nbLobby').classList.toggle('hidden', !(hosting && live));
    const ll = $('nbLobbyList'); ll.innerHTML = '';
    if (hosting && live) {
      const free = list.filter((p) => (p.st === 'menu' || p.st === 'join') && !$('jr_' + p.uid) && Mesh.canGame(p.uid));
      if (!free.length) ll.innerHTML = '<div class="nbEmpty">No one free close by right now. When someone opens the app nearby, they appear here.</div>';
      for (const p of free) {
        const sent = S.invited.has(p.uid);
        ll.appendChild(personRow(p, ST_TXT[p.st] || '', [[sent ? 'Invited ✓' : 'Invite', () => inviteNearby(p), '', sent]]));
      }
    }
  }
  function wave(p) {
    const t = S.waved.get(p.uid) || 0;
    if (Date.now() - t < 3000) return;
    S.waved.set(p.uid, Date.now());
    Mesh.send(p.uid, { k: 'wave' }).then((ok) => toast(ok ? `You waved at ${p.n || 'them'} 👋` : 'Couldn\'t reach them.', [], 2500));
  }
  function inviteNearby(p) { S.invited.add(p.uid); renderNearby(); Mesh.send(p.uid, { k: 'ask' }); }

  // ---------------- joining a game ----------------
  // Bluetooth: the game runs over the link between the two phones (Net.attach).
  function btGamePeer(uid) {
    let tx = () => {};
    const peer = Net.attach((s) => tx(s), () => Mesh.gameDetach(uid, peer));
    tx = Mesh.gameAttach(uid, peer);
    return peer;
  }
  async function askJoin(hostId, name, room) {
    if (hostId && !Mesh.canGame(hostId)) { toast(`${name} is a few phones away. Move closer to join their game.`, [], 4000); return; }
    openJoin();
    $('joinStep1').classList.add('hidden');
    S.wantHost = hostId || '*';
    joinStatus('busy', `Asking ${name || 'the host'} to let you in…`);
    const ok = room ? await Mesh.sendRoom(room, { k: 'join' }) : await Mesh.send(hostId, { k: 'join' });
    if (!ok && current === 'scrJoin' && !joinPeer) {
      S.wantHost = null;
      joinStatus('err', room ? `No open game with room code ${room}. Check the code, or ask the host to open their lobby.` : `Couldn't reach ${name || 'them'}. They may have left.`);
    }
  }
  async function acceptJoin(id, name) {
    const row = $('jr_' + id); if (row) { row.remove(); renderNearby(); }
    if (G.role !== 'host') return;
    if (Mesh.isBt) {
      if (!Mesh.canGame(id)) { Mesh.send(id, { k: 'no', why: 'far' }); toast(`${name} is too far away for a game. Ask them to come closer.`, [], 4000); return; }
      const peer = btGamePeer(id);
      S.autoInv.set(peer, name);
      peer.opened();
      Mesh.send(id, { k: 'accept' });
      return;
    }
    toast(`Letting ${name} in…`, [], 3000);
    let inv;
    try { inv = await Net.createInvite(); } catch { Mesh.send(id, { k: 'no', why: 'error' }); return; }
    if (G.role !== 'host') { inv.kill(); return; }
    S.autoInv.set(inv, name);
    const stop = Net.relayWait(inv.code, async (reply) => {
      try { await Net.acceptReply(inv, reply); hostFallback(inv); } catch {}
    });
    if (!(await Mesh.send(id, { k: 'invite', code: inv.code }))) { stop(); inv.kill(); S.autoInv.delete(inv); toast(`${name} has gone.`, [], 3000); return; }
    setTimeout(() => {
      if (inv.open) return;
      stop(); inv.kill(); S.autoInv.delete(inv);
      toast(`${name} couldn't connect. Ask them to try again.`, [], 5000);
    }, 60000);
  }
  function addJoinReq(id, name, p) {
    if ($('jr_' + id)) return;
    const row = personRow(p || { uid: id, n: name }, 'wants to join', [
      ['Let in', () => acceptJoin(id, name)],
      ['No', () => { row.remove(); renderNearby(); Mesh.send(id, { k: 'no', why: 'declined' }); }, 'wave'],
    ]);
    row.id = 'jr_' + id;
    $('joinReqs').appendChild(row);
    renderNearby();
    if (navigator.vibrate) navigator.vibrate(60);
    if (current !== 'scrLobby') toast(`${name} wants to join your game`, [['Let in', () => acceptJoin(id, name)]], 15000);
  }
  const fromWanted = (uid) => S.wantHost && (S.wantHost === '*' || S.wantHost === uid);

  // ---------------- channels + direct messages ----------------
  const CKEY = 'ta_chats_' + Mesh.profile.uid;
  const DEFAULT_CH = [['carriage', 'Everyone nearby'], ['games', 'Find players for a match'], ['meetups', 'Meet up at a station'], ['help', 'Questions, lost & found']];
  let chats = {};
  try { chats = JSON.parse(localStorage.getItem(CKEY)) || {}; } catch {}
  for (const [id, desc] of DEFAULT_CH) if (!chats['ch:' + id]) chats['ch:' + id] = { name: '#' + id, desc, msgs: [], unread: 0, last: 0 };
  let saveT = 0;
  const saveChats = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(CKEY, JSON.stringify(chats)); } catch {} }, 300); };
  const chId = (s) => String(s || '').toLowerCase().replace(/^#/, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20);
  const hhmm = (ts) => new Date(ts).toTimeString().slice(0, 5);
  const QUICK2 = ['👋 Hi!', 'Anyone up for a game?', 'Which station?', 'Join my game!', 'GG', '😂'];
  for (const q of QUICK2) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = q;
    b.onclick = () => sendChat(q); $('msgQuick').appendChild(b);
  }
  function thread(key, p) {
    if (!chats[key]) {
      if (key.startsWith('dm:')) chats[key] = { name: p ? p.n : 'Someone', e: p && p.e, c: p && p.c, msgs: [], unread: 0, last: 0 };
      else chats[key] = { name: '#' + key.slice(3), desc: 'Made by someone nearby', msgs: [], unread: 0, last: 0 };
      const old = Object.keys(chats).filter((k) => k !== key && !DEFAULT_CH.some(([id]) => k === 'ch:' + id));
      if (old.length > 50) delete chats[old.sort((a, b) => chats[a].last - chats[b].last)[0]];   // forget the quietest
    }
    if (p && key.startsWith('dm:')) Object.assign(chats[key], { name: p.n, e: p.e, c: p.c });
    return chats[key];
  }
  function addMsg(key, from, x, mid, ts, mine = false) {
    const t = thread(key, key.startsWith('dm:') && !mine ? from : null);
    if (mid && t.msgs.some((m) => m.mid === mid)) return false;
    t.msgs.push({ mid, f: { uid: from.uid, n: from.n, e: from.e, c: from.c }, x, ts: ts || Date.now(), me: mine ? 1 : 0 });
    if (t.msgs.length > 150) t.msgs.splice(0, t.msgs.length - 150);
    t.last = Date.now();
    const viewing = current === 'scrChat' && S.open === key;
    if (!mine && !viewing) t.unread++;
    saveChats();
    if (viewing) renderMsgs(); else renderChannels();
    return true;
  }
  function renderChannels() {
    let total = 0;
    const row = (key, t) => {
      total += t.unread;
      const d = document.createElement('div'); d.className = 'chI';
      const dm = key.startsWith('dm:');
      const av = dm ? avatar(t) : (() => { const a = document.createElement('div'); a.className = 'av'; a.textContent = '#'; return a; })();
      const who = document.createElement('div'); who.className = 'who';
      const b = document.createElement('b'); b.textContent = t.name;
      const last = t.msgs[t.msgs.length - 1];
      const sm = document.createElement('small'); sm.textContent = last ? `${last.me ? 'You' : last.f.n}: ${last.x}` : t.desc || '';
      who.append(b, sm); d.append(av, who);
      if (t.unread) { const u = document.createElement('span'); u.className = 'badge'; u.textContent = t.unread; d.appendChild(u); }
      d.onclick = () => openThread(key);
      return d;
    };
    const byLast = (a, b) => chats[b].last - chats[a].last;
    const chs = Object.keys(chats).filter((k) => k.startsWith('ch:')).sort((a, b) => (b === 'ch:carriage') - (a === 'ch:carriage') || byLast(a, b));
    const dms = Object.keys(chats).filter((k) => k.startsWith('dm:')).sort(byLast);
    $('chList').innerHTML = ''; for (const k of chs) $('chList').appendChild(row(k, chats[k]));
    $('dmList').innerHTML = '';
    for (const k of dms) $('dmList').appendChild(row(k, chats[k]));
    if (!dms.length) $('dmList').innerHTML = '<div class="nbEmpty">Tap 💬 next to someone in Nearby to message them.</div>';
    $('chSub').textContent = Mesh.isBt ? 'Public chats with everyone in Bluetooth range. Messages hop from phone to phone.' : 'Public chats with everyone on this Wi-Fi.';
    $('chBadge').textContent = total; $('chBadge').classList.toggle('hidden', !total);
  }
  function openThread(key, p) {
    const t = thread(key, p);
    S.open = key; t.unread = 0; saveChats();
    const dm = key.startsWith('dm:');
    const av = $('chatAv'); av.textContent = dm ? t.e || '🙂' : '#'; av.style.background = dm ? t.c || '#94a0b2' : '#1f2733';
    $('chatTitle').textContent = t.name;
    $('chatSub').textContent = dm ? 'Direct message' : (t.desc || '') + (Mesh.isBt ? ' · over Bluetooth' : '');
    const person = dm && Mesh.people.find((x) => x.uid === key.slice(3));
    $('btnChatAct').classList.toggle('hidden', !(person && person.st === 'host'));
    $('btnChatAct').onclick = () => person && askJoin(person.uid, person.n);
    if (current !== 'scrChat') S.back = current;          // come back to where we were (e.g. the host's lobby)
    show('scrChat'); renderMsgs(); renderChannels();
  }
  function renderMsgs() {
    const t = chats[S.open]; if (!t) return;
    const log = $('msgLog'); log.innerHTML = '';
    if (!t.msgs.length) {
      const s = document.createElement('div'); s.className = 'msg sys';
      s.textContent = S.open.startsWith('dm:') ? 'Say hi 👋 Messages go straight to them, phone to phone.' : 'No messages yet. Say hi to everyone nearby 👋';
      log.appendChild(s);
    }
    for (const m of t.msgs) {
      const d = document.createElement('div'); d.className = 'msg' + (m.me ? ' me' : '');
      const bub = document.createElement('div'); bub.className = 'bub';
      if (!m.me && !S.open.startsWith('dm:')) { const n = document.createElement('b'); n.textContent = m.f.n; bub.appendChild(n); }
      bub.appendChild(document.createTextNode(m.x));
      const tm = document.createElement('i'); tm.textContent = hhmm(m.ts); bub.appendChild(tm);
      if (!m.me) d.appendChild(avatar(m.f));
      d.appendChild(bub); log.appendChild(d);
    }
    log.scrollTop = log.scrollHeight;
  }
  async function sendChat(text) {
    text = String(text).trim().slice(0, 300);
    if (!text || !S.open) return;
    const key = S.open, mid = Math.random().toString(36).slice(2, 12), ts = Date.now();
    const me = Mesh.profile;
    const ok = key.startsWith('dm:') ? await Mesh.send(key.slice(3), { k: 'dm', x: text, mid, ts })
      : await Mesh.broadcast({ k: 'ch', ch: key.slice(3), x: text, mid, ts });
    addMsg(key, { uid: me.uid, n: me.n || 'You', e: me.e, c: me.c }, text, mid, ts, true);
    if (!ok) { const s = document.createElement('div'); s.className = 'msg sys'; s.textContent = Mesh.live ? 'Not delivered: no one in range right now.' : 'Not sent: ' + (Mesh.statusText || 'offline'); $('msgLog').appendChild(s); }
  }
  $('msgForm').onsubmit = (e) => { e.preventDefault(); sendChat($('msgIn').value); $('msgIn').value = ''; };
  $('btnChatBack').onclick = () => {
    S.open = null;
    const back = S.back && S.back !== 'scrMenu' ? S.back : null;
    S.back = null;
    if (back) show(back); else { show('scrMenu'); setTab(S.tab); }
    renderChannels();
  };
  $('chNewForm').onsubmit = (e) => {
    e.preventDefault();
    const id = chId($('chNewName').value); $('chNewName').value = '';
    if (!id) return;
    const t = thread('ch:' + id); t.desc = t.desc === 'Made by someone nearby' ? 'Your channel' : t.desc; t.last = Date.now(); saveChats();
    Mesh.broadcast({ k: 'ch', ch: id, x: `created #${id}`, mid: Math.random().toString(36).slice(2, 12), ts: Date.now() });
    openThread('ch:' + id);
  };

  // ---------------- messages from people nearby ----------------
  Mesh.on('msg', (from, d, isAll) => {
    if (!d || typeof d !== 'object') return;
    const name = from.n || 'Someone';
    const x = typeof d.x === 'string' ? d.x.slice(0, 300) : '';
    if (d.k === 'ch' && x) { const id = chId(d.ch); if (id) addMsg('ch:' + id, from, x, d.mid, d.ts); return; }
    if (d.k === 'chat' && x) { addMsg('ch:carriage', from, x, d.mid, d.ts); return; }   // older website version
    if (isAll) return;
    if (d.k === 'dm' && x) {
      if (addMsg('dm:' + from.uid, from, x, d.mid, d.ts) && !(current === 'scrChat' && S.open === 'dm:' + from.uid)) {
        if (navigator.vibrate) navigator.vibrate(40);
        if (current !== null) toast(`💬 ${name}: ${x}`, [['Reply', () => openThread('dm:' + from.uid, from)]], 6000);
      }
    } else if (d.k === 'wave') toast(`${name} waved at you 👋`, [['👋 Wave back', () => wave(from)]]);
    else if (d.k === 'ask') {
      if (G.role === 'client' && Net.count()) return;
      toast(`${name} invites you to their game`, [['Join', () => askJoin(from.uid, name)]], 20000);
    } else if (d.k === 'join') {
      if (G.role !== 'host' || current === null) { Mesh.send(from.uid, { k: 'no', why: G.role === 'host' ? 'busy' : 'gone' }); return; }
      if (S.invited.has(from.uid)) acceptJoin(from.uid, name);
      else addJoinReq(from.uid, name, from);
    } else if (d.k === 'accept') {                       // Bluetooth: the host let us in
      if (!fromWanted(from.uid) || !Mesh.isBt) return;
      S.wantHost = null;
      if (current !== 'scrJoin') openJoin();
      joinStatus('busy', `${name} let you in. Connecting over Bluetooth…`);
      joinPeer = btGamePeer(from.uid);
      joinPeer.opened();
    } else if (d.k === 'invite') {                       // online: the host sent a WebRTC invite
      if (!fromWanted(from.uid) || typeof d.code !== 'string') return;
      S.wantHost = null;
      if (current !== 'scrJoin') openJoin();
      joinStatus('busy', `${name} let you in. Connecting…`);
      applyInvite(d.code);
    } else if (d.k === 'no') {
      if (!fromWanted(from.uid)) return;
      S.wantHost = null;
      joinStatus('err', d.why === 'busy' ? `${name} is in the middle of a match. Try again when it ends.`
        : d.why === 'declined' ? `${name} said no this time.` : d.why === 'far' ? `${name} is too far away. Move closer and try again.` : `${name} isn't hosting right now.`);
    }
  });
  Mesh.on('people', () => { renderNearby(); });
  Mesh.on('status', () => { renderNearby(); });
  $('btnRoomJoin').onclick = () => {
    const code = $('inpRoom').value.replace(/\D/g, '');
    if (code.length !== 4) { toast('Room codes have 4 digits.', [], 2500); $('inpRoom').focus(); return; }
    if (!Mesh.live) {
      toast(Mesh.isBt ? (Mesh.statusText || 'Turn on Bluetooth to join.') : 'Room codes need internet. With no signal use Host / Join with a QR.', [], 4000);
      return;
    }
    const host = Mesh.people.find((p) => p.st === 'host' && p.room === code);
    if (host) askJoin(host.uid, host.n);                 // nearby (Bluetooth or same Wi-Fi)
    else if (!Mesh.isBt) askJoin(null, 'room ' + code, code);   // website: the server finds the room anywhere
    else toast(`No game with room code ${code} nearby. Check the code, and make sure your friend is hosting with the app open.`, [], 5000);
  };
  $('inpRoom').addEventListener('input', () => { const v = $('inpRoom').value.replace(/\D/g, '').slice(0, 4); if (v !== $('inpRoom').value) $('inpRoom').value = v; });
  $('inpRoom').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnRoomJoin').click(); });

  // ---------------- start ----------------
  if (Mesh.kind === 'bt') document.body.classList.add('native');
  if (!$('inpName').value && Mesh.profile.n) $('inpName').value = Mesh.profile.n;
  setTab(S.tab); renderMe(); renderChannels();
  if (Mesh.isBt && !Mesh.hasProfile) setTimeout(() => openProfile(true), 0);   // the app: make a profile first
  else Mesh.start();

  // ---------------- offline support (PWA) ----------------
  const pill = $('offlinePill');
  if (Mesh.kind === 'bt') { pill.textContent = '✓ Android app: works fully offline'; pill.classList.add('ok'); }
  else if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
      .then(() => { pill.textContent = '✓ Saved for offline play'; pill.classList.add('ok'); })
      .catch(() => { pill.textContent = 'Offline cache unavailable here'; });
  } else pill.textContent = 'Offline mode needs the https:// link (open it once with internet)';

  // ---------------- codes opened from the phone's camera app ----------------
  // The QR holds a link like  https://…/#c=TA2…  so any camera app can open it.
  async function handleHashCode() {
    const code = Net.extract(decodeURIComponent(location.hash || ''));
    if (!code) return false;
    history.replaceState(null, '', location.pathname + location.search);
    const kind = await Net.kindOf(code);
    if (kind === 'o') { openJoin(); applyInvite(code); return true; }
    if (kind === 'a') {
      show('scrRelay');
      $('txtRelay').value = code;
      setStatus($('relayStatus'), 'busy', 'Sending it to your lobby…');
      if (bc) bc.postMessage({ reply: code });
      setTimeout(() => {
        if (current === 'scrRelay' && $('relayStatus').classList.contains('busy'))
          setStatus($('relayStatus'), 'err', 'Your lobby didn\'t answer. Copy the code below and paste it in Invite → "Camera not working?".');
      }, 3000);
      return true;
    }
    return false;
  }
  $('btnCopyRelay').onclick = async () => {
    if (await copyText($('txtRelay').value, $('txtRelay'))) setStatus($('relayStatus'), 'ok', 'Copied. Paste it in your lobby\'s invite screen.');
  };
  $('btnRelayMenu').onclick = () => show('scrMenu');

  show('scrMenu');
  handleHashCode();
  addEventListener('hashchange', handleHashCode);
})();
