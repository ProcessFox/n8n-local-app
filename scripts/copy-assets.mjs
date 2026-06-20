// Copies static renderer assets (HTML/CSS/images) into dist/, since tsc only
// emits .js. Cross-platform (used on macOS + Windows build machines).
import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 1) Renderer HTML/CSS
const from = resolve(root, 'src/renderer');
const to = resolve(root, 'dist/renderer');
if (existsSync(from)) {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true, filter: (src) => !src.endsWith('.ts') });
  console.log(`[copy-assets] ${from} -> ${to}`);
} else {
  console.warn('[copy-assets] no src/renderer directory, skipping');
}

// 2) Tray icons into dist/assets. Source is build/fox_mini-icon.png, pre-sized
//    into trayTemplate.png (16, macOS) + trayTemplate@2x.png (32) + tray.png
//    (32, Windows/Linux). Electron auto-picks the @2x rep when present.
const assets = resolve(root, 'dist/assets');
mkdirSync(assets, { recursive: true });
for (const icon of ['tray.png', 'trayTemplate.png', 'trayTemplate@2x.png']) {
  const src = resolve(root, 'build', icon);
  if (existsSync(src)) copyFileSync(src, resolve(assets, icon));
}
console.log('[copy-assets] tray icons -> dist/assets');
