/**
 * SEO-A: IndexNow (src/cms/indexnow.ts; docs/SITE.md §12, docs/OPS.md §4.9) against a FAKE endpoint (a local server):
 *  - off without a key, outside production without INDEXNOW_ENDPOINT, under the test runner without one — the real
 *    endpoint is never called from a spec or a development machine;
 *  - batching: URLs deduplicated per host, one POST per host after the debounce (host, key, keyLocation, urlList);
 *  - backoff: a 429 / 5xx / network error is retried on the backoff schedule, then given up; a 403 / 422 never retried;
 *  - never throws, never blocks: submit() returns at once, a dead endpoint only logs;
 *  - the key file `/<key>.txt` on the platform and on a center host (ecms-site, server.ts), nothing without a key.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INDEXNOW_KEY_RE } from '@ecms/shared';
import { INDEXNOW_DEFAULT_ENDPOINT, IndexNowQueue, indexNowConfig, pageUrls, platformOrigin, postUrls, queueIndexNow, type IndexNowConfig } from '../../src/cms/indexnow.js';
import { indexNowKeyFile } from '../../src/site-kit/sitemap.js';
import { startWorld, type World } from './seo-world.js';

const KEY = '3f1c0a9b8e7d6c5b4a39281706f5e4d3';

/** The fake IndexNow endpoint: records every POST, answers what `next` says (default 200). */
class FakeIndexNow {
  posts: { host: string; key: string; keyLocation: string; urlList: string[] }[] = [];
  statuses: number[] = [];
  private server: Server | null = null;
  url = '';
  async start(): Promise<void> {
    this.server = createServer((req: IncomingMessage, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        this.posts.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.writeHead(this.statuses.shift() ?? 200).end();
      });
    });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', () => r()));
    this.url = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}/indexnow`;
  }
  stop(): Promise<void> { return new Promise((r) => this.server!.close(() => r())); }
}

const fake = new FakeIndexNow();
beforeAll(() => fake.start());
afterAll(() => fake.stop());

const queue = (config: IndexNowConfig | null, o: { backoffMs?: number[]; logs?: string[] } = {}) =>
  new IndexNowQueue({ config: () => config, debounceMs: 20, backoffMs: o.backoffMs ?? [20, 20], log: (_l, msg) => o.logs?.push(msg) });

describe('the switch', () => {
  it('off without a key; outside production or under the test runner only with INDEXNOW_ENDPOINT; https by default', () => {
    expect(indexNowConfig({ NODE_ENV: 'production' }, false)).toBeNull();
    expect(indexNowConfig({ NODE_ENV: 'production', INDEXNOW_KEY: KEY }, false)).toEqual({ key: KEY, endpoint: INDEXNOW_DEFAULT_ENDPOINT });
    expect(INDEXNOW_DEFAULT_ENDPOINT).toBe('https://api.indexnow.org/indexnow');
    expect(indexNowConfig({ NODE_ENV: 'development', INDEXNOW_KEY: KEY }, false)).toBeNull();
    expect(indexNowConfig({ NODE_ENV: 'production', INDEXNOW_KEY: KEY }, true)).toBeNull();
    expect(indexNowConfig({ NODE_ENV: 'development', INDEXNOW_KEY: KEY, INDEXNOW_ENDPOINT: fake.url }, true)).toEqual({ key: KEY, endpoint: fake.url });
    // this very process is the test runner: with a key but no INDEXNOW_ENDPOINT, off whatever NODE_ENV says
    expect(process.env['VITEST']).toBeTruthy();
    expect(indexNowConfig({ NODE_ENV: 'production', INDEXNOW_KEY: KEY })).toBeNull();
    expect(() => queueIndexNow(['https://ecms.tadreb.live/'])).not.toThrow();
    expect(INDEXNOW_KEY_RE.test(KEY)).toBe(true);
    for (const bad of ['short', 'has space here', 'a'.repeat(129), 'ключ-ключ-ключ']) expect(INDEXNOW_KEY_RE.test(bad), bad).toBe(false);
  });

  it('the URLs of a page and a post, in the languages they are offered in', () => {
    expect(platformOrigin({ NODE_ENV: 'production', PLATFORM_HOST: 'ecms.tadreb.live' })).toBe('https://ecms.tadreb.live');
    const o = 'https://ecms.tadreb.live';
    expect(pageUrls(o, { slug: 'home', kind: 'home', langs: ['ar', 'en'] })).toEqual([`${o}/`, `${o}/en`]);
    expect(pageUrls(o, { slug: 'features/attendance', kind: 'feature', langs: ['ar'] })).toEqual([`${o}/features/attendance`]);
    expect(pageUrls(o, { slug: '404', kind: 'system_404', langs: ['ar', 'en'] })).toEqual([]);
    expect(postUrls(o, '/help/attendance/take-attendance', ['ar', 'en'])).toEqual([`${o}/help/attendance/take-attendance`, `${o}/en/help/attendance/take-attendance`]);
    expect(postUrls(o, null, ['ar'])).toEqual([]);
  });
});

describe('the queue', () => {
  it('batches: deduplicated per host, one POST per host with the key and its location', async () => {
    fake.posts = [];
    const q = queue({ key: KEY, endpoint: fake.url });
    q.submit(['https://ecms.tadreb.live/pricing', 'https://ecms.tadreb.live/en/pricing#x', 'not a url', 'ftp://x/y']);
    q.submit(['https://ecms.tadreb.live/pricing', 'https://alnour.ecms.tadreb.live/courses/math']);
    expect(fake.posts).toEqual([]); // nothing before the debounce
    expect(await q.idle(2000)).toBe(true);
    const byHost = Object.fromEntries(fake.posts.map((p) => [p.host, p]));
    expect(Object.keys(byHost).sort()).toEqual(['alnour.ecms.tadreb.live', 'ecms.tadreb.live']);
    expect(byHost['ecms.tadreb.live']).toEqual({
      host: 'ecms.tadreb.live', key: KEY, keyLocation: `https://ecms.tadreb.live/${KEY}.txt`, urlList: ['https://ecms.tadreb.live/pricing', 'https://ecms.tadreb.live/en/pricing'],
    });
    expect(byHost['alnour.ecms.tadreb.live']!.keyLocation).toBe(`https://alnour.ecms.tadreb.live/${KEY}.txt`);
    expect(q.stats.sent).toBe(3);
  });

  it('backs off on 429 / 5xx and gives up after the schedule; a 403 / 422 is never retried', async () => {
    fake.posts = [];
    fake.statuses = [429, 503, 200];
    const q = queue({ key: KEY, endpoint: fake.url });
    q.submit(['https://ecms.tadreb.live/a']);
    expect(await q.idle(3000)).toBe(true);
    expect(fake.posts.length).toBe(3);
    expect(q.stats).toMatchObject({ sent: 1, failed: 0 });

    fake.posts = [];
    fake.statuses = [500, 500, 500];
    const logs: string[] = [];
    const q2 = queue({ key: KEY, endpoint: fake.url }, { logs });
    q2.submit(['https://ecms.tadreb.live/b']);
    expect(await q2.idle(3000)).toBe(true);
    expect(fake.posts.length).toBe(3); // the first try + two retries
    expect(q2.stats).toMatchObject({ sent: 0, failed: 1 });
    expect(logs).toContain('indexnow ping given up');

    fake.posts = [];
    fake.statuses = [403];
    const q3 = queue({ key: KEY, endpoint: fake.url }, { logs });
    q3.submit(['https://ecms.tadreb.live/c']);
    expect(await q3.idle(3000)).toBe(true);
    expect(fake.posts.length).toBe(1);
    expect(logs).toContain('indexnow ping refused');
  });

  it('never throws, never blocks: a dead endpoint only logs; off = nothing queued at all', async () => {
    const logs: string[] = [];
    const dead = queue({ key: KEY, endpoint: 'http://127.0.0.1:9/indexnow' }, { logs, backoffMs: [] });
    const t0 = Date.now();
    dead.submit(['https://ecms.tadreb.live/x']);
    expect(Date.now() - t0).toBeLessThan(50);
    expect(await dead.idle(5000)).toBe(true);
    expect(logs).toEqual(['indexnow ping failed', 'indexnow ping given up']);
    fake.posts = [];
    const off = queue(null);
    off.submit(['https://ecms.tadreb.live/y']);
    expect(await off.idle(200)).toBe(true);
    expect(fake.posts).toEqual([]);
  });
});

describe('the key file (ecms-site)', () => {
  let w: World;
  let none: World;
  beforeAll(async () => { w = await startWorld({ indexNowKey: KEY }); none = await startWorld(); });
  afterAll(async () => { await w.close(); await none.close(); });

  it('answers the key at /<key>.txt on the platform and on a center host, plain text; nothing else and nothing without a key', async () => {
    for (const host of ['ecms.tadreb.live', 'alnour.ecms.tadreb.live', 'www.center-domain.com']) {
      const r = await w.get(`/${KEY}.txt`, { Host: host });
      expect([r.status, r.body, r.headers['content-type']], host).toEqual([200, KEY, 'text/plain; charset=utf-8']);
    }
    expect((await w.get('/0000000000000000000000000000000.txt')).status).toBe(404);
    expect((await none.get(`/${KEY}.txt`)).status).toBe(404);
    expect(indexNowKeyFile(`/${KEY}.txt`, KEY)).toBe(KEY);
    expect(indexNowKeyFile(`/${KEY}.txt`, null)).toBeNull();
    expect(indexNowKeyFile(`/x/${KEY}.txt`, KEY)).toBeNull();
  });
});
