import { ChangeDetectionStrategy, Component, ViewEncapsulation } from '@angular/core';

/**
 * OWNER: W6 (Phase 4). The «أكاديمي» font pair of the centers' websites (IBM Plex Sans Arabic 400 / 600, OFL,
 * self-hosted: the same @fontsource files as src/site/themes/_fonts.scss). Only its styles matter: PortalFonts creates
 * it (a lazy chunk) while a portal whose center uses this pair is shown, and its @font-face rules leave with it. Each
 * face carries its unicode-range, so a page downloads only the files of its script.
 */
@Component({
  selector: 'ecms-portal-font-plex',
  template: '',
  styleUrl: './portal-font-plex.scss',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalFontPlex {}
