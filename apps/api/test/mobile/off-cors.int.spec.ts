/**
 * The «ECMS Pro» app OFF over the REAL API process (../portal/qa/stack.ts: `node dist/main.js` with its real
 * configureApp(), TenancyModule, guards and logger; two registered centers a / b with the portal open) — p8-0's G0
 * invariant for CORS, the boot and the portal's config, which P8-A1's CORS layer (core/http/cors.ts) must keep:
 *
 *   while the platform setting `apps` does not list a center — row missing, at its default, or listing ANOTHER center
 *   (b, with push and the directory on) — the answers on that center's host are byte for byte the same in every state,
 *   and NO answer carries an `Access-Control-*` header for any origin (the two Capacitor origins, a development origin,
 *   a stranger): preflights, the boot, PortalAuthConfig, a 404 route, an unknown host's 404, the cookie refresh's 403
 *   `bad_origin` (the cookie endpoints never accept an app origin, D4). On the marketing / platform host the same holds
 *   while NO center is listed (missing or default).
 *
 * The process is restarted between states (each process caches `apps` ≤ 60 s: nothing in memory survives a restart).
 */
import { openStack, platformDb, type Res, type Stack } from '../portal/qa/stack.js';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, type AppsPlatformSetting } from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { sql } from 'drizzle-orm';

const s: Stack = await openStack();

afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

const ORIGINS = ['capacitor://localhost', 'https://localhost', 'http://localhost:4377', 'https://evil.example'];
const PLATFORM = 'ecms.localhost';
/** headers whose value changes per request (or per process) */
const VOLATILE = new Set(['date', 'x-request-id', 'etag', 'last-modified', 'keep-alive', 'connection', 'content-length']);

type Probe = { name: string; method: string; path: string; host?: string; origin?: string; preflight?: string; ecms?: boolean };
const probes = (center: string, origin: string): Probe[] => [
  { name: 'preflight boot', method: 'OPTIONS', path: '/api/boot', host: center, origin, preflight: 'GET' },
  { name: 'preflight app login', method: 'OPTIONS', path: '/api/auth/mobile/login', host: center, origin, preflight: 'POST' },
  { name: 'preflight portal config', method: 'OPTIONS', path: '/api/portal/auth/config', host: center, origin, preflight: 'GET' },
  { name: 'preflight portal request', method: 'OPTIONS', path: '/api/portal/auth/mobile/request', host: center, origin, preflight: 'POST' },
  { name: 'boot', method: 'GET', path: '/api/boot', host: center, origin, ecms: false },
  { name: 'boot ?portal=1', method: 'GET', path: '/api/boot?portal=1', host: center, origin, ecms: false },
  { name: 'portal config', method: 'GET', path: '/api/portal/auth/config', host: center, origin, ecms: false },
  { name: 'app login', method: 'POST', path: '/api/auth/mobile/login', host: center, origin, ecms: false },
  { name: 'unknown route', method: 'GET', path: '/api/nothing-here', host: center, origin, ecms: false },
  { name: 'unknown host', method: 'GET', path: '/api/boot', host: 'nobody-here.ecms.localhost', origin, ecms: false },
  { name: 'cookie refresh', method: 'POST', path: '/api/auth/refresh', host: center, origin },
  { name: 'portal cookie refresh', method: 'POST', path: '/api/portal/auth/refresh', host: center, origin },
];
const platformProbes = (origin: string): Probe[] => [
  { name: 'platform preflight version', method: 'OPTIONS', path: '/api/public/app/version', host: PLATFORM, origin, preflight: 'GET' },
  { name: 'platform preflight find-center', method: 'OPTIONS', path: '/api/public/app/find-center/start', host: PLATFORM, origin, preflight: 'POST' },
  { name: 'platform boot', method: 'GET', path: '/api/boot', host: PLATFORM, origin, ecms: false },
  { name: 'platform app version', method: 'GET', path: '/api/public/app/version?platform=android&version=1.0.0&build=1', host: PLATFORM, origin, ecms: false },
];

async function send(p: Probe): Promise<Res> {
  const headers: Record<string, string> = p.preflight
    ? { 'access-control-request-method': p.preflight, 'access-control-request-headers': 'authorization,content-type,x-ecms-client,x-ecms-device' }
    : {};
  return s.call(p.method, p.path, { host: p.host, origin: p.origin, ecms: p.ecms, headers, body: p.method === 'POST' ? {} : undefined });
}
/** What must not change: the status, the header NAMES and values (but the volatile ones), the body bytes. */
const fingerprint = (r: Res): string => JSON.stringify({
  status: r.status,
  headers: Object.entries(r.headers).filter(([k]) => !VOLATILE.has(k)).sort(([a], [b]) => a.localeCompare(b)),
  body: r.text.replace(/"requestId":"[^"]*"/g, '"requestId":"…"'),
});
const corsHeaders = (r: Res): string[] => Object.keys(r.headers).filter((k) => k.startsWith('access-control-'));

async function setApps(v: AppsPlatformSetting | null): Promise<void> {
  if (v) await putSetting('apps', v, platformDb());
  else await platformDb().execute(sql`delete from platform_settings where key = 'apps'`);
  await s.restart();
}

async function record(list: Probe[]): Promise<Map<string, Res>> {
  const out = new Map<string, Res>();
  for (const p of list) out.set(`${p.name} ${p.origin ?? '-'}`, await send(p));
  return out;
}

describe.skipIf(!s.up)('the app OFF over the real process: no CORS, the same answers', () => {
  it('a center\'s host: `apps` missing, at its default, or listing another center — the same answers, never an Access-Control-* header', async () => {
    const center = s.a.host;
    const list = ORIGINS.flatMap((o) => probes(center, o));
    await setApps(null);
    const missing = await record(list);
    await setApps(DEFAULT_PLATFORM_SETTINGS.apps);
    const empty = await record(list);
    await setApps({ mobile: { allCenters: false, tenantIds: [s.b.tenant.id] }, push: true, directory: true });
    const other = await record(list);
    for (const [key, r] of missing) {
      expect(corsHeaders(r), key).toEqual([]);
      expect(fingerprint(empty.get(key)!), key).toBe(fingerprint(r));
      expect(fingerprint(other.get(key)!), key).toBe(fingerprint(r));
    }
    // the cookie endpoints refuse an app origin exactly as before (assertSameOriginApiCall)
    for (const o of ORIGINS) {
      expect(missing.get(`cookie refresh ${o}`)!.status, o).toBe(403);
      expect((missing.get(`cookie refresh ${o}`)!.body as { code?: string }).code, o).toBe('bad_origin');
      expect(missing.get(`portal cookie refresh ${o}`)!.status, o).toBe(403);
    }
    // the boot carries nothing of the app
    expect(missing.get('boot capacitor://localhost')!.text).not.toMatch(/"app"|primaryHost/);
  });

  it('the same requests WITHOUT an Origin answer what they answer with one (an app origin changes nothing while OFF)', async () => {
    await setApps(DEFAULT_PLATFORM_SETTINGS.apps);
    const center = s.a.host;
    for (const p of probes(center, 'capacitor://localhost').filter((x) => !x.name.includes('cookie refresh'))) {
      const withOrigin = await send(p);
      const without = await send({ ...p, origin: undefined });
      expect(withOrigin.status, p.name).toBe(without.status);
      expect(corsHeaders(withOrigin), p.name).toEqual([]);
      if (p.method === 'GET') expect(withOrigin.text, p.name).toBe(without.text);
    }
  });

  it('the platform host: no CORS while no center is listed (missing or default)', async () => {
    const list = ORIGINS.flatMap((o) => platformProbes(o));
    await setApps(null);
    const missing = await record(list);
    await setApps(DEFAULT_PLATFORM_SETTINGS.apps);
    const empty = await record(list);
    for (const [key, r] of missing) {
      expect(corsHeaders(r), key).toEqual([]);
      expect(fingerprint(empty.get(key)!), key).toBe(fingerprint(r));
    }
  });
});
