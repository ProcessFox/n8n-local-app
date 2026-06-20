import { net } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { backupsDir, dataDir, sqliteFile } from './config';
import {
  currentTargetDir,
  installedVersion,
  installVersion,
  setCurrent,
} from './n8nManager';
import { startN8n, stopN8n } from './n8nProcess';
import { Secrets } from './secrets';
import { log } from './logger';

export interface UpdateResult {
  ok: boolean;
  version: string | null;
  rolledBack?: boolean;
  error?: string;
}

/** Fetch available n8n versions from the official npm registry. */
export async function listAvailableVersions(limit = 40): Promise<{ latest: string | null; versions: string[] }> {
  const body = await getRegistryJson('https://registry.npmjs.org/n8n');
  const latest: string | null = body?.['dist-tags']?.latest ?? null;
  // Registry lists versions oldest-first; newest-first is more useful in a UI.
  const versions = Object.keys(body?.versions ?? {}).reverse().slice(0, limit);
  return { latest, versions };
}

/** Copy the SQLite DB (incl. WAL/SHM) into a timestamped backup dir. */
export function backupDatabase(): string | null {
  const db = sqliteFile();
  if (!fs.existsSync(db)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(backupsDir(), `db-${stamp}`);
  fs.mkdirSync(dest, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    const f = db + suffix;
    if (fs.existsSync(f)) fs.copyFileSync(f, path.join(dest, path.basename(f)));
  }
  log.info('DB backed up to', dest);
  return dest;
}

/** Restore a DB backup created by backupDatabase() (used on failed updates). */
function restoreDatabase(backupDir: string): void {
  const targetDir = path.dirname(sqliteFile());
  fs.mkdirSync(targetDir, { recursive: true });
  // Remove current DB + WAL/SHM, then copy the backup files back.
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(sqliteFile() + suffix, { force: true });
  }
  for (const f of fs.readdirSync(backupDir)) {
    fs.copyFileSync(path.join(backupDir, f), path.join(targetDir, f));
  }
  log.info('DB restored from', backupDir);
}

/**
 * Switch n8n to `version`: stop → back up DB → install → activate → start.
 * On any failure (e.g. a bad migration) it rolls back the install AND the DB,
 * then restarts the previous version so the user is never left broken.
 */
export async function updateN8nTo(
  version: string,
  secrets: Secrets,
  port: number,
  onProgress: (m: string) => void,
): Promise<UpdateResult> {
  const prevDir = currentTargetDir();
  onProgress(`Update auf n8n ${version} wird vorbereitet …`);
  await stopN8n();
  const backup = backupDatabase();

  try {
    const dir = await installVersion(version, onProgress);
    setCurrent(dir);
    onProgress('Neue Version wird gestartet …');
    await startN8n(port, secrets);
    onProgress(`Erfolgreich auf n8n ${version} aktualisiert.`);
    return { ok: true, version };
  } catch (err) {
    log.error('n8n update failed, rolling back:', String(err));
    onProgress('Update fehlgeschlagen — Rollback läuft …');
    if (backup) {
      try {
        restoreDatabase(backup);
      } catch (e) {
        log.error('DB restore failed:', String(e));
      }
    }
    if (prevDir) setCurrent(prevDir);
    try {
      await startN8n(port, secrets);
    } catch (e) {
      log.error('Restart after rollback failed:', String(e));
    }
    return {
      ok: false,
      version: installedVersion(),
      rolledBack: Boolean(prevDir),
      error: String(err),
    };
  }
}

function getRegistryJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const request = net.request({ method: 'GET', url });
    // Abbreviated metadata: much smaller than the full document.
    request.setHeader('Accept', 'application/vnd.npm.install-v1+json');
    let chunks = '';
    request.on('response', (res) => {
      res.on('data', (d) => (chunks += d.toString()));
      res.on('end', () => {
        try {
          resolve(JSON.parse(chunks));
        } catch (e) {
          reject(e);
        }
      });
    });
    request.on('error', reject);
    request.end();
  });
}
