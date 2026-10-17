/**
 * The seed's media manifest (cms/seed/media/{types,manifest}.ts, docs/PHASE7-PLAN.md §C.5): the committed manifest is
 * well-formed, and seedManifestProblems() names every kind of mistake the showcase pipeline could write; the references'
 * resolution (resolve.ts): deterministic Markdown paths, dropped lines, m.ref / optional, withMedia.
 */
import { describe, expect, it } from 'vitest';
import { SEED_MEDIA } from '../../src/cms/seed/media/manifest.js';
import { NO_SEED_MEDIA, manifestByKey, resolveSeedMarkdown, seedMediaOf, seedMediaSrc, withMedia } from '../../src/cms/seed/media/resolve.js';
import { seedManifestProblems, type SeedMediaItem } from '../../src/cms/seed/media/types.js';

const sha = (c: string) => c.repeat(64);
const image = (key: string, c: string, extra: Partial<SeedMediaItem> = {}): SeedMediaItem => ({
  key, kind: 'image', sha256: sha(c), width: 1280, height: 800, alt: { ar: 'كشف الحضور', en: 'The attendance sheet' },
  files: [{ field: 'original', file: `${sha(c)}.png`, sha256: sha(c), bytes: 1000 }, { field: 'w640', file: `${sha('e')}.webp`, sha256: sha('e'), bytes: 400 }],
  capture: { shot: 'attendance.sheet', view: 'ar-desk', commit: 'abc1234', anchor: '2026-10-01' },
  ...extra,
});
const video = (key: string, c: string, extra: Partial<SeedMediaItem> = {}): SeedMediaItem => ({
  ...image(key, c), kind: 'video', durationMs: 8000, posterKey: 'shot.poster',
  files: [{ field: 'video', file: `${sha(c)}.mp4`, sha256: sha(c), bytes: 90_000 }], ...extra,
});

describe('the seed media manifest', () => {
  it('the committed manifest has no problem', () => {
    expect(seedManifestProblems(SEED_MEDIA)).toEqual([]);
  });

  it('a good manifest: an image and a video with its poster', () => {
    expect(seedManifestProblems([image('shot.poster', 'a'), video('clip.scan', 'b')])).toEqual([]);
  });

  it('names every mistake', () => {
    const problems = seedManifestProblems([
      image('Bad Key', 'a'),
      image('dup.key', 'b'),
      image('dup.key', 'c'),
      image('same.picture', 'b'),
      image('no.alt', 'd', { alt: { ar: ' ', en: 'x' } }),
      image('bad.file', 'f', { files: [{ field: 'original', file: 'x.png', sha256: sha('f'), bytes: 1 }] }),
      image('img.with.video', '1', { files: [{ field: 'video', file: `${sha('1')}.mp4`, sha256: sha('1'), bytes: 1 }] }),
      video('vid.no.poster', '2', { posterKey: undefined }),
      video('vid.poster.video', '3', { posterKey: 'vid.no.poster' }),
      video('vid.no.duration', '4', { durationMs: undefined, posterKey: 'dup.key' }),
    ]);
    const has = (s: string) => expect(problems.some((p) => p.includes(s)), s).toBe(true);
    has("'Bad Key': bad key");
    has("'dup.key': duplicate key");
    has("'same.picture': the same picture as 'dup.key'");
    has("'no.alt': alt text missing");
    has("'bad.file': bad file original");
    has("'img.with.video': an image has an original and no video file");
    has("'vid.no.poster': a video has a poster");
    has("'vid.poster.video': poster 'vid.no.poster' is not an image of the manifest");
    has("'vid.no.duration': a video has a duration");
  });
});

describe('resolving the seed media references (cms/seed/media/resolve.ts)', () => {
  const desk = image('feat.sheet', 'a');
  const phone: SeedMediaItem = { ...image('feat.phone', 'b'), width: 1183, files: [{ field: 'original', file: `${sha('b')}.png`, sha256: sha('b'), bytes: 9 }, { field: 'w640', file: `${sha('c')}.webp`, sha256: sha('c'), bytes: 4 }], capture: { ...image('x', 'b').capture, view: 'ar-phone' } };
  const wide: SeedMediaItem = { ...image('feat.wide', 'd'), width: 2560, files: ['original', 'w640', 'w1280', 'w1920'].map((field, i) => ({ field: field as 'original', file: `${String(i).repeat(64)}.${i ? 'webp' : 'png'}`, sha256: String(i).repeat(64), bytes: 1 })) };
  const tiny: SeedMediaItem = { ...image('feat.tiny', 'e'), width: 320, files: [{ field: 'original', file: `${sha('e')}.jpg`, sha256: sha('e'), bytes: 1 }] };
  const items = manifestByKey([desk, phone, wide, tiny, video('feat.clip', 'f')]);

  it('a Markdown image names its deterministic file: the widest WebP ≤ 1280 (desk), the 640 (phone), else the original', () => {
    expect(seedMediaSrc(wide)).toBe(`/files/p/dd/${sha('d')}-1280.webp`);
    expect(seedMediaSrc(desk)).toBe(`/files/p/aa/${sha('a')}-640.webp`);
    expect(seedMediaSrc(phone)).toBe(`/files/p/bb/${sha('b')}-640.webp`);
    expect(seedMediaSrc(tiny)).toBe(`/files/p/ee/${sha('e')}-320.jpg`);
    expect(seedMediaSrc(video('feat.clip', 'f'))).toBeNull();
  });

  it('resolves `media:<key>` keeping the alt and the title; drops the line of an unknown key, a video or an unavailable item', () => {
    const dropped: string[] = [];
    const md = ['قبل.', '![الكشف](media:feat.sheet "browser: الكشف")', 'نص ![صغيرة](media:feat.tiny) في السطر.', '![x](media:feat.unknown)', '![x](media:feat.clip)', '![x](media:feat.phone)', 'بعد.'].join('\n');
    const out = resolveSeedMarkdown(md, items, (k) => k !== 'feat.phone', (k) => dropped.push(k));
    expect(out).toBe(['قبل.', `![الكشف](/files/p/aa/${sha('a')}-640.webp "browser: الكشف")`, `نص ![صغيرة](/files/p/ee/${sha('e')}-320.jpg) في السطر.`, 'بعد.'].join('\n'));
    expect(dropped).toEqual(['feat.unknown', 'feat.clip', 'feat.phone']);
    expect(resolveSeedMarkdown('no references', items)).toBe('no references');
  });

  it('m.ref gives the library id (with an alt of its own when given), null and a report for an unknown key; optional() never reports', () => {
    const unknown: string[] = [];
    const m = seedMediaOf(new Map([['feat.sheet', 7]]), (k) => unknown.push(k));
    expect(m.ref('feat.sheet')).toEqual({ mediaId: 7 });
    expect(m.ref('feat.sheet', { ar: 'بديل', en: '' })).toEqual({ mediaId: 7, alt: { ar: 'بديل', en: '' } });
    expect(m.ref('feat.none')).toBeNull();
    expect(m.optional('og.default')).toBeNull();
    expect(unknown).toEqual(['feat.none']);
    expect(NO_SEED_MEDIA.ref('feat.sheet')).toBeNull();
    const built = withMedia((x) => ({ sections: [], seo: { title: { ar: String(x.ref('feat.sheet')?.mediaId ?? 'none'), en: '' }, description: { ar: '', en: '' }, ogImageMediaId: null, noindex: false } }));
    expect(built.doc.seo.title.ar).toBe('none');
    expect(built.media(m).seo.title.ar).toBe('7');
  });
});
