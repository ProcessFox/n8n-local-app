import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, session, shell, Tray } from 'electron';
import path from 'node:path';
import { DEFAULT_N8N_VERSION, PREFERRED_PORT } from './config';
import { loadOrCreateSecrets, Secrets } from './secrets';
import { installedVersion, installVersion, isInstalled, setCurrent } from './n8nManager';
import { isRunning, startN8n, stopN8n, RunningN8n } from './n8nProcess';
import { resolvePort } from './portManager';
import { ensureLoggedIn } from './auth';
import { isAutostartEnabled, setAutostart } from './autostart';
import { listAvailableVersions, updateN8nTo } from './n8nUpdater';
import { checkForAppUpdates, initAppUpdater } from './appUpdater';
import { loadSettings, saveSettings, N8nUserSettings } from './n8nSettings';
import { logsDir } from './config';
import { log } from './logger';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let running: RunningN8n | null = null;
let currentSecrets: Secrets | null = null;
let updating = false;
let isQuitting = false;
const launchedHidden = process.argv.includes('--hidden');

function status(message: string): void {
  log.info('[status]', message);
  mainWindow?.webContents.send('status', message);
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    title: 'n8n - powered by ProcessFox',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/loading.html'));

  // n8n sets the document title to "n8n [DEV]" (and the window adopts it by
  // default). Override it with a fixed ProcessFox-branded title.
  const WINDOW_TITLE = 'n8n - powered by ProcessFox';
  mainWindow.webContents.on('page-title-updated', (e) => {
    e.preventDefault();
    mainWindow?.setTitle(WINDOW_TITLE);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow?.setTitle(WINDOW_TITLE);
    log.info('Window loaded:', mainWindow?.webContents.getURL(), '| title:', mainWindow?.getTitle());
  });
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    log.error('Window failed to load', url, code, desc);
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });

  // Open external links (docs, etc.) in the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (running && url.startsWith(running.baseUrl)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function showWindow(): void {
  if (!mainWindow) createWindow();
  mainWindow?.show();
  mainWindow?.focus();
}

function trayIcon(): Electron.NativeImage {
  const name = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
  const img = nativeImage.createFromPath(path.join(__dirname, '../assets', name));
  if (img.isEmpty()) return nativeImage.createEmpty();
  if (process.platform === 'darwin') img.setTemplateImage(true);
  return img;
}

function buildTray(): void {
  tray = new Tray(trayIcon());
  tray.setToolTip('ProcessFox');
  tray.on('click', showWindow); // Windows/Linux: click opens the window
  refreshTrayMenu();
}

function refreshTrayMenu(): void {
  if (!tray) return;
  const ver = installedVersion();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: ver ? `n8n ${ver}` : 'n8n (not installed)', enabled: false },
      { label: isRunning() ? '● Running' : '○ Stopped', enabled: false },
      { type: 'separator' },
      { label: 'Open n8n', click: showWindow },
      { label: 'Settings…', click: openSettings },
      { label: 'Restart n8n', click: () => void restartN8n() },
      { type: 'separator' },
      {
        label: 'Check for n8n updates…',
        enabled: !updating,
        click: () => void checkN8nUpdate(),
      },
      { label: 'Check for app updates…', click: () => checkForAppUpdates() },
      { type: 'separator' },
      {
        label: 'Launch at login',
        type: 'checkbox',
        checked: isAutostartEnabled(),
        click: (item) => setAutostart(item.checked),
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
}

/** Update n8n to a specific version with confirmation + reload. */
async function runN8nUpdate(version: string): Promise<void> {
  if (updating || !running || !currentSecrets) return;
  updating = true;
  try {
    const result = await updateN8nTo(version, currentSecrets, running.port, status);
    // The restart drops the old connection; re-auth into the session and reload.
    await ensureLoggedIn(running.baseUrl, currentSecrets, session.defaultSession);
    await mainWindow?.loadURL(running.baseUrl);
    refreshTrayMenu();
    if (result.ok) {
      status(`Bereit. (n8n ${version})`);
    } else {
      dialog.showMessageBox({
        type: 'error',
        message: 'n8n-Update fehlgeschlagen',
        detail: result.rolledBack
          ? `Es wurde auf die vorherige Version (${result.version ?? '?'}) zurückgesetzt.\n\n${result.error ?? ''}`
          : (result.error ?? 'Unbekannter Fehler'),
      });
    }
  } finally {
    updating = false;
  }
}

/** Stop and re-bootstrap n8n (used by the tray and after a settings change). */
async function restartN8n(): Promise<void> {
  status('n8n wird neu gestartet …');
  await stopN8n();
  await bootstrap();
}

/** Tray action: check npm for the latest n8n and offer to update. */
async function checkN8nUpdate(): Promise<void> {
  try {
    const { latest } = await listAvailableVersions();
    const current = installedVersion();
    if (!latest) {
      dialog.showMessageBox({ message: 'Konnte verfügbare n8n-Versionen nicht abrufen.' });
      return;
    }
    if (latest === current) {
      dialog.showMessageBox({ message: `n8n ist aktuell (${current}).` });
      return;
    }
    const { response } = await dialog.showMessageBox({
      type: 'question',
      buttons: ['Aktualisieren', 'Abbrechen'],
      defaultId: 0,
      cancelId: 1,
      message: `Neue n8n-Version verfügbar: ${latest}`,
      detail: `Installiert: ${current ?? '?'}\n\nVor dem Update wird die Datenbank automatisch gesichert; bei Problemen wird zurückgerollt.`,
    });
    if (response === 0) await runN8nUpdate(latest);
  } catch (err) {
    log.error('checkN8nUpdate failed:', String(err));
    dialog.showMessageBox({ type: 'error', message: 'Update-Prüfung fehlgeschlagen', detail: String(err) });
  }
}

/** IPC surface for the (Phase 3) settings UI; tray uses the same functions. */
function registerIpc(): void {
  ipcMain.handle('n8n:installed-version', () => installedVersion());
  ipcMain.handle('n8n:available-versions', () => listAvailableVersions());
  ipcMain.handle('n8n:update', (_e, version: string) => runN8nUpdate(version));
  ipcMain.handle('app:check-update', () => checkForAppUpdates());
  ipcMain.handle('autostart:get', () => isAutostartEnabled());
  ipcMain.handle('autostart:set', (_e, enabled: boolean) => setAutostart(enabled));
  ipcMain.handle('logs:open', () => shell.openPath(logsDir()));
  ipcMain.handle('settings:get', () => loadSettings());
  ipcMain.handle('settings:save', (_e, next: Partial<N8nUserSettings>) => saveSettings(next));
  // Apply settings changes by restarting n8n (env vars are read at spawn).
  ipcMain.handle('n8n:restart', () => restartN8n());
}

let settingsWindow: BrowserWindow | null = null;

function openSettings(): void {
  if (settingsWindow) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 560,
    height: 900,
    minWidth: 480,
    minHeight: 560,
    resizable: true,
    title: 'ProcessFox — Einstellungen',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWindow.loadFile(path.join(__dirname, '../renderer/settings.html'));
  settingsWindow.on('closed', () => (settingsWindow = null));
  if (process.env.LAUNCHER_SETTINGS_SHOT) {
    settingsWindow.webContents.on('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 3000));
      const img = await settingsWindow!.webContents.capturePage();
      const fs = await import('node:fs');
      fs.writeFileSync(process.env.LAUNCHER_SETTINGS_SHOT!, img.toPNG());
      log.info('Settings screenshot written.');
    });
  }
}

/** Ensure n8n is installed + running + authenticated, then show it. */
async function bootstrap(): Promise<void> {
  try {
    const secrets = loadOrCreateSecrets();
    currentSecrets = secrets;

    if (!isInstalled()) {
      status('Erste Einrichtung: n8n wird installiert (einmalig, kann einige Minuten dauern) …');
      const dir = await installVersion(DEFAULT_N8N_VERSION, status);
      setCurrent(dir);
    }

    const port = await resolvePort(PREFERRED_PORT);
    status('n8n wird gestartet …');
    running = await startN8n(port, secrets);

    status('Anmeldung …');
    await ensureLoggedIn(running.baseUrl, secrets, session.defaultSession);

    refreshTrayMenu();
    status('Bereit.');
    await mainWindow?.loadURL(running.baseUrl);
    if (!launchedHidden) showWindow();
    if (process.env.LAUNCHER_DEBUG_SHOT && mainWindow) {
      await new Promise((r) => setTimeout(r, 5000)); // let the n8n SPA paint
      const img = await mainWindow.webContents.capturePage();
      const fs = await import('node:fs');
      fs.writeFileSync(process.env.LAUNCHER_DEBUG_SHOT, img.toPNG());
      log.info('Debug screenshot written to', process.env.LAUNCHER_DEBUG_SHOT, img.getSize());
    }
  } catch (err) {
    log.error('Bootstrap failed:', String(err));
    status('Fehler beim Start: ' + String(err));
    showWindow();
  }
}

// Single-instance: a second launch just reveals the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady().then(() => {
    if (app.getLoginItemSettings().openAtLogin === false && !app.isPackaged) {
      // leave autostart alone in dev
    } else {
      setAutostart(true); // enabled by default; user can disable from the tray
    }
    registerIpc();
    createWindow();
    buildTray();
    initAppUpdater();
    if (!launchedHidden) mainWindow?.show();
    bootstrap();
    if (process.env.LAUNCHER_SETTINGS_SHOT) openSettings();

    app.on('activate', showWindow);
  });

  app.on('window-all-closed', () => {
    // Stay alive in the tray so scheduled workflows keep running.
  });

  app.on('before-quit', async (e) => {
    if (running || isRunning()) {
      e.preventDefault();
      isQuitting = true;
      status('n8n wird beendet …');
      await stopN8n();
      running = null;
      app.exit(0);
    }
  });
}
