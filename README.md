# ProcessFox

ProcessFox is a desktop app (macOS + Windows) that makes running a local automation
engine painless for non-technical users. It downloads and manages a local
[n8n](https://n8n.io) instance for you: installs it on first run, keeps it running in the
background (so scheduled workflows fire without a window open), starts at login, opens it in
an app window, and logs you in automatically. Works with a local [Ollama](https://ollama.com)
instance for on-device LLM workflows.

> ## ⚠️ Unofficial — use at your own risk
>
> ProcessFox is an **independent, unofficial wrapper** around the open-source n8n engine.
> It is **not affiliated with, endorsed by, or supported by n8n GmbH or n8n.io** in any way.
> "n8n" is a trademark of its respective owner; it is referenced here only to describe what
> ProcessFox manages.
>
> ProcessFox does **not** ship or redistribute n8n — it downloads n8n from its official source
> on your machine, where **you** run it under **your own responsibility** and subject to n8n's
> [Sustainable Use License](https://docs.n8n.io/sustainable-use-license/). The software is
> provided "as is", without warranty of any kind. **Use it at your own risk.**

## Architecture (short)

ProcessFox is a **launcher/manager**, not a bundle. It does **not** ship n8n.
On first run it downloads n8n from the official npm registry into the user's data
directory and updates it from there — the user installs and runs n8n themselves.

- **Shell:** Electron + TypeScript (`src/main`, `src/preload`, `src/renderer`)
- **n8n runtime:** a dedicated bundled Node.js runtime spawns n8n as a supervised
  child process bound to `127.0.0.1`
- **Secrets:** the encryption key + auto-provisioned owner credentials are
  stored via Electron `safeStorage` (Keychain / DPAPI)
- **Data:** `<userData>/n8n-data` (SQLite); installs live under
  `<userData>/n8n-runtime/<version>` with a `current` symlink for rollback

## Develop

```bash
npm install
npm start          # builds and launches Electron (uses node/npm from PATH for n8n)
```

First launch downloads n8n (a few hundred MB, needs internet) into your user data
dir, then opens the app already signed in.

## Build a distributable

Local, unsigned macOS DMG (verified):

```bash
npm run dist:local     # -> release/ProcessFox-<version>-arm64.dmg
```

For signed, notarized, auto-updating releases you still need:
- **macOS:** an Apple Developer ID cert + notarization (set `CSC_LINK`/`CSC_KEY_PASSWORD`
  and an `afterSign` notarize hook), then `electron-builder --mac`.
- **Windows:** a code-signing cert, `electron-builder --win`.
- **Auto-update:** add a `publish` block (GitHub provider with owner/repo) and run CI with
  `--publish always`; this generates the `latest*.yml` feed that `electron-updater` consumes.
- **Bundled Node runtime:** populate `resources/node-runtime/<platform>` (see the placeholder
  there); without it the packaged app falls back to `node`/`npm` on PATH.

## License

ProcessFox itself is open source ([MIT](LICENSE)). It **does not redistribute n8n**: n8n is
downloaded by the user from its official source and runs under the user's own responsibility
per n8n's [Sustainable Use License](https://docs.n8n.io/sustainable-use-license/). ProcessFox
provides no n8n functionality as a commercial feature and has no affiliation with n8n GmbH /
n8n.io.
