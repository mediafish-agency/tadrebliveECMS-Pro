import { ChangeDetectionStrategy, Component, ViewEncapsulation } from '@angular/core';

/**
 * OWNER: W6 (Phase 4). The «نضارة» font pair of the centers' websites (Tajawal 400 / 700, OFL, self-hosted: the same
 * @fontsource files as src/site/themes/_fonts.scss). Only its styles matter: PortalFonts creates it (a lazy chunk) while
 * a portal whose center uses this pair is shown, and its @font-face rules leave with it.
 */
@Component({
  selector: 'ecms-portal-font-tajawal',
  template: '',
  styleUrl: './portal-font-tajawal.scss',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalFontTajawal {}
