import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

export function getBackendBase(): string {
  const envUrl = (process.env.DESKTOP_API_URL || '').trim();
  let cfgUrl: string | undefined;
  try {
    const cfgPath = app.isPackaged
      ? path.join(process.resourcesPath, 'config', 'runtime.json')
      : path.resolve(__dirname, '../../desktop/config/runtime.json');
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      const cfg = JSON.parse(raw);
      if (cfg?.apiBaseUrl) cfgUrl = String(cfg.apiBaseUrl);
    }
  } catch {
    // ignore
  }
  return (cfgUrl || envUrl || 'http://localhost:8080').replace(/\/+$/, '');
}


