/** Shared in-page scroll helper for marketing header/footer links. */
export function scrollToMarketingSection(id: string) {
  const el = document.getElementById(id);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

export function isOnHomePage(): boolean {
  const p = window.location.pathname.replace(/\/$/, '') || '/';
  return p === '/' || p === '/home';
}
