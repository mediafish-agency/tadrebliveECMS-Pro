/**
 * The media side, pure (docs/PHASE9-LMS-PLAN.md §5.1, §5.3; S3 / S4): the ladder (= the shared LRN_LADDER), the
 * output sizes (= ffmpeg's own `-2` rounding, checked against ffmpeg when installed), the frame rate and GOP, the exact
 * ffmpeg / ffprobe arguments, the codecs strings, the probe's verdicts, the clear playlist, and the segment encryption
 * (= spike/s3/encrypt.mjs, the one S3 played in four engines).
 */
import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LRN_LADDER } from '@ecms/shared';
import { encryptSegment, groupOf, md5hex, newKeys, segmentIv } from '../src/crypt.js';
import { parseClearPlaylist } from '../src/hls.js';
import { FORMAT_WHITELIST, LADDER, codecsOf, eligible, encodeArgs, gopFrames, largestFirst, outputFps, outputSize, posterArgs } from '../src/ladder.js';
import { parseProbe, probeArgs } from '../src/probe.js';
import { RENDITIONS } from '../src/protocol.js';

const HAS_FFMPEG = spawnSync('ffmpeg', ['-hide_banner', '-version']).status === 0;

describe('the ladder', () => {
  it('= LRN_LADDER of @ecms/shared, rendition by rendition', () => {
    for (const r of RENDITIONS) {
      const { minSource, crf, level, maxrateK, bufsizeK, audioK } = LADDER[r];
      expect({ minSourceHeight: minSource, crf, level, maxrateK, bufsizeK, audioK }, r).toEqual(LRN_LADDER[r]);
    }
  });

  it('largest first; what a source can make (no upscaling, 360p always, 1080p only when asked)', () => {
    expect(largestFirst(['360p', '720p', '480p'])).toEqual(['720p', '480p', '360p']);
    expect(eligible(1920, 1080, false)).toEqual(['720p', '480p', '360p']);
    expect(eligible(1920, 1080, true)).toEqual(['1080p', '720p', '480p', '360p']);
    expect(eligible(1280, 720, true)).toEqual(['720p', '480p', '360p']);
    expect(eligible(854, 480, true)).toEqual(['480p', '360p']);
    expect(eligible(640, 360, true)).toEqual(['360p']);
    expect(eligible(320, 240, true)).toEqual(['360p']);
    expect(eligible(1080, 1920, false)).toEqual(['720p', '480p', '360p']); // portrait: its short side
  });

  it('the output size: the short side capped at the source\'s, the long one as ffmpeg\'s -2 rounds it', () => {
    expect(outputSize(1920, 1080, 720)).toEqual({ w: 1280, h: 720 });
    expect(outputSize(1920, 1080, 480)).toEqual({ w: 854, h: 480 });
    expect(outputSize(1920, 1080, 360)).toEqual({ w: 640, h: 360 });
    expect(outputSize(1080, 1920, 720)).toEqual({ w: 720, h: 1280 });
    expect(outputSize(640, 480, 360)).toEqual({ w: 480, h: 360 });
    expect(outputSize(1280, 534, 480)).toEqual({ w: 1150, h: 480 });
    expect(outputSize(426, 240, 360)).toEqual({ w: 426, h: 240 }); // never upscaled
    expect(outputSize(321, 241, 360)).toEqual({ w: 320, h: 240 }); // even
  });

  it.skipIf(!HAS_FFMPEG)('… exactly what ffmpeg\'s scale=-2:<h> gives', () => {
    for (const [w, h, s] of [[1920, 1080, 480], [1280, 534, 480], [1440, 1080, 720], [1918, 1080, 720], [1000, 562, 360], [3840, 2160, 720]] as const) {
      const r = spawnSync('ffmpeg', ['-hide_banner', '-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}:d=0.04`, '-vf', `scale=-2:${s}`, '-frames:v', '1', '-f', 'null', '-'], { encoding: 'utf8' });
      const got = /Stream #0:0: Video: wrapped_avframe, \w+(?:\([^)]*\))?, (\d+)x(\d+)/.exec(r.stderr.split('Output #0')[1] ?? '');
      expect(got, r.stderr.slice(-500)).toBeTruthy();
      expect(outputSize(w, h, s), `${w}x${h}@${s}`).toEqual({ w: Number(got![1]), h: Number(got![2]) });
    }
  });

  it('at most 30 fps (60 → 30, 50 → 25, 59.94 → 29.97), keyframes every 2 s', () => {
    expect([24, 25, 29.97, 30, 50, 59.94, 60, 120, 0, Number.NaN].map(outputFps)).toEqual([24, 25, 29.97, 30, 25, 29.97, 30, 30, 30, 30]);
    expect([30, 25, 29.97, 15].map(gopFrames)).toEqual([60, 50, 60, 30]);
  });

  it('RFC 6381 codecs from the ladder\'s level', () => {
    expect(codecsOf('720p', true)).toBe('avc1.64001f,mp4a.40.2');
    // 480p is level 3.1 (854 × 480 × 30 fps = 48,600 macroblocks/s, over 3.0's 40,500): LRN_LADDER since e758f261
    expect(codecsOf('480p', true)).toBe('avc1.64001f,mp4a.40.2');
    expect(encodeArgs({ src: 's', durationMs: 60_000, demuxer: 'mov', rendition: '480p', displayW: 1920, displayH: 1080, srcFps: 30, hasAudio: true, outDir: 'o', threads: 1 }).join(' ')).toContain('-level:v 3.1 -crf 24 -maxrate 900k');
    expect(encodeArgs({ src: 's', durationMs: 60_000, demuxer: 'mov', rendition: '360p', displayW: 1920, displayH: 1080, srcFps: 30, hasAudio: true, outDir: 'o', threads: 1 }).join(' ')).toContain('-level:v 3.0 -crf 26');
    expect(codecsOf('360p', false)).toBe('avc1.64001e');
    expect(codecsOf('1080p', true)).toBe('avc1.640029,mp4a.40.2');
  });

  it('the encode command: §5.3 with S4\'s -threads 1, the input forced to the probed demuxer, local files only', () => {
    const a = encodeArgs({ src: '/w/job-7/src', durationMs: 3_600_500, demuxer: 'mov', rendition: '720p', displayW: 1920, displayH: 1080, srcFps: 30, hasAudio: true, outDir: '/w/job-7/720p', threads: 1 });
    expect(a.join(' ')).toBe([
      '-nostdin -hide_banner -loglevel error -nostats -progress pipe:1 -stats_period 5',
      `-protocol_whitelist file -format_whitelist ${FORMAT_WHITELIST} -f mov -i /w/job-7/src`,
      '-map 0:v:0 -map 0:a:0? -sn -dn -vf scale=1280:720:flags=bicubic,setsar=1,fps=30',
      '-c:v libx264 -preset veryfast -profile:v high -level:v 3.1 -crf 23 -maxrate 1800k -bufsize 3600k',
      '-g 60 -keyint_min 60 -sc_threshold 0 -force_key_frames expr:gte(t,n_forced*2) -threads 1',
      '-c:a aac -b:a 96k -ac 2 -ar 48000 -t 3602.500',
      '-f hls -hls_time 6 -hls_playlist_type vod -hls_segment_type fmp4 -start_number 1 -hls_fmp4_init_filename init.mp4',
      '-hls_segment_filename /w/job-7/720p/%05d.m4s /w/job-7/720p/clear.m3u8',
    ].join(' '));
    const b = encodeArgs({ src: 's', durationMs: 60_000, demuxer: 'matroska', rendition: '360p', displayW: 1280, displayH: 720, srcFps: 50, hasAudio: false, outDir: 'o', threads: 1, lowMemory: true });
    expect(b).toEqual(expect.arrayContaining(['-an', '-rc-lookahead', '10', '-f', 'matroska']));
    expect(b.join(' ')).toContain('scale=640:360:flags=bicubic,setsar=1,fps=25 ');
    expect(b.join(' ')).toContain('-g 50 -keyint_min 50 ');
    expect(b).not.toContain('-c:a');
  });

  it('the probe and the poster: local file, the allowed formats only', () => {
    expect(probeArgs('/w/src')).toEqual(['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', FORMAT_WHITELIST, '-show_streams', '-show_format', '-of', 'json', '/w/src']);
    const p = posterArgs('/w/src', 'mov', 600_000, '/w/poster.jpg');
    expect(p.join(' ')).toContain('-ss 60.000 -f mov -i /w/src -map 0:v:0 -frames:v 1 -vf scale=w=min(640\\,iw):h=-2');
    expect(p.join(' ')).toContain(' -q:v 4 -t 602.000 -f image2 ');
    expect(posterArgs('/w/src', 'mov', 0, '/w/p.jpg')).toContain('0.000');
    expect(posterArgs('/w/src', 'mov', 600_000, '/w/p.jpg', true).join(' ')).toContain('-ss 0.000 -f mov -i /w/src');
  });
});

describe('the probe\'s verdicts', () => {
  const ff = (streams: unknown[], format: Record<string, unknown> = { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '3600.5' }) => JSON.stringify({ streams, format });
  const v = (o: Record<string, unknown> = {}) => ({ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, avg_frame_rate: '30000/1001', r_frame_rate: '30000/1001', sample_aspect_ratio: '1:1', ...o });
  const a = { codec_type: 'audio', codec_name: 'aac' };

  it('a phone lecture: mp4, H.264 + AAC', () => {
    expect(parseProbe(ff([v(), a]))).toEqual({ ok: true, probe: {
      durationMs: 3_600_500, width: 1920, height: 1080, rotation: 0, displayW: 1920, displayH: 1080, fps: 29.97, vCodec: 'h264', aCodec: 'aac', hasAudio: true, demuxer: 'mov',
    } });
  });

  it('rotation from the display matrix (−90 → 270) or the old rotate tag: the display size swaps, the coded one is sent', () => {
    const r = parseProbe(ff([v({ side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] }), a]));
    expect(r.ok && r.probe).toMatchObject({ width: 1920, height: 1080, rotation: 270, displayW: 1080, displayH: 1920 });
    const t = parseProbe(ff([v({ tags: { rotate: '180' } })]));
    expect(t.ok && t.probe).toMatchObject({ rotation: 180, displayW: 1920, displayH: 1080, hasAudio: false, aCodec: null });
  });

  it('webm / mkv (VP9 + Opus) through the matroska demuxer; anamorphic pixels widen the display', () => {
    const r = parseProbe(ff([v({ codec_name: 'vp9', width: 1440, height: 1080, sample_aspect_ratio: '4:3', avg_frame_rate: '0/0', r_frame_rate: '25/1' }), { codec_type: 'audio', codec_name: 'opus' }], { format_name: 'matroska,webm', duration: '61.2' }));
    expect(r.ok && r.probe).toMatchObject({ demuxer: 'matroska', displayW: 1920, displayH: 1080, fps: 25, aCodec: 'opus' });
  });

  it('refused (permanent): another container, no video, an attached picture only, an unknown codec, a tiny frame, no duration', () => {
    expect(parseProbe(ff([v(), a], { format_name: 'avi', duration: '10' }))).toMatchObject({ ok: false, reject: 'unsupported' });
    expect(parseProbe(ff([a]))).toMatchObject({ ok: false, reject: 'no_video' });
    expect(parseProbe(ff([v({ codec_name: 'mjpeg', disposition: { attached_pic: 1 } }), a]))).toMatchObject({ ok: false, reject: 'no_video' });
    expect(parseProbe(ff([v({ codec_name: 'cinepak' })]))).toMatchObject({ ok: false, reject: 'unsupported' });
    // the API's rule: h264, hevc, vp9, av1 only; a side under 144
    expect(parseProbe(ff([v({ codec_name: 'mpeg4' })]))).toMatchObject({ ok: false, reject: 'unsupported' });
    expect(parseProbe(ff([v({ width: 256, height: 143 })]))).toMatchObject({ ok: false, reject: 'too_small' });
    expect(parseProbe(ff([v({ width: 256, height: 144 })])).ok).toBe(true);
    expect(parseProbe(ff([v()], { format_name: 'mov,mp4', duration: 'N/A' }))).toMatchObject({ ok: false, reject: 'unsupported' });
    expect(parseProbe('not json')).toMatchObject({ ok: false, reject: 'unsupported' });
  });

  it('an audio track in a codec the worker does not take is dropped, never a reason to refuse', () => {
    const r = parseProbe(ff([v(), { codec_type: 'audio', codec_name: 'dts' }]));
    expect(r.ok && r.probe).toMatchObject({ hasAudio: false, aCodec: null });
  });
});

describe('the clear playlist', () => {
  const pl = '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:1\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MAP:URI="init.mp4"\n'
    + '#EXTINF:6.000000,\n00001.m4s\n#EXTINF:6.000000,\n00002.m4s\n#EXTINF:2.533333,\n00003.m4s\n#EXT-X-ENDLIST\n';

  it('segments numbered from 1 with their durations', () => {
    expect(parseClearPlaylist(pl)).toEqual({ init: 'init.mp4', segments: [{ n: 1, file: '00001.m4s', dur: 6 }, { n: 2, file: '00002.m4s', dur: 6 }, { n: 3, file: '00003.m4s', dur: 2.533333 }] });
  });

  it('refused: no map, a gap, an unexpected name, no end', () => {
    expect(() => parseClearPlaylist(pl.replace('#EXT-X-MAP:URI="init.mp4"\n', ''))).toThrow('no init.mp4 map');
    expect(() => parseClearPlaylist(pl.replace('00002.m4s', '00004.m4s'))).toThrow('out of sequence');
    expect(() => parseClearPlaylist(pl.replace('00002.m4s', '../x.m4s'))).toThrow('unexpected segment name');
    expect(() => parseClearPlaylist(pl.replace('#EXT-X-ENDLIST\n', ''))).toThrow('not ended');
  });
});

describe('the segment encryption (= spike/s3/encrypt.mjs)', () => {
  /** The spike's own lines (p9b-spike 7a42493d spike/s3/encrypt.mjs). */
  const spike = (clear: Buffer, keys: Buffer[], n: number): Buffer => {
    const iv = Buffer.alloc(16);
    iv.writeBigUInt64BE(BigInt(n), 8);
    const c = createCipheriv('aes-128-cbc', keys[Math.floor((n - 1) / 10)]!, iv);
    return Buffer.concat([c.update(clear), c.final()]);
  };

  it('byte for byte the spike\'s: AES-128-CBC, PKCS#7, the group floor((n − 1) / 10)\'s key, IV = n big-endian', () => {
    const keys = newKeys(3);
    expect(keys.map((k) => k.length)).toEqual([16, 16, 16]);
    for (const n of [1, 9, 10, 11, 20, 21, 30]) {
      const clear = randomBytes(1000 + n);
      expect(encryptSegment(clear, keys[groupOf(n)]!, n).equals(spike(clear, keys, n)), `segment ${n}`).toBe(true);
    }
    expect([1, 10, 11, 20, 21, 600, 601].map((n) => groupOf(n))).toEqual([0, 0, 1, 1, 2, 59, 60]);
    expect(segmentIv(1).toString('hex')).toBe('00000000000000000000000000000001');
    expect(segmentIv(600).toString('hex')).toBe('00000000000000000000000000000258');
  });

  it('decrypts with the key and IV a player derives from the playlist (no IV attribute: the media sequence number)', () => {
    const key = randomBytes(16);
    const clear = randomBytes(4096 + 5);
    const enc = encryptSegment(clear, key, 42);
    expect(enc.length).toBe(4112); // PKCS#7 pads to the next 16
    const d = createDecipheriv('aes-128-cbc', key, segmentIv(42));
    expect(Buffer.concat([d.update(enc), d.final()]).equals(clear)).toBe(true);
    expect(md5hex(Buffer.from('abc'))).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(() => encryptSegment(clear, randomBytes(15), 1)).toThrow('16 bytes');
  });
});
