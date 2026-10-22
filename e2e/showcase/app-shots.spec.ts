/**
 * The «ECMS Pro» app's store screenshots (Phase 8, P8-R; the list: e2e/showcase/shots/app.ts). Per device project of
 * showcase.config.ts, in Arabic and English, against the showcase stack (scripts/showcase/stack.sh + seed.ts:
 * «مركز النور التعليمي»):
 *  - the app's e2e web build (`npm run build:e2e -w @ecms/mobile`: the local stack over http; APP_DIST, default
 *    apps/mobile/dist/mobile-e2e/browser) is served here on SHOWCASE_APP_PORT (4492) with the SPA fallback;
 *  - `?api=<door port>` points it at the stack's door, `?ionic:mode=ios|md` gives each device its platform's look;
 *  - for the signed-in screens (M2–M4), the stack's API must allow the app's origin (MOBILE_DEV_ORIGINS=
 *    http://localhost:4492) and list the center in the platform setting `apps.mobile` (docs/MOBILE.md «Screenshots»);
 *    the first screens (M1) need neither;
 *  - a shot whose screens are not merged yet (`needs`) is skipped and named in the report, never mocked.
 * Output: .tmp/showcase/app-shots/<device>/<key>.<ar|en>.png + index.json.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { APP_SHOTS, type AppDevice, type AppNeed, type AppShot } from './shots/app.js';
import { OUT, PORTS, ROOT } from './lib/world.js';

test.describe.configure({ mode: 'serial' });

const APP_DIST = resolve(process.env['APP_DIST']?.trim() || join(ROOT, 'apps/mobile/dist/mobile-e2e/browser'));
const APP_PORT = Number(process.env['SHOWCASE_APP_PORT'] ?? 4492);
const APP_ORIGIN = `http://localhost:${APP_PORT}`;

/** What is merged, read from the tree: the shots of later work packages wait for their screens. */
const MERGED: Record<AppNeed, boolean> = {
  // (step 0 created the WPs' empty modules: the controllers mark the merges)
  A1: existsSync(join(ROOT, 'apps/api/src/auth/mobile/mobile-auth.controller.ts')),
  A2: existsSync(join(ROOT, 'apps/api/src/portal/auth/mobile/portal-mobile.controller.ts')),
  M2: existsSync(join(ROOT, 'apps/mobile/src/app/features/staff')),
  M3: existsSync(join(ROOT, 'apps/mobile/src/app/features/portal')),
  M4: existsSync(join(ROOT, 'apps/mobile/src/app/features/kiosk')),
};
const missing = (s: AppShot) => (s.needs ?? []).filter((n) => !MERGED[n]);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

/** The app's files, with the SPA fallback to index.html (Ionic's router owns the paths). */
function serveApp(): Promise<Server> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', APP_ORIGIN).pathname);
    const file = normalize(join(APP_DIST, path));
    const target = file.startsWith(APP_DIST) && existsSync(file) && statSync(file).isFile() ? file : join(APP_DIST, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(target).pipe(res);
  });
  return new Promise((ok, fail) => server.once('error', fail).listen(APP_PORT, '127.0.0.1', () => ok(server)));
}

interface ShotRecord { key: string; device: AppDevice; lang: 'ar' | 'en'; file: string; alt: string; caption?: number; network?: string[] }

test('app shots', async ({ browser }, info) => {
  const device = info.project.name as AppDevice;
  test.skip(!existsSync(join(APP_DIST, 'index.html')), `no app build in ${APP_DIST}: npm run build:e2e -w @ecms/mobile`);
  const mode = device === 'app-iphone' || device === 'app-ipad' ? 'ios' : 'md';
  const shots = APP_SHOTS.filter((s) => s.devices.includes(device));
  const waiting = shots.filter((s) => missing(s).length).map((s) => `${s.key} (needs ${missing(s).join(', ')})`);
  if (waiting.length) info.annotations.push({ type: 'waiting', description: waiting.join('; ') });
  const dir = resolve(OUT, 'app-shots', device);
  mkdirSync(dir, { recursive: true });
  const server = await serveApp();
  const records: ShotRecord[] = [];
  const failures: string[] = [];
  try {
    for (const lang of ['ar', 'en'] as const) {
      const ctx = await browser.newContext({ ...info.project.use, locale: lang === 'ar' ? 'ar-EG' : 'en-US' });
      // only the app's own server and the stack's door: a build that still names another port (the e2e build's default
      // API port, until its `?api=` override exists) never reaches another worktree's server
      await ctx.route(/^https?:\/\//, (route) => {
        const port = new URL(route.request().url()).port;
        return port === String(APP_PORT) || port === String(PORTS.door) ? route.continue() : route.abort();
      });
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(e.message));
      const url = (path: string) => `${APP_ORIGIN}${path}${path.includes('?') ? '&' : '?'}api=${PORTS.door}&ionic:mode=${mode}`;
      for (const shot of shots) {
        if (missing(shot).length) continue;
        await test.step(`${shot.key}.${lang}`, async () => {
          errors.length = 0;
          try {
            await page.goto(url(shot.path));
            if (shot.wait) await expect(page.locator(shot.wait).first()).toBeVisible({ timeout: 30_000 });
            await shot.prepare?.({ page, lang, device, url, t: (ar, en) => (lang === 'ar' ? ar : en) });
            await page.waitForLoadState('networkidle').catch(() => undefined);
            await page.waitForTimeout(500);
            const file = `${shot.key}.${lang}.png`;
            await page.screenshot({ path: resolve(dir, file), animations: 'disabled' });
            // a request the stack cannot answer yet (the update check before P8-A4's version route) is recorded, not fatal;
            // any other console error or an exception fails the shot
            const network = errors.filter((e) => /Failed to load resource|net::ERR_/.test(e));
            const fatal = errors.filter((e) => !network.includes(e));
            records.push({ key: shot.key, device, lang, file, alt: shot.alt[lang], ...(shot.caption ? { caption: shot.caption } : {}), ...(network.length ? { network } : {}) });
            if (fatal.length) failures.push(`${shot.key}.${lang}: ${fatal.join(' | ')}`);
          } catch (e) {
            failures.push(`${shot.key}.${lang}: ${String(e).split('\n')[0]}`);
          }
        });
      }
      await ctx.close();
    }
  } finally {
    await new Promise<void>((ok) => server.close(() => ok()));
    const index = resolve(dir, 'index.json');
    let previous: ShotRecord[] = [];
    try { previous = (JSON.parse(readFileSync(index, 'utf8')) as { shots: ShotRecord[] }).shots ?? []; } catch { /* first run */ }
    const merged = new Map(previous.map((r) => [`${r.key}.${r.lang}`, r]));
    for (const r of records) merged.set(`${r.key}.${r.lang}`, r);
    writeFileSync(index, JSON.stringify({ waiting, shots: [...merged.values()].sort((a, b) => a.file.localeCompare(b.file)) }, null, 2));
  }
  expect(failures, failures.join('\n')).toEqual([]);
});
