import { Injectable, type Type } from '@angular/core';
import type { SiteFontPair } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). The website font pair of the center, for the portal (portal-theme.ts sets the font stacks).
 * Rubik is the app's own font (global styles); the two other pairs are lazy chunks whose only content is their
 * @font-face rules (portal-font-plex.ts, portal-font-tajawal.ts). `component()` loads the pair's component; the portal
 * shell draws it (NgComponentOutlet) while it is shown, so the rules are in the document only then — never in the staff
 * app. (Drawn through the outlet rather than `createComponent()`: that would add core code to the initial bundle.)
 */
@Injectable({ providedIn: 'root' })
export class PortalFonts {
  async component(pair: SiteFontPair | null | undefined): Promise<Type<unknown> | null> {
    try {
      if (pair === 'ibm-plex-sans-arabic') return (await import('./portal-font-plex')).PortalFontPlex;
      if (pair === 'tajawal') return (await import('./portal-font-tajawal')).PortalFontTajawal;
    } catch {
      /* a chunk that cannot load (offline): the system font of the stack stands in */
    }
    return null;
  }
}
