/**
 * The seed's media manifest (cms/seed/media/{types,manifest}.ts, docs/PHASE7-PLAN.md §C.5): the committed manifest is
 * well-formed, and seedManifestProblems() names every kind of mistake the showcase pipeline could write.
 */
import { describe, expect, it } from 'vitest';
import { SEED_MEDIA } from '../../src/cms/seed/media/manifest.js';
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
