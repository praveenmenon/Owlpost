import { ipcMain, BrowserWindow, net, session } from "electron";
import { getBackendBase } from './backendBase.js';
import log from 'electron-log';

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

export async function handleNodeRequest(_event: any, req: NodeReq) {
  const fullUrl = resolveUrl(req.url);
  const init: any = { method: req.method, headers: { ...(req.headers || {}) } };
  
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
        const cookieNames = cookies.map(c => c.name);
        log.info(`[node-request] ✅ Found ${cookies.length} cookies in defaultSession (persisted):`, cookieNames);
        windows.forEach(win => {
          if (!win.isDestroyed()) {
            win.webContents.send('log', { 
              level: 'info', 
              message: `[node-request] ✅ Found ${cookies.length} cookies in defaultSession: ${cookieNames.join(', ')}`,
              data: cookies.map(c => ({ name: c.name, domain: c.domain, path: c.path, expirationDate: c.expirationDate }))
            });
          }
        });
        allCookies = allCookies.concat(cookies);
      }
    } catch (err: any) {
      log.error(`[node-request] Error getting cookies from defaultSession:`, err?.message);
    }
    
    // PRIORITY 2: Check window sessions as fallback (for cookies set during current session)
    if (allCookies.length === 0) {
      log.info(`[node-request] No cookies in defaultSession, checking ${windows.length} window sessions`);
      windows.forEach(win => {
        if (!win.isDestroyed()) {
          win.webContents.send('log', { level: 'info', message: `[node-request] Checking ${windows.length} window sessions for cookies` });
        }
      });
      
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
            const cookieNames = cookies.map(c => c.name);
            log.info(`[node-request] Found ${cookies.length} cookies in window session:`, cookieNames);
            windows.forEach(win => {
              if (!win.isDestroyed()) {
                win.webContents.send('log', { 
                  level: 'info', 
                  message: `[node-request] Found ${cookies.length} cookies in window: ${cookieNames.join(', ')}`,
                  data: cookies.map(c => ({ name: c.name, domain: c.domain, path: c.path }))
                });
              }
            });
            allCookies = allCookies.concat(cookies);
          }
        } catch (err: any) {
          log.debug(`[node-request] Error getting cookies from window:`, err?.message);
        }
      }
    }
    
    // If still no cookies, list ALL cookies for debugging
    if (allCookies.length === 0) {
      try {
        const defaultSession = session.defaultSession;
        const allCookiesInSession = await defaultSession.cookies.get({});
        const allCookiesInfo = allCookiesInSession.map(c => ({ 
          name: c.name, 
          domain: c.domain || '(host-only)', 
          path: c.path,
          expirationDate: c.expirationDate,
          expirationDateFormatted: c.expirationDate ? new Date(c.expirationDate * 1000).toISOString() : 'none',
          expired: c.expirationDate ? c.expirationDate < Date.now() / 1000 : false,
          httpOnly: c.httpOnly,
          secure: c.secure
        }));
        log.warn(`[node-request] ❌ No cookies found for ${urlObj.hostname}. Total cookies in defaultSession: ${allCookiesInSession.length}`, allCookiesInfo);
        windows.forEach(win => {
          if (!win.isDestroyed()) {
            win.webContents.send('log', { 
              level: 'warn', 
              message: `[node-request] ❌ No cookies found for ${urlObj.hostname}. Total cookies in defaultSession: ${allCookiesInSession.length}`,
              data: allCookiesInfo
            });
          }
        });
      } catch (err: any) {
        log.error(`[node-request] Error listing all cookies:`, err?.message);
      }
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
          log.debug(`[node-request] Cookie ${c.name} path mismatch: ${cookiePath} vs ${urlObj.pathname}`);
        } else if (!notExpired && c.expirationDate) {
          invalidCookies.push({ 
            cookie: c, 
            reason: `expired: ${new Date(c.expirationDate * 1000).toISOString()}` 
          });
          log.debug(`[node-request] Cookie ${c.name} expired: ${new Date(c.expirationDate * 1000).toISOString()}`);
        } else {
          validCookies.push(c);
        }
      }
      
      if (validCookies.length > 0) {
        const cookieHeader = validCookies.map(c => `${c.name}=${c.value}`).join('; ');
        init.headers['Cookie'] = cookieHeader;
        const cookieInfo = validCookies.map(c => ({ 
          name: c.name, 
          domain: c.domain || '(host-only)', 
          path: c.path,
          expirationDate: c.expirationDate,
          expirationDateFormatted: c.expirationDate ? new Date(c.expirationDate * 1000).toISOString() : 'none'
        }));
        log.info(`[node-request] ✅ Including ${validCookies.length} valid cookies for ${urlObj.hostname}:`, cookieInfo);
        windows.forEach(win => {
          if (!win.isDestroyed()) {
            win.webContents.send('log', { 
              level: 'info', 
              message: `[node-request] ✅ Including ${validCookies.length} cookies: ${validCookies.map(c => c.name).join(', ')}`,
              data: cookieInfo
            });
          }
        });
      } else {
        log.warn(`[node-request] ❌ Found ${cookies.length} cookies but none are valid:`, 
          invalidCookies.map(iv => ({ name: iv.cookie.name, reason: iv.reason }))
        );
        windows.forEach(win => {
          if (!win.isDestroyed()) {
            win.webContents.send('log', { 
              level: 'warn', 
              message: `[node-request] ❌ Found ${cookies.length} cookies but none are valid`,
              data: invalidCookies.map(iv => ({ name: iv.cookie.name, reason: iv.reason }))
            });
          }
        });
      }
    } else {
      log.warn(`[node-request] ❌ No cookies found for ${urlObj.hostname}`);
      windows.forEach(win => {
        if (!win.isDestroyed()) {
          win.webContents.send('log', { level: 'warn', message: `[node-request] ❌ No cookies found for ${urlObj.hostname}` });
        }
      });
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

  const resp = await net.fetch(fullUrl, init);
  const headers: Record<string, string> = {};
  resp.headers.forEach((v, k) => (headers[k] = v));
  
  // Sync cookies from response to sessions - PRIORITIZE defaultSession (persists across restarts)
  // IMPORTANT: headers.get('set-cookie') only returns the FIRST cookie
  // Use getSetCookie() to get ALL Set-Cookie headers (OAuth responses often have multiple)
  const setCookieHeaders = resp.headers.getSetCookie?.() || [];
  if (setCookieHeaders.length > 0) {
    try {
      const windows = BrowserWindow.getAllWindows();
      // PRIORITY: Sync to defaultSession FIRST (most important for persistence)
      const sessionsToSync = [session.defaultSession];
      // Then sync to window sessions as fallback
      sessionsToSync.push(...windows.map(w => w.webContents.session));
      
      // getSetCookie() always returns an array of cookie strings
      const cookieStrings = setCookieHeaders;
      
      log.info(`[node-request] Processing ${cookieStrings.length} Set-Cookie header(s) from response`);
      
      for (const cookieStr of cookieStrings) {
        const cookieObj = parseSetCookieHeader(cookieStr, fullUrl);
        if (!cookieObj) {
          log.warn(`[node-request] Failed to parse Set-Cookie header:`, cookieStr);
          continue;
        }
        
        const cookieInfo = {
          name: cookieObj.name,
          domain: cookieObj.domain || '(host-only)',
          path: cookieObj.path,
          secure: cookieObj.secure || false,
          httpOnly: cookieObj.httpOnly || false,
          sameSite: cookieObj.sameSite || 'Lax',
          expirationDate: cookieObj.expirationDate,
          expirationDateFormatted: cookieObj.expirationDate ? new Date(cookieObj.expirationDate * 1000).toISOString() : 'none'
        };
        
        log.info(`[node-request] 🔄 Syncing cookie to ${sessionsToSync.length} sessions:`, cookieInfo);
        windows.forEach(win => {
          if (!win.isDestroyed()) {
            win.webContents.send('log', {
              level: 'info',
              message: `[node-request] 🔄 Syncing cookie: ${cookieObj.name} to ${sessionsToSync.length} sessions`,
              data: cookieInfo
            });
          }
        });
        
        // Sync to all sessions - defaultSession first
        for (const ses of sessionsToSync) {
          try {
            await ses.cookies.set(cookieObj);
            const sessionName = ses === session.defaultSession ? 'defaultSession' : 'window session';
            log.info(`[node-request] ✅ Successfully synced cookie ${cookieObj.name} to ${sessionName}`);
            windows.forEach(win => {
              if (!win.isDestroyed()) {
                win.webContents.send('log', {
                  level: 'info',
                  message: `[node-request] ✅ Synced ${cookieObj.name} to ${sessionName}`
                });
              }
            });
          } catch (err: any) {
            const sessionName = ses === session.defaultSession ? 'defaultSession' : 'window session';
            log.error(`[node-request] ❌ Failed to sync cookie ${cookieObj.name} to ${sessionName}:`, err?.message || err);
            windows.forEach(win => {
              if (!win.isDestroyed()) {
                win.webContents.send('log', {
                  level: 'error',
                  message: `[node-request] ❌ Failed to sync ${cookieObj.name} to ${sessionName}: ${err?.message || 'unknown error'}`
                });
              }
            });
          }
        }
      }
    } catch (err: any) {
      log.error('[node-request] Cookie sync error:', err?.message || err, err?.stack);
    }
  }
  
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