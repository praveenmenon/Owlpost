/** Marketing site theme (mockup: sand = Sky Sand light, dark = signal night). */
export type MarketingThemeMode = 'auto' | 'sand' | 'dark';
export type MarketingTheme = 'sand' | 'dark';

const STORAGE_KEY = 'owlpost-theme';

/** Public marketing / docs routes (not /app). Desktop / and /home are the in-app login, not marketing. */
const MARKETING_EXACT = new Set(['/', '/home', '/features', '/contact', '/demo']);

const MARKETING_PREFIXES = ['/docs', '/privacy', '/terms', '/support', '/roadmap', '/download'];

/**
 * `/` and `/home` are the marketing landing page on the web, but the
 * welcome/login screen inside the desktop app. The desktop surface must keep
 * the user's app theme and must not get the fixed `.home-atmosphere` overlay,
 * which would paint over its content.
 */
function isDesktopAppRuntime(): boolean {
  return typeof window !== 'undefined' && window.dh?.platform === 'desktop';
}

export function isMarketingPath(pathname: string): boolean {
  const p = pathname.replace(/\/$/, '') || '/';
  if (isDesktopAppRuntime() && (p === '/' || p === '/home')) {
    return false;
  }
  if (MARKETING_EXACT.has(p)) return true;
  return MARKETING_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

/** Dev-only: manual theme override in the marketing header. */
export function isLocalhost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** Follow OS light/dark preference (works globally via the user's system settings). */
export function systemMarketingTheme(): MarketingTheme {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return 'sand';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'sand';
}

export function resolveMarketingTheme(mode: MarketingThemeMode): MarketingTheme {
  if (mode === 'sand' || mode === 'dark') return mode;
  return systemMarketingTheme();
}

export function getMarketingThemeMode(): MarketingThemeMode {
  if (!isLocalhost()) return 'auto';
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'sand' || v === 'dark') return v;
  } catch {}
  return 'auto';
}

export function getResolvedMarketingTheme(): MarketingTheme {
  return resolveMarketingTheme(getMarketingThemeMode());
}

function syncAppThemeTokens(resolved: MarketingTheme) {
  const root = document.documentElement;
  if (resolved === 'sand') {
    root.dataset.theme = 'sky-sand';
    root.classList.remove('dark');
  } else {
    root.dataset.theme = 'dark';
    root.classList.add('dark');
  }
}

export function applyMarketingTheme(mode: MarketingThemeMode) {
  if (typeof document === 'undefined') return;
  const resolved = resolveMarketingTheme(mode);
  document.documentElement.setAttribute('data-marketing-theme', resolved);
  document.documentElement.setAttribute('data-marketing-theme-mode', mode);
  if (isMarketingPath(window.location.pathname)) {
    syncAppThemeTokens(resolved);
  }
}

export function clearMarketingTheme() {
  if (typeof document === 'undefined') return;
  document.documentElement.removeAttribute('data-marketing-theme');
  document.documentElement.removeAttribute('data-marketing-theme-mode');
}

export function setMarketingThemeMode(mode: MarketingThemeMode) {
  if (!isLocalhost()) {
    applyMarketingTheme('auto');
    return;
  }
  try {
    if (mode === 'auto') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, mode);
  } catch {}
  applyMarketingTheme(mode);
}

/** Re-apply when the OS light/dark preference changes. */
export function subscribeToSystemTheme(onChange: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const handler = () => onChange();
  mq.addEventListener('change', handler);
  return () => mq.removeEventListener('change', handler);
}

/** Call on marketing pages mount; safe to call repeatedly. */
export function initMarketingTheme() {
  if (isLocalhost()) {
    applyMarketingTheme(getMarketingThemeMode());
    return;
  }
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
  applyMarketingTheme('auto');
}

export function marketingThemeInitScript(): string {
  return `(function(){
    function isMarketingPath(pathname){
      var p=pathname.replace(/\\/$/,'')||'/';
      if(window.dh&&window.dh.platform==='desktop'&&(p==='/'||p==='/home')) return false;
      if(['/','/home','/features','/contact','/demo'].indexOf(p)!==-1) return true;
      var prefixes=['/docs','/privacy','/terms','/support','/roadmap','/download'];
      for(var i=0;i<prefixes.length;i++){
        var prefix=prefixes[i];
        if(p===prefix||p.indexOf(prefix+'/')===0) return true;
      }
      return false;
    }
    if(!isMarketingPath(location.pathname)) return;
    var host=location.hostname;
    var isLocal=host==='localhost'||host==='127.0.0.1'||host==='[::1]';
    var KEY='owlpost-theme',stored=null;
    try { if(isLocal) stored=localStorage.getItem(KEY); } catch(e) {}
    var mode='auto';
    if(isLocal&&(stored==='sand'||stored==='dark')) mode=stored;
    var prefersDark=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;
    var t=mode==='sand'?'sand':mode==='dark'?'dark':(prefersDark?'dark':'sand');
    document.documentElement.setAttribute('data-marketing-theme',t);
    document.documentElement.setAttribute('data-marketing-theme-mode',mode);
    document.documentElement.setAttribute('data-theme',t==='sand'?'sky-sand':'dark');
    document.documentElement.classList.toggle('dark',t!=='sand');
  })();`;
}
