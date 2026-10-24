/**
 * What an uploaded CMS video really is, from its bytes (docs/PHASE7-PLAN.md §C.2), and the same bytes with their metadata
 * blanked. The site plays silent product clips and click-to-play videos straight from the media CDN, so only what every
 * browser decodes is accepted: an ISO-BMFF (MP4) file
 *  - that starts with `ftyp` (an ISO / MP4 brand), then ONE `moov` before the first `mdat` (progressive playback: the
 *    `-movflags +faststart` layout), no fragments (`moof`, `mvex`, `sidx`…), nothing after the last box;
 *  - with exactly ONE video track — H.264 `avc1` / `avc3`, profile baseline (66), main (77) or high (100), level ≤ 4.2,
 *    at most 1920 px on its longer side — and at most one `mp4a` audio track (anything else: refused);
 *  - whose media data lives in the file (every `dref` entry self-contained; every chunk offset inside an `mdat`);
 *  - at most MEDIA_LIMITS.video.maxDurationMs long and MEDIA_LIMITS.video.maxBytes big.
 * Metadata is removed IN PLACE, so every offset in the sample tables stays valid and the result has the input's size:
 *  - every box that does not draw the picture or the sound (`udta`, `meta`, `uuid`, `free` / `skip` / `wide` payloads,
 *    unknown children of the track tree) becomes a `free` box of the same size with a zeroed payload;
 *  - the creation / modification times of `mvhd`, `tkhd` and `mdhd`, the handler names and the encoder's
 *    `compressorname` are zeroed.
 * The result is a pure function of the input (same bytes in, same bytes out, idempotent), so the sha256 of the result is
 * the item's address, exactly like checkMediaImage's stripped original. A file whose structure does not parse is refused
 * rather than passed through. Pure (unit-tested with a fuzz corpus in test/media/video.spec.ts).
 */
import { MEDIA_LIMITS } from '@ecms/shared';

export type VideoProfile = 'baseline' | 'main' | 'high';

export interface SniffedVideo {
  mime: 'video/mp4';
  /** the coded picture size of the video track's sample entry */
  width: number;
  height: number;
  /** the longest of the movie's and the tracks' durations, rounded to the millisecond */
  durationMs: number;
  /** an `mp4a` track is present (a loop must have none: §C.2 publish checks) */
  audio: boolean;
  /** RFC 6381 codecs value of the video track (`avc1.64001F`), for `<source type>` */
  codec: string;
  profile: VideoProfile;
  /** level_idc (31 = 3.1, 42 = 4.2) */
  level: number;
}

/**
 * Why a file was refused:
 *  - `type`: not an MP4 at all (no `ftyp` first, or no ISO / MP4 brand);
 *  - `malformed`: a box does not parse (sizes, counts, truncation, trailing bytes, an external data reference);
 *  - `layout`: `moov` not before the first `mdat`, a fragmented file, a chunk outside the media data;
 *  - `tracks`: not exactly one video track, more than one audio track, any other kind of track;
 *  - `codec`: the video is not H.264 baseline / main / high at level ≤ 4.2, or the audio is not `mp4a`;
 *  - `dimensions`: wider or taller than MEDIA_LIMITS.video.maxEdgePx, or no size;
 *  - `duration`: no duration, or longer than MEDIA_LIMITS.video.maxDurationMs;
 *  - `too_large`: more than MEDIA_LIMITS.video.maxBytes.
 */
export type MediaVideoFailure = 'type' | 'malformed' | 'layout' | 'tracks' | 'codec' | 'dimensions' | 'duration' | 'too_large';

export type MediaVideoCheck =
  | { ok: true; video: SniffedVideo; bytes: Buffer; removed: string[] }
  | { ok: false; reason: MediaVideoFailure };

/** Brands that say "an ISO base media / MP4 file" (major or compatible). QuickTime-only (`qt  `) files are refused. */
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'M4VP', 'MSNV', 'dash']);
const PROFILES: Readonly<Record<number, VideoProfile>> = { 66: 'baseline', 77: 'main', 100: 'high' };
/** At most this many boxes in one container / tracks in the movie (a hostile file cannot make the walk long). */
const MAX_CHILDREN = 512;
const MAX_TRACKS = 8;

/** A failure thrown inside the walk and turned into the result (never escapes checkMediaVideo). */
class Refused extends Error {
  constructor(readonly reason: MediaVideoFailure) {
    super(reason);
  }
}
const refuse = (reason: MediaVideoFailure): never => {
  throw new Refused(reason);
};

interface Box {
  type: string;
  /** offset of the box's first byte */
  start: number;
  /** offset of the payload (after the size, the type and a 64-bit size) */
  body: number;
  /** offset after the box */
  end: number;
}

const u8 = (b: Buffer, at: number): number => (at < b.length ? b[at]! : refuse('malformed'));
const u16 = (b: Buffer, at: number): number => (at + 2 <= b.length ? b.readUInt16BE(at) : refuse('malformed'));
const u32 = (b: Buffer, at: number): number => (at + 4 <= b.length ? b.readUInt32BE(at) : refuse('malformed'));
/** A 64-bit value that must fit a JS number exactly (sizes and offsets of a ≤ 24 MiB file always do). */
function u64(b: Buffer, at: number): number {
  const hi = u32(b, at);
  const lo = u32(b, at + 4);
  if (hi > 0x1fffff) refuse('malformed');
  return hi * 0x1_0000_0000 + lo;
}

/** A printable four-character box type (what every box we read has; anything else is not a box). */
const isType = (b: Buffer, at: number): boolean => {
  for (let i = 0; i < 4; i++) {
    const c = b[at + i]!;
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
};

/**
 * The boxes in [from, to). `lastToEnd`: a size of 0 (the box runs to the end of the file) is accepted for the last
 * top-level box only.
 */
function boxes(b: Buffer, from: number, to: number, lastToEnd = false): Box[] {
  const out: Box[] = [];
  let at = from;
  while (at < to) {
    if (out.length >= MAX_CHILDREN || at + 8 > to) refuse('malformed');
    let size = u32(b, at);
    if (!isType(b, at + 4)) refuse('malformed');
    const type = b.toString('latin1', at + 4, at + 8);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > to) refuse('malformed');
      size = u64(b, at + 8);
      body = at + 16;
    } else if (size === 0) {
      if (!lastToEnd) refuse('malformed');
      size = to - at;
    }
    if (size < body - at || at + size > to) refuse('malformed');
    out.push({ type, start: at, body, end: at + size });
    at += size;
  }
  return out;
}

/** The checker's working state: the output buffer (a copy) and what was blanked. */
interface Walk {
  out: Buffer;
  removed: string[];
}

/** Turn a box into a `free` box of the same size with a zeroed payload (a 64-bit size stays 64-bit). */
function blank(w: Walk, box: Box, path: string): void {
  w.out.write('free', box.start + 4, 'latin1');
  w.out.fill(0, box.body, box.end);
  w.removed.push(path);
}

/** Zero `n` bytes at `at` (inside a box we keep). */
const zero = (w: Walk, at: number, n: number): void => {
  if (at + n > w.out.length) refuse('malformed');
  w.out.fill(0, at, at + n);
};

/** A full box's version (the byte before its 24-bit flags). */
const version = (b: Buffer, box: Box): number => {
  if (box.body + 4 > box.end) refuse('malformed');
  return u8(b, box.body);
};

/** `mvhd`: zero the creation / modification times; the timescale and the duration. */
function readMvhd(w: Walk, box: Box): { timescale: number; duration: number } {
  const b = w.out;
  const v = version(b, box);
  const p = box.body + 4;
  if (v === 1) {
    if (p + 28 > box.end) refuse('malformed');
    zero(w, p, 16);
    return { timescale: u32(b, p + 16), duration: u64(b, p + 20) };
  }
  if (v !== 0 || p + 16 > box.end) refuse('malformed');
  zero(w, p, 8);
  return { timescale: u32(b, p + 8), duration: u32(b, p + 12) };
}

/** `tkhd`: zero the creation / modification times (the rest — id, duration, matrix, display size — stays). */
function readTkhd(w: Walk, box: Box): void {
  const v = version(w.out, box);
  const p = box.body + 4;
  if (v === 1) {
    if (p + 32 > box.end) refuse('malformed');
    zero(w, p, 16);
    return;
  }
  if (v !== 0 || p + 20 > box.end) refuse('malformed');
  zero(w, p, 8);
}

/** `mdhd`: like mvhd (the language code stays). */
const readMdhd = readMvhd;

/** `hdlr`: the handler type (`vide`, `soun`…); the name after it is zeroed (an encoder's or an editor's free text). */
function readHdlr(w: Walk, box: Box): string {
  const p = box.body + 4;
  // pre_defined(4) handler_type(4) reserved(12) name(…)
  if (p + 20 > box.end) refuse('malformed');
  const handler = w.out.toString('latin1', p + 4, p + 8);
  zero(w, p + 20, box.end - (p + 20));
  return handler;
}

/** `dref`: every entry must be self-contained (flags & 1): a data reference to another file or a URL is refused. */
function checkDref(w: Walk, dinf: Box): void {
  const kids = boxes(w.out, dinf.body, dinf.end);
  const dref = kids.filter((k) => k.type === 'dref');
  if (dref.length !== 1) refuse('malformed');
  const d = dref[0]!;
  const count = u32(w.out, d.body + 4);
  const entries = boxes(w.out, d.body + 8, d.end);
  if (count < 1 || entries.length !== count) refuse('malformed');
  for (const e of entries) {
    if ((e.type !== 'url ' && e.type !== 'urn ') || e.body + 4 > e.end) refuse('malformed');
    if ((u32(w.out, e.body) & 0xffffff & 1) !== 1) refuse('malformed');
  }
  for (const k of kids) if (k.type !== 'dref') blank(w, k, 'dinf/' + k.type.trim());
}

interface SampleEntry {
  kind: 'video' | 'audio';
  width: number;
  height: number;
  codec: string;
  profile: VideoProfile | null;
  level: number;
}

/** `avcC` (and the first SPS in it): the profile and level H.264 decoders are told; both must agree with the SPS. */
function readAvcC(b: Buffer, box: Box): { profile: VideoProfile; level: number; codec: string } {
  const p = box.body;
  if (p + 7 > box.end || u8(b, p) !== 1) refuse('codec');
  const profileIdc = u8(b, p + 1);
  const compat = u8(b, p + 2);
  const level = u8(b, p + 3);
  const profile = PROFILES[profileIdc];
  if (!profile || level < 1 || level > MEDIA_LIMITS.video.maxLevel) refuse('codec');
  const spsCount = u8(b, p + 5) & 0x1f;
  if (spsCount < 1) refuse('codec');
  const spsLen = u16(b, p + 6);
  if (spsLen < 4 || p + 8 + spsLen > box.end) refuse('malformed');
  // NAL header (type 7 = SPS), profile_idc, constraint flags, level_idc
  if ((u8(b, p + 8) & 0x1f) !== 7 || u8(b, p + 9) !== profileIdc || u8(b, p + 11) !== level) refuse('codec');
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
  return { profile: profile!, level, codec: `avc1.${hex(profileIdc)}${hex(compat)}${hex(level)}` };
}

/** `stsd` with exactly one sample entry: H.264 for the video track, `mp4a` for the audio track. */
function readStsd(w: Walk, box: Box, handler: 'vide' | 'soun'): SampleEntry {
  const b = w.out;
  if (box.body + 8 > box.end) refuse('malformed');
  const count = u32(b, box.body + 4);
  const entries = boxes(b, box.body + 8, box.end);
  if (count !== 1 || entries.length !== 1) refuse('codec');
  const e = entries[0]!;
  if (handler === 'soun') {
    if (e.type !== 'mp4a') refuse('codec');
    return { kind: 'audio', width: 0, height: 0, codec: 'mp4a', profile: null, level: 0 };
  }
  if (e.type !== 'avc1' && e.type !== 'avc3') refuse('codec');
  // VisualSampleEntry: reserved(6) data_reference_index(2) pre_defined(2) reserved(2) pre_defined(12) width(2) height(2)
  // horiz(4) vert(4) reserved(4) frame_count(2) compressorname(32) depth(2) pre_defined(2) = 78 bytes, then boxes
  const p = e.body;
  if (p + 78 > e.end) refuse('malformed');
  const width = u16(b, p + 24);
  const height = u16(b, p + 26);
  zero(w, p + 42, 32); // compressorname: the encoder's name
  const kids = boxes(b, p + 78, e.end);
  const avcC = kids.filter((k) => k.type === 'avcC');
  if (avcC.length !== 1) refuse('codec');
  const { profile, level, codec } = readAvcC(b, avcC[0]!);
  return { kind: 'video', width, height, codec: e.type === 'avc3' ? codec.replace('avc1', 'avc3') : codec, profile, level };
}

/** Chunk offsets of `stco` / `co64` (each must fall inside an mdat's payload). */
function chunkOffsets(b: Buffer, box: Box): number[] {
  if (box.body + 8 > box.end) refuse('malformed');
  const count = u32(b, box.body + 4);
  const width = box.type === 'co64' ? 8 : 4;
  if (box.body + 8 + count * width > box.end) refuse('malformed');
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(width === 8 ? u64(b, box.body + 8 + i * 8) : u32(b, box.body + 8 + i * 4));
  return out;
}

/** The number of samples `stsz` / `stz2` declares. */
function sampleCount(b: Buffer, box: Box): number {
  if (box.body + 12 > box.end) refuse('malformed');
  return u32(b, box.body + 8);
}

/** What one track is, after its tree was walked (and its metadata blanked). */
interface Track {
  handler: string;
  entry: SampleEntry | null;
  durationMs: number;
  samples: number;
  offsets: number[];
}

/** Children each container keeps; any other child becomes a zeroed `free` box. */
const KEEP: Readonly<Record<string, ReadonlySet<string>>> = {
  moov: new Set(['mvhd', 'trak', 'iods']),
  trak: new Set(['tkhd', 'edts', 'mdia', 'tref']),
  mdia: new Set(['mdhd', 'hdlr', 'minf']),
  minf: new Set(['vmhd', 'smhd', 'dinf', 'stbl', 'hdlr']),
  stbl: new Set(['stsd', 'stts', 'ctts', 'cslg', 'stsc', 'stsz', 'stz2', 'stco', 'co64', 'stss', 'stps', 'sdtp', 'sgpd', 'sbgp', 'subs']),
};

/** The children of a container, with everything it does not keep blanked; `exactlyOne` must each appear once. */
function children(w: Walk, box: Box, path: string, exactlyOne: readonly string[]): Box[] {
  const kids = boxes(w.out, box.body, box.end);
  const keep = KEEP[box.type]!;
  const kept: Box[] = [];
  for (const k of kids) {
    if (keep.has(k.type)) kept.push(k);
    else blank(w, k, `${path}/${k.type.trim() || '?'}`);
  }
  for (const t of exactlyOne) if (kept.filter((k) => k.type === t).length !== 1) refuse('malformed');
  return kept;
}

const one = (list: Box[], type: string): Box | undefined => list.find((k) => k.type === type);

function readTrack(w: Walk, trak: Box): Track {
  const b = w.out;
  const tk = children(w, trak, 'moov/trak', ['tkhd', 'mdia']);
  readTkhd(w, one(tk, 'tkhd')!);
  const md = children(w, one(tk, 'mdia')!, 'moov/trak/mdia', ['mdhd', 'hdlr', 'minf']);
  const mdhd = readMdhd(w, one(md, 'mdhd')!);
  const handler = readHdlr(w, one(md, 'hdlr')!);
  if (handler !== 'vide' && handler !== 'soun') refuse('tracks');
  const mi = children(w, one(md, 'minf')!, 'moov/trak/mdia/minf', ['dinf', 'stbl']);
  for (const h of mi.filter((k) => k.type === 'hdlr')) readHdlr(w, h);
  checkDref(w, one(mi, 'dinf')!);
  const st = children(w, one(mi, 'stbl')!, 'moov/trak/mdia/minf/stbl', ['stsd', 'stts', 'stsc']);
  const entry = readStsd(w, one(st, 'stsd')!, handler as 'vide' | 'soun');
  const sizes = st.filter((k) => k.type === 'stsz' || k.type === 'stz2');
  const chunks = st.filter((k) => k.type === 'stco' || k.type === 'co64');
  if (sizes.length !== 1 || chunks.length !== 1) refuse('malformed');
  if (!mdhd.timescale) refuse('malformed');
  return {
    handler,
    entry,
    durationMs: (mdhd.duration / mdhd.timescale) * 1000,
    samples: sampleCount(b, sizes[0]!),
    offsets: chunkOffsets(b, chunks[0]!),
  };
}

/**
 * Check an uploaded video and blank its metadata: the bytes to store (same size as the input) and what they are, or
 * why the file was refused. Never throws.
 */
export function checkMediaVideo(buf: Buffer): MediaVideoCheck {
  if (buf.length > MEDIA_LIMITS.video.maxBytes) return { ok: false, reason: 'too_large' };
  if (buf.length < 16 || buf.toString('latin1', 4, 8) !== 'ftyp') return { ok: false, reason: 'type' };
  const w: Walk = { out: Buffer.from(buf), removed: [] };
  try {
    const video = walk(w);
    return { ok: true, video, bytes: w.out, removed: w.removed };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, reason: e.reason };
    return { ok: false, reason: 'malformed' };
  }
}

function walk(w: Walk): SniffedVideo {
  const b = w.out;
  const top = boxes(b, 0, b.length, true);
  const ftyp = top[0]!;
  if (ftyp.type !== 'ftyp' || ftyp.body + 8 > ftyp.end || (ftyp.end - ftyp.body) % 4 !== 0) refuse('type');
  const brands = [b.toString('latin1', ftyp.body, ftyp.body + 4)];
  for (let at = ftyp.body + 8; at < ftyp.end; at += 4) brands.push(b.toString('latin1', at, at + 4));
  if (!brands.some((x) => MP4_BRANDS.has(x))) refuse('type');

  let moov: Box | null = null;
  const mdat: Box[] = [];
  for (const box of top.slice(1)) {
    switch (box.type) {
      case 'ftyp':
        refuse('malformed');
        break;
      case 'moov':
        if (moov) refuse('malformed');
        if (mdat.length) refuse('layout'); // the index after the media data: not playable before it is all downloaded
        moov = box;
        break;
      case 'mdat':
        if (!moov) refuse('layout');
        mdat.push(box);
        break;
      case 'free': case 'skip': case 'wide': case 'udta': case 'meta': case 'uuid':
        blank(w, box, box.type);
        break;
      default:
        // fragments (moof / mfra / sidx / styp / emsg…), progressive-download hints, anything unknown
        refuse('layout');
    }
  }
  if (!moov || !mdat.length) refuse('layout');

  // a fragmented movie (its samples in later `moof` boxes) is refused before `mvex` would be blanked as unknown
  if (boxes(b, moov!.body, moov!.end).some((k) => k.type === 'mvex')) refuse('layout');
  const mv = children(w, moov!, 'moov', ['mvhd']);
  const mvhd = readMvhd(w, one(mv, 'mvhd')!);
  if (!mvhd.timescale) refuse('malformed');
  const traks = mv.filter((k) => k.type === 'trak');
  if (!traks.length || traks.length > MAX_TRACKS) refuse('tracks');
  const tracks = traks.map((t) => readTrack(w, t));
  const videos = tracks.filter((t) => t.handler === 'vide');
  const audios = tracks.filter((t) => t.handler === 'soun');
  if (videos.length !== 1 || audios.length > 1) refuse('tracks');
  const v = videos[0]!;
  const entry = v.entry!;
  if (!v.samples) refuse('malformed');

  // every chunk of every track is in this file's media data
  const inMdat = (o: number) => mdat.some((m) => o >= m.body && o < m.end);
  for (const t of tracks) for (const o of t.offsets) if (!inMdat(o)) refuse('layout');

  if (!entry.width || !entry.height || Math.max(entry.width, entry.height) > MEDIA_LIMITS.video.maxEdgePx) refuse('dimensions');
  const durationMs = Math.round(Math.max((mvhd.duration / mvhd.timescale) * 1000, ...tracks.map((t) => t.durationMs)));
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > MEDIA_LIMITS.video.maxDurationMs) refuse('duration');
  return {
    mime: 'video/mp4', width: entry.width, height: entry.height, durationMs, audio: audios.length === 1,
    codec: entry.codec, profile: entry.profile!, level: entry.level,
  };
}
