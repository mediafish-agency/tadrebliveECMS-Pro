/**
 * The center publish check (cms/center/publish-check.ts) on a video section (Q3-B6): the poster is required — the
 * facade shows the center's own picture until a click, never a third-party request — but it is drawn as decoration
 * inside the link that carries the video's name, so its alt text is never asked for (the builder captures the poster
 * from YouTube with an empty alt). Any other image still needs its alt text.
 */
import { describe, expect, it } from 'vitest';
import { newCenterSection, type CenterPageDoc, type CenterSection } from '@ecms/shared';
import { centerPageIssues, type CenterLinkContext, type CenterMediaInfo } from '../../src/cms/center/publish-check.js';

const L = (ar: string, en = '') => ({ ar, en });
const media = (id: number, alt = L('', '')): CenterMediaInfo => ({ id, sha256: String(id).padStart(64, '0'), alt });
const ctx = (...items: CenterMediaInfo[]): CenterLinkContext => ({ tenantId: 7, paths: new Set(['/']), media: new Map(items.map((m) => [m.id, m])) });
const doc = (...sections: CenterSection[]): CenterPageDoc => ({ sections, seo: { title: L(''), description: L(''), ogImageMediaId: null, noindex: false } } as unknown as CenterPageDoc);
const page = { title: L('جولة', 'Tour'), langs: ['ar', 'en'] as const };

function video(poster: { mediaId: number } | null): CenterSection {
  const s = newCenterSection('video', 'vid001');
  Object.assign(s.data, { youtubeId: 'dQw4w9WgXcQ', title: L('جولة في المركز', 'A tour of the center'), poster });
  return s;
}

describe('the center publish check: a video section', () => {
  it('its captured poster (no alt text in the library) publishes: the poster is decoration inside the named link', () => {
    expect(centerPageIssues(doc(video({ mediaId: 5 })), page, ctx(media(5)))).toEqual([]);
  });

  it('without a poster: one issue — the poster is required (not «alt text»)', () => {
    expect(centerPageIssues(doc(video(null)), page, ctx())).toEqual([{ sectionId: 'vid001', path: 'poster', lang: null, code: 'required' }]);
  });

  it('any other image still needs its alt text', () => {
    const about = newCenterSection('about', 'abt001');
    Object.assign(about.data, { title: L('عن المركز', 'About'), body: L('نص', 'Text'), media: { mediaId: 5 } });
    expect(centerPageIssues(doc(about), page, ctx(media(5))).filter((i) => i.code === 'alt_missing')).toEqual([
      { sectionId: 'abt001', path: 'media', lang: 'ar', code: 'alt_missing' },
      { sectionId: 'abt001', path: 'media', lang: 'en', code: 'alt_missing' },
    ]);
  });
});
