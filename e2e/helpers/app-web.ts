/**
 * Phase 8 (P8-W): what the web's «ECMS Pro» suites share — devices.spec.ts, kiosk-pairing.spec.ts, admin-apps.spec.ts.
 *  - `appsFor(api, tenantId, on)`: the platform setting `apps` lists the center (or not); the previous value comes back
 *    for the suite's afterAll (`restoreApps`);
 *  - `installDeviceMock(ctx, m)`: the device routes of P8-A1 (DEVICE_PATHS) answered in the browser — the suites' part A
 *    runs before A1 is merged; part B runs against the real API once `GET /api/auth/devices` answers (`devicesLive`);
 *  - `axeAt(page, label)`: axe (serious / critical) at the page's size, as learning-staff-setup.ts runs it.
 */
import { expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import {
  API, DEVICE_PATHS, MOBILE_ERRORS, MOBILE_PATHS, pairingUrl, type AppsPlatformSetting, type BootResponse, type KioskPairingCreateResponse, type StaffDeviceDto,
} from '@ecms/shared';
import { TID } from '@ecms/shared';
import { getPlatformSetting, setPlatformSetting, signInSlot, type Api } from './door.js';
import { axeCheck } from '../learning-staff-setup.js';

export type { StaffDeviceDto };

/** List the center in `apps.mobile` (on) or take it off; returns the value before. */
export async function appsFor(api: Api, tenantId: number, on: boolean, extra: Partial<Pick<AppsPlatformSetting, 'push'>> = {}): Promise<AppsPlatformSetting> {
  return setPlatformSetting<AppsPlatformSetting>(api, 'apps', (v) => {
    const ids = v.mobile.tenantIds.filter((id) => id !== tenantId);
    return { ...v, ...extra, mobile: { ...v.mobile, tenantIds: on ? [...ids, tenantId] : ids } };
  });
}

export async function restoreApps(api: Api, before: AppsPlatformSetting | null): Promise<void> {
  if (before) await setPlatformSetting<AppsPlatformSetting>(api, 'apps', () => before).catch(() => undefined);
}

export const readApps = (api: Api) => getPlatformSetting<AppsPlatformSetting>(api, 'apps');

/** The center's boot as the browser gets it (the API caches `apps` ≤ 60 s per process: wait for the change). */
export async function waitForBootApp(api: Api, centerUrl: string, on: boolean): Promise<BootResponse> {
  let boot: BootResponse | null = null;
  await expect.poll(async () => {
    const res = await api.ctx.get(`${centerUrl}${API.boot}`);
    boot = (await res.json()) as BootResponse;
    return !!boot.app;
  }, { message: `boot.app ${on ? 'present' : 'absent'} on ${centerUrl}`, timeout: 75_000, intervals: [1000, 2000, 5000] }).toBe(on);
  return boot!;
}

/** The real device routes answer (P8-A1 merged): part B of the suites runs. */
export async function devicesLive(api: Api, centerUrl: string, token: string): Promise<boolean> {
  const res = await api.ctx.get(`${centerUrl}${DEVICE_PATHS.mine}`, { headers: { Authorization: `Bearer ${token}` } });
  return res.status() === 200;
}

export const webRow = (id: string, over: Partial<StaffDeviceDto> = {}): StaffDeviceDto => ({
  id, kind: 'web', label: null, platform: null, appVersion: null, mode: null, push: false,
  createdAt: '2026-10-20T07:00:00.000Z', lastSeenAt: '2026-10-21T07:00:00.000Z', current: false, ...over,
});
export const appRow = (id: string, over: Partial<StaffDeviceDto> = {}): StaffDeviceDto => ({
  id, kind: 'app', label: 'Samsung SM-A546E', platform: 'android', appVersion: '1.0.0', mode: 'staff', push: true,
  createdAt: '2026-10-19T07:00:00.000Z', lastSeenAt: '2026-10-21T09:00:00.000Z', current: false, ...over,
});

export interface DeviceMock {
  mine: StaffDeviceDto[];
  users: Map<number, StaffDeviceDto[]>;
  /** `METHOD path?query` of every device call, in order */
  calls: string[];
  /** the center's primary host (the pairing url) */
  primaryHost: string;
  /** user ids whose pairing is refused (409 pairing_not_kiosk) */
  notKiosk: Set<number>;
  /** after this many reads of the user's devices while a code is open, a kiosk tablet shows up (null: never) */
  pairAfterReads: number | null;
  /** the open code per user */
  open: Map<number, KioskPairingCreateResponse>;
}

export function createDeviceMock(over: Partial<DeviceMock> = {}): DeviceMock {
  return { mine: [], users: new Map(), calls: [], primaryHost: 'demo.ecms.localhost', notKiosk: new Set(), pairAfterReads: 2, open: new Map(), ...over };
}

const CODE = 'ABCD2EFGH3JKMN4P';

/** Answers DEVICE_PATHS in the browser context (every other request goes to the real API). */
export async function installDeviceMock(ctx: BrowserContext, m: DeviceMock): Promise<void> {
  const reads = new Map<number, number>();
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await ctx.route(/\/api\/(?:auth\/devices|users\/\d+\/(?:devices|kiosk-pairing))(?:[/?#]|$)/, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/admin(?=\/api\/)/, '');
    m.calls.push(`${req.method()} ${path}${url.search}`);
    let match: RegExpMatchArray | null;
    if (path === DEVICE_PATHS.mine) {
      if (req.method() === 'GET') return json(route, m.mine);
      if (req.method() === 'DELETE' && url.searchParams.get('others') === '1') {
        m.mine = m.mine.filter((d) => d.current);
        return route.fulfill({ status: 204 });
      }
    }
    if ((match = path.match(/^\/api\/auth\/devices\/([^/]+)$/)) && req.method() === 'DELETE') {
      const id = decodeURIComponent(match[1]!);
      m.mine = m.mine.filter((d) => d.id !== id);
      return route.fulfill({ status: 204 });
    }
    if ((match = path.match(/^\/api\/users\/(\d+)\/devices(?:\/([^/]+))?$/))) {
      const userId = Number(match[1]);
      const list = m.users.get(userId) ?? [];
      if (req.method() === 'GET') {
        const p = m.open.get(userId);
        if (p && m.pairAfterReads !== null) {
          const n = (reads.get(userId) ?? 0) + 1;
          reads.set(userId, n);
          if (n >= m.pairAfterReads) {
            m.open.delete(userId);
            list.push(appRow(`kiosk-${userId}`, { mode: 'kiosk', label: 'Lenovo Tab M10', push: false, createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() }));
            m.users.set(userId, list);
          }
        }
        return json(route, list);
      }
      if (req.method() === 'DELETE') {
        m.users.set(userId, match[2] ? list.filter((d) => d.id !== decodeURIComponent(match![2]!)) : []);
        return route.fulfill({ status: 204 });
      }
    }
    if ((match = path.match(/^\/api\/users\/(\d+)\/kiosk-pairing$/))) {
      const userId = Number(match[1]);
      if (req.method() === 'POST') {
        if (m.notKiosk.has(userId)) {
          const e = MOBILE_ERRORS.pairing_not_kiosk;
          return json(route, { statusCode: e.status, code: 'pairing_not_kiosk', message: e.message }, e.status);
        }
        reads.set(userId, 0);
        const p: KioskPairingCreateResponse = { code: CODE, url: pairingUrl(m.primaryHost, CODE), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() };
        m.open.set(userId, p);
        return json(route, p);
      }
      if (req.method() === 'DELETE') {
        m.open.delete(userId);
        return route.fulfill({ status: 204 });
      }
    }
    return route.fallback();
  });
}

export const MOCK_PAIRING_CODE = CODE;

/** axe at the page's current size (serious / critical violations, none expected). */
export async function axeAt(page: Page, label: string, exclude: string[] = []): Promise<void> {
  // a dialog still fading in measures as low contrast: wait for every finite animation (an infinite pulse is no fade)
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
    undefined, { timeout: 5_000 }).catch(() => undefined);
  expect(await axeCheck(page, label, exclude), `axe: ${label}`).toEqual([]);
}

/** Waits until the dialogs and transitions on the page have finished (before a screenshot). */
export async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
    undefined, { timeout: 5_000 }).catch(() => undefined);
}

/**
 * Signs in through the login page and waits for the shell — without reading the login answer's body (helpers/auth.ts
 * loginAs reads it after the app has navigated away, which Chromium sometimes no longer has).
 */
export async function signInUi(page: Page, baseUrl: string, login: string, password: string): Promise<void> {
  await signInSlot(baseUrl);
  await page.goto(`${baseUrl}/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  await page.getByTestId(TID.login.login).fill(login);
  await page.getByTestId(TID.login.password).fill(password);
  await page.getByTestId(TID.login.submit).click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/, { timeout: 20_000 });
  // (at 390 px the side menu is a closed drawer: in the page, not visible)
  await expect(page.getByTestId(TID.shell.sidebar)).toBeAttached();
}

/**
 * `/app`'s store buttons read `GET MOBILE_PATHS.publicApp.version` (P8-A4). Until A4 is merged it answers 404 — the
 * browser would log it as a console error — so a context gets A4's «nothing published» answer instead while the real
 * endpoint is not there (`live` = it answers).
 */
export async function versionStandIn(ctx: BrowserContext, api: Api, centerUrl: string): Promise<{ live: boolean }> {
  const probe = await api.ctx.get(`${centerUrl}${MOBILE_PATHS.publicApp.version}?platform=android&version=0.0.0`);
  if (probe.status() === 200) return { live: true };
  await ctx.route((url) => url.pathname.endsWith(MOBILE_PATHS.publicApp.version), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok', latest: null, min: null, storeUrl: null }) }));
  return { live: false };
}
