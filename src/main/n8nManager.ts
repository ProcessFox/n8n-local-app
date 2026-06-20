import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { currentLink, n8nEntry, runtimeRoot, versionDir } from './config';
import { nodeBinary, npmCli, withNodeOnPath } from './runtime';
import { log } from './logger';

export type ProgressFn = (message: string) => void;

/** True if an n8n install is active and its CLI entry exists. */
export function isInstalled(): boolean {
  try {
    const dir = fs.realpathSync(currentLink());
    return fs.existsSync(n8nEntry(dir));
  } catch {
    return false;
  }
}

/** Version string of the active install, or null. */
export function installedVersion(): string | null {
  try {
    const dir = fs.realpathSync(currentLink());
    const pkg = path.join(dir, 'node_modules', 'n8n', 'package.json');
    return JSON.parse(fs.readFileSync(pkg, 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

/**
 * Installs n8n@version into its own prefix and returns that dir. Does NOT swap
 * `current` — callers decide when to activate it, which keeps old versions
 * side-by-side so the updater can roll back. Reuses an existing valid install.
 */
export async function installVersion(version: string, onProgress: ProgressFn): Promise<string> {
  const dir = versionDir(version);
  if (fs.existsSync(n8nEntry(dir))) {
    onProgress(`n8n ${version} bereits vorhanden.`);
    return dir;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'n8n-runtime', private: true }));

  onProgress(`n8n ${version} wird heruntergeladen …`);
  await runNpmInstall(dir, version, onProgress);

  if (!fs.existsSync(n8nEntry(dir))) {
    throw new Error('Install finished but n8n entry not found in ' + dir);
  }
  onProgress(`n8n ${version} installiert.`);
  return dir;
}

function runNpmInstall(prefix: string, version: string, onProgress: ProgressFn): Promise<void> {
  const cli = npmCli();
  const args = cli ? [cli] : [];
  args.push('install', `n8n@${version}`, '--prefix', prefix, '--no-audit', '--no-fund', '--loglevel', 'http');
  const cmd = cli ? nodeBinary() : 'npm';

  log.info('Installing n8n:', cmd, args.join(' '));
  const child = spawn(cmd, args, { cwd: prefix, env: withNodeOnPath(process.env) });

  return new Promise((resolve, reject) => {
    const onData = (b: Buffer) => {
      const s = b.toString().trim();
      if (s) onProgress(lastLine(s));
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`npm install exited with code ${code}`)),
    );
  });
}

function lastLine(s: string): string {
  const lines = s.split('\n').filter(Boolean);
  return lines[lines.length - 1] ?? s;
}

/** Atomically repoint the `current` symlink/junction at the given install dir. */
export function setCurrent(dir: string): void {
  const link = currentLink();
  const tmp = link + '.tmp';
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  fs.mkdirSync(runtimeRoot(), { recursive: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.symlinkSync(dir, tmp, type);
  fs.rmSync(link, { recursive: true, force: true });
  fs.renameSync(tmp, link);
  log.info('current ->', dir);
}

/** The install dir `current` resolves to, or null if not set. */
export function currentTargetDir(): string | null {
  try {
    return fs.realpathSync(currentLink());
  } catch {
    return null;
  }
}

export function activeInstallDir(): string {
  fs.mkdirSync(runtimeRoot(), { recursive: true });
  return fs.realpathSync(currentLink());
}
