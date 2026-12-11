'use strict';
/* UI glue: menus, lobby, QR pairing, end screen */
(() => {
  const $ = (id) => document.getElementById(id);
  const screens = ['scrMenu', 'scrHelp', 'scrLobby', 'scrInvite', 'scrJoin', 'scrScan', 'scrRelay', 'scrEnd'];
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
      } else if (nb.autoInv.has(peer)) {
        const n = nb.autoInv.get(peer); nb.autoInv.delete(peer);
        if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
        toast(`${n} joined your game` + (Net.isRelayed(peer) ? ' (through the internet relay)' : ' ✓'));
        lobbyCount();
      }
    } else if (peer === joinPeer) {
      $('joinStep2').classList.add('hidden');
      setSteps('joinSteps', 3);
      if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
      joinStatus('ok', (Net.isRelayed(peer) ? 'Connected through the internet relay ✓' : 'Connected directly ✓') + ' Waiting for the host to start…');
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

  // ---------------- nearby players (online) ----------------
  // Everyone on the same Wi-Fi with the game open shows up here. Tap Join on a
  // host (or type their room code) → the host taps "Let in" → the invite and the
  // reply travel through the server, so nobody has to scan anything.
  const COLORS = ['#f5a524', '#60a5fa', '#f87171', '#4ade80', '#c084fc', '#fb923c', '#22d3ee', '#facc15'];
  const colorOf = (id) => COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
  const ST_TXT = { menu: 'on the menu', host: 'hosting a game', join: 'joining a game', play: 'in a match' };
  const nb = { wantHost: null, invited: new Set(), autoInv: new Map(), chatOpen: false, unread: 0, waved: new Map() };
  const hubState = () => current === null ? 'play' : G.role === 'host' ? 'host' : (G.role === 'client' || current === 'scrJoin') ? 'join' : 'menu';
  function syncHub() {
    if (G.role !== 'host') { nb.invited.clear(); $('joinReqs').innerHTML = ''; }
    Hub.set({ n: myName(), st: hubState() });
    renderNearby();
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
    const av = document.createElement('div'); av.className = 'av'; av.style.background = colorOf(p.id);
    av.textContent = (p.n || '?').trim().charAt(0).toUpperCase() || '?';
    const who = document.createElement('div'); who.className = 'who';
    const b = document.createElement('b'); b.textContent = p.n || 'Player';
    const sm = document.createElement('small'); sm.textContent = sub; if (subCls) sm.className = subCls;
    who.append(b, sm); d.append(av, who);
    for (const [label, fn, cls, dis] of buttons) {
      const btn = document.createElement('button'); btn.textContent = label; if (cls) btn.className = cls;
      btn.disabled = !!dis; btn.onclick = fn; d.appendChild(btn);
    }
    return d;
  }
  function renderNearby() {
    const live = Hub.live, list = Hub.list;
    $('nbLive').classList.toggle('on', live);
    $('nbCount').textContent = !live ? 'offline' : list.length ? `${list.length} here` : 'just you';
    $('nbCount').className = 'chip' + (live && list.length ? ' ok' : '');
    const el = $('nbList'); el.innerHTML = '';
    if (!live) {
      el.innerHTML = '<div class="nbEmpty">No internet right now, which is normal in a tunnel. Play over a hotspot: <b>Host match</b> on one phone, <b>Join match</b> on the other, and scan the QR.</div>';
    } else if (!list.length) {
      el.innerHTML = '<div class="nbEmpty">No one else here yet. Anyone on this Wi-Fi who opens the game appears here. Share the link, or host a game and tell people your room code.</div>';
    } else {
      for (const p of [...list].sort((a, b) => (b.st === 'host') - (a.st === 'host'))) {
        const host = p.st === 'host';
        el.appendChild(personRow(p, host ? `hosting · room ${p.room}` : ST_TXT[p.st] || '', host
          ? [['Join', () => askJoin(p.id, p.n)]]
          : [['👋', () => wave(p), 'wave']], host ? 'host' : ''));
      }
    }
    const hosting = G.role === 'host' && current !== null;
    $('roomLine').classList.toggle('hidden', !(hosting && live && Hub.room));
    $('roomCode').textContent = Hub.room || '';
    $('nbLobby').classList.toggle('hidden', !(hosting && live));
    const ll = $('nbLobbyList'); ll.innerHTML = '';
    if (hosting && live) {
      const free = list.filter((p) => (p.st === 'menu' || p.st === 'join') && !$('jr_' + p.id));
      if (!free.length) ll.innerHTML = '<div class="nbEmpty">No one free nearby right now. When someone opens the game on this Wi-Fi, they appear here.</div>';
      for (const p of free) {
        const sent = nb.invited.has(p.id);
        ll.appendChild(personRow(p, ST_TXT[p.st] || '', [[sent ? 'Invited ✓' : 'Invite', () => inviteNearby(p), '', sent]]));
      }
    }
  }
  function wave(p) {
    const t = nb.waved.get(p.id) || 0;
    if (Date.now() - t < 3000) return;
    nb.waved.set(p.id, Date.now());
    Hub.send(p.id, { k: 'wave' }).then((ok) => toast(ok ? `You waved at ${p.n || 'them'} 👋` : 'Couldn\'t reach them.', [], 2500));
  }
  function inviteNearby(p) {
    nb.invited.add(p.id); renderNearby();
    Hub.send(p.id, { k: 'ask' });
  }
  async function askJoin(hostId, name, room) {
    openJoin();
    nb.wantHost = hostId || '*';
    joinStatus('busy', `Asking ${name || 'the host'} to let you in…`);
    const d = { k: 'join' };
    const ok = room ? await Hub.sendRoom(room, d) : await Hub.send(hostId, d);
    if (!ok && current === 'scrJoin' && !joinPeer) {
      nb.wantHost = null;
      joinStatus('err', room ? `No open game with room code ${room}. Check the code, or ask the host to open their lobby.` : `Couldn't reach ${name || 'them'}. They may have left.`);
    }
  }
  async function acceptJoin(id, name) {
    const row = $('jr_' + id); if (row) { row.remove(); renderNearby(); }
    if (G.role !== 'host') return;
    toast(`Letting ${name} in…`, [], 3000);
    let inv;
    try { inv = await Net.createInvite(); } catch { Hub.send(id, { k: 'no', why: 'error' }); return; }
    if (G.role !== 'host') { inv.kill(); return; }
    nb.autoInv.set(inv, name);
    const stop = Net.relayWait(inv.code, async (reply) => {
      try { await Net.acceptReply(inv, reply); hostFallback(inv); } catch {}
    });
    if (!(await Hub.send(id, { k: 'invite', code: inv.code }))) { stop(); inv.kill(); nb.autoInv.delete(inv); toast(`${name} has gone.`, [], 3000); return; }
    setTimeout(() => {
      if (inv.open) return;
      stop(); inv.kill(); nb.autoInv.delete(inv);
      toast(`${name} couldn't connect. Ask them to try again.`, [], 5000);
    }, 60000);
  }
  function addJoinReq(id, name) {
    if ($('jr_' + id)) return;
    const row = personRow({ id, n: name }, 'wants to join', [
      ['Let in', () => acceptJoin(id, name)],
      ['No', () => { row.remove(); renderNearby(); Hub.send(id, { k: 'no', why: 'declined' }); }, 'wave'],
    ]);
    row.id = 'jr_' + id;
    $('joinReqs').appendChild(row);
    renderNearby();
    if (navigator.vibrate) navigator.vibrate(60);
    if (current !== 'scrLobby') toast(`${name} wants to join your game`, [['Let in', () => acceptJoin(id, name)]], 15000);
  }
  Hub.on('msg', (m) => {
    const d = m.d, name = m.n || 'Someone';
    if (m.all) { if (d.k === 'chat' && typeof d.x === 'string') nbChatAdd(name, d.x.slice(0, 140)); return; }
    if (d.k === 'wave') toast(`${name} waved at you 👋`, [['👋 Wave back', () => wave({ id: m.from, n: name })]]);
    else if (d.k === 'ask') {
      if (G.role === 'client' && Net.count()) return;           // already in a game
      toast(`${name} invites you to their game`, [['Join', () => askJoin(m.from, name)]], 20000);
    } else if (d.k === 'join') {
      if (G.role !== 'host' || current === null) { Hub.send(m.from, { k: 'no', why: G.role === 'host' ? 'busy' : 'gone' }); return; }
      if (nb.invited.has(m.from)) acceptJoin(m.from, name);       // we invited them: let them straight in
      else addJoinReq(m.from, name);
    } else if (d.k === 'invite') {
      if (!nb.wantHost || (nb.wantHost !== '*' && nb.wantHost !== m.from) || typeof d.code !== 'string') return;
      nb.wantHost = null;
      if (current !== 'scrJoin') openJoin();
      joinStatus('busy', `${name} let you in. Connecting…`);
      applyInvite(d.code);
    } else if (d.k === 'no') {
      if (!nb.wantHost || (nb.wantHost !== '*' && nb.wantHost !== m.from)) return;
      nb.wantHost = null;
      joinStatus('err', d.why === 'busy' ? `${name} is in the middle of a match. Try again when it ends.`
        : d.why === 'declined' ? `${name} said no this time.` : `${name} isn't hosting right now.`);
    }
  });
  Hub.on('list', renderNearby);
  Hub.on('room', renderNearby);
  Hub.on('status', renderNearby);
  $('btnRoomJoin').onclick = () => {
    const code = $('inpRoom').value.replace(/\D/g, '');
    if (!Hub.live) { toast('Room codes need internet. With no signal use Host / Join with a QR.', [], 4000); return; }
    if (code.length !== 4) { toast('Room codes have 4 digits.', [], 2500); return; }
    askJoin(null, 'room ' + code, code);
  };
  $('inpRoom').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnRoomJoin').click(); });

  // nearby chat: everyone on this Wi-Fi, before anyone starts a game
  const NB_QUICK = ['👋 Hi!', 'Anyone up for a game?', 'Join my room!', 'Which station?', 'GG', '😂'];
  for (const q of NB_QUICK) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = q;
    b.onclick = () => nbChatSend(q); $('nbQuick').appendChild(b);
  }
  function nbChatAdd(name, text, cls = '') {
    const log = $('nbChatLog');
    const d = document.createElement('div'); d.className = 'ln ' + cls;
    if (cls === 'sys') d.textContent = text;
    else { const b = document.createElement('b'); b.textContent = name; d.append(b, document.createTextNode(text)); }
    log.appendChild(d);
    while (log.children.length > 60) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
    if (cls) return;
    if (!nb.chatOpen) {
      nb.unread++; $('nbUnread').textContent = nb.unread; $('nbUnread').classList.remove('hidden');
      if (current === 'scrMenu') toast(`${name}: ${text}`, [['Reply', openNbChat]], 5000);
    }
  }
  function openNbChat() {
    nb.chatOpen = true; nb.unread = 0; $('nbUnread').classList.add('hidden');
    $('nbChatWrap').classList.remove('hidden');
    if (!$('nbChatLog').children.length) nbChatAdd('', Hub.live ? 'Messages go to everyone nearby with the game open.' : 'Nearby chat needs internet. In a tunnel, chat inside a hotspot game instead.', 'sys');
    $('nbChatLog').scrollTop = 1e6;
  }
  $('btnNbChat').onclick = () => {
    if (nb.chatOpen) { nb.chatOpen = false; $('nbChatWrap').classList.add('hidden'); } else openNbChat();
  };
  async function nbChatSend(text) {
    text = String(text).trim().slice(0, 140);
    if (!text) return;
    if (!Hub.live) { nbChatAdd('', 'Not sent: no internet.', 'sys'); return; }
    nbChatAdd('You', text, 'me');
    if (!(await Hub.chat({ k: 'chat', x: text }))) nbChatAdd('', 'Not sent, try again in a moment.', 'sys');
  }
  $('nbChatForm').onsubmit = (e) => { e.preventDefault(); nbChatSend($('nbChatIn').value); $('nbChatIn').value = ''; };
  Hub.start();

  // ---------------- offline support (PWA) ----------------
  const pill = $('offlinePill');
  if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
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
