/**
 * ecms-site's internal endpoints never leave the box (docs/SAAS-DESIGN.md §1.2, §1.4; deploy/caddy/common.caddy
 * `(site_internal)`): through the front door, every `/__site/*` request — GET and POST, on the platform host, `www` and
 * a center host, and every spelling a client can send as is (`/__site/..`, `/x/../__site/purge`, `%5F%5Fsite`, upper
 * case, a double slash) — is Caddy's own empty 404: no `X-ECMS-Renderer`, so ecms-site never saw it. Plain HTTP with
 * the path written as is (Node's http client sends the request target unchanged; a browser or fetch would clean it).
 */
import { request as httpRequest } from 'node:http';
import { expect, test } from '@playwright/test';
import { SITE_INTERNAL_PATHS, SITE_RENDERER_HEADER } from '@ecms/shared';
import { DOOR } from './helpers/door.js';

interface Raw { status: number; headers: Record<string, string | string[] | undefined>; body: string }

/** One HTTP/1.1 request to the door with the request target exactly as given. */
function raw(method: 'GET' | 'POST', host: string, target: string, body?: string): Promise<Raw> {
  const door = new URL(DOOR.url);
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: '127.0.0.1', port: Number(door.port || 80), method, path: target,
      headers: { Host: `${host}:${door.port || 80}`, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) },
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(10_000, () => req.destroy(new Error(`timeout ${method} ${target}`)));
    if (body) req.write(body);
    req.end();
  });
}

const platform = new URL(DOOR.url).hostname;
const HOSTS = [
  { name: 'platform', host: platform },
  { name: 'www', host: `www.${platform}` },
  { name: 'a center', host: `demo.${platform}` },
  { name: 'a custom domain', host: 'center.example.test' },
];

/** Every spelling of an internal path a client can send; Caddy cleans some of them before its path matchers. */
const TARGETS = [
  SITE_INTERNAL_PATHS.purge,
  SITE_INTERNAL_PATHS.health,
  '/__site/',
  '/__site',
  '/__site/health/..',
  '/__site/purge/..',
  '/__site/..',
  '/__site/../__site/purge',
  '/x/../__site/purge',
  '/en/../__site/health',
  '/./__site/health',
  '//__site/purge',
  '/__SITE/health',
  '/__Site/purge',
  '/%5F%5Fsite/health',
  '/%5f%5fsite/purge',
  '/__site%2Fhealth',
  '/__site/health?x=1',
  '/__site/purge;x',
];

const PURGE_BODY = JSON.stringify({ scope: 'platform', epoch: 999_999 });

test.describe('/__site/* is answered by Caddy (404) on every host, as every spelling', () => {
  for (const { name, host } of HOSTS) {
    test(`${name} (${host})`, async () => {
      const leaks: string[] = [];
      for (const target of TARGETS) {
        for (const method of ['GET', 'POST'] as const) {
          const r = await raw(method, host, target, method === 'POST' ? PURGE_BODY : undefined);
          const renderer = r.headers[SITE_RENDERER_HEADER.toLowerCase()];
          // Caddy's `respond 404`: empty body, never the renderer's header (ecms-site stamps every answer)
          if (r.status !== 404 || renderer !== undefined || r.body !== '') {
            leaks.push(`${method} ${target} → ${r.status}${renderer ? ` ${SITE_RENDERER_HEADER}: ${String(renderer)}` : ''} body ${r.body.length}B`);
          }
        }
      }
      expect(leaks, `requests that were not Caddy's own 404 on ${host}`).toEqual([]);
    });
  }

  test('a path that merely contains «__site» in a word still reaches the site (no over-blocking)', async () => {
    const r = await raw('GET', platform, '/blog/my__site-notes');
    expect(r.status).toBe(404); // no such post: ecms-site's own 404 page
    expect(r.headers[SITE_RENDERER_HEADER.toLowerCase()]).toBe('site');
    expect(r.body).toContain('<html');
  });
});
