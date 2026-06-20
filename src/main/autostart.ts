import { app } from 'electron';

/**
 * Enable/disable launch at login. Works on macOS and Windows via Electron's
 * login-item API. `openAsHidden` keeps the window closed at boot so n8n runs
 * headless in the tray and scheduled workflows fire without a visible window.
 */
export function setAutostart(enabled: boolean): void {
  app.setLoginItemSettings({
    openAtLogin: enabled,
    openAsHidden: true,
    args: ['--hidden'],
  });
}

export function isAutostartEnabled(): boolean {
  return app.getLoginItemSettings().openAtLogin;
}
