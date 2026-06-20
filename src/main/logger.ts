import fs from 'node:fs';
import path from 'node:path';
import { logsDir } from './config';

let stream: fs.WriteStream | null = null;

function ensureStream(): fs.WriteStream {
  if (!stream) {
    const dir = logsDir();
    fs.mkdirSync(dir, { recursive: true });
    stream = fs.createWriteStream(path.join(dir, 'launcher.log'), { flags: 'a' });
  }
  return stream;
}

function write(level: string, args: unknown[]): void {
  const line = `[${new Date().toISOString()}] [${level}] ${args
    .map((a) => (typeof a === 'string' ? a : JSON.stringify(a)))
    .join(' ')}\n`;
  try {
    ensureStream().write(line);
  } catch {
    /* logging must never crash the app */
  }
  // eslint-disable-next-line no-console
  (level === 'ERROR' ? console.error : console.log)(line.trimEnd());
}

export const log = {
  info: (...args: unknown[]) => write('INFO', args),
  warn: (...args: unknown[]) => write('WARN', args),
  error: (...args: unknown[]) => write('ERROR', args),
};
