/**
 * The video check of the media library (core/media/video.ts checkMediaVideo, docs/PHASE7-PLAN.md §C.2), on real files
 * made with ffmpeg (fixtures/make-videos.sh: a silent baseline loop, a main-profile video with AAC, the same with its
 * index after the media data, and a faststart copy that keeps its title, location and encoder names) and on byte-level
 * mutations of them:
 *  - what is accepted (the size, duration, audio, codec string) and what is refused, with the reason;
 *  - metadata blanked in place (udta / meta / ilst / loci, the handler and compressor names, the creation times): same
 *    size, every offset still valid, idempotent, so the sha256 of the result is a stable address;
 *  - a fuzz corpus (hand-made hostile files + seeded random mutations): never throws, every answer is a known reason,
 *    and an accepted mutation is still a well-formed, idempotent result within the limits.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MEDIA_LIMITS } from '@ecms/shared';
import { mediaPublicPath, mediaRelPath, relFromPublicPath } from '../../src/core/media/storage.js';
import { checkMediaVideo, type MediaVideoCheck, type MediaVideoFailure } from '../../src/core/media/video.js';
import { png } from '../helpers/images.js';

const fixture = (name: string): Buffer => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const LOOP = fixture('video-loop.mp4');
const AV = fixture('video-av.mp4');
const META = fixture('video-meta.mp4');
const TAIL = fixture('video-tail.mp4');
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const has = (b: Buffer, text: string): boolean => b.includes(Buffer.from(text, 'latin1'));

const REASONS: readonly MediaVideoFailure[] = ['type', 'malformed', 'layout', 'tracks', 'codec', 'dimensions', 'duration', 'too_large'];

function ok(r: MediaVideoCheck): Extract<MediaVideoCheck, { ok: true }> {
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
}
const reason = (b: Buffer): string => {
  const r = checkMediaVideo(b);
  return r.ok ? 'ok' : r.reason;
};

/* ------------------------------------------------------------------ a tiny box locator for the mutations */

interface At {
  start: number;
  body: number;
  end: number;
}
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf', 'edts', 'udta']);

function kids(b: Buffer, from: number, to: number): (At & { type: string })[] {
  const out: (At & { type: string })[] = [];
  for (let at = from; at + 8 <= to;) {
    const size = b.readUInt32BE(at) || to - at;
    out.push({ type: b.toString('latin1', at + 4, at + 8), start: at, body: at + 8, end: at + size });
    at += size;
  }
  return out;
}

/** The n-th box of `type` (depth first) below the containers, plus `stsd`'s entry and `avc1`'s `avcC`. */
function find(b: Buffer, type: string, n = 0): At {
  let seen = 0;
  const walk = (from: number, to: number): At | null => {
    for (const k of kids(b, from, to)) {
      if (k.type === type && seen++ === n) return k;
      let inner: At | null = null;
      if (CONTAINERS.has(k.type)) inner = walk(k.body, k.end);
      else if (k.type === 'stsd' || k.type === 'dref') inner = walk(k.body + 8, k.end);
      else if (k.type === 'avc1' || k.type === 'avc3') inner = walk(k.body + 78, k.end);
      if (inner) return inner;
    }
    return null;
  };
  const r = walk(0, b.length);
  if (!r) throw new Error(`no ${type} #${n}`);
  return r;
}

const patched = (src: Buffer, fn: (b: Buffer) => void): Buffer => {
  const b = Buffer.from(src);
  fn(b);
  return b;
};

/** A box of `type` with `payload` (32-bit size). */
const box = (type: string, payload: Buffer = Buffer.alloc(0)): Buffer => {
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + payload.length);
  h.write(type, 4, 'latin1');
  return Buffer.concat([h, payload]);
};

describe('checkMediaVideo: what is accepted', () => {
  it('a silent baseline loop: its size, duration and codec; nothing changes but the blanked fields', () => {
    const r = ok(checkMediaVideo(LOOP));
    expect(r.video).toEqual({ mime: 'video/mp4', width: 64, height: 36, durationMs: 1000, audio: false, codec: expect.stringMatching(/^avc1\.42[0-9A-F]{2}1E$/), profile: 'baseline', level: 30 });
    expect(r.bytes.length).toBe(LOOP.length);
    // the media data is untouched
    const mdat = find(LOOP, 'mdat');
    expect(r.bytes.subarray(mdat.start, mdat.end).equals(LOOP.subarray(mdat.start, mdat.end))).toBe(true);
  });

  it('a main-profile video with an AAC track says it has audio', () => {
    const r = ok(checkMediaVideo(AV));
    expect(r.video).toMatchObject({ width: 64, height: 36, audio: true, profile: 'main' });
    expect(r.video.durationMs).toBeGreaterThanOrEqual(1000);
    expect(r.video.durationMs).toBeLessThanOrEqual(1200); // the AAC track's priming makes it a little longer
  });

  it('a 64-bit size and a size-0 last box parse; a trailing free box is blanked', () => {
    const big = Buffer.alloc(24);
    big.writeUInt32BE(1);
    big.write('free', 4, 'latin1');
    big.writeUInt32BE(0, 8);
    big.writeUInt32BE(24, 12);
    big.write('payload!', 16, 'latin1');
    const r = ok(checkMediaVideo(Buffer.concat([LOOP, big])));
    expect(has(r.bytes, 'payload!')).toBe(false);
    expect(r.bytes.readUInt32BE(LOOP.length)).toBe(1); // still a 64-bit size
    const zero = patched(LOOP, (b) => b.writeUInt32BE(0, find(b, 'mdat').start));
    expect(ok(checkMediaVideo(zero)).video.width).toBe(64);
  });

  it('Phase 11: exactly MEDIA_LIMITS.video.maxBytes (over Phase 7\'s 10 MiB) is accepted, the same size out', () => {
    const pad = Buffer.alloc(MEDIA_LIMITS.video.maxBytes - LOOP.length);
    pad.writeUInt32BE(pad.length);
    pad.write('free', 4, 'latin1');
    const r = ok(checkMediaVideo(Buffer.concat([LOOP, pad])));
    expect(r.bytes.length).toBe(MEDIA_LIMITS.video.maxBytes);
    expect(r.video.durationMs).toBe(1000);
  });
});

describe('checkMediaVideo: metadata', () => {
  it('blanks udta / meta / loci, the encoder and handler names, the creation times; same size, same playback data', () => {
    expect(has(META, 'secret title')).toBe(true);
    expect(has(META, 'loci')).toBe(true);
    const r = ok(checkMediaVideo(META));
    expect(r.bytes.length).toBe(META.length);
    for (const s of ['secret title', 'loci', 'ilst', 'Lavf', 'VideoHandler', 'udta']) expect(has(r.bytes, s), s).toBe(false);
    expect(r.removed).toContain('moov/udta');
    // the sample tables and the media data are byte-identical
    for (const t of ['stsd', 'stts', 'stsc', 'stsz', 'stco', 'mdat'] as const) {
      const a = find(META, t);
      const out = find(r.bytes, t);
      if (t === 'stsd') continue; // the compressorname inside is zeroed
      expect(r.bytes.subarray(out.start, out.end).equals(META.subarray(a.start, a.end)), t).toBe(true);
    }
    // mvhd / tkhd / mdhd creation and modification times are zero
    for (const t of ['mvhd', 'tkhd', 'mdhd']) {
      const at = find(r.bytes, t);
      expect(r.bytes.readUInt32BE(at.body + 4), t).toBe(0);
      expect(r.bytes.readUInt32BE(at.body + 8), t).toBe(0);
    }
  });

  it('is idempotent and deterministic: the result is its own address', () => {
    for (const f of [LOOP, AV, META]) {
      const once = ok(checkMediaVideo(f)).bytes;
      const twice = ok(checkMediaVideo(once)).bytes;
      expect(twice.equals(once)).toBe(true);
      expect(sha(ok(checkMediaVideo(Buffer.from(f))).bytes)).toBe(sha(once));
    }
    // two files that differ only in metadata get the same address
    const titled = patched(META, (b) => b.write('public title', b.indexOf('secret title'), 'latin1'));
    expect(sha(ok(checkMediaVideo(titled)).bytes)).toBe(sha(ok(checkMediaVideo(META)).bytes));
    // the input buffer is never modified
    expect(has(META, 'secret title')).toBe(true);
  });
});

describe('checkMediaVideo: what is refused', () => {
  it('not an MP4', () => {
    expect(reason(png(4, 4))).toBe('type');
    expect(reason(Buffer.from('<html><script>alert(1)</script></html>'))).toBe('type');
    expect(reason(Buffer.alloc(0))).toBe('type');
    // a QuickTime-only brand
    expect(reason(patched(LOOP, (b) => {
      const f = find(b, 'ftyp');
      for (let at = f.body; at < f.end; at += 4) if (at !== f.body + 4) b.write('qt  ', at, 'latin1');
    }))).toBe('type');
  });

  it('too large (before anything is parsed)', () => {
    // Phase 11: 24 MiB (the tour's 720p file with its music), where Phase 7 had 10 MiB
    expect(MEDIA_LIMITS.video.maxBytes).toBe(24 * 1024 * 1024);
    expect(reason(Buffer.concat([LOOP, Buffer.alloc(MEDIA_LIMITS.video.maxBytes)]))).toBe('too_large');
  });

  it('the index after the media data, fragments, unknown top-level boxes', () => {
    expect(reason(TAIL)).toBe('layout');
    expect(reason(Buffer.concat([LOOP, box('moof', Buffer.alloc(8))]))).toBe('layout');
    expect(reason(Buffer.concat([LOOP, box('sidx', Buffer.alloc(8))]))).toBe('layout');
    // mvex inside moov (a fragmented movie): moov grows, which is refused before any offset is checked
    const moov = find(LOOP, 'moov');
    const mvex = box('mvex', box('trex', Buffer.alloc(24)));
    const grown = Buffer.concat([LOOP.subarray(0, moov.end), mvex, LOOP.subarray(moov.end)]);
    grown.writeUInt32BE(moov.end - moov.start + mvex.length, moov.start);
    expect(reason(grown)).toBe('layout');
    // a chunk offset outside the media data
    expect(reason(patched(LOOP, (b) => b.writeUInt32BE(0, find(b, 'stco').body + 8)))).toBe('layout');
  });

  it('the codec: H.264 baseline / main / high at level ≤ 4.2 only; mp4a audio only', () => {
    expect(reason(patched(LOOP, (b) => b.write('hev1', find(b, 'avc1').start + 4, 'latin1')))).toBe('codec');
    expect(reason(patched(LOOP, (b) => b.write('encv', find(b, 'avc1').start + 4, 'latin1')))).toBe('codec');
    const avcC = find(LOOP, 'avcC');
    // level 5.1 in avcC and the SPS
    expect(reason(patched(LOOP, (b) => { b[avcC.body + 3] = 51; b[avcC.body + 11] = 51; }))).toBe('codec');
    // level 4.2 is fine
    expect(reason(patched(LOOP, (b) => { b[avcC.body + 3] = 42; b[avcC.body + 11] = 42; }))).toBe('ok');
    // High 10 (110), extended (88)
    expect(reason(patched(LOOP, (b) => { b[avcC.body + 1] = 110; b[avcC.body + 9] = 110; }))).toBe('codec');
    expect(reason(patched(LOOP, (b) => { b[avcC.body + 1] = 88; b[avcC.body + 9] = 88; }))).toBe('codec');
    // avcC and its SPS disagree
    expect(reason(patched(LOOP, (b) => { b[avcC.body + 1] = 100; }))).toBe('codec');
    // no avcC
    expect(reason(patched(LOOP, (b) => b.write('xxxx', avcC.start + 4, 'latin1')))).toBe('codec');
    // AC-3 instead of AAC
    expect(reason(patched(AV, (b) => b.write('ac-3', find(b, 'mp4a').start + 4, 'latin1')))).toBe('codec');
  });

  it('tracks: exactly one video track, at most one audio track, nothing else', () => {
    // the audio track's handler made a subtitle track
    const soun = find(AV, 'hdlr', 1);
    expect(AV.toString('latin1', soun.body + 8, soun.body + 12)).toBe('soun');
    expect(reason(patched(AV, (b) => b.write('sbtl', soun.body + 8, 'latin1')))).toBe('tracks');
    // both tracks video
    expect(reason(patched(AV, (b) => b.write('vide', soun.body + 8, 'latin1')))).toBe('codec');
    // two video tracks (the trak copied into moov)
    const moov = find(LOOP, 'moov');
    const trak = find(LOOP, 'trak');
    const copy = LOOP.subarray(trak.start, trak.end);
    const two = Buffer.concat([LOOP.subarray(0, trak.end), copy, LOOP.subarray(trak.end)]);
    two.writeUInt32BE(moov.end - moov.start + copy.length, moov.start);
    expect(reason(two)).toBe('tracks');
  });

  it('dimensions and duration', () => {
    const avc1 = find(LOOP, 'avc1');
    expect(reason(patched(LOOP, (b) => b.writeUInt16BE(1921, avc1.body + 24)))).toBe('dimensions');
    expect(reason(patched(LOOP, (b) => b.writeUInt16BE(1921, avc1.body + 26)))).toBe('dimensions');
    expect(reason(patched(LOOP, (b) => b.writeUInt16BE(1920, avc1.body + 24)))).toBe('ok');
    expect(reason(patched(LOOP, (b) => b.writeUInt16BE(0, avc1.body + 26)))).toBe('dimensions');
    const mvhd = find(LOOP, 'mvhd');
    const scale = LOOP.readUInt32BE(mvhd.body + 12);
    // Phase 11: 4 minutes (the ~3-minute tour fits), where Phase 7 had 2
    const maxS = MEDIA_LIMITS.video.maxDurationMs / 1000;
    expect(maxS).toBe(240);
    expect(reason(patched(LOOP, (b) => b.writeUInt32BE(scale * (maxS + 1), mvhd.body + 16)))).toBe('duration');
    expect(reason(patched(LOOP, (b) => b.writeUInt32BE(scale * maxS, mvhd.body + 16)))).toBe('ok');
    expect(reason(patched(LOOP, (b) => b.writeUInt32BE(scale * 170, mvhd.body + 16)))).toBe('ok');
    const mdhd = find(LOOP, 'mdhd');
    expect(reason(patched(LOOP, (b) => b.writeUInt32BE(0, mdhd.body + 12)))).toBe('malformed'); // no timescale
  });

  it('broken structure: an external data reference, trailing bytes, a box past the end', () => {
    const url = find(LOOP, 'url ');
    expect(reason(patched(LOOP, (b) => b.writeUInt32BE(0, url.body)))).toBe('malformed');
    expect(reason(Buffer.concat([LOOP, Buffer.from([1, 2, 3])]))).toBe('malformed');
    expect(reason(patched(LOOP, (b) => b.writeUInt32BE(LOOP.length, find(b, 'moov').start)))).toBe('malformed');
    expect(reason(LOOP.subarray(0, LOOP.length - 1))).toBe('malformed');
    expect(reason(patched(LOOP, (b) => b.writeUInt32BE(0, find(b, 'stsd').body + 4)))).toBe('codec'); // no sample entry
  });
});

/* ------------------------------------------------------------------ the fuzz corpus */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-header offsets of a file (sizes and types are where a hostile file does its work). */
function headers(b: Buffer): number[] {
  const out: number[] = [];
  const walk = (from: number, to: number, depth: number) => {
    if (depth > 8) return;
    for (const k of kids(b, from, to)) {
      if (k.end > to || k.end <= k.start) return;
      out.push(k.start);
      if (CONTAINERS.has(k.type)) walk(k.body, k.end, depth + 1);
      else if (k.type === 'stsd') walk(k.body + 8, k.end, depth + 1);
      else if (k.type === 'avc1') walk(k.body + 78, k.end, depth + 1);
    }
  };
  walk(0, b.length, 0);
  return out;
}

const HOSTILE: [string, Buffer][] = [
  ['ftyp only', box('ftyp', Buffer.from('isom\0\0\0\0isom', 'latin1'))],
  ['ftyp + empty moov + mdat', Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), box('moov'), box('mdat')])],
  ['moov claims 4 GB', Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), Buffer.from([0xff, 0xff, 0xff, 0xff]), Buffer.from('moov')])],
  ['64-bit size 2^60', Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), Buffer.from([0, 0, 0, 1]), Buffer.from('mdat'), Buffer.from([0x10, 0, 0, 0, 0, 0, 0, 0])])],
  ['size 0 inside moov', Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), box('moov', Buffer.from([0, 0, 0, 0, 0x6d, 0x76, 0x68, 0x64])), box('mdat')])],
  ['size 3 box', Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), Buffer.from([0, 0, 0, 3]), Buffer.from('free')])],
  ['non-printable type', Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), Buffer.from([0, 0, 0, 8, 0, 1, 2, 3])])],
  ['stco count huge', patched(LOOP, (b) => b.writeUInt32BE(0xffffffff, find(b, 'stco').body + 4))],
  ['stsd count huge', patched(LOOP, (b) => b.writeUInt32BE(0xffffffff, find(b, 'stsd').body + 4))],
  ['avcC SPS length past the end', patched(LOOP, (b) => b.writeUInt16BE(0xffff, find(b, 'avcC').body + 6))],
  ['mvhd version 7', patched(LOOP, (b) => { b[find(b, 'mvhd').body] = 7; })],
  ['tkhd cut short', patched(LOOP, (b) => b.writeUInt32BE(12, find(b, 'tkhd').start))],
  ['hdlr cut short', patched(LOOP, (b) => b.writeUInt32BE(10, find(b, 'hdlr').start))],
  ['dref count 0', patched(LOOP, (b) => b.writeUInt32BE(0, find(b, 'dref').body + 4))],
  ['two ftyp', Buffer.concat([LOOP.subarray(0, 32), LOOP])],
  ['moov twice', patched(LOOP, (b) => b.write('moov', find(b, 'free').start + 4, 'latin1'))],
];

describe('checkMediaVideo: the fuzz corpus', () => {
  const check = (name: string, input: Buffer) => {
    let r: MediaVideoCheck;
    try {
      r = checkMediaVideo(input);
    } catch (e) {
      throw new Error(`${name}: threw ${String(e)}`);
    }
    if (!r.ok) {
      expect(REASONS, name).toContain(r.reason);
      return r.reason;
    }
    expect(r.bytes.length, name).toBe(input.length);
    expect(r.video.durationMs, name).toBeGreaterThan(0);
    expect(r.video.durationMs, name).toBeLessThanOrEqual(MEDIA_LIMITS.video.maxDurationMs);
    expect(Math.max(r.video.width, r.video.height), name).toBeLessThanOrEqual(MEDIA_LIMITS.video.maxEdgePx);
    expect(r.video.level, name).toBeLessThanOrEqual(MEDIA_LIMITS.video.maxLevel);
    const again = checkMediaVideo(r.bytes);
    expect(again.ok && again.bytes.equals(r.bytes), `${name}: not idempotent`).toBe(true);
    return 'ok';
  };

  it('hand-made hostile files are refused, never thrown', () => {
    for (const [name, b] of HOSTILE) expect(check(name, b), name).not.toBe('ok');
  });

  it('seeded random mutations of every fixture (bytes, box headers, truncation, splices) never throw', () => {
    const rnd = mulberry32(7);
    const int = (n: number) => Math.floor(rnd() * n);
    const seen = new Map<string, number>();
    for (const [fname, src] of [['loop', LOOP], ['av', AV], ['meta', META], ['tail', TAIL]] as const) {
      const heads = headers(src);
      for (let i = 0; i < 1500; i++) {
        const b = Buffer.from(src);
        const kind = i % 5;
        if (kind === 0) for (let j = 0, n = 1 + int(8); j < n; j++) b[int(b.length)] = int(256);
        else if (kind === 1) {
          const h = heads[int(heads.length)]!;
          b.writeUInt32BE([0, 1, 7, 8, 9, 0xffffffff, int(b.length * 2), b.readUInt32BE(h) + int(17) - 8][int(8)]! >>> 0, h);
        } else if (kind === 2) {
          const h = heads[int(heads.length)]!;
          b.write(['free', 'moov', 'mdat', 'trak', 'avc1', 'udta', 'meta', 'stsd', 'moof', '\0\0\0\0'][int(10)]!, h + 4, 'latin1');
        } else if (kind === 3) {
          const cut = int(b.length);
          const out = b.subarray(0, cut);
          seen.set(check(`${fname} #${i} truncated`, out), (seen.get('trunc') ?? 0) + 1);
          continue;
        } else {
          const a = int(b.length);
          const len = int(64);
          const from = int(b.length - len);
          b.copy(b, a, from, from + len);
        }
        const r = check(`${fname} #${i} kind ${kind}`, b);
        seen.set(r, (seen.get(r) ?? 0) + 1);
      }
    }
    // the corpus reaches deep into the walk: several kinds of answers, accepted mutants among them
    expect(seen.get('ok') ?? 0).toBeGreaterThan(50);
    expect([...seen.keys()].filter((k) => k !== 'ok' && k !== 'trunc').length).toBeGreaterThanOrEqual(4);
  });
});

describe('storage paths of a video', () => {
  it('p/<aa>/<sha>-<w>.mp4, served under /files/', () => {
    const s = 'ab'.repeat(32);
    const rel = mediaRelPath(s, 1280, 'video/mp4');
    expect(rel).toBe(`p/ab/${s}-1280.mp4`);
    expect(relFromPublicPath(mediaPublicPath(rel))).toBe(rel);
    expect(relFromPublicPath(`/files/p/ab/${s}-1280.mov`)).toBeNull();
    expect(relFromPublicPath(`/files/p/ab/${s}-og.mp4`)).toBe(`p/ab/${s}-og.mp4`); // the suffix rule is the images' own
  });
});
