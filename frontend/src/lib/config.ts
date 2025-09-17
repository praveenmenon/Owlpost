// frontend/src/lib/config.ts

let cachedConfig: { apiBase: string } | null = null;

export async function getApiBase(): Promise<string | null> {
  if (cachedConfig) {
    return cachedConfig.apiBase;
  }

  try {
    // Try to get config from backend
    const response = await fetch('/config', { credentials: 'include' });
    if (response.ok) {
      const config = await response.json();
      cachedConfig = config;
      console.log('Loaded API base from backend:', config.apiBase);
      return config.apiBase;
    }
  } catch (error) {
    console.warn('Failed to load config from backend:', error);
  }

  // Fallback to environment variables
  const anyImportMeta: any = import.meta as any;
  const envApiBase = anyImportMeta?.env?.VITE_API_BASE ?? anyImportMeta?.env?.VITE_API_URL;
  
  if (envApiBase) {
    console.log('Using API base from environment variables:', envApiBase);
    return envApiBase.replace(/\/+$/, "");
  }

  // Final fallback: construct from hostname
  const hostname = location.hostname;
  if (hostname.includes('web.app')) {
    const env = hostname.includes('test') ? 'test' : 'dev';
    const constructedUrl = `https://dh-api-${env}-938280005764.us-central1.run.app`;
    console.log('Constructed API base from hostname:', constructedUrl);
    return constructedUrl;
  }

  return null;
}