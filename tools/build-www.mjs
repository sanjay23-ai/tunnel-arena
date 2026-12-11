// Copies the game's own files into www/ for the Android app (Capacitor's webDir).
//   node tools/build-www.mjs && npx cap sync android
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'www');
const FILES = ['index.html', 'game.js', 'net.js', 'mesh.js', 'ui.js', 'manifest.webmanifest',
  'vendor/qrcode.js', 'vendor/jsQR.js', 'icons/icon-192.png', 'icons/icon-512.png'];
fs.rmSync(OUT, { recursive: true, force: true });
for (const f of FILES) {
  fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
}
console.log(`www/: ${FILES.length} files`);
