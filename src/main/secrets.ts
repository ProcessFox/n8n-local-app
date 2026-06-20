import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataDir } from './config';
import { log } from './logger';

/**
 * Persists the n8n encryption key and auto-provisioned owner credentials.
 *
 * The encryption key MUST survive reinstalls — losing it makes every stored
 * n8n credential undecryptable. We encrypt the blob with Electron's
 * OS-backed safeStorage (Keychain on macOS, DPAPI on Windows) when available,
 * and fall back to plaintext on disk only if the OS keystore is unavailable
 * (e.g. some headless Linux dev setups) — logged loudly.
 */
export interface Secrets {
  encryptionKey: string;
  ownerEmail: string;
  ownerPassword: string;
}

const file = () => path.join(app.getPath('userData'), 'secrets.bin');

function generate(): Secrets {
  return {
    encryptionKey: crypto.randomBytes(24).toString('hex'),
    ownerEmail: 'owner@n8n.local',
    // n8n requires upper/lower/number; keep it strong and store it, never shown.
    ownerPassword: `Aa1${crypto.randomBytes(18).toString('base64url')}`,
  };
}

export function loadOrCreateSecrets(): Secrets {
  const p = file();
  if (fs.existsSync(p)) {
    const raw = fs.readFileSync(p);
    try {
      const json = safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(raw)
        : raw.toString('utf8');
      return JSON.parse(json) as Secrets;
    } catch (err) {
      log.error('Failed to read secrets, regenerating (credentials may be lost):', String(err));
    }
  }
  const secrets = generate();
  persist(secrets);
  return secrets;
}

export function saveSecrets(secrets: Secrets): void {
  const json = JSON.stringify(secrets);
  let buf: Buffer;
  if (safeStorage.isEncryptionAvailable()) {
    buf = safeStorage.encryptString(json);
  } else {
    log.warn('OS keystore unavailable — secrets stored UNENCRYPTED on disk.');
    buf = Buffer.from(json, 'utf8');
  }
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), buf, { mode: 0o600 });
}

const persist = saveSecrets;

/**
 * The encryption key n8n must run with. Once n8n has written its own key into
 * `<dataDir>/.n8n/config`, that file is the source of truth — forcing a
 * different key via env makes n8n refuse to start. So if a stored key exists we
 * use it (and mirror it into our backup store, e.g. after a Keychain wipe where
 * our generated key would otherwise mismatch). Only on a truly fresh instance
 * do we hand n8n our freshly generated key.
 */
export function effectiveEncryptionKey(secrets: Secrets): string {
  const cfg = path.join(dataDir(), '.n8n', 'config');
  try {
    const stored = JSON.parse(fs.readFileSync(cfg, 'utf8'))?.encryptionKey;
    if (stored && typeof stored === 'string') {
      if (stored !== secrets.encryptionKey) {
        log.warn('Using encryption key from n8n config (differs from stored secret); syncing backup.');
        secrets.encryptionKey = stored;
        saveSecrets(secrets);
      }
      return stored;
    }
  } catch {
    /* no config yet — fresh instance */
  }
  return secrets.encryptionKey;
}
