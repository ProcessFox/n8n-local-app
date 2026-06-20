import net from 'node:net';
import { LISTEN_ADDRESS } from './config';

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, LISTEN_ADDRESS);
  });
}

/** Returns the preferred port if free, otherwise the next free port found. */
export async function resolvePort(preferred: number): Promise<number> {
  if (await isFree(preferred)) return preferred;
  for (let p = preferred + 1; p < preferred + 100; p++) {
    if (await isFree(p)) return p;
  }
  throw new Error('No free port found near ' + preferred);
}
