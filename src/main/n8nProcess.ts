import { ChildProcess, spawn } from 'node:child_process';
import http from 'node:http';
import { activeInstallDir } from './n8nManager';
import { nodeBinary, withNodeOnPath } from './runtime';
import { dataDir, n8nEntry, LISTEN_ADDRESS } from './config';
import { effectiveEncryptionKey, Secrets } from './secrets';
import { loadSettings, settingsEnv } from './n8nSettings';
import { log } from './logger';

export interface RunningN8n {
  port: number;
  baseUrl: string;
}

let child: ChildProcess | null = null;
let stopping = false;
let restarts = 0;

/** Spawn n8n as a supervised child process and resolve once it is healthy. */
export async function startN8n(port: number, secrets: Secrets): Promise<RunningN8n> {
  const installDir = activeInstallDir();
  const entry = n8nEntry(installDir);
  // withNodeOnPath: n8n spawns its own child processes (e.g. the JS task
  // runner) that need `node` on PATH — critical in packaged GUI launches.
  const env = withNodeOnPath({
    ...process.env,
    N8N_USER_FOLDER: dataDir(),
    N8N_PORT: String(port),
    N8N_LISTEN_ADDRESS: LISTEN_ADDRESS,
    N8N_ENCRYPTION_KEY: effectiveEncryptionKey(secrets),
    N8N_DIAGNOSTICS_ENABLED: 'false',
    N8N_SECURE_COOKIE: 'false', // session cookie over http on localhost
    DB_TYPE: 'sqlite',
    N8N_HIRING_BANNER_ENABLED: 'false',
    // User-configurable instance settings (timezone, locale, concurrency,
    // execution retention, sqlite vacuum). Applied last so they win.
    ...settingsEnv(loadSettings()),
  });

  stopping = false;
  spawnChild(entry, env, port);
  // /healthz comes up before the editor + /rest routes are mounted, so wait
  // until GET / returns 200 (full server ready) to avoid "Cannot GET /" and
  // 404s on the auth endpoints.
  await waitForReady(port, 120_000);
  return { port, baseUrl: `http://${LISTEN_ADDRESS}:${port}` };
}

function spawnChild(entry: string, env: NodeJS.ProcessEnv, port: number): void {
  log.info('Starting n8n on port', port);
  child = spawn(nodeBinary(), [entry, 'start'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (b) => log.info('[n8n]', b.toString().trimEnd()));
  child.stderr?.on('data', (b) => log.warn('[n8n]', b.toString().trimEnd()));
  child.on('exit', (code) => {
    log.warn('n8n exited with code', String(code));
    child = null;
    if (!stopping && restarts < 5) {
      restarts++;
      log.info('Supervisor restarting n8n (attempt', restarts, ')');
      setTimeout(() => spawnChild(entry, env, port), 1500);
    }
  });
}

function waitForReady(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      // GET / returns 200 only once the editor frontend (and with it the /rest
      // router) is mounted; during startup it is "Cannot GET /" (404).
      const req = http.get(
        { host: LISTEN_ADDRESS, port, path: '/', timeout: 2000 },
        (res) => {
          res.resume();
          if (res.statusCode === 200) return resolve();
          retry();
        },
      );
      req.on('error', retry);
      req.on('timeout', () => req.destroy());
    };
    const retry = () => {
      if (Date.now() > deadline) return reject(new Error('n8n did not become ready in time'));
      setTimeout(tick, 1000);
    };
    tick();
  });
}

/** Stop n8n and prevent the supervisor from restarting it. */
export function stopN8n(): Promise<void> {
  stopping = true;
  return new Promise((resolve) => {
    if (!child) return resolve();
    const c = child;
    const done = () => resolve();
    c.once('exit', done);
    c.kill();
    setTimeout(() => {
      if (child) child.kill('SIGKILL');
      done();
    }, 8000);
  });
}

export function isRunning(): boolean {
  return child !== null;
}
