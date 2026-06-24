import { session } from "electron";
import log from "electron-log";
import { getBackendBase } from "./backendBase.js";

export const SESSION_COOKIE_NAME = "__session";
const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function getBackendUrl(): URL {
  return new URL(getBackendBase());
}

function normalizeDomain(domain?: string | null): string | null {
  if (!domain) return null;
  return domain.replace(/^\./, "");
}

function matchesBackendHost(domain?: string | null, sourceUrl?: string): boolean {
  try {
    const backendHost = getBackendUrl().hostname;
    const cookieHost =
      normalizeDomain(domain) ??
      (sourceUrl ? normalizeDomain(new URL(sourceUrl).hostname) : null);
    if (!cookieHost) return false;
    if (cookieHost === backendHost) return true;
    // Parent domain cookie (e.g. .owlpostapp.com) matches www.owlpostapp.com API host.
    return backendHost === cookieHost || backendHost.endsWith("." + cookieHost);
  } catch {
    return false;
  }
}

function isExpired(epochSeconds?: number): boolean {
  return typeof epochSeconds === "number" && epochSeconds > 0 && epochSeconds <= nowSeconds();
}

function baseCookie(): Electron.CookiesSetDetails {
  const backend = getBackendUrl();
  const secure = backend.protocol === "https:";
  const cookie: Electron.CookiesSetDetails = {
    url: backend.origin,
    name: SESSION_COOKIE_NAME,
    path: "/",
    secure,
    httpOnly: true,
    sameSite: secure ? "no_restriction" : "lax",
  };
  if (backend.hostname !== "localhost" && backend.hostname !== "127.0.0.1") {
    cookie.domain = backend.hostname;
  }
  return cookie;
}

/**
 * URLs to pass to cookies.remove for a given backend origin (unit-testable).
 */
export function sessionCookieRemovalTargets(backendOrigin: string): string[] {
  const targets = new Set<string>();
  try {
    const u = new URL(backendOrigin);
    targets.add(u.origin);
    targets.add(`${u.protocol}//${u.hostname}`);
    const parts = u.hostname.split(".").filter(Boolean);
    if (parts.length >= 2) {
      const parent = parts.slice(-2).join(".");
      targets.add(`${u.protocol}//${parent}`);
      targets.add(`${u.protocol}//.${parent}`);
    }
  } catch {
    targets.add(backendOrigin);
  }
  return [...targets];
}

export function isBackendSessionCookie(cookie: { name?: string; domain?: string }, sourceUrl?: string): boolean {
  return cookie.name === SESSION_COOKIE_NAME && matchesBackendHost(cookie.domain, sourceUrl);
}

export async function hasBackendSessionCookie(): Promise<boolean> {
  const backend = getBackendUrl();
  const defaultSession = session.defaultSession;
  const filters = [
    { url: backend.origin },
    { domain: backend.hostname },
  ];
  const parts = backend.hostname.split(".").filter(Boolean);
  if (parts.length >= 2) {
    filters.push({ domain: "." + parts.slice(-2).join(".") } as any);
  }
  for (const filter of filters) {
    try {
      const cookies = await defaultSession.cookies.get(filter as any);
      const match = cookies.find((cookie) => cookie.name === SESSION_COOKIE_NAME && !isExpired(cookie.expirationDate));
      if (match) return true;
    } catch (err: any) {
      log.warn("[SESSION] Failed to read cookies", { filter, error: err?.message });
    }
  }
  return false;
}

export async function setBackendSessionCookie(value: string, explicitExpiry?: number) {
  if (!value) {
    throw new Error("Cannot set empty session cookie");
  }
  const cookieDetails = baseCookie();
  cookieDetails.value = value;
  cookieDetails.expirationDate = explicitExpiry ?? nowSeconds() + DEFAULT_TTL_SECONDS;
  await session.defaultSession.cookies.set(cookieDetails);
  await session.defaultSession.cookies.flushStore();
  log.info("[SESSION] Stored backend session cookie");
}

export async function clearBackendSessionCookie(reason: string) {
  try {
    const backend = getBackendUrl();
    const defaultSession = session.defaultSession;
    const seen = new Set<string>();

    const allCookies = await defaultSession.cookies.get({});
    for (const cookie of allCookies) {
      if (cookie.name !== SESSION_COOKIE_NAME) continue;
      if (!matchesBackendHost(cookie.domain, backend.origin)) continue;
      const key = `${cookie.domain ?? ""}|${cookie.path ?? "/"}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const removalUrl = cookie.domain
        ? `${backend.protocol}//${normalizeDomain(cookie.domain)}`
        : backend.origin;
      try {
        await defaultSession.cookies.remove(removalUrl, SESSION_COOKIE_NAME);
      } catch (err: any) {
        log.warn("[SESSION] cookies.remove failed for stored cookie", {
          reason,
          removalUrl,
          domain: cookie.domain,
          error: err?.message,
        });
      }
    }

    for (const target of sessionCookieRemovalTargets(backend.origin)) {
      try {
        await defaultSession.cookies.remove(target, SESSION_COOKIE_NAME);
      } catch {
        // best-effort
      }
    }

    await defaultSession.cookies.flushStore();
    log.info("[SESSION] Cleared backend session cookie", { reason, removedVariants: seen.size });
  } catch (err: any) {
    log.warn("[SESSION] Failed to clear backend session cookie", { reason, error: err?.message });
  }
}

export type SessionSyncResult = "signed-in" | "signed-out" | null;

export async function syncBackendSetCookie(
  cookie: Electron.CookiesSetDetails,
  sourceUrl: string
): Promise<SessionSyncResult> {
  if (!isBackendSessionCookie(cookie, sourceUrl)) {
    return null;
  }

  if (!cookie.value) {
    await clearBackendSessionCookie("empty-cookie-value");
    return "signed-out";
  }

  if (isExpired(cookie.expirationDate)) {
    await clearBackendSessionCookie("expired-set-cookie");
    return "signed-out";
  }

  const backend = baseCookie();
  const normalized: Electron.CookiesSetDetails = {
    ...backend,
    ...cookie,
    url: backend.url,
    name: SESSION_COOKIE_NAME,
    path: cookie.path || backend.path,
    secure: backend.secure,
    httpOnly: true,
    sameSite: backend.sameSite,
    value: cookie.value,
    expirationDate: cookie.expirationDate ?? nowSeconds() + DEFAULT_TTL_SECONDS,
  };

  await session.defaultSession.cookies.set(normalized);
  await session.defaultSession.cookies.flushStore();
  log.info("[SESSION] Synced backend session cookie from response");
  return "signed-in";
}
