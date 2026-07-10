/** Marketing palette — values follow CSS vars from homeMarketingTheme.css */
export const homeMarketing = {
  pageBg: 'var(--mkt-page-bg)',
  sectionBg: 'var(--mkt-page-bg)',
  sectionAltBg: 'var(--mkt-page-alt)',
  appBg: 'var(--app-bg)',
  appPanel: 'var(--app-panel)',
  border: 'var(--border-app)',
  text: 'var(--mkt-page-text)',
  muted: 'var(--mkt-page-muted)',
  faint: 'var(--mkt-page-faint)',
  heading: 'var(--mkt-heading)',
  accent: 'var(--mkt-accent)',
  accentSoft: 'var(--mkt-accent-soft)',
  appWindowShadow: 'var(--app-window-shadow)',
  shotFrameShadow:
    '0 40px 80px -20px rgba(0, 0, 0, 0.55), 0 16px 32px -16px rgba(0, 0, 0, 0.35)',
  heroFrameBorder: 'var(--mkt-hero-frame-border)',
  modeUnary: 'var(--mode-unary)',
  modeServer: 'var(--mode-server)',
  modeClient: 'var(--mode-client)',
  modeBidi: 'var(--mode-bidi)',
  bandText: 'var(--mkt-band-text)',
  bandMuted: 'var(--mkt-band-muted)',
  bandFootnote: 'var(--mkt-band-footnote)',
  osMac: 'var(--mkt-os-mac)',
  osWin: 'var(--mkt-os-win)',
  osLinux: 'var(--mkt-os-linux)',
} as const;

export const appVersion = import.meta.env.VITE_APP_VERSION || '0.1.54';
