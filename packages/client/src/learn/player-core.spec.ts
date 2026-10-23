/**
 * The protected player's pure rules (Phase 9b, W4): S3's binding hls.js settings, the engine choice, the quality menu,
 * the watermark's motion and lines, the tamper rules, the beats and the stops. The DOM / hls.js wiring is e2e's
 * (e2e/portal-learn-video.spec.ts: a local fake CDN, Chromium + WebKit).
 */
import { describe, expect, it } from 'vitest';
import { LEARNING_PLAYBACK } from '@ecms/shared';
import { BeatLedger, beatBody, codeOfBody, renewDue, restartAllowed, stopOfAnswer, stopOfCode } from './beats';
import {
  LRN_HLS_BUFFER, LRN_HLS_WORKER_PATH, LRN_KEY_LOAD_POLICY, chooseEngine, clockOf, corsVideo, isSameOriginApi, keyRetry, levelCapIndex, lrnHlsConfig, qualityLevels, renditionOf,
} from './player-config';
import { MIN_OPACITY, colorAlpha, overlayProblems, pictureBox, type OverlayReading } from './tamper';
import { WatermarkMotion, clampOpacity, watermarkClock, watermarkLines } from './watermark';

const ORIGIN = 'https://demo.ecms.tadreb.live';

describe('hls.js configuration (S3, binding)', () => {
  it('the buffer: maxBufferLength 30, maxBufferSize 0, maxMaxBufferLength 60, backBufferLength 30; the worker a file', () => {
    expect(LRN_HLS_BUFFER).toEqual({ maxBufferLength: 30, maxBufferSize: 0, maxMaxBufferLength: 60, backBufferLength: 30 });
    const c = lrnHlsConfig({ origin: ORIGIN, bearer: () => 'tok', startPosition: 42 });
    expect(c).toMatchObject({ ...LRN_HLS_BUFFER, workerPath: '/media/hls/hls.worker.js', enableWorker: true, startPosition: 42, capLevelToPlayerSize: true });
    expect(LRN_HLS_WORKER_PATH).toBe('/media/hls/hls.worker.js');
    expect(LRN_KEY_LOAD_POLICY.default.errorRetry).toMatchObject({ maxNumRetry: 3, retryDelayMs: 500, maxRetryDelayMs: 500 });
  });

  it('the bearer goes to same-origin /api/ URLs only — never to the CDN', () => {
    const c = lrnHlsConfig({ origin: ORIGIN, bearer: () => 'tok', startPosition: 0 });
    const setup = c['xhrSetup'] as (x: { setRequestHeader(n: string, v: string): void }, url: string) => void;
    const sent: string[] = [];
    const xhr = { setRequestHeader: (n: string, v: string) => sent.push(`${n}: ${v}`) };
    setup(xhr, `${ORIGIN}/api/portal/learn/play/abc/k/3?t=x`);
    setup(xhr, '/api/portal/learn/play/abc/720p.m3u8?t=x');
    setup(xhr, 'https://cdn.example/lrn/v/abc/720p/00001.m4s');
    setup(xhr, `${ORIGIN}/media/hls/x`);
    setup(xhr, 'https://demo.ecms.tadreb.live.evil.example/api/x');
    expect(sent).toEqual(['Authorization: Bearer tok', 'Authorization: Bearer tok']);
    const none: string[] = [];
    (lrnHlsConfig({ origin: ORIGIN, bearer: () => null, startPosition: 0 })['xhrSetup'] as typeof setup)({ setRequestHeader: (n) => none.push(n) }, '/api/x');
    expect(none).toEqual([]);
    expect(isSameOriginApi('/apix/y', ORIGIN)).toBe(false);
  });

  it('a key refused on a seek (429) is retried 3 times; a session\'s end (403 / 409 / 410) never', () => {
    expect(keyRetry(3, 0, 429, false)).toBe(true);
    expect(keyRetry(3, 3, 429, false)).toBe(false);
    for (const s of [403, 409, 410]) expect(keyRetry(3, 0, s, true)).toBe(false);
    expect(keyRetry(3, 0, 503, true)).toBe(true);
    const should = LRN_KEY_LOAD_POLICY.default.errorRetry.shouldRetry;
    expect(should({ maxNumRetry: 3 }, 1, false, { code: 429 }, false)).toBe(true);
  });

  it('the media element fetches in CORS mode for both engines (the browser\'s HLS fetches the CDN itself: an Origin on every segment)', () => {
    const v = { crossOrigin: null as string | null };
    corsVideo(v);
    expect(v.crossOrigin).toBe('anonymous');
    corsVideo(v);
    expect(v.crossOrigin).toBe('anonymous');
    const used = { crossOrigin: 'use-credentials' as string | null };
    corsVideo(used);
    expect(used.crossOrigin).toBe('anonymous'); // never credentials: tickets, not cookies, open the playlists and keys
  });

  it('hls.js where MSE or MMS exist; the browser\'s HLS only without both; else none', () => {
    expect(chooseEngine({ mse: true, mms: false, nativeHls: true })).toBe('hls');
    expect(chooseEngine({ mse: false, mms: true, nativeHls: true })).toBe('hls');
    expect(chooseEngine({ mse: false, mms: false, nativeHls: true })).toBe('native');
    expect(chooseEngine({ mse: false, mms: false, nativeHls: false })).toBe('none');
  });

  it('the quality menu: highest first, capped at 480p by the bandwidth policy; renditions named for the beats', () => {
    const levels = [{ height: 360 }, { height: 720 }, { height: 480 }];
    expect(qualityLevels(levels)).toEqual([{ index: 1, height: 720 }, { index: 2, height: 480 }, { index: 0, height: 360 }]);
    expect(qualityLevels(levels, '480p')).toEqual([{ index: 2, height: 480 }, { index: 0, height: 360 }]);
    expect(levelCapIndex(levels, '480p')).toBe(2);
    expect(levelCapIndex(levels, null)).toBe(-1);
    expect(renditionOf(720)).toBe('720p');
    expect(renditionOf(719.6)).toBe('720p');
    expect(renditionOf(240)).toBeNull();
    expect(clockOf(0)).toBe('0:00');
    expect(clockOf(65.9)).toBe('1:05');
    expect(clockOf(3723)).toBe('1:02:03');
  });
});

describe('the watermark (§6.5)', () => {
  const W = LEARNING_PLAYBACK.watermark;

  it('moves every 8–15 s, never to the same corner twice, deterministic for a seed', () => {
    const a = new WatermarkMotion(1234, 0.18);
    const b = new WatermarkMotion(1234, 0.18);
    let t = 0;
    let prevRegion = -1;
    let prevUntil = 0;
    for (let i = 0; i < 200; i++) {
      const s = a.at(t);
      expect(b.at(t)).toEqual(s);
      if (!s.flash) {
        expect(s.region).not.toBe(prevRegion);
        prevRegion = s.region;
        expect(s.until - prevUntil).toBeGreaterThanOrEqual(W.moveMinSec * 1000 - 1);
        expect(s.until - prevUntil).toBeLessThanOrEqual(W.moveMaxSec * 1000 + 1);
        expect(s.opacity).toBe(0.18);
        // inside its corner's half, off the picture's edges
        expect(s.x).toBeGreaterThanOrEqual(0.04);
        expect(s.x).toBeLessThanOrEqual(0.96);
        expect(s.y).toBeGreaterThanOrEqual(0.04);
        expect(s.y).toBeLessThanOrEqual(0.96);
      }
      prevUntil = s.until;
      t = s.until;
    }
    expect(new WatermarkMotion(99).at(0)).not.toEqual(a.at(0));
  });

  it('flashes in the centre at 0.5 for 1.5 s every 2–4 minutes', () => {
    const m = new WatermarkMotion(7, 0.2);
    const flashes: { from: number; until: number }[] = [];
    let t = 0;
    let prev = 0;
    while (t < 30 * 60_000) {
      const s = m.at(t);
      if (s.flash) {
        flashes.push({ from: prev, until: s.until });
        expect(s).toMatchObject({ x: 0.5, y: 0.5, region: 4, opacity: W.flashOpacity });
        expect(s.until - prev).toBe(W.flashSec * 1000);
      }
      prev = s.until;
      t = s.until;
    }
    expect(flashes.length).toBeGreaterThanOrEqual(7);
    expect(flashes[0]!.from).toBeGreaterThanOrEqual(W.flashEveryMinSec * 1000);
    for (let i = 1; i < flashes.length; i++) {
      const gap = flashes[i]!.from - flashes[i - 1]!.until;
      expect(gap).toBeGreaterThanOrEqual(W.flashEveryMinSec * 1000);
      // the next placement may run past the due time by at most one stay
      expect(gap).toBeLessThanOrEqual(W.flashEveryMaxSec * 1000 + W.moveMaxSec * 1000);
    }
  });

  it('the opacity stays in the center\'s band; the lines: the account\'s, then the session code and the Cairo time', () => {
    expect(clampOpacity(0.01)).toBe(W.opacityMin);
    expect(clampOpacity(0.9)).toBe(W.opacityMax);
    expect(clampOpacity(null)).toBe(W.opacityDefault);
    const at = new Date('2026-10-22T18:05:00Z'); // 21:05 in Cairo (EEST, UTC+3)
    expect(watermarkClock(at)).toBe('21:05');
    // the API's lines (video-core): `{time}` replaced, live
    expect(watermarkLines({ lines: ['يوسف · ST00007', 'A7K2QX · {time}'], code: 'A7K2QX' }, at)).toEqual(['يوسف · ST00007', 'A7K2QX · 21:05']);
    expect(watermarkLines({ lines: ['أ. سارة', 'A7K2QX · {time}'], code: 'A7K2QX' }, at)).toEqual(['أ. سارة', 'A7K2QX · 21:05']);
    // lines without the time: the session code and the time are added
    expect(watermarkLines({ lines: ['مريم', 'ST00012'], code: 'A1B2C3' }, at)).toEqual(['مريم', 'ST00012', 'A1B2C3 · 21:05']);
    expect(watermarkLines({ lines: ['a', 'b', 'c', ' '], code: 'X<y>' }, at)).toEqual(['a', 'b', 'Xy · 21:05']);
  });
});

describe('the tamper checks (§6.5)', () => {
  const ok: OverlayReading = {
    attached: true, display: 'block', visibility: 'visible', opacity: 0.18, transform: 'none', clipPath: 'none', filter: 'none', maskImage: 'none',
    colorAlpha: 1, fontSizePx: 14, rect: { left: 100, top: 80, width: 120, height: 50 }, picture: { left: 0, top: 30, width: 390, height: 219 },
    text: 'مريمST00012A1B2C3 · 21:05', expectedText: 'مريمST00012A1B2C3 · 21:05', otherFullscreen: false, pip: false,
  };

  it('an untouched overlay passes', () => {
    expect(overlayProblems(ok)).toEqual([]);
    expect(overlayProblems({ ...ok, opacity: 0.5 })).toEqual([]);
  });

  it('removed, hidden, faded, transformed, clipped, filtered, moved off the picture, shrunk, re-written, a bare fullscreen, PiP', () => {
    expect(overlayProblems({ ...ok, attached: false })).toEqual(['removed']);
    expect(overlayProblems({ ...ok, display: 'none' })).toEqual(['hidden']);
    expect(overlayProblems({ ...ok, visibility: 'hidden' })).toEqual(['hidden']);
    expect(overlayProblems({ ...ok, contentVisibility: 'hidden' })).toEqual(['hidden']);
    expect(overlayProblems({ ...ok, opacity: MIN_OPACITY / 2 })).toEqual(['faded']);
    expect(overlayProblems({ ...ok, colorAlpha: 0 })).toEqual(['faded']);
    expect(overlayProblems({ ...ok, transform: 'matrix(1, 0, 0, 1, 900, 0)' })).toEqual(['transformed']);
    expect(overlayProblems({ ...ok, clipPath: 'inset(50%)' })).toEqual(['clipped']);
    expect(overlayProblems({ ...ok, maskImage: 'linear-gradient(transparent, transparent)' })).toEqual(['clipped']);
    expect(overlayProblems({ ...ok, filter: 'opacity(0)' })).toEqual(['filtered']);
    expect(overlayProblems({ ...ok, rect: { ...ok.rect, left: 500 } })).toEqual(['moved']);
    expect(overlayProblems({ ...ok, rect: { ...ok.rect, top: 0 } })).toEqual(['moved']);
    expect(overlayProblems({ ...ok, rect: { ...ok.rect, width: 4 } })).toEqual(['shrunk']);
    expect(overlayProblems({ ...ok, fontSizePx: 2 })).toEqual(['shrunk']);
    expect(overlayProblems({ ...ok, text: '' })).toEqual(['text']);
    expect(overlayProblems({ ...ok, otherFullscreen: true })).toEqual(['fullscreen']);
    expect(overlayProblems({ ...ok, pip: true })).toEqual(['pip']);
  });

  it('reads colours and the picture\'s box (object-fit: contain)', () => {
    expect(colorAlpha('rgb(255, 255, 255)')).toBe(1);
    expect(colorAlpha('rgba(255, 255, 255, 0.2)')).toBe(0.2);
    expect(colorAlpha('color(srgb 1 1 1 / 0.5)')).toBe(0.5);
    expect(colorAlpha('transparent')).toBe(0);
    // a 16:9 picture in a 390 × 300 element: letterboxed top and bottom
    expect(pictureBox({ left: 0, top: 0, width: 390, height: 300 }, 1280, 720)).toEqual({ left: 0, top: (300 - 219.375) / 2, width: 390, height: 219.375 });
    // a portrait picture pillarboxed
    expect(pictureBox({ left: 10, top: 0, width: 400, height: 400 }, 720, 1280).width).toBeCloseTo(225);
    expect(pictureBox({ left: 0, top: 0, width: 390, height: 219 }, 0, 0)).toEqual({ left: 0, top: 0, width: 390, height: 219 });
  });
});

describe('the beats and the stops (§4.5, §6.2–§6.4)', () => {
  it('a beat carries the bytes and events since the last, and gives them back when it failed', () => {
    const l = new BeatLedger();
    l.addBytes(1000);
    l.addBytes(-5);
    l.event('tamper');
    l.event('tamper');
    const t = l.take();
    expect(beatBody({ pos: 65.04, playing: true, level: '720p', buffered: 12.33, visible: true, fullscreen: false }, t)).toEqual({
      pos: 65, playing: true, level: '720p', bytes: 1000, buffered: 12.3, visible: true, fullscreen: false, events: { tamper: 2 },
    });
    expect(l.pending).toBe(false);
    t.restore();
    expect(l.take()).toMatchObject({ bytes: 1000, events: { tamper: 2 } });
  });

  it('the API\'s answers and refusals map to the stops', () => {
    expect(stopOfAnswer({ ok: true })).toBeNull();
    for (const s of ['taken_over', 'revoked', 'expired', 'limit', 'tamper'] as const) expect(stopOfAnswer({ stop: s })).toBe(s);
    expect(stopOfAnswer({ stop: 'nonsense' } as never)).toBeNull();
    expect(stopOfCode('learn_play_taken_over')).toBe('taken_over');
    expect(stopOfCode('learn_play_revoked')).toBe('revoked');
    expect(stopOfCode('learn_session_ended')).toBe('revoked');
    expect(stopOfCode('learn_play_expired')).toBe('expired');
    expect(stopOfCode('learn_views_used')).toBe('limit');
    expect(stopOfCode('learn_key_budget')).toBeNull();
    expect(codeOfBody('{"code":"learn_play_taken_over","message":"…"}')).toBe('learn_play_taken_over');
    expect(codeOfBody('{"code":"made_up"}')).toBeNull();
    expect(codeOfBody('not json')).toBeNull();
  });

  it('the session renews a minute before its 6-hour end; an `expired` restarts at most 3 times in 10 minutes', () => {
    const end = '2026-10-22T18:00:00.000Z';
    expect(renewDue(end, Date.parse(end) - 61_000)).toBe(false);
    expect(renewDue(end, Date.parse(end) - 59_000)).toBe(true);
    expect(renewDue('garbage', Date.now())).toBe(false);
    const now = 1_000_000_000;
    expect(restartAllowed([now - 1000, now - 2000], now)).toBe(true);
    expect(restartAllowed([now - 1000, now - 2000, now - 3000], now)).toBe(false);
    expect(restartAllowed([now - 11 * 60_000, now - 12 * 60_000, now - 13 * 60_000], now)).toBe(true);
  });
});
