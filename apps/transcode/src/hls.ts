/**
 * The clear playlist ffmpeg writes (`clear.m3u8`): read for the segment list and their durations only, never uploaded
 * (docs/PHASE9-LMS-PLAN.md §5.3). Segments are numbered from 1 (`-start_number 1`), so a segment's number is its media
 * sequence number, its IV and the key of its group floor((n − 1) / 10).
 */

export interface ClearSegment { n: number; file: string; dur: number }

export function parseClearPlaylist(text: string): { init: string; segments: ClearSegment[] } {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  if (lines[0] !== '#EXTM3U') throw new Error('not a playlist');
  const map = lines.find((l) => l.startsWith('#EXT-X-MAP:'));
  const init = /URI="([^"]+)"/.exec(map ?? '')?.[1];
  if (init !== 'init.mp4') throw new Error('no init.mp4 map');
  const segments: ClearSegment[] = [];
  let dur: number | null = null;
  for (const l of lines) {
    if (l.startsWith('#EXTINF:')) {
      dur = Number(l.slice(8).split(',')[0]);
      if (!Number.isFinite(dur) || dur <= 0) throw new Error('bad segment duration');
    } else if (l && !l.startsWith('#')) {
      if (dur === null) throw new Error('segment without duration');
      const m = /^(\d{5})\.m4s$/.exec(l);
      if (!m) throw new Error('unexpected segment name');
      const n = Number(m[1]);
      if (n !== segments.length + 1) throw new Error('segments out of sequence');
      segments.push({ n, file: l, dur: Math.round(dur * 1e6) / 1e6 });
      dur = null;
    }
  }
  if (!lines.includes('#EXT-X-ENDLIST')) throw new Error('playlist not ended');
  if (!segments.length) throw new Error('no segment');
  return { init, segments };
}
