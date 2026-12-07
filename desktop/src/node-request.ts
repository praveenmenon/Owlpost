import { ipcMain, BrowserWindow, net, session } from "electron";
import { getBackendBase } from './backendBase.js';
import log from 'electron-log';
import { DEFAULT_REQUEST_TIMEOUT_MS } from './constants';
import { syncBackendSetCookie } from "./session.js";
import { loadWorkspaceProtosIntoSidecar } from "./sidecar-protos.js";

type NodeReq = {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  bodyBase64?: string; // optional base64 body for binary/protobuf
  timeoutMs?: number;  // per-request timeout (maps to RunRequest.timeoutSeconds)
  allowedRedirectHosts?: string[];
};

function canonicalFetchHost(raw: string): string | null {
  try {
    const u = new URL(raw);
    // Node's URL.hostname already includes brackets for IPv6. Wrapping again
    // produces [[::1]], which never matches the allowlist.
    let hostname = u.hostname;
    if (!(hostname.startsWith("[") && hostname.endsWith("]")) && hostname.includes(":")) {
      hostname = `[${hostname}]`;
    }
    return u.port ? `${hostname}:${u.port}` : hostname;
  } catch {
    return null;
  }
}

const CREDENTIAL_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "cookie2",
]);

function originOf(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/** Drop credentials when a redirect leaves the origin, including https → http. */
function headersForRedirect(headers: Record<string, string> | undefined, from: string, to: string): Record<string, string> {
  const next: Record<string, string> = { ...(headers || {}) };
  const fromOrigin = originOf(from);
  const toOrigin = originOf(to);
  if (!fromOrigin || !toOrigin || fromOrigin === toOrigin) return next;
  for (const key of Object.keys(next)) {
    if (CREDENTIAL_HEADERS.has(key.toLowerCase())) delete next[key];
  }
  return next;
}

async function fetchFollowingAllowlist(
  url: string,
  init: any,
  allowed: string[],
): Promise<Response> {
  const allow = new Set(allowed.map((h) => h.trim().toLowerCase()).filter(Boolean));
  let current = url;
  let method = String(init.method || "GET");
  let body = init.body;
  let headers: Record<string, string> = { ...(init.headers || {}) };
  for (let hop = 0; hop < 10; hop++) {
    const resp = await net.fetch(current, { ...init, method, body, headers, redirect: "manual" });
    if (resp.status < 300 || resp.status >= 400) return resp;
    const loc = resp.headers.get("location");
    if (!loc) return resp;
    const next = new URL(loc, current).toString();
    const host = canonicalFetchHost(next);
    if (!host || !allow.has(host.toLowerCase())) {
      throw new Error("imported collection: redirect host not trusted");
    }
    const upper = method.toUpperCase();
    // Fetch: 301/302 rewrite only POST. 303 rewrites every method except GET and HEAD.
    if (((resp.status === 301 || resp.status === 302) && upper === "POST") ||
        (resp.status === 303 && upper !== "GET" && upper !== "HEAD")) {
      method = "GET";
      body = undefined;
    }
    headers = headersForRedirect(headers, current, next);
    current = next;
  }
  throw new Error("stopped after 10 redirects");
}

function resolveUrl(url: string): string {
  // Absolute URLs pass through
  if (/^https?:\/\//i.test(url)) return url;
  // Treat relative paths as API calls against backend base
  const base = getBackendBase();
  if (url.startsWith('/')) return base + url;
  return base + '/' + url.replace(/^\/+/, '');
}

/**
 * Parse a Set-Cookie header string into an Electron CookiesSetDetails object
 * Handles all cookie attributes: domain, path, expires, max-age, secure, httpOnly, sameSite
 * Properly handles cookie values containing '=' characters
 */
function parseSetCookieHeader(cookieStr: string, baseUrl: string): Electron.CookiesSetDetails | null {
  try {
    // Split by semicolon, but be careful with cookie values that contain semicolons
    const parts = cookieStr.split(';').map(s => s.trim());
    if (parts.length === 0) return null;
    
    // First part is name=value (value may contain =)
    const nameValuePart = parts[0];
    const equalsIndex = nameValuePart.indexOf('=');
    if (equalsIndex === -1) return null;
    
    const name = nameValuePart.substring(0, equalsIndex).trim();
    const value = nameValuePart.substring(equalsIndex + 1).trim();
    
    if (!name) return null;
    
    const urlObj = new URL(baseUrl);
    const cookieObj: any = {
      url: baseUrl.split('?')[0], // Remove query params
      name: name,
      value: value,
    };
    
    // Parse attributes from remaining parts
    for (let i = 1; i < parts.length; i++) {
      const attr = parts[i];
      const equalsIdx = attr.indexOf('=');
      const keyLower = (equalsIdx === -1 ? attr : attr.substring(0, equalsIdx)).toLowerCase().trim();
      const val = equalsIdx === -1 ? '' : attr.substring(equalsIdx + 1).trim().replace(/^["']|["']$/g, '');
      
      if (keyLower === 'domain') {
        cookieObj.domain = val;
      } else if (keyLower === 'path') {
        cookieObj.path = val || '/';
      } else if (keyLower === 'max-age') {
        const maxAge = parseInt(val, 10);
        if (!isNaN(maxAge)) {
          cookieObj.expirationDate = Date.now() / 1000 + maxAge;
        }
      } else if (keyLower === 'expires') {
        const expiresDate = new Date(val);
        if (!isNaN(expiresDate.getTime())) {
          cookieObj.expirationDate = expiresDate.getTime() / 1000;
        }
      } else if (keyLower === 'secure') {
        cookieObj.secure = true;
      } else if (keyLower === 'httponly' || keyLower === 'http-only') {
        cookieObj.httpOnly = true;
      } else if (keyLower === 'samesite') {
        // SameSite can be: strict, lax, no_restriction
        const sameSiteLower = val.toLowerCase();
        if (sameSiteLower === 'strict') {
          cookieObj.sameSite = 'strict';
        } else if (sameSiteLower === 'lax') {
          cookieObj.sameSite = 'lax';
        } else if (sameSiteLower === 'none') {
          cookieObj.sameSite = 'no_restriction';
        } else {
          cookieObj.sameSite = 'lax'; // Default
        }
      }
    }
    
    // Set defaults
    // Default to root path if not specified
    // Session cookies from backend (like __session) should be available site-wide
    if (!cookieObj.path) {
      cookieObj.path = '/';
    }
    
    // Don't set domain if backend didn't specify it (host-only cookie)
    // Only set domain if explicitly provided in Set-Cookie header
    // This is important for localhost vs production differences
    
    // Set expiration if not specified (default to 7 days)
    if (!cookieObj.expirationDate) {
      cookieObj.expirationDate = Date.now() / 1000 + (7 * 24 * 60 * 60); // 7 days
    }
    
    // Set secure based on URL scheme if not explicitly set
    if (cookieObj.secure === undefined) {
      cookieObj.secure = urlObj.protocol === 'https:';
    }
    
    return cookieObj;
  } catch (err: any) {
    log.error(`[node-request] Failed to parse Set-Cookie header:`, err?.message, cookieStr);
    return null;
  }
}

const activeNodeRequestAborts = new Set<AbortController>();

export function cancelActiveNodeRequest(): boolean {
  if (activeNodeRequestAborts.size === 0) return false;
  for (const ac of activeNodeRequestAborts) {
    try {
      ac.abort();
    } catch {
      // ignore
    }
  }
  activeNodeRequestAborts.clear();
  return true;
}

export async function handleNodeRequest(_event: any, req: NodeReq) {
  const fullUrl = resolveUrl(req.url);
  const init: any = { method: req.method, headers: { ...(req.headers || {}) } };

  // Per-request timeout via AbortSignal (default 5 min, matching backend runner)
  const timeoutMs = req.timeoutMs && req.timeoutMs > 0 ? req.timeoutMs : DEFAULT_REQUEST_TIMEOUT_MS;
  const abortController = new AbortController();
  activeNodeRequestAborts.add(abortController);
  const timeoutId = setTimeout(() => abortController.abort(), timeoutMs);
  init.signal = abortController.signal;
  
  try {
  // Get cookies from sessions - prioritize defaultSession (persists across restarts)
  // Then check window sessions as fallback
  try {
    const urlObj = new URL(fullUrl);
    let allCookies: Electron.Cookie[] = [];
    const windows = BrowserWindow.getAllWindows();
    
    // PRIORITY 1: Check defaultSession FIRST (persists across app restarts)
    try {
      const defaultSession = session.defaultSession;
      let cookies = await defaultSession.cookies.get({ url: fullUrl });
      if (cookies.length === 0) {
        // Try by domain
        cookies = await defaultSession.cookies.get({ domain: urlObj.hostname });
      }
      if (cookies.length === 0 && urlObj.hostname.includes('.')) {
        // Try base domain
        const domainParts = urlObj.hostname.split('.');
        if (domainParts.length >= 2) {
          const baseDomain = domainParts.slice(-2).join('.');
          cookies = await defaultSession.cookies.get({ domain: baseDomain });
        }
      }
      if (cookies.length > 0) {
        allCookies = allCookies.concat(cookies);
      }
    } catch (err: any) {
      log.error(`[node-request] Error getting cookies from defaultSession:`, err?.message);
    }
    
    // PRIORITY 2: Check window sessions as fallback (for cookies set during current session)
    if (allCookies.length === 0) {
      for (const window of windows) {
        try {
          const ses = window.webContents.session;
          // Try multiple ways to get cookies
          let cookies = await ses.cookies.get({ url: fullUrl });
          if (cookies.length === 0) {
            // Try by domain
            cookies = await ses.cookies.get({ domain: urlObj.hostname });
          }
          if (cookies.length === 0 && urlObj.hostname.includes('.')) {
            // Try base domain
            const domainParts = urlObj.hostname.split('.');
            if (domainParts.length >= 2) {
              const baseDomain = domainParts.slice(-2).join('.');
              cookies = await ses.cookies.get({ domain: baseDomain });
            }
          }
          if (cookies.length > 0) {
            allCookies = allCookies.concat(cookies);
          }
        } catch (err: any) {
          // Silently handle errors getting cookies from window
        }
      }
    }
    
    // If still no cookies, silently continue (cookies may not be needed)
    if (allCookies.length === 0) {
      // No cookies found - this is normal for unauthenticated requests
    }
    
    // Remove duplicates (same name) - prefer cookies from defaultSession
    const uniqueCookies = new Map<string, Electron.Cookie>();
    for (const cookie of allCookies) {
      if (!uniqueCookies.has(cookie.name)) {
        uniqueCookies.set(cookie.name, cookie);
      }
    }
    const cookies = Array.from(uniqueCookies.values());
    
    if (cookies.length > 0) {
      // Filter cookies that match the path and aren't expired
      const now = Date.now() / 1000;
      const validCookies: Electron.Cookie[] = [];
      const invalidCookies: Array<{ cookie: Electron.Cookie; reason: string }> = [];
      
      for (const c of cookies) {
        const cookiePath = c.path || '/';
        const pathMatches = urlObj.pathname.startsWith(cookiePath);
        const notExpired = !c.expirationDate || c.expirationDate > now;
        
        if (!pathMatches) {
          invalidCookies.push({ 
            cookie: c, 
            reason: `path mismatch: ${cookiePath} vs ${urlObj.pathname}` 
          });
        } else if (!notExpired && c.expirationDate) {
          invalidCookies.push({ 
            cookie: c, 
            reason: `expired: ${new Date(c.expirationDate * 1000).toISOString()}` 
          });
        } else {
          validCookies.push(c);
        }
      }
      
      if (validCookies.length > 0) {
        const cookieHeader = validCookies.map(c => `${c.name}=${c.value}`).join('; ');
        init.headers['Cookie'] = cookieHeader;
      }
    }
  } catch (err: any) {
    // Log error but continue - cookies might not be critical
    console.error('[node-request] Failed to get cookies from session:', err?.message, err?.stack);
  }
  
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

  let resp: Response;
  try {
    resp = req.allowedRedirectHosts
      ? await fetchFollowingAllowlist(fullUrl, init, req.allowedRedirectHosts)
      : await net.fetch(fullUrl, init);
  } catch (err) {
    throw err;
  }

  const headers: Record<string, string> = {};
  resp.headers.forEach((v, k) => (headers[k] = v));
  
  const setCookieHeaders = resp.headers.getSetCookie?.() || [];
  if (setCookieHeaders.length > 0) {
    const windows = BrowserWindow.getAllWindows();
    try {
      for (const cookieStr of setCookieHeaders) {
        const cookieObj = parseSetCookieHeader(cookieStr, fullUrl);
        if (!cookieObj) {
          continue;
        }
        const syncResult = await syncBackendSetCookie(cookieObj, fullUrl);
        if (syncResult) {
          const authenticated = syncResult === "signed-in";
          if (authenticated) {
            void loadWorkspaceProtosIntoSidecar();
          }
          windows.forEach(win => {
            if (!win.isDestroyed()) {
              win.webContents.send('dh:session-changed', { authenticated });
            }
          });
        }
      }
    } catch (err: any) {
      log.error('[node-request] Cookie sync error:', err?.message || err, err?.stack);
    }
  }
  
  const contentType = headers['content-type'] || headers['Content-Type'] || '';

  // Guard against excessively large responses that could exhaust memory.
  const MAX_RESPONSE_SIZE = 10 * 1024 * 1024; // 10 MB
  const contentLength = parseInt(headers['content-length'] || '0', 10);
  const isHeadRequest = (req.method || '').toUpperCase() === 'HEAD';

  // Pre-check Content-Length (skip for HEAD — no body despite large Content-Length).
  if (!isHeadRequest && contentLength > MAX_RESPONSE_SIZE) {
    log.warn(`[node-request] Response too large (${contentLength} bytes, limit ${MAX_RESPONSE_SIZE}). Aborting.`);
    // Cancel the body stream without buffering into memory.
    try {
      const body: any = (resp as any).body;
      if (body && typeof body.cancel === 'function') {
        await body.cancel();
      }
    } catch { /* best-effort cancel */ }
    return { status: resp.status, headers, body: `[Response too large: ${contentLength} bytes exceeds ${MAX_RESPONSE_SIZE / (1024 * 1024)}MB limit]` };
  }

  // HEAD requests have no body
  if (isHeadRequest) {
    return { status: resp.status, headers, body: '' };
  }

  // Prefer text for common text content types; otherwise return base64 for binary/protobuf
  const isText = /^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded))/i.test(contentType || '');
  if (isText) {
    const body = await resp.text();
    if (body.length > MAX_RESPONSE_SIZE) {
      log.warn(`[node-request] Text response body exceeds size limit (${body.length} bytes).`);
      return { status: resp.status, headers, body: body.slice(0, MAX_RESPONSE_SIZE) + '\n\n[Response truncated at 10MB]' };
    }
    return { status: resp.status, headers, body };
  }
  const ab = await resp.arrayBuffer();
  if (ab.byteLength > MAX_RESPONSE_SIZE) {
    log.warn(`[node-request] Binary response body exceeds size limit (${ab.byteLength} bytes).`);
    return { status: resp.status, headers, body: `[Binary response too large: ${ab.byteLength} bytes exceeds ${MAX_RESPONSE_SIZE / (1024 * 1024)}MB limit]` };
  }
  const buf = Buffer.from(new Uint8Array(ab));
  const bodyBase64 = buf.toString('base64');
  return { status: resp.status, headers, bodyBase64 };
  } finally {
    clearTimeout(timeoutId);
    activeNodeRequestAborts.delete(abortController);
  }
}