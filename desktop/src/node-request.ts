import { ipcMain, BrowserWindow, net } from "electron";
import { getBackendBase } from './backendBase.js';

type NodeReq = {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
};

function resolveUrl(url: string): string {
  // Absolute URLs pass through
  if (/^https?:\/\//i.test(url)) return url;
  // Treat relative paths as API calls against backend base
  const base = getBackendBase();
  if (url.startsWith('/')) return base + url;
  return base + '/' + url.replace(/^\/+/, '');
}

export async function handleNodeRequest(_event: any, req: NodeReq) {
  const fullUrl = resolveUrl(req.url);
  const init: any = { method: req.method, headers: req.headers || {} };
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.body != null) {
    init.body = req.body;
    init.duplex = 'half';
  }
  const resp = await net.fetch(fullUrl, init);
  const body = await resp.text();
  const headers: Record<string, string> = {};
  resp.headers.forEach((v, k) => (headers[k] = v));
  return { status: resp.status, headers, body };
}