import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { log } from './logger';

/**
 * Resolves the Node.js + npm binaries used to install and run n8n.
 *
 * In a packaged build we ship a dedicated Node runtime under
 * `resources/node-runtime/` (decoupled from Electron's own Node version, as
 * required by the plan). In dev we fall back to whatever `node`/`npm` is on
 * PATH so the launcher is runnable without the bundled runtime present.
 *
 * Env overrides (useful for testing): N8N_LAUNCHER_NODE, N8N_LAUNCHER_NPM.
 */
const isWin = process.platform === 'win32';

function bundledDir(): string {
  // resourcesPath points at the app's resources/ in a packaged build.
  return path.join(process.resourcesPath ?? '', 'node-runtime');
}

export function nodeBinary(): string {
  if (process.env.N8N_LAUNCHER_NODE) return process.env.N8N_LAUNCHER_NODE;
  if (app.isPackaged) {
    const p = path.join(bundledDir(), isWin ? 'node.exe' : path.join('bin', 'node'));
    if (fs.existsSync(p)) return p;
    log.warn('Bundled Node runtime missing at', p, '- falling back to PATH node');
  }
  return 'node';
}

/** Directory containing the bundled node binary, or null when using PATH node. */
export function nodeBinDir(): string | null {
  const nb = nodeBinary();
  return nb === 'node' ? null : path.dirname(nb);
}

/**
 * Returns env with the bundled node's bin dir prepended to PATH. Essential for
 * packaged GUI launches (which inherit a minimal PATH without node): npm's
 * lifecycle scripts AND n8n's own child processes (e.g. the JS task runner)
 * shell out to `node`/`npm` and would otherwise fail with ENOENT / exit 127.
 */
export function withNodeOnPath(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const dir = nodeBinDir();
  if (!dir) return env;
  return { ...env, PATH: `${dir}${path.delimiter}${env.PATH ?? ''}` };
}

/** Path to the npm CLI JS entry, invoked as `node <npm-cli> ...`. */
export function npmCli(): string | null {
  if (process.env.N8N_LAUNCHER_NPM) return process.env.N8N_LAUNCHER_NPM;
  if (app.isPackaged) {
    const p = path.join(bundledDir(), 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (fs.existsSync(p)) return p;
    log.warn('Bundled npm missing at', p, '- falling back to PATH npm');
  }
  return null; // signal: use `npm` from PATH
}
