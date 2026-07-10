/** Class names for marketing home sections — pairs with homeAtmosphere.css */
export type HomeSectionGlow = 'hero' | 'right' | 'left' | 'center' | 'download' | 'band' | 'none';

export function homeSectionClass(glow: HomeSectionGlow, options?: { noRule?: boolean }): string {
  const parts = ['home-section'];
  if (options?.noRule) parts.push('home-section--no-rule');
  if (glow === 'hero') parts.push('home-section--hero');
  else if (glow === 'right') parts.push('home-section--glow-right');
  else if (glow === 'left') parts.push('home-section--glow-left');
  else if (glow === 'center') parts.push('home-section--glow-center');
  else if (glow === 'download') parts.push('home-section--glow-download');
  else if (glow === 'band') parts.push('home-section--band');
  return parts.join(' ');
}
