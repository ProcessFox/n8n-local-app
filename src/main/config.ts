import { app } from 'electron';
import path from 'node:path';

/** Port n8n binds to by default; falls back to a free port if taken. */
export const PREFERRED_PORT = 5678;
export const LISTEN_ADDRESS = '127.0.0.1';

/** n8n version installed on first run. Pinned for reproducibility; the
 *  in-app updater (Phase 2) bumps this. */
export const DEFAULT_N8N_VERSION = '2.26.7';

const userData = () => app.getPath('userData');

/** Root that holds versioned n8n installs side-by-side plus a `current` link. */
export const runtimeRoot = () => path.join(userData(), 'n8n-runtime');
export const versionDir = (version: string) => path.join(runtimeRoot(), version);
export const currentLink = () => path.join(runtimeRoot(), 'current');

/** Resolved n8n CLI entry inside the active install. */
export const n8nEntry = (installDir: string) =>
  path.join(installDir, 'node_modules', 'n8n', 'bin', 'n8n');

/** n8n's data directory (SQLite DB + config live under <dataDir>/.n8n). */
export const dataDir = () => path.join(userData(), 'n8n-data');
export const sqliteFile = () => path.join(dataDir(), '.n8n', 'database.sqlite');

/** Where pre-update DB snapshots are kept. */
export const backupsDir = () => path.join(userData(), 'backups');

export const logsDir = () => app.getPath('logs');
