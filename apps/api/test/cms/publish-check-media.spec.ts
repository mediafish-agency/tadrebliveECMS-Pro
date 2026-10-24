/**
 * The Phase 7 publish checks of the media platform (cms/publish-check.ts, docs/PHASE7-PLAN.md §C.2), without a
 * database: a file video needs a poster (its block's or its library item's) and alt text; a loop is short and silent;
 * a click video has its title; a `file` / `clip` field holds a video and every other media field an image
 * (`media_kind`); a clip without a still uses its video's poster; Markdown images need alt text in each offered language
 * and must name a stored variant of a library image; markdownRefs reports the alt texts.
 */
import { describe, expect, it } from 'vitest';
import { emptyPageDoc, newSection, type CmsMediaVariant, type SitePageDoc, type SiteSection } from '@ecms/shared';
import { markdownRefs } from '../../src/cms/markdown.js';
import { mediaInfoOf, pageIssues, postIssues, type LinkContext, type MediaInfo } from '../../src/cms/publish-check.js';

const L = (ar: string, en: string) => ({ ar, en });
const sha = (c: string) => c.repeat(64);
const variant = (s: string, w: number, ext: string, extra: Partial<CmsMediaVariant> = {}): CmsMediaVariant => ({ w, sha256: s, bytes: 1, path: `/files/p/${s.slice(0, 2)}/${s}-${w}.${ext}`, ...extra });

/**
 * 1, 2: images (2 without alt); 10: a 6 s silent clip with poster 1; 11: a 30 s clip; 12: a clip with sound; 13: a video
 * without a poster; 14: Phase 11's tour (2 min 50 s with its music, MEDIA_LIMITS.video's longest kind)
 */
const MEDIA: MediaInfo[] = [
  mediaInfoOf({ id: 1, sha256: sha('a'), alt: L('كشف الحضور', 'Attendance'), variants: [variant(sha('a'), 640, 'webp'), variant(sha('a'), 1280, 'webp'), variant(sha('a'), 2560, 'png')] }),
  mediaInfoOf({ id: 2, sha256: sha('b'), alt: L('', ''), variants: [variant(sha('b'), 640, 'webp')] }),
  mediaInfoOf({ id: 10, sha256: sha('c'), alt: L('مسح البطاقة', 'A card scan'), kind: 'video', durationMs: 6000, posterMediaId: 1, variants: [variant(sha('c'), 1280, 'mp4', { audio: false })] }),
  mediaInfoOf({ id: 11, sha256: sha('d'), alt: L('جولة', 'A tour'), kind: 'video', durationMs: 30_000, posterMediaId: 1, variants: [variant(sha('d'), 1280, 'mp4')] }),
  mediaInfoOf({ id: 12, sha256: sha('e'), alt: L('صوت', 'Sound'), kind: 'video', durationMs: 5000, posterMediaId: 1, variants: [variant(sha('e'), 1280, 'mp4', { audio: true })] }),
  mediaInfoOf({ id: 13, sha256: sha('f'), alt: L('بلا غلاف', 'No poster'), kind: 'video', durationMs: 5000, posterMediaId: null, variants: [variant(sha('f'), 1280, 'mp4')] }),
  mediaInfoOf({ id: 14, sha256: sha('7'), alt: L('جولة في النظام', 'Product tour'), kind: 'video', durationMs: 170_000, posterMediaId: 1, variants: [variant(sha('7'), 1280, 'mp4', { audio: true })] }),
];
const ctx = (): LinkContext => ({ paths: new Set(['/']), media: new Map(MEDIA.map((m) => [m.id, m])) });
const page = { title: L('صفحة', 'Page'), langs: ['ar', 'en'] as ('ar' | 'en')[] };
const doc = (...sections: SiteSection[]): SitePageDoc => ({ ...emptyPageDoc(), sections });
const codes = (d: SitePageDoc) => pageIssues(d, page, ctx()).map((i) => `${i.sectionId}.${i.path}${i.lang ? `[${i.lang}]` : ''}:${i.code}`);

function video(data: Record<string, unknown>, id = 'video01'): SiteSection {
  const s = newSection('video', id);
  Object.assign(s.data, { title: L('كيف يعمل', 'How it works'), source: 'file', ...data });
  return s;
}

function rows(item: Record<string, unknown>, id = 'rows001'): SiteSection {
  const s = newSection('feature-rows', id);
  Object.assign(s.data, { title: L('المزايا', 'Features'), items: [{ title: L('حضور', 'Attendance'), text: L('', ''), bullets: [], media: null, mock: null, link: null, ...item }] });
  return s;
}

describe('publish checks of file videos and clips', () => {
  it('a file video with its own poster, alt text and a title: no issue (click and a short silent loop)', () => {
    expect(codes(doc(video({ file: { mediaId: 10 } })))).toEqual([]);
    expect(codes(doc(video({ file: { mediaId: 10 }, playback: 'loop' })))).toEqual([]);
  });

  it('a click video needs its title; a loop does not', () => {
    expect(codes(doc(video({ file: { mediaId: 10 }, title: L('', '') })))).toEqual(['video01.title[ar]:required', 'video01.title[en]:required']);
    expect(codes(doc(video({ file: { mediaId: 10 }, playback: 'loop', title: L('', '') })))).toEqual([]);
  });

  it('a file video needs a poster: the block’s, else the library item’s', () => {
    expect(codes(doc(video({ file: { mediaId: 13 } })))).toEqual(['video01.poster:required']);
    expect(codes(doc(video({ file: { mediaId: 13 }, poster: { mediaId: 1 } })))).toEqual([]);
    // and the file itself (missingRequired: the source asks for it)
    expect(codes(doc(video({ file: null })))).toEqual(['video01.file[ar]:required', 'video01.file[en]:required']);
  });

  it('a loop is at most 20 seconds and silent', () => {
    expect(codes(doc(video({ file: { mediaId: 11 }, playback: 'loop' })))).toEqual(['video01.file:video_loop_long']);
    expect(codes(doc(video({ file: { mediaId: 12 }, playback: 'loop' })))).toEqual(['video01.file:video_loop_audio']);
    // a click video may be long and have sound
    expect(codes(doc(video({ file: { mediaId: 11 } })))).toEqual([]);
    expect(codes(doc(video({ file: { mediaId: 12 } })))).toEqual([]);
  });

  it('Phase 11: the tour plays with its music on a click; as a loop or a clip it is refused (long, and with sound)', () => {
    expect(codes(doc(video({ file: { mediaId: 14 } })))).toEqual([]);
    expect(codes(doc(video({ file: { mediaId: 14 }, playback: 'loop' })))).toEqual(['video01.file:video_loop_long', 'video01.file:video_loop_audio']);
    expect(codes(doc(rows({ media: { mediaId: 1 }, clip: { mediaId: 14 } })))).toEqual(['rows001.items.0.clip:video_loop_long', 'rows001.items.0.clip:video_loop_audio']);
  });

  it('the kinds: file / clip are videos, every other media field an image', () => {
    expect(codes(doc(video({ file: { mediaId: 1 } })))).toEqual(['video01.file:media_kind']);
    expect(codes(doc(video({ file: { mediaId: 10 }, poster: { mediaId: 10 } })))).toEqual(['video01.poster:media_kind']);
    expect(codes(doc(rows({ media: { mediaId: 10 } })))).toEqual(['rows001.items.0.media:media_kind']);
    expect(codes(doc(rows({ media: { mediaId: 1 }, clip: { mediaId: 1 } })))).toEqual(['rows001.items.0.clip:media_kind']);
  });

  it('a clip: short and silent, its still is the item’s image or the clip’s own poster', () => {
    expect(codes(doc(rows({ media: { mediaId: 1 }, clip: { mediaId: 10 }, frame: 'browser', framePath: '/attendance' })))).toEqual([]);
    expect(codes(doc(rows({ clip: { mediaId: 10 } })))).toEqual([]);
    expect(codes(doc(rows({ clip: { mediaId: 13 } })))).toEqual(['rows001.items.0.media:required']);
    expect(codes(doc(rows({ media: { mediaId: 1 }, clip: { mediaId: 11 } })))).toEqual(['rows001.items.0.clip:video_loop_long']);
    expect(codes(doc(rows({ media: { mediaId: 1 }, clip: { mediaId: 12 } })))).toEqual(['rows001.items.0.clip:video_loop_audio']);
    const tour = newSection('product-tour', 'tour001');
    Object.assign(tour.data, { title: L('جولة', 'Tour'), tabs: [{ label: L('الحضور', 'Attendance'), title: L('', ''), text: L('', ''), media: { mediaId: 1 }, mock: null, clip: { mediaId: 99 } }] });
    expect(codes(doc(tour))).toEqual(['tour001.tabs.0.clip:link_broken']);
  });

  it('a YouTube video keeps its old rules (a poster once it has an id)', () => {
    const yt = newSection('video', 'video02');
    Object.assign(yt.data, { youtubeId: 'dQw4w9WgXcQ', title: L('فيديو', 'Video') });
    expect(codes(doc(yt))).toEqual(['video02.poster:required']);
    Object.assign(yt.data, { poster: { mediaId: 1 } });
    expect(codes(doc(yt))).toEqual([]);
  });
});

describe('publish checks of Markdown images', () => {
  const path = (s: string, w: number, ext = 'webp') => `/files/p/${s.slice(0, 2)}/${s}-${w}.${ext}`;
  const post = (ar: string, en: string) => postIssues({ title: L('عنوان', 'Title'), bodyMd: L(ar, en), langs: ['ar', 'en'], seo: emptyPageDoc().seo, coverMediaId: null }, ctx())
    .map((i) => `${i.path}${i.lang ? `[${i.lang}]` : ''}:${i.code}`);

  it('alt text in every offered language', () => {
    expect(post(`![كشف الحضور](${path(sha('a'), 1280)} "browser: الكشف")`, `![Attendance](${path(sha('a'), 1280)})`)).toEqual([]);
    expect(post(`![](${path(sha('a'), 1280)})`, `![ ](${path(sha('a'), 640)})`)).toEqual(['bodyMd[ar]:md_image_alt_missing', 'bodyMd[en]:md_image_alt_missing']);
  });

  it('an existing variant of a library image (not just its address), never a video file', () => {
    expect(post(`![x](${path(sha('a'), 1920)})`, 'x')).toEqual(['bodyMd[ar]:md_image_unknown']);
    expect(post(`![x](${path(sha('a'), 2560, 'png')})`, 'x')).toEqual([]);
    expect(post(`![x](${path(sha('9'), 640)})`, 'x')).toEqual(['bodyMd[ar]:link_broken']);
    expect(post(`![x](${path(sha('c'), 1280, 'mp4')})`, 'x')).toEqual(['bodyMd[ar]:link_unsafe']);
    expect(post('![x](media:feat.attendance)', 'x')).toEqual(['bodyMd[ar]:link_unsafe']);
  });

  it('markdownRefs reports an image’s alt (inline and reference style)', () => {
    expect(markdownRefs('![كشف [الحضور]](/files/a.webp "t") and [link](/x)')).toEqual([
      { kind: 'image', target: '/files/a.webp', alt: 'كشف [الحضور]' }, { kind: 'link', target: '/x' },
    ]);
    expect(markdownRefs('![Alt][pic]\n\n[pic]: /files/b.webp').filter((r) => r.kind === 'image')).toEqual([{ kind: 'image', target: '/files/b.webp', alt: 'Alt' }]);
  });
});
