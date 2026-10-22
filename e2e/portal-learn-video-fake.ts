/**
 * OWNER: player-embeds (Phase 9b, W4). The protected player's e2e world WITHOUT video-core's API: a local fake of the
 * playback API (in the browser context's routes) and a local fake learning CDN (an http server in the runner), on real
 * encrypted media made the way the worker will make it (CONTRACTS «Phase 9b — step 0 / S», S3: spike/s3 on p9b-spike):
 *  - media: a 140-s clip (a burnt-in clock, a tone) through the plan's §5.3 command into three CMAF fMP4 renditions
 *    (720p, 480p, 360p; 6-s segments, 2-s GOP, sequence from 1), each segment encrypted whole with AES-128-CBC + PKCS#7,
 *    the key of its 60-s group floor((n − 1) / 10), IV = n as 16 big-endian bytes; init.mp4 clear. Cached under
 *    .tmp/e2e-lrn-video/<hash> (ffmpeg needed once);
 *  - the fake API (§4.5): PlayStart with a ticketed master playlist, the media playlists per session (EXT-X-VERSION 7,
 *    MEDIA-SEQUENCE 1, the MAP before the first KEY, a KEY every 10 segments without IV, absolute CDN segment URLs),
 *    the keys under §6.3 rule 4 (g ∈ [group(pos) − 1, group(pos) + 2] of the last beat's position, else 429), beats
 *    that answer what the test queues (a takeover, a tamper stop), the end; every request recorded;
 *  - the fake CDN: the encrypted files, CORS *, ranges, every request recorded (a bearer there would be a leak).
 * The learner's lesson view of the video lesson is faked too (the real API serves video lessons with video-core).
 */
import { spawnSync } from 'node:child_process';
import { createCipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Route } from '@playwright/test';
import type { LearnLessonView, PlayBeat, PlayStart } from '@ecms/shared';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SECONDS = 140;
const RENDITIONS = [
  { name: '720p', h: 720, level: '3.1', crf: 23, maxrate: '1800k', bufsize: '3600k', audio: '96k', bandwidth: 2_100_000, avg: 1_500_000, codecs: 'avc1.64001f,mp4a.40.2', res: '1280x720' },
  { name: '480p', h: 480, level: '3.0', crf: 24, maxrate: '900k', bufsize: '1800k', audio: '64k', bandwidth: 1_100_000, avg: 800_000, codecs: 'avc1.64001e,mp4a.40.2', res: '854x480' },
  { name: '360p', h: 360, level: '3.0', crf: 26, maxrate: '500k', bufsize: '1000k', audio: '64k', bandwidth: 700_000, avg: 500_000, codecs: 'avc1.64001e,mp4a.40.2', res: '640x360' },
] as const;

export interface FakeMedia {
  dir: string;
  /** the clear ladder (<rendition>/{init.mp4, NNNNN.m4s, clear.m3u8}): video-core's fake worker uploads it through the real API */
  clearDir: string;
  /** the source (an MP4 the staff upload sends) */
  source: string;
  prefix: string;
  keys: Buffer[];
  renditions: { name: string; bandwidth: number; avg: number; codecs: string; res: string; durations: number[] }[];
}

/** The encrypted media (made once, then cached by its recipe's hash). */
export function fakeMedia(): FakeMedia {
  const recipe = createHash('sha256').update(JSON.stringify({ SECONDS, RENDITIONS, v: 2 })).digest('hex').slice(0, 12);
  const dir = join(ROOT, '.tmp/e2e-lrn-video', recipe);
  const manifest = join(dir, 'manifest.json');
  const paths = { clearDir: join(dir, 'clear'), source: join(dir, 'src.mp4') };
  if (existsSync(manifest)) return { ...JSON.parse(readFileSync(manifest, 'utf8')), dir, ...paths, keys: (JSON.parse(readFileSync(join(dir, 'keys.json'), 'utf8')) as string[]).map((h) => Buffer.from(h, 'hex')) };
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'clear'), { recursive: true });
  const ff = (args: string[]) => {
    const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { encoding: 'utf8', timeout: 600_000 });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
  };
  const font = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  const clock = existsSync(font) ? `,drawtext=fontfile=${font}:text='%{pts\\:hms}':x=40:y=40:fontsize=64:fontcolor=white:box=1:boxcolor=black` : '';
  ff(['-f', 'lavfi', '-i', `testsrc2=s=1280x720:r=30:d=${SECONDS}`, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:d=${SECONDS}`,
    '-vf', `format=yuv420p${clock}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-g', '60', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', join(dir, 'src.mp4')]);
  for (const r of RENDITIONS) {
    const out = join(dir, 'clear', r.name);
    mkdirSync(out, { recursive: true });
    ff(['-protocol_whitelist', 'file', '-i', join(dir, 'src.mp4'), '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
      '-vf', `scale=-2:${r.h}:flags=bicubic,fps=30`, '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-level:v', r.level, '-crf', String(r.crf),
      '-maxrate', r.maxrate, '-bufsize', r.bufsize, '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-force_key_frames', 'expr:gte(t,n_forced*2)', '-threads', '2',
      '-c:a', 'aac', '-b:a', r.audio, '-ac', '2', '-ar', '48000',
      '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4', '-start_number', '1',
      '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', join(out, '%05d.m4s'), join(out, 'clear.m3u8')]);
  }
  // encrypt exactly as the worker will (spike/s3/encrypt.mjs)
  const prefix = `lrn/v/${randomBytes(16).toString('hex')}/a1`;
  const durations: Record<string, number[]> = {};
  let maxSeg = 0;
  for (const r of RENDITIONS) {
    durations[r.name] = readFileSync(join(dir, 'clear', r.name, 'clear.m3u8'), 'utf8').split('\n').filter((l) => l.startsWith('#EXTINF:')).map((l) => Number(l.slice(8).split(',')[0]));
    maxSeg = Math.max(maxSeg, durations[r.name]!.length);
  }
  const keys = Array.from({ length: Math.ceil(maxSeg / 10) }, () => randomBytes(16));
  for (const r of RENDITIONS) {
    const out = join(dir, 'cdn', prefix, r.name);
    mkdirSync(out, { recursive: true });
    copyFileSync(join(dir, 'clear', r.name, 'init.mp4'), join(out, 'init.mp4'));
    for (const f of readdirSync(join(dir, 'clear', r.name)).filter((x) => x.endsWith('.m4s'))) {
      const n = Number(f.slice(0, 5));
      const iv = Buffer.alloc(16);
      iv.writeBigUInt64BE(BigInt(n), 8);
      const c = createCipheriv('aes-128-cbc', keys[Math.floor((n - 1) / 10)]!, iv);
      writeFileSync(join(out, f), Buffer.concat([c.update(readFileSync(join(dir, 'clear', r.name, f))), c.final()]));
    }
  }
  const renditions = RENDITIONS.map((r) => ({ name: r.name, bandwidth: r.bandwidth, avg: r.avg, codecs: r.codecs, res: r.res, durations: durations[r.name]! }));
  writeFileSync(join(dir, 'keys.json'), JSON.stringify(keys.map((k) => k.toString('hex'))));
  writeFileSync(manifest, JSON.stringify({ prefix, renditions }));
  return { dir, ...paths, prefix, keys, renditions };
}

/* ------------------------------------------------------------------ the fake learning CDN */

export interface CdnLog {
  path: string;
  auth: boolean;
  origin: string | null;
}

export async function fakeCdn(media: FakeMedia): Promise<{ origin: string; log: CdnLog[]; close: () => Promise<void> }> {
  const log: CdnLog[] = [];
  const base = join(media.dir, 'cdn');
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://cdn.local');
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Max-Age': '3000' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      return res.end();
    }
    const file = normalize(join(base, decodeURIComponent(u.pathname)));
    log.push({ path: u.pathname.split('/').slice(-2).join('/'), auth: !!req.headers.authorization, origin: req.headers.origin ?? null });
    if (!file.startsWith(base) || !existsSync(file)) {
      res.writeHead(404, cors);
      return res.end();
    }
    const size = statSync(file).size;
    const head = { ...cors, 'Content-Type': file.endsWith('.m4s') ? 'video/iso.segment' : 'video/mp4', 'Cache-Control': 'public, max-age=31536000, immutable', 'Accept-Ranges': 'bytes' };
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (range) {
      const a = Number(range[1]);
      const b = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 });
      return createReadStream(file, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, { ...head, 'Content-Length': size });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as AddressInfo).port;
  return { origin: `http://127.0.0.1:${port}`, log, close: () => new Promise((ok) => server.close(() => ok())) };
}

/**
 * A CORS front for a CDN that sends no CORS headers (the fake S3's CDN port, apps/api/test/fakes/fake-s3.ts): the real
 * learning CDN answers `Access-Control-Allow-Origin` for the centers' origins (the bucket's CORS rule — hls.js fetches
 * segments with XHR); every request recorded (a bearer there would be a leak).
 */
export async function corsFront(port: number, upstream: string): Promise<{ origin: string; log: CdnLog[]; close: () => Promise<void> }> {
  const log: CdnLog[] = [];
  const up = new URL(upstream);
  const { request } = await import('node:http');
  const server: Server = createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Max-Age': '3000' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      return res.end();
    }
    log.push({ path: (req.url ?? '').split('?')[0]!.split('/').slice(-2).join('/'), auth: !!req.headers.authorization, origin: req.headers.origin ?? null });
    const fwd = request({ host: up.hostname, port: up.port, method: req.method, path: req.url, headers: { ...(req.headers.range ? { range: req.headers.range } : {}) } }, (r) => {
      res.writeHead(r.statusCode ?? 502, { ...r.headers, ...cors });
      r.pipe(res);
    });
    fwd.on('error', () => {
      res.writeHead(502, cors);
      res.end();
    });
    fwd.end();
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', ok);
  });
  return { origin: `http://127.0.0.1:${port}`, log, close: () => new Promise((ok) => server.close(() => ok())) };
}

/* ------------------------------------------------------------------ the fake playback API */

export interface FakePlayOptions {
  /** the session's beat rhythm (seconds; the API's is 30) */
  heartbeatSec?: number;
  /** the session's end from its start (seconds; the API's is 6 h) */
  expiresInSec?: number;
  levelsCap?: '480p';
  resumeAt?: number;
}

export interface FakeSession {
  sid: string;
  code: string;
  pos: number;
  ended: boolean;
}

export interface FakePlayLog {
  starts: { client: string; auth: boolean }[];
  beats: { sid: string; body: PlayBeat; at: number }[];
  keys: { sid: string; g: number; status: number; auth: boolean; ticketOk: boolean; pos: number }[];
  playlists: { sid: string; what: string; auth: boolean }[];
  ends: { sid: string; pos: number }[];
}

const K_PLAY = Buffer.from('e2e-fake-ticket-key-0123456789ab');
const ticket = (sid: string, kind: string, g: string | number = ''): string => createHmac('sha256', K_PLAY).update(`${sid}|${kind}|${g}`).digest().subarray(0, 16).toString('base64url');

export class FakePlay {
  readonly log: FakePlayLog = { starts: [], beats: [], keys: [], playlists: [], ends: [] };
  readonly sessions: FakeSession[] = [];
  /** the next beat's answer (one each): e.g. {stop: 'taken_over'} */
  readonly answers: unknown[] = [];
  options: FakePlayOptions = {};

  constructor(private readonly media: FakeMedia, private readonly cdnOrigin: string, readonly lessonId: number, private readonly lesson: () => LearnLessonView) {}

  current(): FakeSession | undefined {
    return this.sessions.at(-1);
  }

  private master(sid: string): string {
    const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];
    for (const r of this.media.renditions) {
      lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},AVERAGE-BANDWIDTH=${r.avg},CODECS="${r.codecs}",RESOLUTION=${r.res},FRAME-RATE=30.000`);
      lines.push(`/api/portal/learn/play/${sid}/${r.name}.m3u8?t=${ticket(sid, 'p', r.name)}`);
    }
    return `${lines.join('\n')}\n`;
  }

  private playlist(sid: string, name: string): string | null {
    const r = this.media.renditions.find((x) => x.name === name);
    if (!r) return null;
    const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:6', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS', '#EXT-X-MEDIA-SEQUENCE:1',
      `#EXT-X-MAP:URI="${this.cdnOrigin}/${this.media.prefix}/${r.name}/init.mp4"`];
    r.durations.forEach((d, i) => {
      const n = i + 1;
      if ((n - 1) % 10 === 0) {
        const g = (n - 1) / 10;
        lines.push(`#EXT-X-KEY:METHOD=AES-128,URI="/api/portal/learn/play/${sid}/k/${g}?t=${ticket(sid, 'k', g)}"`);
      }
      lines.push(`#EXTINF:${d.toFixed(6)},`, `${this.cdnOrigin}/${this.media.prefix}/${r.name}/${String(n).padStart(5, '0')}.m4s`);
    });
    lines.push('#EXT-X-ENDLIST');
    return `${lines.join('\n')}\n`;
  }

  /** The routes on a browser context (the real API serves everything else). */
  async install(ctx: BrowserContext): Promise<void> {
    const api = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' };
    const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', headers: api, body: JSON.stringify(body) });
    // the learner's view of the (fake) video lesson
    await ctx.route(new RegExp(`/api/portal/student/\\d+/learn/lessons/${this.lessonId}(\\?.*)?$`), (route) =>
      route.request().method() === 'GET' ? json(route, 200, this.lesson()) : route.fallback());
    await ctx.route(new RegExp(`/api/portal/student/\\d+/learn/lessons/${this.lessonId}/play$`), async (route) => {
      const req = route.request();
      const body = req.postDataJSON() as { client: string };
      this.log.starts.push({ client: body.client, auth: !!req.headers()['authorization'] });
      const sid = randomUUID();
      // video-core's codes: 6 of A-Z2-9 without 0 / O / 1 / I
      const code = [...randomBytes(6)].map((x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');
      const o = this.options;
      for (const s of this.sessions) s.ended = true; // the newest wins (one playback per student)
      this.sessions.push({ sid, code, pos: o.resumeAt ?? 0, ended: false });
      const start: PlayStart = {
        sessionId: sid, masterUrl: `/api/portal/learn/play/${sid}/master.m3u8?t=${ticket(sid, 'm')}`, heartbeatSec: o.heartbeatSec ?? 30, resumeAt: o.resumeAt ?? 0,
        expiresAt: new Date(Date.now() + (o.expiresInSec ?? 6 * 3600) * 1000).toISOString(),
        watermark: { lines: ['مريم · ST00042', `${code} · {time}`], code, seed: 4242, opacity: 0.2 }, ...(o.levelsCap ? { levelsCap: o.levelsCap } : {}),
      };
      return json(route, 200, start);
    });
    await ctx.route(/\/api\/portal\/learn\/play\/[0-9a-f-]{36}\/.*/, async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const m = /^\/api\/portal\/learn\/play\/([0-9a-f-]{36})\/(master\.m3u8|([0-9]{3,4}p)\.m3u8|k\/(\d+)|beat|end)$/.exec(u.pathname);
      if (!m) return route.fulfill({ status: 404, headers: api, body: '' });
      const [, sid, what, rend, g] = m;
      const s = this.sessions.find((x) => x.sid === sid);
      const auth = !!req.headers()['authorization'];
      if (what === 'beat') {
        const body = req.postDataJSON() as PlayBeat;
        this.log.beats.push({ sid: sid!, body, at: Date.now() });
        if (!s) return json(route, 404, { code: 'learn_not_found' });
        if (s.ended) return json(route, 200, { stop: 'taken_over' });
        s.pos = body.pos;
        const next = this.answers.shift();
        if (next && typeof next === 'object' && 'stop' in (next as object)) s.ended = true;
        return json(route, 200, next ?? { ok: true });
      }
      if (what === 'end') {
        this.log.ends.push({ sid: sid!, pos: (req.postDataJSON() as { pos: number }).pos });
        if (s) s.ended = true;
        return route.fulfill({ status: 204, headers: api, body: '' });
      }
      const kind = what === 'master.m3u8' ? 'm' : rend ? 'p' : 'k';
      const okTicket = !!s && u.searchParams.get('t') === ticket(sid!, kind, kind === 'p' ? rend! : kind === 'k' ? Number(g) : '');
      if (kind === 'k') {
        const gi = Number(g);
        const at = Math.floor((s?.pos ?? 0) / 60);
        let status = 200;
        if (!okTicket) status = 403;
        else if (s!.ended) status = 409;
        else if (gi < at - 1 || gi > at + 2) status = 429;
        else if (!this.media.keys[gi]) status = 404;
        this.log.keys.push({ sid: sid!, g: gi, status, auth, ticketOk: okTicket, pos: s?.pos ?? -1 });
        if (status === 409) return json(route, 409, { code: 'learn_play_taken_over' });
        if (status !== 200) return route.fulfill({ status, headers: api, body: '' });
        return route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: api, body: this.media.keys[gi]! });
      }
      this.log.playlists.push({ sid: sid!, what: what!, auth });
      if (!okTicket) return route.fulfill({ status: 403, headers: api, body: '' });
      const text = kind === 'm' ? this.master(sid!) : this.playlist(sid!, rend!);
      if (!text) return route.fulfill({ status: 404, headers: api, body: '' });
      return route.fulfill({ status: 200, contentType: 'application/vnd.apple.mpegurl', headers: api, body: text });
    });
  }
}
