/** Strip Electron IPC wrapper text from renderer-side rejections. */
export function stripIpcErrorWrapper(message: string): string {
  let out = String(message || '').trim();
  out = out.replace(/^Error invoking remote method '[^']+':\s*/i, '');
  out = out.replace(/^Error:\s*/i, '');
  return out.trim();
}

/**
 * User-facing network/request error text. Strips internal IPC channel names and
 * maps Chromium/Electron net error codes to plain language.
 */
export function formatRequestError(message: string, url?: string): string {
  const core = stripIpcErrorWrapper(message);
  const hostHint = (() => {
    if (!url) return '';
    try {
      const u = new URL(url);
      return `${u.protocol}//${u.host}`;
    } catch {
      return url;
    }
  })();

  if (/ERR_CONNECTION_REFUSED|ECONNREFUSED|connection refused/i.test(core)) {
    return hostHint
      ? `Connection refused — could not reach ${hostHint}. Make sure the server is running.`
      : 'Connection refused — could not reach the server. Make sure it is running.';
  }
  if (/ERR_CONNECTION_RESET|ECONNRESET|connection reset/i.test(core)) {
    return hostHint
      ? `Connection reset while talking to ${hostHint}.`
      : 'Connection reset by the server.';
  }
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|getaddrinfo/i.test(core)) {
    return hostHint
      ? `Could not resolve host for ${hostHint}. Check the URL.`
      : 'Could not resolve host. Check the URL.';
  }
  if (/ERR_CONNECTION_TIMED_OUT|ETIMEDOUT|timed out|timeout|aborted/i.test(core)) {
    return hostHint
      ? `Request timed out while connecting to ${hostHint}.`
      : 'Request timed out.';
  }
  if (/ERR_CERT|certificate|SSL|TLS/i.test(core)) {
    return 'Secure connection failed. Check TLS/HTTPS settings for this URL.';
  }
  if (/ERR_ADDRESS_UNREACHABLE|EHOSTUNREACH|network unreachable/i.test(core)) {
    return hostHint
      ? `Host unreachable: ${hostHint}.`
      : 'Host unreachable.';
  }

  return core || 'Request failed';
}
