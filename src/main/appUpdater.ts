import { app, dialog } from 'electron';
import { autoUpdater } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';
import { log } from './logger';

/** electron-updater needs an app-update.yml (written by electron-builder when a
 *  `publish` block is configured). Without it there is no update feed, so skip
 *  quietly instead of throwing a scary ENOENT on every launch. */
function updateFeedConfigured(): boolean {
  return fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
}

/**
 * Wires up auto-update of the launcher itself via electron-updater. Only active
 * in a packaged build that ships an update feed (configured in CI).
 */
export function initAppUpdater(): void {
  if (!app.isPackaged) return;
  if (!updateFeedConfigured()) {
    log.info('No update feed configured (no app-update.yml) — skipping app auto-update.');
    return;
  }
  autoUpdater.logger = log as unknown as typeof autoUpdater.logger;
  autoUpdater.autoDownload = true;
  autoUpdater.on('update-available', (i) => log.info('App update available:', i.version));
  autoUpdater.on('update-not-available', () => log.info('App is up to date.'));
  autoUpdater.on('error', (e) => log.error('App updater error:', String(e)));
  autoUpdater.on('update-downloaded', async (i) => {
    log.info('App update downloaded:', i.version);
    const { response } = await dialog.showMessageBox({
      type: 'info',
      buttons: ['Jetzt neu starten', 'Später'],
      defaultId: 0,
      message: `Update auf Version ${i.version} bereit`,
      detail: 'Die App startet neu, um das Update zu installieren.',
    });
    if (response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.checkForUpdates().catch((e) => log.error('App update check failed:', String(e)));
}

/** Manual trigger (from the tray) to check for launcher updates. */
export function checkForAppUpdates(): void {
  if (!app.isPackaged || !updateFeedConfigured()) {
    dialog.showMessageBox({
      message: 'App-Updates sind in dieser Version nicht konfiguriert.',
      detail: 'Automatische Updates werden erst mit einem veröffentlichten Build (CI) aktiv.',
    });
    return;
  }
  autoUpdater.checkForUpdates().catch((e) => log.error('App update check failed:', String(e)));
}
