/* A tiny cross-platform transport for DataHopper.
 *
 * - In the browser (web build), this delegates to window.fetch().
 * - In Electron (desktop build), it uses window.dh.request() exposed by preload.ts.
 *
 * Step 2 only introduces this module; we won't refactor call sites yet.
 * Later, replace direct fetch() usages with either send() or crossFetch().
 */

export type TransportRequest = {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string | ArrayBuffer | Uint8Array | null;
};

export type TransportResponse = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string; // text body; callers can JSON.parse if needed
};

function isDesktop(): boolean {
  return typeof window !== "undefined" && !!window.dh && window.dh.platform === "desktop";
}

function normalizeHeadersFromNodeLike(h: any): Headers {
  const headers = new Headers();
  if (!h) return headers;
  for (const [k, v] of Object.entries(h)) {
    if (Array.isArray(v)) {
      for (const val of v) headers.append(k, String(val));
    } else if (typeof v !== "undefined") {
      headers.set(k, String(v));
    }
  }
  return headers;
}

/** Low-level unified call that returns a simple, serializable object */
export async function send(req: TransportRequest): Promise<TransportResponse> {
  if (isDesktop()) {
    const res = await window.dh!.request({
      url: req.url,
      method: req.method,
      headers: req.headers,
      body: req.body ?? undefined
    });
    return {
      status: res?.status ?? 0,
      headers: (res?.headers as any) ?? {},
      body: res?.body ?? ""
    };
  }

  // Web fallback
  const resp = await fetch(req.url, {
    method: req.method,
    headers: req.headers,
    body: (req.body as any) ?? undefined
  });
  const bodyText = await resp.text();
  const headerObj: Record<string, string> = {};
  resp.headers.forEach((value, key) => (headerObj[key] = value));
  return { status: resp.status, headers: headerObj, body: bodyText };
}

/** Response-like wrapper so you can migrate from fetch() with minimal churn */
class ResponseLike {
  private _status: number;
  private _headers: Headers;
  private _bodyText: string;

  constructor(raw: TransportResponse) {
    this._status = raw.status;
    this._headers = normalizeHeadersFromNodeLike(raw.headers);
    this._bodyText = raw.body ?? "";
  }

  get status() { return this._status; }
  get ok() { return this._status >= 200 && this._status < 300; }
  get headers() { return this._headers; }

  async text() { return this._bodyText; }
  async json<T = unknown>(): Promise<T> {
    const t = this._bodyText?.trim() ?? "";
    return (t ? JSON.parse(t) : (null as any)) as T;
  }
}

/**
 * crossFetch: a gentle bridge to mimic fetch() with Response-like API.
 * Use this for incremental migration of existing fetch() callsites.
 */
export async function crossFetch(input: string | URL, init?: RequestInit): Promise<ResponseLike> {
  if (!isDesktop()) {
    // Browser: pass through to native fetch and wrap
    const resp = await fetch(input, init);
    const headerObj: Record<string, string> = {};
    resp.headers.forEach((v, k) => (headerObj[k] = v));
    return new ResponseLike({
      status: resp.status,
      headers: headerObj,
      body: await resp.text()
    });
  }

  // Desktop: go via preload bridge (no CORS, can hit localhost)
  const url = typeof input === "string" || input instanceof URL ? String(input) : "";
  const method = init?.method ?? "GET";
  const headers = (init?.headers ?? {}) as Record<string, string>;
  let body = (init?.body as any) ?? undefined;

  // Handle FormData for desktop - need to serialize it manually
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    // FormData cannot be serialized over IPC; convert to multipart manually
    const boundary = '----FormBoundary' + Math.random().toString(36).substring(2);
    let multipartBody = '';
    
    for (const [key, value] of body.entries()) {
      multipartBody += `--${boundary}\r\n`;
      if (value instanceof File) {
        const fileContent = await value.text();
        multipartBody += `Content-Disposition: form-data; name="${key}"; filename="${value.name}"\r\n`;
        multipartBody += `Content-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`;
        multipartBody += fileContent + '\r\n';
      } else {
        multipartBody += `Content-Disposition: form-data; name="${key}"\r\n\r\n`;
        multipartBody += value + '\r\n';
      }
    }
    multipartBody += `--${boundary}--\r\n`;
    
    body = multipartBody;
    headers['Content-Type'] = `multipart/form-data; boundary=${boundary}`;
  }

  const raw = await send({ url, method, headers, body });
  return new ResponseLike(raw);
}

/** Helpful flag if you ever need to branch UI affordances */
export const TransportPlatform: "web" | "desktop" = isDesktop() ? "desktop" : "web";

