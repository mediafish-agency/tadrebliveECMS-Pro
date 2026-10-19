/**
 * A small media manifest and its files for the cms-sync media specs (docs/PHASE7-PLAN.md §C.5): two screenshots (one
 * with a WebP 640 variant, one a phone shot that is also the clip's poster), a tiny silent loop clip
 * (fixtures/video-loop.mp4) and a spare picture nothing uses (the revive case). Files are written to a fresh temporary
 * media directory, named `<sha256>.<ext>` as scripts/showcase/prepare.ts names them; each item's address is what the
 * server's own checks make of its original (checkMediaImage / checkMediaVideo).
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkMediaImage } from '../../src/core/media/image.js';
import { checkMediaVideo } from '../../src/core/media/video.js';
import type { SeedMediaFile, SeedMediaItem } from '../../src/cms/seed/media/types.js';
import { png, webpVp8 } from '../helpers/images.js';

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

export interface MediaFixture {
  dir: string;
  items: SeedMediaItem[];
  /** the bytes of every file, by its name in `dir` */
  files: Map<string, Buffer>;
  remove(): void;
}

const file = (field: SeedMediaFile['field'], bytes: Buffer, ext: string): [SeedMediaFile, Buffer] =>
  [{ field, file: `${sha(bytes)}.${ext}`, sha256: sha(bytes), bytes: bytes.length }, bytes];

const capture = (shot: string, view: SeedMediaItem['capture']['view']): SeedMediaItem['capture'] => ({ shot, view, commit: 'b25cd22', anchor: '2026-10-01' });

export function mediaFixture(): MediaFixture {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-seed-media-'));
  const files = new Map<string, Buffer>();
  const add = (list: [SeedMediaFile, Buffer][]) => list.map(([f, b]) => {
    files.set(f.file, b);
    writeFileSync(join(dir, f.file), b);
    return f;
  });
  const sheetOriginal = png(800, 500, (x, y) => [(x * 7) % 256, (y * 3) % 256, 90, 255]);
  const posterOriginal = png(64, 36, (x) => [200, (x * 4) % 256, 40, 255]);
  const spareOriginal = png(48, 30, () => [10, 120, 200, 255]);
  const clip = readFileSync(new URL('../media/fixtures/video-loop.mp4', import.meta.url));
  const address = (b: Buffer) => {
    const r = checkMediaImage(b);
    if (!r.ok) throw new Error('fixture image refused');
    return sha(r.bytes);
  };
  const video = checkMediaVideo(clip);
  if (!video.ok) throw new Error('fixture video refused');
  const items: SeedMediaItem[] = [
    {
      key: 'feat.attendance.sheet.desk.ar', kind: 'image', sha256: address(sheetOriginal), width: 800, height: 500,
      alt: { ar: 'كشف الحضور بعد الحفظ', en: 'The attendance sheet after saving' },
      files: add([file('original', sheetOriginal, 'png'), file('w640', webpVp8(640, 400), 'webp')]), capture: capture('attendance.sheet', 'ar-desk'),
    },
    {
      key: 'feat.attendance.scan.phone.ar', kind: 'image', sha256: address(posterOriginal), width: 64, height: 36,
      alt: { ar: 'مسح بطاقة الطالب', en: 'Scanning a student card' },
      files: add([file('original', posterOriginal, 'png')]), capture: capture('attendance.scan', 'ar-phone'),
    },
    {
      key: 'feat.attendance.scan.clip', kind: 'video', sha256: sha(video.bytes), width: 64, height: 36, durationMs: video.video.durationMs,
      posterKey: 'feat.attendance.scan.phone.ar', alt: { ar: 'مسح بطاقة الطالب وتسجيل حضوره', en: 'A card scan records the student as present' },
      files: add([file('video', clip, 'mp4')]), capture: capture('attendance.scan', 'ar-desk'),
    },
    {
      key: 'spare.picture', kind: 'image', sha256: address(spareOriginal), width: 48, height: 30,
      alt: { ar: 'صورة احتياطية', en: 'A spare picture' },
      files: add([file('original', spareOriginal, 'png')]), capture: capture('spare', 'en-desk'),
    },
  ];
  return { dir, items, files, remove: () => rmSync(dir, { recursive: true, force: true }) };
}
