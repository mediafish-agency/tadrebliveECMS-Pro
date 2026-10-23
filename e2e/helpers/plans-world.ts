/**
 * Phase 10 «باقتان ومساحة إضافية» — e2e worlds on the REAL API (integration): centers in the states the owner's and the
 * console's Phase 10 screens need, reached the way production reaches them — the console's create / «فرض حالة» /
 * overrides, the owner's own orders (POST orders, change, PUT renewal) paid through the fake Fawry of the fake mediafish
 * v1.4 — plus two things no API offers: time travel on the stack's platform DB (a paid period moved so that today is its
 * 19th day — a calendar month, as T1's plans-flows does) and a filler row in a center's `lrn_media` (a learning storage of 9.6 GB
 * without uploading 9.6 GB).
 *
 * The stack: e2e/helpers/billing-stack.sh up --cart (the API, `ng serve`, the fake mediafish with its callbacks wired and
 * its keys stored). Env: E2E_PLATFORM_URL, E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD, E2E_ODOO_URL (the fake),
 * E2E_PLATFORM_DB (the stack's platform DB: the time travel and the filler).
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, type APIRequestContext } from '@playwright/test';
import {
  API, SAAS_STORAGE_ADDON,
  type AuthResponse, type CenterSubscriptionView, type CreateTenantResponse, type PlatformSettingDto, type ProvisionStatus, type SaasCenterBillingView,
  type SaasOrderView, type SaasPayStep, type SearchResponse,
} from '@ecms/shared';
import type { PlatformApi } from './access.js';
import { centerUrl } from './env.js';
import { segmentOf, type Segment } from './period-math.js';

export const ODOO = (process.env['E2E_ODOO_URL'] ?? '').replace(/\/+$/, '');
export const PLATFORM_DB = process.env['E2E_PLATFORM_DB']?.trim() ?? '';
export const GiB = 1024 ** 3;
const ROOT = resolve(process.cwd());

/** Whether the stack this file needs is configured (the fake mediafish and the platform DB). */
export const worldReady = (): boolean => !!ODOO && /^ecms_platform_[a-z0-9_]+$/.test(PLATFORM_DB);

/** Cairo's calendar date, `days` from today. */
export function cairoDay(days = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** SQL on a database of the docker Postgres (the stack's platform DB, or a center's): setup only. */
function sqlOn(database: string, sql: string): string {
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'ecms_app', '-d', database],
    { input: sql, encoding: 'utf8', timeout: 30_000 }).trim();
}

/** SQL on the stack's platform DB (time travel only). */
export function platformSql(sql: string): string {
  if (!/^ecms_platform_[a-z0-9_]+$/.test(PLATFORM_DB)) throw new Error(`E2E_PLATFORM_DB must be ecms_platform_<name>, not «${PLATFORM_DB}»`);
  return sqlOn(PLATFORM_DB, sql);
}

/** The fake mediafish's control endpoints (docs/ODOO-ECMS-API.md §22.5, §23.7, §24.8). */
export async function fake<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(ODOO + path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect(res.ok, `fake mediafish ${path} → ${res.status}`).toBe(true);
  return (await res.json()) as T;
}

export interface WorldCenter { id: number; slug: string; url: string; phone: string; password: string }

let seq = 0;
/** A unique Egyptian mobile (015…) for a center's owner. */
export const worldPhone = (): string => `015${String((Date.now() + ++seq * 7919) % 100_000_000).padStart(8, '0')}`;

/**
 * Billing ON in cart mode (as production runs it), the Basic plan's prices (1,140 / 11,400: a fresh stack has only the
 * Learning plan's and the pack's, from 0018), a v1.4 mediafish read by a ping. Answers what puts the setting back.
 */
export async function billingWorld(platform: PlatformApi): Promise<() => Promise<void>> {
  const plan = (await platform.call<SearchResponse>('POST', API.search('saas-plan'), { domain: ['code', '=', 'standard'], fields: ['id'], limit: 1 })).records[0]!;
  const prices = await platform.call<SearchResponse>('POST', API.search('saas-plan-price'), { domain: { and: [['planId', '=', plan.id], ['active', '=', true]] }, fields: ['period'], limit: 5 });
  for (const [period, amountGross] of [['month', 1140], ['year', 11400]] as const) {
    if (!prices.records.some((r) => r['period'] === period)) await platform.call('POST', API.m('saas-plan-price'), { planId: plan.id, period, amountGross, active: true });
  }
  const billing = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
  await platform.call('PUT', API.platform.settings('billing'), { value: { ...billing.value, enabled: true, mode: 'cart' }, version: billing.version });
  await fake('/__env', { lines: true, linesDrift: null });
  await fake('/__callbacks', { hold: false });
  await platform.call('POST', API.platform.integrations.odooPing, {});
  return async () => {
    const now = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
    await platform.call('PUT', API.platform.settings('billing'), { value: billing.value, version: now.version });
  };
}

/** A center (its plan: the console's create with `subscription.planCode`; none = a Learning-plan trial), in the billing test list. */
export async function worldCenter(platform: PlatformApi, slug: string, planCode?: string): Promise<WorldCenter> {
  const phone = worldPhone();
  const password = 'Owner#2026p10w';
  const r = await platform.call<CreateTenantResponse>('POST', API.platform.tenants, {
    slug, nameAr: 'مركز النور التعليمي', ownerName: 'أ. أحمد سالم', ownerPhone: phone, ownerPassword: password, ...(planCode ? { subscription: { planCode } } : {}),
  });
  await expect.poll(async () => (await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(r.tenantId))).status, { timeout: 120_000 }).toBe('active');
  const cur = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
  await platform.call('PUT', API.platform.settings('billing'), { value: { ...cur.value, testTenantIds: [...new Set([...cur.value.testTenantIds, r.tenantId])] }, version: cur.version });
  return { id: r.tenantId, slug, url: centerUrl(slug), phone, password };
}

/** The center owner's API (a login on the center host; any answer: the refusals are part of the contract). */
export class OwnerApi {
  private constructor(private readonly request: APIRequestContext, readonly c: WorldCenter, private readonly token: string) {}

  static async login(request: APIRequestContext, c: WorldCenter): Promise<OwnerApi> {
    const res = await request.fetch(c.url + API.auth.login, { method: 'POST', data: { login: c.phone, password: c.password }, headers: { 'X-ECMS': '1' } });
    expect(res.ok(), `the owner of ${c.slug} signs in: HTTP ${res.status()} ${await res.text()}`).toBe(true);
    return new OwnerApi(request, c, ((await res.json()) as AuthResponse).accessToken);
  }

  async call<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const res = await this.request.fetch(this.c.url + path, { method, data: body, headers: { Authorization: `Bearer ${this.token}`, 'Accept-Language': 'ar', 'X-ECMS': '1' } });
    const text = await res.text();
    return { status: res.status(), body: (text ? JSON.parse(text) : null) as T };
  }

  async ok<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    const r = await this.call<T>(method, path, body);
    expect(r.status, `${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`).toBeLessThan(300);
    return r.body;
  }

  view = () => this.ok<CenterSubscriptionView>('GET', API.saas.subscription);
  billing = () => this.ok<SaasCenterBillingView>('GET', API.saas.subscriptionBilling.view);

  /** The billing details once (the checkout asks for them before the first order). */
  async details(lang: 'ar' | 'en' = 'ar'): Promise<void> {
    await this.ok('PUT', API.saas.subscriptionBilling.details, { legalName: `مركز النور ${this.c.slug.slice(-4)}`, phone: this.c.phone, email: 'billing@example.com', lang });
  }

  /** An order paid at a Fawry outlet: its reference, the fake's kiosk, then polled until ECMS applied it. */
  async pay(ref: string): Promise<void> {
    const step = await this.ok<SaasPayStep>('POST', API.saas.subscriptionOrders.payReference(ref), {});
    expect(step.step, JSON.stringify(step)).toBe('reference');
    await fake('/__fawry/kiosk', { reference: (step as Extract<SaasPayStep, { step: 'reference' }>).reference });
    await expect.poll(async () => (await this.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.poll(ref), {})).order.state, { timeout: 60_000, intervals: [1_000, 2_000, 5_000] })
      .toBe('paid');
  }
}

/**
 * A center with a RUNNING paid period of `planCode` (+ `packs` storage packs in force): created on the plan, locked by the
 * console, then its reactivation ordered and paid by the owner — a new period from today with the plan and the packs at
 * once (decision 4) — and, with `midPeriod`, moved so that today is its 19th day (midPeriod: a calendar month).
 */
export async function paidCenter(platform: PlatformApi, request: APIRequestContext, slug: string, o: { planCode: 'standard' | 'learning'; packs?: number; midPeriod?: boolean }): Promise<{ c: WorldCenter; owner: OwnerApi }> {
  const c = await worldCenter(platform, slug, o.planCode);
  await platform.forceState(c.id, 'locked');
  const owner = await OwnerApi.login(request, c);
  await owner.details();
  const v = await owner.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.create, {
    period: 'month', planCode: o.planCode, ...(o.packs ? { addons: { [SAAS_STORAGE_ADDON]: o.packs } } : {}),
  });
  expect(v.order.kind).toBe('reactivation');
  await owner.pay(v.order.ref);
  await expect.poll(async () => (await owner.view()).state, { timeout: 60_000 }).toBe('active');
  if (o.midPeriod) await midPeriod(c.id);
  return { c, owner };
}

/** The paid month that starts `startDays` from today (today its 19th day by default) — see midPeriod. */
export const midSegment = (startDays = -18): Segment => segmentOf(cairoDay(startDays), cairoDay());

/**
 * The subscription's paid period moved so that it started `startDays` from today (today its 19th day by default) and
 * ends with that calendar month (review #4: a paid segment is one period of its price — the API refuses a change on
 * any other); answers the segment (its end, the days a change charges, the month's length).
 */
export async function midPeriod(tenantId: number, startDays = -18): Promise<Segment> {
  const seg = midSegment(startDays);
  platformSql(`update subscriptions set current_period_start = '${seg.start}', current_period_end = '${seg.end}' where tenant_id = ${tenantId};`);
  return seg;
}

/** The center's learning files take `bytes` (one ready image row: the storage the screens read; no file behind it). */
export function fillLearningStorage(tenantId: number, bytes: number): void {
  const db = platformSql(`select db_name from tenants where id = ${tenantId};`);
  if (!/^ecms_t_[a-z0-9_]+$/.test(db)) throw new Error(`a center database name, not «${db}»`);
  sqlOn(db, `delete from lrn_media where title = 'e2e-filler';
    insert into lrn_media (kind, status, title, mime, sha256, stored_bytes) values ('image', 'ready', 'e2e-filler', 'image/webp', repeat('e', 64), ${Math.round(bytes)});`);
}
