# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

**ProcessFox** is a desktop **launcher/manager** for a local [n8n](https://n8n.io) instance
(macOS + Windows), built for non-technical users. It is an **unofficial, independent** wrapper —
not affiliated with n8n GmbH / n8n.io. The "ProcessFox" branding intentionally avoids leaning on
the n8n name in the product UI. It downloads n8n on first run, keeps it running in the
background (so scheduled workflows fire without a window open), starts at login, opens n8n in
an app window, and auto-logs-in. Works with a local Ollama for on-device LLM workflows.

**Core architecture decision (do not break):** the app does **NOT** bundle or redistribute n8n.
On first run it downloads n8n from the official **npm registry** into the user's data dir and
updates it from there. This keeps the user responsible for the n8n Sustainable Use License and
the launcher cleanly MIT/OSS. Treat "download, don't bundle" as a hard constraint.

## Commands

```bash
npm install          # deps (Electron postinstall may need a retry; see Gotchas)
npm start            # build + launch Electron
npm run dev          # build + launch with --enable-logging
npm run build        # generate tray icons -> tsc -> copy renderer/icon assets to dist/
npm run dist:local   # local UNSIGNED macOS DMG -> release/  (no publish metadata)
npm run dist         # full electron-builder for the current platform's targets
                     # (signing needs certs; publishing/auto-update needs a publish block — see README)
```

Build pipeline: `tsc` (`src` → `dist`) → `scripts/copy-assets.mjs` (copies `src/renderer/*.html`
and the tray icons into `dist/`). TypeScript is strict; `npx tsc --noEmit` to typecheck.

Icons: app icon = `build/icon.png` (1024²); tray = committed `build/tray*.png` derived from
`build/fox_mini-icon.png` (`trayTemplate.png` 16px + `@2x` 32px for macOS template, `tray.png`
32px for Windows/Linux).

## Layout

- `src/main/` — Electron main process (CommonJS, compiled to `dist/main/`)
  - `index.ts` — app lifecycle, tray menu, windows, IPC registration, `bootstrap()` orchestration, settings window
  - `config.ts` — all paths (userData-relative) and constants (`PREFERRED_PORT`, `DEFAULT_N8N_VERSION`)
  - `n8nManager.ts` — install n8n into `n8n-runtime/<version>/` via npm; `setCurrent()` swaps the `current` symlink/junction (versions kept side-by-side for rollback)
  - `n8nProcess.ts` — spawn + supervise the n8n child process; `waitForReady()` readiness check
  - `n8nUpdater.ts` — list npm versions, DB backup/restore, `updateN8nTo()` with rollback
  - `appUpdater.ts` — electron-updater wiring (packaged builds only)
  - `auth.ts` — auto owner-setup / login into the Electron session (the "no re-login" feature)
  - `secrets.ts` — `safeStorage`-backed encryption key + owner creds; `effectiveEncryptionKey()`
  - `runtime.ts` — resolves the Node/npm binary used to run n8n (bundled in prod, PATH in dev)
  - `n8nSettings.ts` — persistent JSON store (`settings.json`) for user-configurable n8n env
    vars (timezone, locale, concurrency, execution retention, sqlite vacuum); `settingsEnv()`
    is merged into the spawn env in `n8nProcess.ts`, so changes need an n8n restart (`restartN8n()`)
  - `portManager.ts`, `autostart.ts`, `logger.ts`
- `src/preload/index.ts` — contextBridge `window.launcher` API (status events + IPC invokes)
- `src/renderer/` — `loading.html` (startup/status screen) and `settings.html` (settings UI)
- `electron-builder.yml` — packaging; `build/` holds entitlements + (generated) tray icons
- `resources/node-runtime/` — placeholder; populate per-platform for a real distributable

## Runtime data (user's machine, never in the repo)

- `<userData>/n8n-runtime/<version>/` + `current` symlink — n8n installs
- `<userData>/n8n-data/.n8n/` — n8n's SQLite DB + `config` (holds n8n's own encryption key)
- `<userData>/backups/db-<ts>/` — pre-update DB snapshots
- `<userData>/secrets.bin` — encrypted key + owner creds (safeStorage)
- `<userData>/settings.json` — user-configurable n8n instance settings (plain JSON, non-sensitive)
- `<logs>/launcher.log` — launcher + forwarded n8n logs
- macOS userData = `~/Library/Application Support/ProcessFox` (from `productName`)

## Gotchas (learned the hard way — keep these in mind)

- **Readiness:** `/healthz` returns 200 *before* the editor + `/rest` routes are mounted. Wait
  for `GET / == 200` (`n8nProcess.ts:waitForReady`) before navigating/auth, or you get
  "Cannot GET /" and 404s on auth endpoints.
- **Auto-login cookie:** Electron `net.request` needs `useSessionCookies: true` or the `n8n-auth`
  Set-Cookie is dropped and the window shows the sign-in page.
- **Encryption key:** n8n stores its key in `<dataDir>/.n8n/config` and refuses to start if the
  env key differs. `effectiveEncryptionKey()` prefers the stored key (handles Keychain wipe).
  Don't force a different `N8N_ENCRYPTION_KEY`.
- **SQLite WAL:** reading `database.sqlite` while n8n runs can show a stale snapshot; verify
  after a clean shutdown.
- **n8n config caches `showSetupOnFirstLoad`** at boot — don't use it to confirm owner setup;
  use the setup response or the DB.
- **owner/setup idempotency:** 200 on a fresh instance, 400 if already set up → fall back to login.
- **Electron postinstall** sometimes doesn't extract the binary in restricted sandboxes; the zip
  caches under `~/Library/Caches/electron/` and can be extracted manually.
- **Packaged GUI launch has a minimal PATH** (no Homebrew/nvm node). The app therefore (a) ships
  its own Node under `resources/node-runtime/` and (b) prepends that bin dir to the PATH of every
  spawned child via `withNodeOnPath()` (`runtime.ts`). Without (a) you get `spawn node ENOENT`;
  without (b) `npm install` exits 127 and n8n's JS task runner fails — both because lifecycle
  scripts / n8n child processes shell out to `node`. Always wrap spawn env with `withNodeOnPath`.
- **n8n ships English-only UI strings** (verified on 2.26.7: no `@n8n/i18n` package, no `locales/`
  dir, no `de.json` etc. — the `languageModules-*.js` assets are CodeMirror *syntax* langs, not UI
  i18n). So `N8N_DEFAULT_LOCALE=de` has no visible effect. The settings locale dropdown is therefore
  rendered **disabled** (`settings.html`) and `defaultSettings()` pins `locale: 'en'`; re-enable
  only once a future n8n version actually bundles translation files.

## Testing approach

**The maintainer tests by building + installing the DMG directly (`npm run dist:local`, then
install `release/ProcessFox-*.dmg`), not via `npm run dev`.** This exercises the real packaged
path (`app.isPackaged` true, bundled Node runtime, minimal GUI PATH) that the dev run does not —
so prefer a DMG build for verifying anything that touches packaging, the runtime, or auto-login.

No unit-test framework yet. Verification is done by launching the real app and asserting against
`<logs>/launcher.log`, plus headless Electron harness scripts that `require('./dist/main/...')`.
**A harness must call `app.setPath('userData', ...)`** to the real launcher path, or it reads
the wrong data dir and a different Keychain context. Env-gated debug hooks exist:
`LAUNCHER_DEBUG_SHOT` (screenshot the n8n window) and `LAUNCHER_SETTINGS_SHOT` (screenshot
settings) — both write a PNG path. Launch with `--hidden` to run headless (no window).

## Status & deferred work

Phases 0–3 are complete and verified on macOS arm64 (install, auto-login, background run,
update + rollback, settings). Phase 4 is only partly done:
- ✅ local unsigned DMG (`npm run dist:local`)
- ⏸️ **Code-signing + notarization (macOS) and signing (Windows)** — needs certs; see README
- ⏸️ **CI builds + auto-update publish feed** — add a `publish` block (GitHub provider) + run with `--publish`; this generates the `latest*.yml` electron-updater consumes
- ⏸️ **Windows** — code is cross-platform but only macOS has been tested for real. Two known
  blockers before a Windows build will work: (1) `electron-builder.yml` always bundles
  `resources/node-runtime/`, which currently holds the macOS arm64 Node — a Windows build needs
  the **Windows x64 Node 22** there instead (`node-runtime/node.exe` at the dir root), so the
  shared dir must be swapped per platform (back up the macOS one first). (2) **Bug in
  `runtime.ts:npmCli()`** — it resolves npm at `lib/node_modules/npm/bin/npm-cli.js` (the
  macOS/Linux layout), but the Windows Node zip puts npm at `node_modules/npm/...` (no `lib/`),
  so packaged Windows falls back to PATH npm and fails. Fix the path before building Windows.
- ✅ **Bundled Node runtime** — Node 22 (arm64) lives in `resources/node-runtime/` and is used for
  npm + n8n. NOTE: that dir is `.gitignore`d (too big), so a fresh clone / CI / other platform
  must repopulate it before `dist` (download the matching `node-v22.x-<platform>` tarball, extract
  with `--strip-components=1` so `bin/node` is at the dir root). Windows needs `node-runtime/node.exe`.
- ✅ **App icon** — `build/icon.png` (1024×1024, fox-on-squircle); electron-builder generates `icon.icns`/`icon.ico` automatically
