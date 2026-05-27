export function isJsonBodyModeEnabled(): boolean {
  try {
    if (import.meta.env.VITE_ENABLE_JSON_BODY_MODE === 'false') return false;
    return localStorage.getItem('dh:feature:jsonBodyMode') !== '0';
  } catch {
    return import.meta.env.VITE_ENABLE_JSON_BODY_MODE !== 'false';
  }
}
