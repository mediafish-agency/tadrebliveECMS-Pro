/**
 * L-V1's pure pieces (no database): tickets, playlists (cap, template, groups), the ladder, the watermark lines, the
 * egress estimate, the content keys' AAD binding, the API health readings, the rolling p95 and the log's scrubbing of
 * playback paths.
 */
import '../core/test-env.js';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { createSecretBox, setSecretBoxForTests } from '../../src/core/crypto/secret-box.js';
import { attachRequestLog, P95_EXCLUDED, P95_MIN_SAMPLES, recordRequestDuration, redactPath, resetRollingP95, rollingP95 } from '../../src/core/http/request-log.js';
import { parsePsiSome10 } from '../../src/learning/video/api-health.js';
import { lrnKeyAad, openContentKey, sealContentKey } from '../../src/learning/video/content-keys.js';
import { egressOf, newWmCode, within } from '../../src/learning/video/play-sessions.js';
import { watermarkLines } from '../../src/learning/video/play.service.js';
import { clearPlaylistTemplates, groupOf, masterPlaylist, mediaPlaylist, playableRenditions } from '../../src/learning/video/playlists.js';
import { playTicket, verifyPlayTicket } from '../../src/learning/video/tickets.js';
import { ladderFor, ladderPlanFor } from '../../src/learning/video/worker.service.js';
import type { LrnVideoManifest } from '@ecms/shared';

const SID = '0f1e2d3c-4b5a-4968-8776-655443322110';
const manifest: LrnVideoManifest = {
  v: 1, segmentSec: 6, keyGroupSegments: 10, prefix: 'lrn/v/0123456789abcdef0123456789abcdef/a2',
  renditions: [
    { name: '720p', bandwidth: 2_000_000, avgBandwidth: 1_400_000, codecs: 'avc1.64001f,mp4a.40.2', resolution: '1280x720', frameRate: 30, segments: 21, durations: [...Array(20).fill(6), 4.5] },
    { name: '480p', bandwidth: 1_000_000, avgBandwidth: 700_000, codecs: 'avc1.64001f,mp4a.40.2', resolution: '854x480', frameRate: 25, segments: 21, durations: [...Array(20).fill(6), 4.5] },
    { name: '360p', bandwidth: 600_000, avgBandwidth: 400_000, codecs: 'avc1.64001e,mp4a.40.2', resolution: '640x360', frameRate: 25, segments: 21, durations: [...Array(20).fill(6.006), 4.5] },
  ],
};

describe('tickets', () => {
  it('bound to the session, the kind and the group; constant shape; anything else refused', () => {
    const t = playTicket(SID, 'k', 3);
    expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(verifyPlayTicket(SID, 'k', 3, t)).toBe(true);
    expect(verifyPlayTicket(SID, 'k', 4, t)).toBe(false);
    expect(verifyPlayTicket(SID, 'm', -1, t)).toBe(false);
    expect(verifyPlayTicket(SID.replace('0f', '1f'), 'k', 3, t)).toBe(false);
    for (const bad of [undefined, '', 'x'.repeat(65), `${t}=`, t.slice(1), ['a']]) expect(verifyPlayTicket(SID, 'k', 3, bad)).toBe(false);
    expect(playTicket(SID, 'r:720p')).not.toBe(playTicket(SID, 'r:480p'));
  });
});

describe('playlists', () => {
  it('the master: lowest first, every attribute; the 480p cap leaves the higher ones out', () => {
    const m = masterPlaylist(manifest, (r) => `/p/${r}.m3u8?t=x`);
    expect(m.split('\n').slice(0, 5)).toEqual([
      '#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS',
      '#EXT-X-STREAM-INF:BANDWIDTH=600000,AVERAGE-BANDWIDTH=400000,CODECS="avc1.64001e,mp4a.40.2",RESOLUTION=640x360,FRAME-RATE=25.000', '/p/360p.m3u8?t=x',
    ]);
    expect(playableRenditions(manifest, '480p').map((r) => r.name)).toEqual(['360p', '480p']);
    expect(masterPlaylist(manifest, (r) => `/p/${r}`, '480p')).not.toContain('720p');
  });

  it('the media playlist: VOD, MEDIA-SEQUENCE 1, the MAP before the first KEY, a key line every 10 segments, the target duration rounded up', () => {
    clearPlaylistTemplates();
    const text = mediaPlaylist(manifest, '360p', 'https://cdn.x', (g) => `/k/${g}?t=T${g}`)!;
    const lines = text.trim().split('\n');
    expect(lines.slice(0, 7)).toEqual(['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:7', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS', '#EXT-X-MEDIA-SEQUENCE:1',
      '#EXT-X-MAP:URI="https://cdn.x/lrn/v/0123456789abcdef0123456789abcdef/a2/360p/init.mp4"']);
    expect(lines.filter((l) => l.startsWith('#EXT-X-KEY'))).toEqual([0, 1, 2].map((g) => `#EXT-X-KEY:METHOD=AES-128,URI="/k/${g}?t=T${g}"`));
    expect(lines[7]).toBe('#EXT-X-KEY:METHOD=AES-128,URI="/k/0?t=T0"');
    expect(lines.at(-1)).toBe('#EXT-X-ENDLIST');
    expect(lines.filter((l) => l.endsWith('.m4s'))).toHaveLength(21);
    expect(lines).toContain('https://cdn.x/lrn/v/0123456789abcdef0123456789abcdef/a2/360p/00021.m4s');
    expect(lines).toContain('#EXTINF:4.500,');
    // the template is reused; only the tickets change
    expect(mediaPlaylist(manifest, '360p', 'https://cdn.x', (g) => `/k/${g}?t=U${g}`)).toBe(text.replace(/t=T/g, 't=U'));
    expect(mediaPlaylist(manifest, '1080p', 'https://cdn.x', () => '')).toBeNull();
    expect([0, 59.9, 60, 125, -3].map((p) => groupOf(p, manifest))).toEqual([0, 0, 1, 2, 0]);
  });
});

describe('the ladder, the watermark, the egress, helpers', () => {
  it('the ladder never upscales; 1080p only with the option; 360p always', () => {
    expect(ladderPlanFor(false)).toEqual(['720p', '480p', '360p']);
    expect(ladderPlanFor(true)).toEqual(['1080p', '720p', '480p', '360p']);
    expect(ladderFor(ladderPlanFor(true), 1080)).toEqual(['1080p', '720p', '480p', '360p']);
    expect(ladderFor(ladderPlanFor(false), 1080)).toEqual(['720p', '480p', '360p']);
    expect(ladderFor(ladderPlanFor(false), 720)).toEqual(['720p', '480p', '360p']);
    expect(ladderFor(ladderPlanFor(false), 600)).toEqual(['480p', '360p']);
    expect(ladderFor(ladderPlanFor(false), 240)).toEqual(['360p']);
  });

  it('the watermark lines: the center\'s fields; no phone unless chosen; the staff member\'s name', () => {
    const student = { id: 1, nameAr: 'يوسف أحمد علي', code: 'ST00007', phone: '+201012345678', guardianPhone: '+201099999999' };
    expect(watermarkLines({ fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18 }, { student }, 'ABC234')).toEqual(['يوسف · ST00007', 'ABC234 · {time}']);
    expect(watermarkLines({ fields: ['full_name', 'mobile_last4', 'session'], opacity: 0.2 }, { student }, 'ABC234')).toEqual(['يوسف أحمد علي · 5678', 'ABC234']);
    expect(watermarkLines({ fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18 }, { staffName: 'منى' }, 'ZZZ999')).toEqual(['منى', 'ZZZ999 · {time}']);
    expect(newWmCode((n) => Buffer.alloc(n, 255))).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  it('the egress estimate is min(reported, groups × 60 s × the highest bitrate / 8); within() trims a window', () => {
    expect(egressOf({ bytes: 10e9, groups: new Set([0, 1]), maxBandwidth: 2_000_000 })).toBe(30_000_000);
    expect(egressOf({ bytes: 5_000_000, groups: new Set([0, 1]), maxBandwidth: 2_000_000 })).toBe(5_000_000);
    const t = [1000, 50_000, 70_000, 119_000];
    expect(within(t, 120_000, 60_000)).toBe(2);
    expect(t).toEqual([70_000, 119_000]);
    expect(parsePsiSome10('some avg10=12.34 avg60=1.00 avg300=0.10 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n')).toBe(12.34);
    expect(parsePsiSome10('')).toBe(0);
  });

  it('a sealed key opens only with its own AAD (center db, media, attempt, group)', () => {
    setSecretBoxForTests(createSecretBox(Buffer.alloc(32, 3).toString('base64')));
    try {
      const k = Buffer.alloc(16, 9);
      const s = sealContentKey('ecms_t_a', 5, 2, 7, k);
      expect(s).not.toContain(k.toString('base64'));
      expect(openContentKey('ecms_t_a', 5, 2, 7, s).equals(k)).toBe(true);
      for (const [db, m, a, g] of [['ecms_t_b', 5, 2, 7], ['ecms_t_a', 6, 2, 7], ['ecms_t_a', 5, 1, 7], ['ecms_t_a', 5, 2, 8]] as const) {
        expect(() => openContentKey(db, m, a, g, s)).toThrow();
      }
      expect(lrnKeyAad('ecms_t_a', 5, 2, 7)).toBe('ecms:lrn-key:ecms_t_a:5:2:7');
      expect(() => sealContentKey('ecms_t_a', 5, 2, 7, Buffer.alloc(15))).toThrow();
    } finally {
      setSecretBoxForTests(null);
    }
  });
});

describe('the request log: playback paths and the rolling p95', () => {
  it('the session id of every playback path is scrubbed; `t` too', () => {
    const sid = SID;
    expect(redactPath(`/api/portal/learn/play/${sid}/k/4?t=abc`)).toBe('/api/portal/learn/play/:token/k/4?t=:token');
    expect(redactPath(`/api/portal/learn/play/${sid}/master.m3u8`)).toBe('/api/portal/learn/play/:token/master.m3u8');
    expect(redactPath(`/api/learning/play/${sid}/480p.m3u8?t=z`)).toBe('/api/learning/play/:token/480p.m3u8?t=:token');
    expect(redactPath(`/api/learning/play-sessions/${sid}/revoke`)).toBe('/api/learning/play-sessions/:token/revoke');
    expect(redactPath('/api/learning/play-sessions?wmCode=ABC234')).toBe('/api/learning/play-sessions?wmCode=ABC234');
    expect(redactPath('/api/portal/student/3/learn/lessons/9/play')).toBe('/api/portal/student/3/learn/lessons/9/play');
  });

  it('the p95 of the last 60 s (nearest rank); older samples drop out; under 20 samples it is 0 (unknown)', () => {
    resetRollingP95();
    expect(rollingP95(1_000_000)).toBe(0);
    for (let i = 1; i <= 100; i++) recordRequestDuration(i, 1_000_000);
    expect(rollingP95(1_000_000)).toBe(95);
    recordRequestDuration(5000, 1_030_000);
    expect(rollingP95(1_030_000)).toBe(96);
    expect(rollingP95(1_070_001)).toBe(0); // one slow request alone in the window: not a p95
    for (let i = 0; i < P95_MIN_SAMPLES - 2; i++) recordRequestDuration(10, 1_070_000);
    recordRequestDuration(4000, 1_070_000);
    expect(rollingP95(1_070_001)).toBe(4000); // 20 samples, 2 slow ones: the 19th is the p95
    expect(rollingP95(1_200_001)).toBe(0);
    resetRollingP95();
  });

  it('the worker\'s own calls and the playback\'s playlists / keys never count in the p95', () => {
    resetRollingP95();
    const hit = (url: string) => {
      const res = new EventEmitter() as EventEmitter & { statusCode: number; locals: Record<string, unknown> };
      res.statusCode = 200;
      res.locals = {};
      attachRequestLog({ method: 'GET', originalUrl: url } as never, res as never, { kind: 'tenant', requestId: 'r' } as never);
      res.emit('finish');
    };
    for (let i = 0; i < 30; i++) {
      hit('/api/worker/v1/jobs/7/rendition');
      hit(`/api/portal/learn/play/${'a'.repeat(8)}-0000-4000-8000-000000000000/k/3?t=x`);
      hit('/api/learning/play/abc/master.m3u8?t=x');
    }
    expect(rollingP95()).toBe(0);
    for (let i = 0; i < 25; i++) hit('/api/students');
    expect(rollingP95()).toBeGreaterThanOrEqual(0);
    expect(['/api/worker/v1/config', '/api//worker/v1/claim', '/api/portal/learn/play/x/beat', '/api/learning/play/x/k/1'].every((u) => P95_EXCLUDED.test(u))).toBe(true);
    expect(['/api/students', '/api/learning/play-sessions', '/api/portal/student/3/learn/lessons/9/play', '/api/learning/media/3/play'].some((u) => P95_EXCLUDED.test(u))).toBe(false);
    resetRollingP95();
  });
});
