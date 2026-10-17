/**
 * The Phase 1 suites' world: the local front door (deploy/local-caddy, docs/OPS.md §4.6) in front of the e2e stack
 * (e2e/helpers/stack.sh; docs/QA.md). Production's Caddy rules, a production web build and its CSP, ecms-site in
 * production mode; the API in development mode (OTP_DELIVERY=log, links carrying the door's port).
 *
 *   E2E_DOOR_URL          the platform host through the door        (default http://ecms.localhost:$ECMS_DOOR_PORT, 4400)
 *   E2E_ODOO_URL          the fake Odoo (OTP codes at /__otp)        (default http://127.0.0.1:<API PORT + 200>)
 *   E2E_PLATFORM_EMAIL    the e2e platform DB's owner                (default admin@e2e.local, as stack.sh creates it)
 *   E2E_PLATFORM_PASSWORD                                            (default E2e#Owner2026)
 *   E2E_DOOR_ACCESS_LOG   the door's access log                      (default .tmp/e2e-stack/door/access.log)
 *   E2E_CONSOLE_HOST      the console's own host (Phase 7)           (default admin.ecms.localhost, as stack.sh runs the API;
 *                         `off`: the stack runs without CONSOLE_HOST, the console under the platform host's /admin)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, request as pwRequest, type APIRequestContext, type APIResponse, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import {
  API, type AuthResponse, type CreateTenantResponse, type PlatformRole, type PlatformSettingDto, type PlatformStaffCreateResponse, type ProvisionStatus,
  type SignupMode,
} from '@ecms/shared';
import { loginAs } from './auth.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (name: string): string | undefined => process.env[name]?.trim() || undefined;
const stripSlash = (url: string): string => url.replace(/\/+$/, '');

/** One non-secret key of apps/api/.env (the API's port), as stack.sh reads it. */
function apiEnvKey(key: string): string | undefined {
  try {
    const line = readFileSync(resolve(ROOT, 'apps/api/.env'), 'utf8').split('\n').filter((l) => l.startsWith(`${key}=`)).at(-1);
    return line?.slice(key.length + 1).replace(/["\r]/g, '').trim() || undefined;
  } catch {
    return undefined;
  }
}

const apiPort = Number(apiEnvKey('PORT') ?? 3300);
const doorUrl = stripSlash(read('E2E_DOOR_URL') ?? `http://ecms.localhost:${read('ECMS_DOOR_PORT') ?? 4400}`);
/** Phase 7: the console's own host at the door (stack.sh's CONSOLE_HOST), null with E2E_CONSOLE_HOST=off. */
const consoleHost = read('E2E_CONSOLE_HOST') === 'off' ? null : (read('E2E_CONSOLE_HOST') ?? 'admin.ecms.localhost');
/** The console's own origin at the door: the platform's scheme and port, the console's host. */
const consoleOrigin = consoleHost ? (() => { const u = new URL(doorUrl); u.hostname = consoleHost; return stripSlash(u.origin); })() : doorUrl;

export const DOOR = {
  url: doorUrl,
  /** the console's own host (Phase 7, docs/PHASE7-PLAN.md §A), or null when the stack runs without one */
  consoleHost,
  /** where the console's routes live: its own host's root (`/login`, `/dashboard`), else the platform's `/admin` */
  consoleUrl: consoleHost ? consoleOrigin : `${doorUrl}/admin`,
  /** the origin of the console's API (sign-in, /api/platform/*): the console's own host, else the platform host */
  consoleOrigin,
  odooUrl: stripSlash(read('E2E_ODOO_URL') ?? `http://127.0.0.1:${apiPort + 200}`),
  ownerEmail: read('E2E_PLATFORM_EMAIL') ?? 'admin@e2e.local',
  ownerPassword: read('E2E_PLATFORM_PASSWORD') ?? 'E2e#Owner2026',
  accessLog: read('E2E_DOOR_ACCESS_LOG') ?? resolve(ROOT, '.tmp/e2e-stack/door/access.log'),
} as const;

/** The door's access log as text ('' when this run's door writes it elsewhere). */
export function doorAccessLog(): string {
  try {
    return readFileSync(DOOR.accessLog, 'utf8');
  } catch {
    return '';
  }
}

/** `<slug>.ecms.localhost:<door port>` — any host but the platform's is a center at the door. */
export function centerAt(slug: string, platformUrl: string = DOOR.url): string {
  const u = new URL(platformUrl);
  u.hostname = `${slug}.${u.hostname}`;
  return stripSlash(u.toString());
}

/**
 * Where a spec runs (playwright.config.ts project metadata): the platform URL, its owner, whether it is the door; and
 * (Phase 7) where the console lives — `consoleUrl`, the base of its routes (`${consoleUrl}/dashboard`), and
 * `consoleOrigin`, its API's origin. At the door with a console host: http://admin.ecms.localhost:<port> for both;
 * without one (and on the dev server): `<platform>/admin` and the platform's origin.
 */
export interface Target {
  platformUrl: string;
  ownerEmail: string | undefined;
  ownerPassword: string | undefined;
  door: boolean;
  consoleUrl: string;
  consoleOrigin: string;
}

export function target(info: TestInfo): Target {
  const m = info.project.metadata as Partial<Target>;
  const door = m.door ?? true;
  const platformUrl = stripSlash(m.platformUrl ?? DOOR.url);
  return {
    platformUrl,
    ownerEmail: m.ownerEmail ?? (m.door === false ? undefined : DOOR.ownerEmail),
    ownerPassword: m.ownerPassword ?? (m.door === false ? undefined : DOOR.ownerPassword),
    door,
    consoleUrl: stripSlash(m.consoleUrl ?? (door ? DOOR.consoleUrl : `${platformUrl}/admin`)),
    consoleOrigin: stripSlash(m.consoleOrigin ?? (door ? DOOR.consoleOrigin : platformUrl)),
  };
}

/** The address-bar path of a console route (`/dashboard` → `/admin/dashboard`, or `/dashboard` on the console's host). */
export const consolePath = (t: Pick<Target, 'consoleUrl'>, path: string): string => new URL(`${t.consoleUrl}${path === '/' ? '/' : path}`).pathname;

/* ---------------------------------------------------------------- what a page does (errors, third parties) */

/** Hosts a page of ours may talk to: the platform host, the console's (Phase 7) and the centers (`*.ecms.localhost` at the door). */
const firstParty = (url: string, platform: string): boolean => {
  if (/^(data|blob|about|chrome-error):/.test(url)) return true;
  const host = new URL(url).hostname;
  const base = new URL(platform).hostname;
  return host === base || host.endsWith(`.${base}`);
};
const GOOGLE_OR_META = /(^|\.)(google|googleapis|gstatic|googletagmanager|google-analytics|doubleclick|googlesyndication|youtube|ytimg|facebook|fbcdn|facebook\.net|instagram)\.[a-z.]+$/i;

export interface Watch {
  /** console errors (CSP violations included) and uncaught page errors, with the page URL */
  errors: string[];
  /** every request to a host that is not ours */
  thirdParty: string[];
  /** every request to a Google / Meta host (a subset of thirdParty, reported apart: §1.6 forbids them outright) */
  googleOrMeta: string[];
  /** the URL of every request made (method + path), for flow assertions */
  requests: { method: string; url: string; postData: string | null }[];
}

/** Collects what every page of a context does. Attach before the first navigation. */
export function watch(ctx: BrowserContext, platform: string = DOOR.url, ignoreErrors: RegExp[] = []): Watch {
  const w: Watch = { errors: [], thirdParty: [], googleOrMeta: [], requests: [] };
  ctx.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = `${m.page()?.url() ?? '?'}: ${m.text()}`;
    if (!ignoreErrors.some((re) => re.test(text))) w.errors.push(text);
  });
  ctx.on('weberror', (e) => w.errors.push(`${e.page()?.url() ?? '?'}: ${e.error().message}`));
  ctx.on('request', (r) => {
    const url = r.url();
    w.requests.push({ method: r.method(), url, postData: r.postData() });
    if (!firstParty(url, platform)) {
      w.thirdParty.push(`${r.method()} ${url}`);
      if (/^https?:/.test(url) && GOOGLE_OR_META.test(new URL(url).hostname)) w.googleOrMeta.push(`${r.method()} ${url}`);
    }
  });
  return w;
}

/**
 * Lets the watch see the body of a beacon (navigator.sendBeacon) to `path`: Chromium reports a beacon's body only to
 * an intercepted request, so this routes that path through unchanged.
 */
export async function seeBeaconBodies(ctx: BrowserContext, path: string): Promise<void> {
  await ctx.route((url) => url.pathname === path, (route) => route.continue());
}

/** The requests of a watch whose path is `path` (exact). */
export const requestsTo = (w: Watch, path: string, method = 'POST') =>
  w.requests.filter((r) => r.method === method && new URL(r.url).pathname === path);

/** A fresh context + page at the door (Arabic locale, Cairo time) with its watch. */
export async function freshPage(
  browser: Browser,
  opts: { viewport?: { width: number; height: number }; locale?: string; javaScriptEnabled?: boolean; platform?: string } = {},
): Promise<{ page: Page; ctx: BrowserContext; w: Watch }> {
  const ctx = await browser.newContext({
    locale: opts.locale ?? 'ar-EG', timezoneId: 'Africa/Cairo', viewport: opts.viewport ?? { width: 1440, height: 900 },
    javaScriptEnabled: opts.javaScriptEnabled ?? true,
  });
  const w = watch(ctx, opts.platform ?? DOOR.url);
  await ctx.addInitScript(() => { window.print = () => undefined; });
  return { page: await ctx.newPage(), ctx, w };
}

/* ---------------------------------------------------------------- the API, as a signed-in member */

/**
 * The API allows 10 sign-ins a minute per host and client address (auth.controller.ts LOGIN_LIMIT), and every request
 * through the door comes from 127.0.0.1. Every sign-in of the suites (UI and API, every spec file and worker) takes a
 * slot in this ledger first and waits while 9 were taken in the last minute, so no run ever meets the 429 (whose
 * failed request the browser would log as a console error).
 */
const LEDGER = resolve(ROOT, '.tmp/e2e-stack/sign-ins.json');
export async function signInSlot(origin: string): Promise<void> {
  const host = new URL(origin).host;
  for (;;) {
    let all: Record<string, number[]> = {};
    try {
      all = JSON.parse(readFileSync(LEDGER, 'utf8')) as Record<string, number[]>;
    } catch { /* first use */ }
    const now = Date.now();
    const recent = (all[host] ?? []).filter((t) => now - t < 61_000);
    if (recent.length < 9) {
      all[host] = [...recent, now];
      mkdirSync(dirname(LEDGER), { recursive: true });
      writeFileSync(LEDGER, JSON.stringify(all));
      return;
    }
    await new Promise((r) => setTimeout(r, 61_000 - (now - recent[0]!) + 250));
  }
}

/** Signs in through the UI (helpers/auth.ts loginAs) after taking a sign-in slot. */
export async function signIn(page: Page, baseUrl: string, login: string, password: string): Promise<AuthResponse> {
  await signInSlot(baseUrl);
  return loginAs(page, baseUrl, login, password);
}

/** Retries a request that the API's throttler refused (429), after its Retry-After (at most `tries` times). */
async function withThrottle(call: () => Promise<APIResponse>, tries = 4): Promise<APIResponse> {
  for (let i = 0; ; i++) {
    const res = await call();
    if (res.status() !== 429 || i >= tries) return res;
    const wait = Math.min(65, Number(res.headers()['retry-after'] ?? 15) || 15);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}

/** A JSON client of one host's API with a bearer token (platform owner / staff, or a center user). */
export class Api {
  private constructor(readonly ctx: APIRequestContext, readonly origin: string, private token: string, readonly auth: AuthResponse) {}

  /** Signs in through POST /api/auth/login (throttled 10 / min per host + ip: a 429 waits for Retry-After). */
  static async login(origin: string, login: string, password: string): Promise<Api> {
    const ctx = await pwRequest.newContext({ baseURL: origin, extraHTTPHeaders: { 'Accept-Language': 'ar' } });
    await signInSlot(origin);
    const res = await withThrottle(() => ctx.post(API.auth.login, { data: { login, password } }));
    expect(res.status(), `login as ${login} on ${origin}: ${await res.text()}`).toBe(200);
    const auth = (await res.json()) as AuthResponse;
    return new Api(ctx, origin, auth.accessToken, auth);
  }

  async raw(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<APIResponse> {
    return withThrottle(() => this.ctx.fetch(path, { method, data: body, headers: { Authorization: `Bearer ${this.token}`, ...headers } }));
  }

  async json<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    const res = await this.raw(method, path, body, headers);
    expect(res.ok(), `${method} ${path} → ${res.status()} ${await res.text()}`).toBe(true);
    return (res.status() === 204 ? null : await res.json()) as T;
  }

  /** A multipart POST (a media upload: `{original: {name, mimeType, buffer}, meta: '…'}`), the JSON answer. */
  async upload<T>(path: string, multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }>): Promise<T> {
    const res = await withThrottle(() => this.ctx.fetch(path, { method: 'POST', multipart, headers: { Authorization: `Bearer ${this.token}` } }));
    expect(res.ok(), `POST ${path} → ${res.status()} ${await res.text()}`).toBe(true);
    return (await res.json()) as T;
  }

  get<T>(path: string): Promise<T> { return this.json<T>('GET', path); }
  post<T>(path: string, body: unknown = {}): Promise<T> { return this.json<T>('POST', path, body); }
  put<T>(path: string, body: unknown, headers?: Record<string, string>): Promise<T> { return this.json<T>('PUT', path, body, headers); }
  patch<T>(path: string, body: unknown): Promise<T> { return this.json<T>('PATCH', path, body); }

  /** The records of an engine model matching a domain (fields optional). */
  async search<T = Record<string, unknown>>(model: string, body: Record<string, unknown> = {}): Promise<{ records: (T & { id: number })[]; total: number }> {
    return this.post(API.search(model), body);
  }

  async dispose(): Promise<void> {
    await this.ctx.dispose();
  }
}

const owners = new Map<string, Promise<Api>>();
/**
 * The platform owner of a target, signed in once per worker (the login throttle counts every sign-in) — on the console's
 * API origin (Phase 7: the console's own host at the door).
 */
export function ownerApi(t: Pick<Target, 'consoleOrigin' | 'ownerEmail' | 'ownerPassword'> = { consoleOrigin: DOOR.consoleOrigin, ownerEmail: DOOR.ownerEmail, ownerPassword: DOOR.ownerPassword }): Promise<Api> {
  if (!t.ownerEmail || !t.ownerPassword) throw new Error('no platform owner: set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD');
  const key = `${t.consoleOrigin}|${t.ownerEmail}`;
  let p = owners.get(key);
  if (!p) {
    p = Api.login(t.consoleOrigin, t.ownerEmail, t.ownerPassword);
    p.catch(() => owners.delete(key));
    owners.set(key, p);
  }
  return p;
}

/** One platform setting's value (owner). */
export async function getPlatformSetting<T>(api: Api, key: string): Promise<T> {
  return (await api.get<PlatformSettingDto>(API.platform.settings(key))).value as T;
}

/** Writes one platform setting (owner; GET for its version, then PUT {value, version}); returns the previous value. */
export async function setPlatformSetting<T>(api: Api, key: string, patch: (current: T) => T): Promise<T> {
  const cur = await api.get<PlatformSettingDto>(API.platform.settings(key));
  const before = cur.value as T;
  await api.put(API.platform.settings(key), { value: patch(before), version: cur.version });
  return before;
}

/** Signup mode + caps high enough that repeated e2e runs never fall back to assisted on the hourly cap. */
export async function setSignupMode(api: Api, mode: SignupMode): Promise<void> {
  await setPlatformSetting<{ mode: SignupMode; hourlyCap: number; dailyCap: number }>(api, 'signup', (v) => ({ ...v, mode, hourlyCap: 1000, dailyCap: 10_000 }));
}

/** A platform staff member of `role` (owner API), with the one-time password the API answers once. */
export async function createStaff(api: Api, role: PlatformRole, stamp: string = runStamp()): Promise<{ id: number; email: string; password: string; name: string }> {
  const email = `${role}-${stamp}@e2e.local`;
  const name = `E2E ${role} ${stamp}`;
  const r = await api.post<PlatformStaffCreateResponse>(API.platform.staff.create, { name, email, role });
  return { id: r.id, email, password: r.oneTimePassword, name };
}

export interface DoorCenter { tenantId: number; slug: string; url: string; ownerPhone: string; ownerE164: string; ownerPassword: string; nameAr: string }

/**
 * A center made by the platform owner's API (POST /api/platform/tenants), provisioned and active: its door URL and the
 * owner's sign-in. `planCode` standard = a 14-day trial, founding = free.
 */
export async function provisionCenter(api: Api, opts: { planCode?: 'standard' | 'founding'; slug?: string; nameAr?: string; nameEn?: string; platform?: string } = {}): Promise<DoorCenter> {
  const phone = uniqueMobile();
  const slug = opts.slug ?? uniqueSlug('qc');
  const nameAr = opts.nameAr ?? `مركز الاختبار ${slug.slice(-4)}`;
  const ownerPassword = 'Center-pw-2026';
  const made = await api.post<CreateTenantResponse>(API.platform.tenants, {
    slug, nameAr, ...(opts.nameEn ? { nameEn: opts.nameEn } : {}), ownerName: 'أ. هالة سمير', ownerPhone: phone.local, ownerPassword, subscription: { planCode: opts.planCode ?? 'standard' },
  });
  await expect.poll(async () => (await api.get<ProvisionStatus>(API.platform.tenantStatus(made.tenantId))).status, {
    message: `center ${slug} provisioned`, timeout: 90_000, intervals: [500, 1000, 2000],
  }).toBe('active');
  return { tenantId: made.tenantId, slug, url: centerAt(slug, opts.platform ?? DOOR.url), ownerPhone: phone.local, ownerE164: phone.e164, ownerPassword, nameAr };
}

/* ---------------------------------------------------------------- unique data, OTP codes */

let seq = 0;
/** A short unique stamp for this run (base 36 time + a counter). */
export function runStamp(): string {
  return `${Date.now().toString(36)}${(seq++).toString(36)}`;
}

/** A valid, unused-looking Egyptian mobile (01[0125] + 8 digits) and its E.164 form. */
export function uniqueMobile(): { local: string; e164: string } {
  const prefix = ['010', '011', '012', '015'][Math.floor(Math.random() * 4)]!;
  const digits = String((Date.now() * 7 + seq++ * 7919 + Math.floor(Math.random() * 1000)) % 100_000_000).padStart(8, '0');
  const local = `${prefix}${digits}`;
  return { local, e164: `+20${local.slice(1)}` };
}

/** Matches a mobile as the UI shows it (`011 7220 3227`, digits grouped). */
export const shownMobile = (local: string): RegExp => new RegExp(local.split('').join('[\\s\\u00a0\\u2009-]?'));

/** A valid center slug, unique for this run (SLUG_RE: a-z0-9 and -, 3–30, letter first). */
export function uniqueSlug(prefix = 'q'): string {
  return `${prefix}${runStamp()}`.slice(0, 30);
}

interface FakeOtp { at: string; phone: string; code: string; purpose: string; isResend: boolean }

/**
 * The newest OTP code sent to `e164` after `since` (ms), read from the fake Odoo's /__otp (the API's OTP_DELIVERY=log
 * posts every code there). Waits up to 15 s.
 */
export async function otpCode(e164: string, since: number, purpose?: string): Promise<string> {
  const ctx = await pwRequest.newContext();
  try {
    let found: FakeOtp | undefined;
    await expect.poll(async () => {
      const res = await ctx.get(`${DOOR.odooUrl}/__otp`);
      if (!res.ok()) return null;
      const all = (await res.json()) as FakeOtp[];
      found = all.filter((o) => o.phone === e164 && Date.parse(o.at) >= since - 1000 && (!purpose || o.purpose === purpose)).at(-1);
      return found?.code ?? null;
    }, { message: `an OTP code for ${e164} at ${DOOR.odooUrl}/__otp`, timeout: 15_000, intervals: [250, 500, 1000] }).toMatch(/^\d{6}$/);
    return found!.code;
  } finally {
    await ctx.dispose();
  }
}

/** How many OTP codes were sent to `e164` after `since` (resend checks). */
export async function otpCount(e164: string, since: number): Promise<number> {
  const ctx = await pwRequest.newContext();
  try {
    const all = (await (await ctx.get(`${DOOR.odooUrl}/__otp`)).json()) as FakeOtp[];
    return all.filter((o) => o.phone === e164 && Date.parse(o.at) >= since - 1000).length;
  } finally {
    await ctx.dispose();
  }
}
