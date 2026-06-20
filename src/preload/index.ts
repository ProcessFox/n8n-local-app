import { contextBridge, ipcRenderer } from 'electron';

/** Safe bridge between the renderer windows and the main process. */
contextBridge.exposeInMainWorld('launcher', {
  // Loading screen: live status text.
  onStatus: (cb: (message: string) => void) => {
    const listener = (_e: unknown, message: string) => cb(message);
    ipcRenderer.on('status', listener);
    return () => ipcRenderer.removeListener('status', listener);
  },

  // Settings window.
  getInstalledVersion: (): Promise<string | null> => ipcRenderer.invoke('n8n:installed-version'),
  getAvailableVersions: (): Promise<{ latest: string | null; versions: string[] }> =>
    ipcRenderer.invoke('n8n:available-versions'),
  updateN8n: (version: string): Promise<void> => ipcRenderer.invoke('n8n:update', version),
  checkAppUpdate: (): Promise<void> => ipcRenderer.invoke('app:check-update'),
  getAutostart: (): Promise<boolean> => ipcRenderer.invoke('autostart:get'),
  setAutostart: (enabled: boolean): Promise<void> => ipcRenderer.invoke('autostart:set', enabled),
  openLogs: (): Promise<void> => ipcRenderer.invoke('logs:open'),

  // n8n instance settings (timezone, locale, concurrency, execution retention,
  // sqlite vacuum). Changes take effect after restartN8n().
  getSettings: (): Promise<N8nUserSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (next: Partial<N8nUserSettings>): Promise<N8nUserSettings> =>
    ipcRenderer.invoke('settings:save', next),
  restartN8n: (): Promise<void> => ipcRenderer.invoke('n8n:restart'),
});

interface N8nUserSettings {
  timezone: string;
  locale: string;
  concurrency: number;
  executionMaxAgeHours: number;
  executionMaxCount: number;
  vacuumOnStartup: boolean;
}
