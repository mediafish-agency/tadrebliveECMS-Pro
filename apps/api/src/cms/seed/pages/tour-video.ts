/**
 * Phase 11 (docs/PHASE11-PLAN.md): the ~3-minute product tour (scripts/campaign/tour.ts; the manifest items `tour.ar` and
 * `tour.en` from scripts/showcase/prepare.ts --tour) as a click-to-play file video with its music — one section per
 * language, each hidden in the other: the Arabic tour has Arabic captions, the English one English captions. Placed
 * below the fold: a click video loads nothing before the visitor presses play, but its poster loads with the page.
 * Without the items (a run without the media) there is no section.
 */
import type { SiteSection } from '@ecms/shared';
import { l, section } from '../kit.js';
import type { SeedMedia } from '../media/types.js';

export const TOUR_VIDEO_TITLE = () => l('ECMS Pro في ثلاث دقائق', 'ECMS Pro in three minutes');

export function tourVideoSections(m: SeedMedia, id: string, band: 'ink' | 'paper' | 'white'): SiteSection[] {
  const files = { ar: m.optional('tour.ar'), en: m.optional('tour.en') };
  if (!files.ar || !files.en) return [];
  return (['ar', 'en'] as const).map((lang) => section(lang === 'ar' ? id : `${id}en`, 'video', 'default', {
    youtubeId: null, title: TOUR_VIDEO_TITLE(), poster: null, source: 'file', file: files[lang], playback: 'click', frame: 'none', framePath: null,
  }, { band, hidden: lang === 'ar' ? { ar: false, en: true } : { ar: true, en: false } }));
}
