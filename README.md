# Tunnel Arena — Offline TDM (MVP)

A top-down Team Deathmatch game you can play on the Tube with **no internet**.
The arena is a mirrored container yard. Blue fights Red, and the first team to 30 kills or the higher score after 5 minutes wins. Hosted matches are real players only, with no bots: everyone who joins is split into the two teams. **Practice** mode is where you play against bots.

**Play:** https://tunnel-arena.exe.xyz/ · **Android app (Bluetooth, no internet):** [tunnel-arena.apk](https://tunnel-arena.exe.xyz/tunnel-arena.apk)

## Screenshots

![Gameplay: top-down container yard, score bar, minimap, joystick, fire, jump and reload buttons](docs/screenshots/gameplay.jpg)

**The app:** make a profile, see who is near you over Bluetooth, and chat in channels or direct messages.

<table>
<tr>
<td align="center"><img src="docs/screenshots/profile.jpg" width="200" alt="Profile setup"><br><b>Profile</b><br><sub>Avatar, colour, name, status</sub></td>
<td align="center"><img src="docs/screenshots/nearby.jpg" width="200" alt="Nearby players"><br><b>Nearby</b><br><sub>People in Bluetooth range</sub></td>
<td align="center"><img src="docs/screenshots/channels.jpg" width="200" alt="Channels"><br><b>Chats</b><br><sub>Channels and DMs</sub></td>
<td align="center"><img src="docs/screenshots/channel-chat.jpg" width="200" alt="#carriage channel"><br><b>#carriage</b><br><sub>Hops phone to phone</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/screenshots/direct-message.jpg" width="200" alt="Direct message"><br><b>Direct message</b></td>
<td align="center"><img src="docs/screenshots/me.jpg" width="200" alt="Me tab"><br><b>Me</b></td>
<td align="center"><img src="docs/screenshots/website-play.jpg" width="200" alt="Play tab on the website"><br><b>Play</b><br><sub>Practice, host, join</sub></td>
<td></td>
</tr>
</table>

**Joining a friend's match:** the host gets a 4-digit room code. A friend types it on Play, or taps **Join** on the host in Nearby, and the host lets them in.

<table>
<tr>
<td align="center"><img src="docs/screenshots/lobby-room-code.jpg" width="200" alt="Host lobby with room code"><br><b>Host: room code</b></td>
<td align="center"><img src="docs/screenshots/join-with-room-code.jpg" width="200" alt="Join with room code"><br><b>Friend: type the code</b></td>
<td align="center"><img src="docs/screenshots/lobby-join-request.jpg" width="200" alt="Join request"><br><b>Host: let them in</b></td>
<td align="center"><img src="docs/screenshots/joined-over-bluetooth.jpg" width="200" alt="Connected over Bluetooth"><br><b>Friend: connected</b></td>
</tr>
</table>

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

## Android app: Bluetooth, no internet
The app (`android/`, built with Capacitor) is the same game plus a Bluetooth mesh, using Google Nearby Connections (Bluetooth, BLE and Wi-Fi Direct):
- **Profile = log in.** First launch asks for a name, avatar, colour and status. It stays on the phone; people nearby see it.
- **Nearby.** Phones with the app open find each other on their own, with no internet or hotspot. Phones link to up to 6 neighbours and pass messages on for up to 4 phones, so a whole carriage connects.
- **Channels + direct messages.** #carriage, #games, #meetups, #help, plus any channel someone creates. Messages hop phone to phone. History is kept on each phone (150 messages per chat).
- **Play.** Host a match, and people next to you tap **Join**, then you tap **Let in**. The game runs over the Bluetooth link between the two phones.
- Android only: iPhones don't allow this kind of Bluetooth from other apps without a Mac-built iOS app. iPhones use the website (hotspot + QR, or Nearby while online).

Build: GitHub Actions (`.github/workflows/android.yml`) builds `tunnel-arena.apk` on every push, so nothing big needs installing locally. `tools/deploy-exe.sh` puts it on the website at `/tunnel-arena.apk`. Local build, if you have the Android SDK: `node tools/build-www.mjs && npx cap sync android && cd android && ./gradlew assembleDebug`.
Native code: `android/app/src/main/java/com/tunnelarena/app/NearbyPlugin.java`. Mesh logic: `mesh.js`. Test the mesh in a browser with no phones: open `/?sim=A`, `/?sim=B`… in tabs of one browser. `&near=B` limits who a tab can hear, to test hops.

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
| `mesh.js` | People nearby, channels, DMs: Bluetooth mesh (app) or online hub (website) |
| `android/`, `capacitor.config.json`, `tools/build-www.mjs` | The Android app |
| `server.mjs`, `tools/pair.mjs`, `tools/hub.mjs` | Production server, one-scan pairing mailbox, Nearby players hub + game relay |
| `tools/dev-server.mjs`, `tools/devlog.js` | Phone testing server with remote logging |
| `vendor/` | `qrcode-generator` (MIT) and `jsQR` (Apache-2.0), bundled so they work offline |
| `docs/screenshots/` | Screenshots used in this README |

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
- Website, offline: each phone needs to be on the **same hotspot**. Websites can't use Bluetooth to find or connect to phones; that's what the Android app is for.
- App: messages are not end-to-end encrypted, and phones in between pass them on (a DM's text is readable by the phones that forward it). Bluetooth range is roughly 10–30 m per hop.
- Online, Wi-Fi that isolates clients is handled by the relay. Offline, a hotspot that isolates clients can't be worked around: try a different phone as the hotspot.
- "Nearby" means "same public internet address". Phones on mobile data each have their own, so they use a room code instead.
- The in-game camera only works over **https://** (or localhost). Over plain http the menu shows a warning and you pair with Share / Copy instead.
- Pairing codes are compact (~100 characters), and each QR is a link (`…/#c=TA2…`). If the in-game camera won't open, the phone's own camera app or Google Lens can scan it. Share (Quick Share / AirDrop) works offline too.
- The camera stays on briefly while a code is made. Without it, browsers hide the phone's real hotspot address behind a `.local` name, which phone hotspots often can't resolve.
- QR scanning uses `BarcodeDetector` only if it reports QR support, with jsQR always running as a backup.
- There's no mid-match joining, and there are no floor pickups yet (loadouts only).

## Next steps
Weapon pickups and attachments, armour and health kits, a second map, crouch/peek, a host migration option, an iOS app (MultipeerConnectivity, needs a Mac), end-to-end encrypted DMs, and Play Store release signing.
