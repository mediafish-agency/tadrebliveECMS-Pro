/**
 * The seed's media manifest (cms/seed/media/{types,manifest}.ts, docs/PHASE7-PLAN.md §C.5): the committed manifest is
 * well-formed, and seedManifestProblems() names every kind of mistake the showcase pipeline could write; the references'
 * resolution (resolve.ts): deterministic Markdown paths, dropped lines, m.ref / optional, withMedia. Phase 11: the tour's
 * click-to-play videos (`tour.<lang>`, `playback: 'click'`, one AAC track, ≤ MEDIA_LIMITS.video) next to the silent loop
 * clips, and a tour file of the largest size read from disk by cms-sync's media step (load.ts) through the server's checks.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MEDIA_LIMITS } from '@ecms/shared';
import { checkMediaVideo } from '../../src/core/media/video.js';
import { loadSeedMedia } from '../../src/cms/seed/media/load.js';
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

  it('Phase 11: the tour — click-to-play, its one AAC track, up to MEDIA_LIMITS.video (240 s, 24 MiB) — next to the clips', () => {
    const tour = (lang: string, c: string, extra: Partial<SeedMediaItem> = {}) => video(`tour.${lang}`, c, {
      durationMs: 172_000, playback: 'click', audio: true, posterKey: `tour.${lang}.poster`, width: 1280, height: 720,
      files: [{ field: 'video', file: `${sha(c)}.mp4`, sha256: sha(c), bytes: 23_500_000 }], ...extra,
    });
    const good = [image('tour.ar.poster', '5'), tour('ar', '6'), image('tour.en.poster', '7'), tour('en', '8'), image('shot.poster', 'a'), video('clip.scan', 'b')];
    expect(seedManifestProblems(good)).toEqual([]);
    // the longest and the largest the API takes; silent is fine too
    expect(seedManifestProblems([image('tour.ar.poster', '5'), tour('ar', '6', { durationMs: MEDIA_LIMITS.video.maxDurationMs, files: [{ field: 'video', file: `${sha('6')}.mp4`, sha256: sha('6'), bytes: MEDIA_LIMITS.video.maxBytes }] })])).toEqual([]);
    expect(seedManifestProblems([image('tour.ar.poster', '5'), tour('ar', '6', { audio: undefined })])).toEqual([]);

    const problems = seedManifestProblems([
      image('shot.poster', 'a'),
      image('tour.ar.poster', '5'),
      tour('ar', '6', { durationMs: MEDIA_LIMITS.video.maxDurationMs + 1 }),
      tour('en', '7', { posterKey: 'tour.ar.poster', files: [{ field: 'video', file: `${sha('7')}.mp4`, sha256: sha('7'), bytes: MEDIA_LIMITS.video.maxBytes + 1 }] }),
      video('clip.loud', '8', { audio: true }),
      video('clip.long', '9', { durationMs: MEDIA_LIMITS.video.loopMaxDurationMs + 1 }),
      video('clip.odd', '0', { playback: 'loop' as 'click' }),
      image('img.playback', '1', { playback: 'click' }),
      image('img.audio', '2', { audio: true }),
    ]);
    const has = (s: string) => expect(problems.some((p) => p.includes(s)), s).toBe(true);
    has("'tour.ar': a video runs 240 s at most");
    has("'tour.en': a video file is 24 MiB at most");
    has("'clip.loud': a loop clip has no audio track");
    has("'clip.long': a loop clip runs 20 s at most");
    has("'clip.odd': bad playback");
    has("'img.playback': an image has no playback or audio");
    has("'img.audio': an image has no playback or audio");
    expect(problems).toHaveLength(7);
    // every clip of the committed manifest is a silent loop; a click video, if any, is a tour
    for (const it of SEED_MEDIA.filter((i) => i.kind === 'video')) {
      if (it.playback === 'click') expect(it.key, it.key).toMatch(/^tour\.(ar|en)$/);
      else expect(it.audio, it.key).toBeUndefined();
    }
  });
});

describe('a tour file read from disk by cms-sync\'s media step (load.ts), through the server\'s own checks', () => {
  const av = readFileSync(new URL('../media/fixtures/video-av.mp4', import.meta.url));
  /** the AV fixture (H.264 + AAC) grown to `size` bytes by a trailing `free` box (blanked by checkMediaVideo) */
  const padded = (size: number) => {
    const pad = Buffer.alloc(size - av.length);
    pad.writeUInt32BE(pad.length);
    pad.write('free', 4, 'latin1');
    return Buffer.concat([av, pad]);
  };
  const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const itemOf = (bytes: Buffer): SeedMediaItem => {
    const check = checkMediaVideo(bytes);
    const address = check.ok ? hash(check.bytes) : sha('f');
    return video('tour.ar', 'f', {
      sha256: address, width: 64, height: 36, durationMs: check.ok ? check.video.durationMs : 1000, playback: 'click', audio: true, posterKey: 'tour.ar.poster',
      files: [{ field: 'video', file: `${hash(bytes)}.mp4`, sha256: hash(bytes), bytes: bytes.length }],
    });
  };

  it('MEDIA_LIMITS.video.maxBytes with its AAC track: prepared as the console upload would be; one byte more is refused', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-seed-tour-'));
    try {
      const max = padded(MEDIA_LIMITS.video.maxBytes);
      writeFileSync(join(dir, `${hash(max)}.mp4`), max);
      const item = itemOf(max);
      const r = await loadSeedMedia(item, dir);
      if (!r.ok) throw new Error(r.problem);
      expect(r.prepared).toMatchObject({ kind: 'video', sha256: item.sha256, bytes: MEDIA_LIMITS.video.maxBytes, durationMs: item.durationMs });
      expect(r.prepared.variants[0]).toMatchObject({ mime: 'video/mp4', audio: true });

      const over = padded(MEDIA_LIMITS.video.maxBytes + 1);
      writeFileSync(join(dir, `${hash(over)}.mp4`), over);
      const refused = await loadSeedMedia(itemOf(over), dir);
      expect(refused.ok).toBe(false);
      if (!refused.ok) expect(refused.problem).toContain('cms_media_too_large');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
