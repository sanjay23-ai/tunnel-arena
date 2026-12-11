# Tunnel Arena — Offline TDM (MVP)

A top-down Team Deathmatch game you can play on the Tube with **no internet**.
The arena is a mirrored container yard. Blue fights Red, and the first team to 30 kills or the higher score after 5 minutes wins. Hosted matches are real players only, with no bots: everyone who joins is split into the two teams. **Practice** mode is where you play against bots.

## Arsenal
Pick a primary in the menu, the lobby or the death screen (it applies on your next life). Everyone also carries a P-9 pistol and 2 frags.

| Gun | Damage | Fire rate | Mag | Range | Feel |
|---|---|---|---|---|---|
| **AR-7** (AR) | 20 | 105 ms | 30 | 1000 | All-rounder |
| **Vector-S** (SMG) | 15 | 68 ms | 35 | 650 | Fast fire, +8% move speed, accurate on the run |
| **Pump-12** (Shotgun) | 8 × 14 | 820 ms | 6 | 420 | One-shots at close range, useless far away |
| **Longshot** (Sniper) | 90 | 1250 ms | 5 | 1900 | Laser sight, zoomed-out camera, very inaccurate while moving |
| **P-9** (Pistol, sidearm) | 22 | 210 ms | 12 | 700 | Quick backup, +12% move speed |
| **Frag grenade** | up to 115 | 1.7 s fuse | 2 per life | 165 radius | Bounces off walls, no team damage, half self-damage |

Every gun has damage falloff with distance and extra spread while moving. You can tune all of it in the `WEAPONS` table at the top of `game.js`.
In Practice, bots get random primaries and fight to suit them: shotgun bots rush, sniper bots hold still, and they'll frag you when you hide.

## How "offline multiplayer" works
- **No server.** Phones talk directly over WebRTC data channels with no STUN or TURN servers, so it only needs a shared local network.
- **Shared network = a phone hotspot.** One person turns on their hotspot (mobile data can be off) and everyone else joins it.
- **Pairing = QR codes.** The host shows an invite QR, the friend scans it and shows back a reply QR, and the host scans that. You do this once per friend.
- **Host-authoritative.** The host phone handles HP, kills, score, respawns and bots. Each player moves their own soldier, and the game syncs at 20 Hz.

## While online: Nearby players and the relay
- **Nearby players.** Everyone with the game open on the same Wi-Fi (same public address) sees each other on the menu. They can wave 👋, chat with the whole carriage, and tap **Join** on someone who is hosting. The host taps **Let in**, and the invite and reply go through the server, so nobody scans anything.
- **Room codes.** A host also gets a 4-digit code. Typing it under Nearby players works from any network.
- **Relay fallback.** Many public Wi-Fi networks (trains, cafés, offices) block phones from talking to each other, so the direct link never opens. While online, if the direct link isn't up after 4 s the game sends its traffic through the server (`/__pipe`) instead. The status then says "Connected through the internet relay".
- **Offline** none of this is needed: hotspot + QR works as before.
- Server side: `tools/hub.mjs`, in memory only. Others only see a random public id, never the id a phone connects with. Pipes are created only by an open stream, and their queues are capped at 32 KB.

## Files
| File | What it does |
|---|---|
| `index.html` | Screens: menu, lobby, invite/join, scanner, end screen |
| `game.js` | Engine: map, collision, hitscan AR, bots with A* pathfinding, rendering, touch joystick + FIRE/JUMP pad |
| `net.js` | Offline WebRTC, compressed signalling codes, QR draw and scan |
| `ui.js` | Connects the screens and network events to the game |
| `sw.js` + `manifest.webmanifest` | PWA, so it's cached for offline play after one visit |
| `server.mjs`, `tools/pair.mjs`, `tools/hub.mjs` | Production server, one-scan pairing mailbox, Nearby players hub + game relay |
| `tools/dev-server.mjs`, `tools/devlog.js` | Phone testing server with remote logging |
| `vendor/` | `qrcode-generator` (MIT) and `jsQR` (Apache-2.0), bundled so they work offline |

## Run / deploy
No build step and no npm packages are needed to run the game. It's plain files plus a tiny Node server.
```bash
# production server (plain HTTP: put HTTPS in front of it)
PORT=8000 node server.mjs          # or: npm start
```
`server.mjs` serves only the game's own files and the `/__pair` relay. While phones are online, the relay passes the friend's reply back to the host, so pairing needs **one** scan. Offline in the tunnel there's no relay, and the game falls back to the two-way QR scan automatically.

**HTTPS is required.** Phones only allow the camera (QR scanning) and the offline cache on https.

### Deploy on exe.dev
**Live:** https://tunnel-arena.exe.xyz/ (public). To ship an update, commit it, then run `sh tools/deploy-exe.sh`.

First-time setup:
```bash
ssh exe.dev new                                    # create a VM; note its name <vm> → https://<vm>.exe.xyz
ssh <vm>.exe.xyz 'sudo apt-get install -y nodejs'     # Node 18+, no npm packages needed
git archive HEAD | ssh <vm>.exe.xyz 'mkdir -p ~/tunnel-arena && tar xf - -C ~/tunnel-arena'
# then run server.mjs as a systemd service (PORT=8000, Restart=always)
ssh exe.dev share port <vm> 8000                   # route https://<vm>.exe.xyz to the server
ssh exe.dev share set-public <vm>                  # let anyone open it (VMs are private by default)
```
Open the URL **once with internet** on every phone and choose **Add to Home Screen**. After that it launches offline.

### Testing on real phones (LAN)
`tools/dev-server.mjs` serves over https with your own certificate, and collects errors, camera and connection logs from every phone in one file:
```bash
node tools/dev-server.mjs cert.pem key.pem 3443 phone-log.jsonl
```

## Controls
- **Phone:** joystick bottom-left moves you (touch anywhere on the left and it jumps under your thumb). Hold the red **FIRE** button to shoot. It aims itself at the nearest enemy you can see, or slide your thumb off it to aim by hand. The gold ring around FIRE is your magazine, one segment per bullet. **JUMP** hops you over crates (not containers). Drag the empty right side to aim without shooting. Around FIRE: reload ⟳, frag 💣 and swap gun ⇄.
- **Keyboard:** WASD to move, mouse to aim, click to shoot. Q, 1, 2 or the mouse wheel swap guns, G throws a frag at the cursor, R reloads, Space jumps.
- **Chat:** once anyone is connected, a green 💬 button appears top-right. Tap a quick phrase or type a message. It works in the lobby and during a match, all over the same hotspot with no internet.

## Known limits (MVP)
- Offline, each phone needs to be on the **same hotspot**. Websites can't use Bluetooth to find or connect to other phones (iPhone Safari has no Web Bluetooth at all), so true Bluetooth play needs a native app.
- Online, Wi-Fi that isolates clients is handled by the relay. Offline, a hotspot that isolates clients can't be worked around: try a different phone as the hotspot.
- "Nearby" means "same public internet address". Phones on mobile data each have their own, so they use a room code instead.
- The in-game camera only works over **https://** (or localhost). Over plain http the menu shows a warning and you pair with Share / Copy instead.
- Pairing codes are compact (~100 characters), and each QR is a link (`…/#c=TA2…`). If the in-game camera won't open, the phone's own camera app or Google Lens can scan it. Share (Quick Share / AirDrop) works offline too.
- The camera stays on briefly while a code is made. Without it, browsers hide the phone's real hotspot address behind a `.local` name, which phone hotspots often can't resolve.
- QR scanning uses `BarcodeDetector` only if it reports QR support, with jsQR always running as a backup.
- There's no mid-match joining, and there are no floor pickups yet (loadouts only).

## Next steps
Weapon pickups and attachments, armour and health kits, a second map, crouch/peek, a host migration option, and an Android app (Capacitor + Google Nearby Connections) for real Bluetooth / Wi-Fi Direct discovery and play with no hotspot.
