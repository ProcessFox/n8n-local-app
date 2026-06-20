import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { log } from './logger';

/**
 * User-configurable n8n instance settings exposed in the launcher's Settings
 * window. These map to n8n environment variables that n8n's own UI does NOT
 * expose (instance-level config is env-only). Persisted as plain JSON in
 * userData (non-sensitive — unlike secrets.bin) and applied at n8n spawn, so a
 * change only takes effect after an n8n restart.
 */
export interface N8nUserSettings {
  /** GENERIC_TIMEZONE — IANA zone for schedules/date math (default: from OS). */
  timezone: string;
  /** N8N_DEFAULT_LOCALE — editor UI language, e.g. "en" | "de". */
  locale: string;
  /** N8N_CONCURRENCY_PRODUCTION_LIMIT — max parallel production executions
   *  (-1 = unlimited). Lowering it caps RAM-heavy runs (e.g. local Ollama). */
  concurrency: number;
  /** EXECUTIONS_DATA_MAX_AGE — prune finished executions older than N hours. */
  executionMaxAgeHours: number;
  /** EXECUTIONS_DATA_PRUNE_MAX_COUNT — keep at most N executions (0 = no cap). */
  executionMaxCount: number;
  /** DB_SQLITE_VACUUM_ON_STARTUP — reclaim disk freed by pruning on startup. */
  vacuumOnStartup: boolean;
}

const file = () => path.join(app.getPath('userData'), 'settings.json');

/** OS-derived sensible defaults used on first run (match n8n's own defaults). */
export function defaultSettings(): N8nUserSettings {
  let timezone = 'UTC';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    /* keep UTC */
  }
  return {
    timezone,
    // n8n bundles only English UI strings (verified: no locale files ship with
    // the n8n package), so default to 'en'. The Settings dropdown is kept but
    // disabled until a future n8n version ships translation files.
    locale: 'en',
    concurrency: -1, // n8n default: unlimited
    executionMaxAgeHours: 336, // n8n default: 14 days
    executionMaxCount: 10000, // n8n default
    vacuumOnStartup: false,
  };
}

let cache: N8nUserSettings | null = null;

export function loadSettings(): N8nUserSettings {
  if (cache) return cache;
  const defaults = defaultSettings();
  const p = file();
  if (fs.existsSync(p)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<N8nUserSettings>;
      cache = { ...defaults, ...parsed };
      return cache;
    } catch (err) {
      log.error('Failed to read settings.json, using defaults:', String(err));
    }
  }
  cache = defaults;
  return cache;
}

export function saveSettings(next: Partial<N8nUserSettings>): N8nUserSettings {
  const merged = { ...loadSettings(), ...next };
  cache = merged;
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(merged, null, 2), 'utf8');
  } catch (err) {
    log.error('Failed to write settings.json:', String(err));
  }
  return merged;
}

/** Maps the persisted settings to the n8n env vars applied at spawn time. */
export function settingsEnv(s: N8nUserSettings): NodeJS.ProcessEnv {
  return {
    // GENERIC_TIMEZONE drives n8n's schedule/date logic; TZ aligns the Node
    // process itself (n8n docs recommend setting both).
    GENERIC_TIMEZONE: s.timezone,
    TZ: s.timezone,
    N8N_DEFAULT_LOCALE: s.locale,
    N8N_CONCURRENCY_PRODUCTION_LIMIT: String(s.concurrency),
    EXECUTIONS_DATA_PRUNE: 'true',
    EXECUTIONS_DATA_MAX_AGE: String(s.executionMaxAgeHours),
    EXECUTIONS_DATA_PRUNE_MAX_COUNT: String(s.executionMaxCount),
    DB_SQLITE_VACUUM_ON_STARTUP: s.vacuumOnStartup ? 'true' : 'false',
  };
}
