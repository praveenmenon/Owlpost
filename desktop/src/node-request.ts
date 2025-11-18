import { ipcMain, BrowserWindow, net } from "electron";
import { getBackendBase } from './backendBase.js';

type NodeReq = {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  bodyBase64?: string; // optional base64 body for binary/protobuf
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
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (req.bodyBase64 != null) {
      // Convert base64 to Buffer for binary/protobuf data
      init.body = Buffer.from(req.bodyBase64, 'base64');
      // duplex: 'half' is only needed for ReadableStream bodies, not Buffers
    } else if (req.body != null) {
      init.body = req.body;
      // duplex: 'half' is only needed for ReadableStream bodies, not string/Buffer bodies
    }
  }

  // Ensure backend session cookies are sent with every request
  (init as any).credentials = 'include';

  const resp = await net.fetch(fullUrl, init);
  const headers: Record<string, string> = {};
  resp.headers.forEach((v, k) => (headers[k] = v));
  const contentType = headers['content-type'] || headers['Content-Type'] || '';

  // Prefer text for common text content types; otherwise return base64 for binary/protobuf
  const isText = /^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded))/i.test(contentType || '');
  if (isText) {
    const body = await resp.text();
    return { status: resp.status, headers, body };
  }
  const ab = await resp.arrayBuffer();
  const buf = Buffer.from(new Uint8Array(ab));
  const bodyBase64 = buf.toString('base64');
  return { status: resp.status, headers, bodyBase64 };
}