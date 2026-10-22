/**
 * Per-session HLS playlists (L-V1; docs/PHASE9-LMS-PLAN.md §4.5, §5.4; S3's spike, CONTRACTS «Phase 9b — step 0»):
 *   master  #EXTM3U, VERSION 7, INDEPENDENT-SEGMENTS, one EXT-X-STREAM-INF per rendition (BANDWIDTH, AVERAGE-BANDWIDTH,
 *           CODECS, RESOLUTION, FRAME-RATE; lowest first) → this session's media playlist URLs (ticketed). The bandwidth
 *           policy's cap (`levelsCap` 480p) leaves the higher renditions OUT of the master (the server enforces it, not
 *           the player);
 *   media   VOD: VERSION 7, TARGETDURATION, PLAYLIST-TYPE VOD, INDEPENDENT-SEGMENTS, MEDIA-SEQUENCE 1 (a segment's sequence
 *           number is its file number: the IV, RFC 8216 §5.2), EXT-X-MAP (init.mp4, clear) BEFORE the first EXT-X-KEY,
 *           then every keyGroupSegments (10) segments `EXT-X-KEY:METHOD=AES-128,URI="<this session's key route>/k/<g>?t="`
 *           (no IV attribute), absolute CDN segment URLs, ENDLIST.
 * A media playlist's TEMPLATE (everything but the session's key lines) is cached per (CDN, prefix, rendition) in an LRU;
 * a request only substitutes its tickets. Pure string building: no I/O.
 */
import { LRUCache } from 'lru-cache';
import { LRN_RENDITIONS, type LrnRendition, type LrnVideoManifest } from '@ecms/shared';

export const HLS_CONTENT_TYPE = 'application/vnd.apple.mpegurl';

type Rendition = LrnVideoManifest['renditions'][number];

const pad5 = (n: number): string => String(n).padStart(5, '0');
const rank = (r: LrnRendition): number => LRN_RENDITIONS.indexOf(r);

/** The renditions a session may play: all, or those at most `cap` (480p) — ascending by bandwidth. */
export function playableRenditions(m: LrnVideoManifest, cap?: LrnRendition): Rendition[] {
  const capRank = cap ? rank(cap) : -1;
  return m.renditions.filter((r) => capRank < 0 || rank(r.name) >= capRank).sort((a, b) => a.bandwidth - b.bandwidth);
}

/** The master playlist; `mediaUrl(rendition)` = this session's (ticketed) media playlist URL. */
export function masterPlaylist(m: LrnVideoManifest, mediaUrl: (r: LrnRendition) => string, cap?: LrnRendition): string {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (const r of playableRenditions(m, cap)) {
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},AVERAGE-BANDWIDTH=${r.avgBandwidth},CODECS="${r.codecs}",RESOLUTION=${r.resolution},FRAME-RATE=${r.frameRate.toFixed(3)}`);
    lines.push(mediaUrl(r.name));
  }
  return `${lines.join('\n')}\n`;
}

interface Template {
  head: string;
  /** chunk g = the EXTINF / URL lines of key group g */
  chunks: string[];
}

const templates = new LRUCache<string, Template>({ max: 500 });

/** Tests only. */
export const clearPlaylistTemplates = (): void => templates.clear();

function template(m: LrnVideoManifest, r: Rendition, cdnBase: string): Template {
  const id = `${cdnBase}|${m.prefix}|${r.name}|${r.segments}`;
  const hit = templates.get(id);
  if (hit) return hit;
  const base = `${cdnBase}/${m.prefix}/${r.name}`;
  const target = Math.max(1, Math.ceil(Math.max(...r.durations.slice(0, r.segments), m.segmentSec) - 1e-6));
  const head = [
    '#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-TARGETDURATION:${target}`, '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS',
    '#EXT-X-MEDIA-SEQUENCE:1', `#EXT-X-MAP:URI="${base}/init.mp4"`,
  ].join('\n');
  const chunks: string[] = [];
  for (let n = 1; n <= r.segments; n++) {
    const g = Math.floor((n - 1) / m.keyGroupSegments);
    const d = r.durations[n - 1] ?? m.segmentSec;
    chunks[g] = `${chunks[g] ?? ''}#EXTINF:${d.toFixed(3)},\n${base}/${pad5(n)}.m4s\n`;
  }
  const t = { head, chunks };
  templates.set(id, t);
  return t;
}

/** A rendition's media playlist; `keyUrl(g)` = this session's (ticketed) key URL of group g. */
export function mediaPlaylist(m: LrnVideoManifest, rendition: LrnRendition, cdnBase: string, keyUrl: (g: number) => string): string | null {
  const r = m.renditions.find((x) => x.name === rendition);
  if (!r) return null;
  const t = template(m, r, cdnBase);
  let out = `${t.head}\n`;
  t.chunks.forEach((chunk, g) => {
    out += `#EXT-X-KEY:METHOD=AES-128,URI="${keyUrl(g)}"\n${chunk}`;
  });
  return `${out}#EXT-X-ENDLIST\n`;
}

/** The key group of a position (seconds). */
export const groupOf = (posSec: number, m: Pick<LrnVideoManifest, 'segmentSec' | 'keyGroupSegments'>): number =>
  Math.max(0, Math.floor(posSec / (m.segmentSec * m.keyGroupSegments)));
