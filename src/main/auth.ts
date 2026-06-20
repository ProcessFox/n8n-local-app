import { net, Session } from 'electron';
import { Secrets } from './secrets';
import { log } from './logger';

/**
 * Gives the user a "no re-login" experience while keeping n8n auth enabled.
 *
 * Strategy (robust against n8n version/shape differences): always try to
 * provision the owner first. On a fresh instance that succeeds and also
 * authenticates the session. On an already-initialised instance the setup call
 * fails (e.g. 400) and we fall back to logging in. All requests go through the
 * Electron session the viewer BrowserWindow uses, so the auth cookie lands in
 * that session's (persisted) cookie jar and the window loads already signed in.
 */
export async function ensureLoggedIn(baseUrl: string, secrets: Secrets, session: Session): Promise<void> {
  try {
    const setup = await jsonRequest('POST', `${baseUrl}/rest/owner/setup`, {
      email: secrets.ownerEmail,
      firstName: 'Local',
      lastName: 'User',
      password: secrets.ownerPassword,
    }, session);

    if (setup.status >= 200 && setup.status < 300) {
      log.info('Owner account provisioned (first run).');
      return;
    }

    log.info(`Owner setup returned ${setup.status} (likely already set up) — logging in.`);
    const login = await jsonRequest('POST', `${baseUrl}/rest/login`, {
      // key name varies across n8n versions — send both; n8n ignores extras
      email: secrets.ownerEmail,
      emailOrLdapLoginId: secrets.ownerEmail,
      password: secrets.ownerPassword,
    }, session);

    if (login.status >= 200 && login.status < 300) {
      log.info('Logged in to n8n.');
    } else {
      log.warn(`Login returned ${login.status}; user may need to sign in manually.`);
    }
  } catch (err) {
    // Non-fatal: the user can still log in manually in the window.
    log.error('Auto-login failed:', String(err));
  }
}

interface JsonResponse {
  status: number;
  body: any;
}

function jsonRequest(
  method: string,
  url: string,
  body: unknown | undefined,
  session: Session,
): Promise<JsonResponse> {
  return new Promise((resolve, reject) => {
    // useSessionCookies is required for Set-Cookie responses to be stored in
    // (and cookies sent from) the session's cookie jar — without it the n8n
    // auth cookie is dropped and the BrowserWindow shows the sign-in page.
    const request = net.request({ method, url, session, useSessionCookies: true });
    request.setHeader('Content-Type', 'application/json');
    request.setHeader('Accept', 'application/json');
    let chunks = '';
    request.on('response', (response) => {
      response.on('data', (d) => (chunks += d.toString()));
      response.on('end', () => {
        let parsed: any = undefined;
        try {
          parsed = chunks ? JSON.parse(chunks) : undefined;
        } catch {
          /* non-JSON body */
        }
        resolve({ status: response.statusCode ?? 0, body: parsed });
      });
    });
    request.on('error', reject);
    if (body !== undefined) request.write(JSON.stringify(body));
    request.end();
  });
}
