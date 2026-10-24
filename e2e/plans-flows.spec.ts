/**
 * Phase 10 «باقتان ومساحة إضافية» end to end, across the groups (T1; docs/PHASE10-PLANS-PLAN.md §3.6 flows 1–12 and its
 * §4 T1 row; docs/CONTRACTS.md «Phase 10 — step 0» rules 1–5; docs/ODOO-ECMS-API.md v1.4 §24) on the billing e2e stack
 * in CART mode with the fake mediafish v1.4 (e2e/helpers/billing-stack.sh). Every money figure is the contract's, to the
 * piastre; every line the fake books is compared with ECMS's own line (`saasLineDescription`, the product of its price):
 *   0. (AR, 1440 · runs from p10-0) both plans are sold as ONE line: a Learning-plan trial pays 1,640 (ECMS-LRN-M); a v1.3
 *      mediafish takes the same order as a v1.3 request (`product_code`); with B1 a v1.4 one takes it as `lines`
 *   A. (AR, 1440) a trial on the Learning plan → pays the Basic plan: one line ECMS-STD-M × 1 at 1,140; paid during the
 *      trial → Basic is PENDING from the trial's end (D13), «التعلّم» kept until then
 *   B. (EN, 390) a trial → the Learning plan + 2 packs: LRN-M 1,640 + STG5-M 2 × 150 = 1,940 (EGP 1,940 on the page); the
 *      invoice booked in English; the packs pending from the trial's end
 *   C. (AR, 390) Basic → Learning mid-period (the 19th day of its month): the quote 500 × days left ÷ the month's days
 *      (200.00 for 12 of 30; review #4: the period is a calendar month, so the figure follows today's date) with its dates, a stale
 *      total → 409 change_quote_changed with the fresh quote, the `change` order (its prorated line, due today, valid to
 *      its Cairo day + 2), paid → Learning AT ONCE, the period not extended
 *   D. (EN, 1440) + a pack mid-period: 150 × days left ÷ the month's days (60.00 for 12 of 30); the limit 5 + 5 GiB; a
 *      downgrade is a renewal choice
 *   E. (AR, 1440) at the renewal: the pack removed, then Basic chosen (next plan, next quantities); the renewal paid early
 *      bills Basic alone (one line 1,140) and becomes PENDING from its first day
 *   F. (AR 390, EN 1440) the next period paid: changes refused `renewal_paid`; the page names the day they become possible
 *      («يمكنك الترقية أو إضافة مساحة بدءًا من …»)
 *   G. (AR, 1440) «حسب الباقة» ON: a paying Basic center has «التعلّم» while its grace runs («يستمر التعلّم في باقتك حتى
 *      …»), loses it the day after (404 learn_disabled; nothing deleted) and has it back with a new grace — data intact
 *   H. (AR, 1440) over the limit: an upload refused 409 learn_quota_exceeded {upsell: addon, owner: true}
 *   I. (AR, 1440) the console's set-plan at the renewal for ANOTHER plan → the center's next plan
 *   J. (EN, 390) a v1.3 mediafish: no packs (409 lines_unsupported), no change (`lines_unsupported`), a plan alone sold
 * 0 console errors on every page; no side scroll at 390.
 *
 * WHAT RUNS WHERE. The spec probes the stack: B1 (the billing view's `checkout.plans`), W1 (the plan choice on the
 * subscription page: TID.subscription.plans). Without W1 the Phase 10 choice is made through
 * B1's API and the order is paid on the existing cart pages; with W1 it is made on the page. On a branch where a group has
 * not landed yet set E2E_P10_PARTIAL=1: what needs it is SKIPPED (named in the report); without it (p10-int) a missing
 * group FAILS the spec. Flow 0 runs on p10-0 already.
 *
 * Run (the stack in cart mode; WebKit too with -c e2e/plans-flows.config.ts):
 *   e2e/helpers/billing-stack.sh up --cart
 *   E2E_PLATFORM_URL=http://ecms.localhost:<web> E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
 *   E2E_ODOO_URL=http://127.0.0.1:<fake> E2E_PLATFORM_DB=<the stack's platform DB> \
 *   npx playwright test --project=chromium e2e/plans-flows.spec.ts
 * It changes platform settings (billing: cart + its centers in the test list; learning: allCenters / byPlan) and puts
 * them back; it gives the Basic plan its prices (1,140 / 11,400) when the stack has none.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  API, LEARNING_PATHS, LEARNING_PLATFORM_PATHS, SAAS_STORAGE_ADDON, TID, addDays, saasLineDescription,
  type AuthResponse, type BootResponse, type CenterSubscriptionView, type CreateTenantResponse, type LearnQuotaExceededDetails,
  type LrnCourseDto, type PlatformSettingDto, type ProvisionStatus, type SaasCenterBillingView, type SaasChangeQuote, type SaasLineDto,
  type SaasOrderDto, type SaasOrderView, type SaasSubscriptionDetail, type SearchResponse,
} from '@ecms/shared';
import { PlatformApi, watchAccess, type AccessWatch } from './helpers/access.js';
import { switchLanguage } from './helpers/auth.js';
import { ENV, centerUrl } from './helpers/env.js';
import { daysAr, daysEn, egp, prorate, segmentOf } from './helpers/period-math.js';
import { bidiFree, pathIs, watchNetwork } from './helpers/ui.js';

const ODOO = (process.env['E2E_ODOO_URL'] ?? '').replace(/\/+$/, '');
const CONSOLE = (process.env['E2E_CONSOLE_URL'] ?? ENV.platformUrl).replace(/\/+$/, '');
const CONSOLE_API = new URL(CONSOLE).origin;
const PLATFORM_DB = process.env['E2E_PLATFORM_DB']?.trim() ?? '';
const PARTIAL = process.env['E2E_P10_PARTIAL'] === '1';
const ROOT = resolve(process.cwd());
const PASSWORD = 'Owner#2026p10';
const PACK = SAAS_STORAGE_ADDON;
const GiB = 1024 ** 3;
const BASIC = { code: 'standard', month: 1140, year: 11400, product: { month: 'ECMS-STD-M', year: 'ECMS-STD-Y' } } as const;
const LEARNING = { code: 'learning', month: 1640, year: 16400, product: { month: 'ECMS-LRN-M', year: 'ECMS-LRN-Y' } } as const;
const STORAGE = { month: 150, year: 1500, product: { month: 'ECMS-STG5-M', year: 'ECMS-STG5-Y' } } as const;

/** W1's test ids (TID.subscription.plans: the plan choice, the packs, the change and renewal dialogs, the lines, the grace). */
const W1 = TID.subscription.plans;

/* ------------------------------------------------------------------ the stack */

const fake = async <T>(path: string, body?: unknown): Promise<T> => {
  const res = await fetch(ODOO + path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect(res.ok, `fake mediafish ${path} → ${res.status}`).toBe(true);
  return (await res.json()) as T;
};

interface FakeOrderLine { product_code: string; description: { ar: string; en: string }; quantity: number; price_unit_gross: number; amount_gross: number; amount_untaxed: number; amount_tax: number }
interface FakeInvoiceLine { product_code: string; description: string; quantity: number; price_unit_gross: number; amount_total: number }
interface FakeOrder {
  ecms_order_ref: string; state: string; price_gross: number; period_start: string; period_end: string; due_date: string; expires_at: string;
  lines: FakeOrderLine[]; viaLines: boolean; invoice: { amount_total: number; lines?: FakeInvoiceLine[] } | null;
}
const fakeOrder = async (ref: string): Promise<FakeOrder> => {
  const o = (await fake<FakeOrder[]>('/__orders')).find((x) => x.ecms_order_ref === ref);
  expect(o, `the fake mediafish has order ${ref}`).toBeTruthy();
  return o!;
};
/** The create_order the fake received for an order (its data as sent: `lines` or `product_code`). */
const createCall = async (ref: string): Promise<Record<string, unknown>> => {
  const calls = await fake<{ data: Record<string, unknown>; code: number }[]>('/__calls?callname=create_order');
  const c = calls.filter((x) => x.data['ecms_order_ref'] === ref && x.code === 200).at(-1);
  expect(c, `create_order of ${ref}`).toBeTruthy();
  return c!.data;
};

/** SQL on the stack's platform DB (time travel only: a period's dates, a grace that ended) — like helpers/ops-alerts.ts. */
function psql(sql: string): string {
  if (!/^ecms_platform_[a-z0-9_]+$/.test(PLATFORM_DB)) throw new Error(`E2E_PLATFORM_DB must be ecms_platform_<name>, not «${PLATFORM_DB}»`);
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'ecms_app', '-d', PLATFORM_DB],
    { input: sql, encoding: 'utf8', timeout: 30_000 }).trim();
}

/** Cairo's calendar date, `days` from today. */
function cairoDay(days = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Flows C–F's paid month (midPeriod: today its 19th day) — its end, the days a change charges, the month's length. */
const SEG = segmentOf(cairoDay(-18), cairoDay());
/** The first day of the next period (the renewal paid in flow E). */
const NEXT = addDays(SEG.end, 1);
/** The flows' prorated figures over SEG: the upgrade Basic → Learning (1,640 − 1,140) and one storage pack (150). */
const UPGRADE = prorate(LEARNING.month - BASIC.month, SEG);
const PACK_PART = prorate(STORAGE.month, SEG);

/** A group that has not landed: skipped on a partial branch (E2E_P10_PARTIAL=1), a failure on p10-int. */
function needs(ok: boolean, what: string): void {
  if (ok) return;
  if (PARTIAL) test.skip(true, `${what} — not on this branch (E2E_P10_PARTIAL=1)`);
  throw new Error(`${what} is missing: run this spec on p10-int after the groups' merges (or set E2E_P10_PARTIAL=1 on a partial branch)`);
}

/* ------------------------------------------------------------------ centers and their owners */

interface Center { id: number; slug: string; url: string; phone: string }

async function createCenter(platform: PlatformApi, slug: string, phone: string, planCode?: string): Promise<Center> {
  const r = await platform.call<CreateTenantResponse>('POST', API.platform.tenants, {
    slug, nameAr: `مركز الباقات ${slug.slice(-4)}`, ownerName: 'أ. سلوى عادل', ownerPhone: phone, ownerPassword: PASSWORD,
    ...(planCode ? { subscription: { planCode } } : {}),
  });
  await expect.poll(async () => (await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(r.tenantId))).status, { timeout: 120_000 }).toBe('active');
  return { id: r.tenantId, slug, url: centerUrl(slug), phone };
}

/** The owner in a browser (its language and width) with an API session on the center host (the owner's token). */
class Owner {
  constructor(
    readonly c: Center,
    readonly page: Page,
    readonly ctx: BrowserContext,
    readonly watch: AccessWatch,
    private token: string,
  ) {}

  private get request(): APIRequestContext {
    return this.page.request;
  }

  /** Any answer (status and body): the refusals are part of the contract. */
  async call<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const go = () => this.request.fetch(this.c.url + path, { method, data: body, headers: { Authorization: `Bearer ${this.token}`, 'Accept-Language': 'ar' } });
    let res = await go();
    if (res.status() === 401) {
      const auth = await this.page.evaluate(async (url) => {
        const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'X-ECMS': '1' } });
        return r.status === 200 ? ((await r.json()) as { accessToken: string }) : null;
      }, API.auth.refresh);
      if (auth) this.token = auth.accessToken;
      res = await go();
    }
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
  boot = () => this.ok<BootResponse>('GET', API.boot);

  async close(): Promise<void> {
    expect(this.watch.errors, `console errors on ${this.c.slug}`).toEqual([]);
    await this.ctx.close();
  }
}

/**
 * Signs in on the login page and answers the access token: the login answer's, or — when the app navigated away before
 * its body could be read (the known «navigated away from» flake, P8-Q item 4) — a refresh with the session's cookie.
 */
async function signIn(page: Page, baseUrl: string, login: string, password: string): Promise<string> {
  await page.goto(`${baseUrl}/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  await page.getByTestId(TID.login.login).fill(login);
  await page.getByTestId(TID.login.password).fill(password);
  const response = page.waitForResponse((r) => pathIs(r.url(), API.auth.login) && r.request().method() === 'POST');
  await page.getByTestId(TID.login.submit).click();
  const res = await response;
  expect(res.ok(), `${login} signs in on ${baseUrl}: HTTP ${res.status()}`).toBe(true);
  const token = await res.json().then((a: AuthResponse) => a.accessToken, () => null);
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
  if (token) return token;
  const auth = await page.evaluate(async (url) => {
    const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'X-ECMS': '1' } });
    return r.status === 200 ? ((await r.json()) as { accessToken: string }) : null;
  }, API.auth.refresh);
  expect(auth?.accessToken, `a session for ${login}`).toBeTruthy();
  return auth!.accessToken;
}

async function ownerOf(browser: Browser, c: Center, opts: { lang?: 'ar' | 'en'; width?: number } = {}): Promise<Owner> {
  const w = opts.width ?? 1440;
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width: w, height: w < 600 ? 844 : 900 }, isMobile: w < 600, hasTouch: w < 600 });
  const watch = watchAccess(ctx);
  const page = await ctx.newPage();
  const net = watchNetwork(page);
  const token = await signIn(page, c.url, c.phone, PASSWORD);
  // the app settled (the shell or the paywall, its lazy chunks loaded): WebKit logs an import the next navigation
  // interrupts as a console error («Importing a module script failed»)
  // (the shell's user menu: at 390 the side menu is a closed drawer, hidden in WebKit)
  await expect(page.getByTestId(TID.shell.userMenu).or(page.getByTestId(TID.subscription.paywall)).first()).toBeVisible({ timeout: 30_000 });
  await net.quiet();
  if (opts.lang) await switchLanguage(page, opts.lang);
  return new Owner(c, page, ctx, watch, token);
}

const noSideScroll = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no side scroll').toBe(true);

/* ------------------------------------------------------------------ orders: choose, check against the fake, pay */

/** The billing details once (the API path; the page asks for them in its first «الاستمرار إلى الدفع»). */
async function details(o: Owner, lang: 'ar' | 'en'): Promise<void> {
  await o.ok('PUT', API.saas.subscriptionBilling.details, { legalName: `مركز الباقات ${o.c.slug.slice(-4)}`, phone: o.c.phone, email: 'billing@example.com', lang });
}

/**
 * The owner's choice at checkout (flow 1–2): on the page with W1 (the plan card, the packs, «الاستمرار إلى الدفع»), else
 * through B1's POST orders {period, planCode, addons} — then the order's checkout page either way. Returns its ref.
 */
async function checkout(o: Owner, choice: { planCode?: string; period?: 'month' | 'year'; packs?: number; lang: 'ar' | 'en' }, ui: boolean): Promise<string> {
  const p = o.page;
  if (ui) {
    await p.goto(`${o.c.url}/subscription`);
    await expect(p.getByTestId(TID.subscription.cart.continue)).toBeVisible({ timeout: 30_000 });
    if (choice.planCode) await p.getByTestId(W1.option(choice.planCode)).click();
    if (choice.period) await p.getByTestId(TID.subscription.period(choice.period)).check();
    if (choice.packs !== undefined) await p.getByTestId(W1.addonQty(PACK)).fill(String(choice.packs));
    const email = p.getByTestId(TID.subscription.detailsField('email'));
    if (await email.count()) await email.fill('billing@example.com');
    await p.getByTestId(TID.subscription.cart.continue).click();
  } else {
    await details(o, choice.lang);
    const v = await o.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.create, {
      period: choice.period ?? 'month', ...(choice.planCode ? { planCode: choice.planCode } : {}), ...(choice.packs !== undefined ? { addons: { [PACK]: choice.packs } } : {}),
    });
    await p.goto(`${o.c.url}/subscription/checkout/${v.order.ref}`);
  }
  await expect(p.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
  const ref = /\/subscription\/(?:checkout|pay|result)\/([0-9a-f-]{36})/.exec(p.url())?.[1] ?? '';
  expect(ref).toMatch(/^[0-9a-f-]{36}$/);
  return ref;
}

/** The order on the checkout page paid with myFawry (the fake's app pays it) → the result page says paid. */
async function payMyfawry(o: Owner, ref: string): Promise<void> {
  const p = o.page;
  if (!p.url().includes(`/subscription/checkout/${ref}`)) await p.goto(`${o.c.url}/subscription/checkout/${ref}`);
  await p.getByTestId(TID.subscription.cart.method('myfawry')).click();
  await p.getByTestId(TID.subscription.cart.methodNext).click();
  await p.getByTestId(TID.subscription.cart.myfawryStart).click();
  await expect(p.getByTestId(TID.subscription.cart.myfawryQr)).toHaveAttribute('src', /^data:image\//, { timeout: 45_000 });
  await fake('/__fawry/myfawry', { ref });
  await expect(p.getByTestId(TID.subscription.cart.resultState('paid'))).toBeVisible({ timeout: 60_000 });
}

/** The order on the checkout page paid at a Fawry outlet (its reference) → polled until paid. */
async function payReference(o: Owner, ref: string): Promise<void> {
  const p = o.page;
  if (!p.url().includes(`/subscription/checkout/${ref}`)) await p.goto(`${o.c.url}/subscription/checkout/${ref}`);
  await p.getByTestId(TID.subscription.cart.method('pay_at_fawry')).click();
  await p.getByTestId(TID.subscription.cart.methodNext).click();
  await p.getByTestId(TID.subscription.cart.issueReference).click();
  const number = p.getByTestId(TID.subscription.cart.referenceNumber);
  await expect(number).toBeVisible({ timeout: 45_000 });
  await fake('/__fawry/kiosk', { reference: await number.getAttribute('data-reference') });
  await expect(async () => {
    if (!p.url().includes('/subscription/result/')) {
      await p.getByTestId(TID.subscription.cart.refreshStatus).click();
      await expect(p).toHaveURL(new RegExp(`/subscription/result/${ref}`), { timeout: 5_000 });
    }
    await expect(p.getByTestId(TID.subscription.cart.resultState('paid'))).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 90_000, intervals: [11_000] });
}

/** ECMS's order (its lines: B1) by ref. */
const orderOf = async (o: Owner, ref: string): Promise<SaasOrderDto> => (await o.ok<SaasOrderView>('GET', API.saas.subscriptionOrders.order(ref))).order;

/**
 * The order's lines at the fake equal ECMS's (rule 3): the same products, quantities and unit prices in order, each
 * description = saasLineDescription() of ECMS's line, Σ = the order's total. `expected` = [product, quantity, unit].
 */
async function expectLines(o: Owner, ref: string, expected: [string, number, number][]): Promise<{ ecms: SaasLineDto[]; fake: FakeOrder }> {
  const order = await orderOf(o, ref);
  const f = await fakeOrder(ref);
  expect(f.lines.map((l) => [l.product_code, l.quantity, l.price_unit_gross])).toEqual(expected);
  expect(f.price_gross).toBe(order.amountGross);
  const ecms = order.lines ?? [];
  expect(ecms.map((l) => [l.productCode, l.quantity, l.unitGross])).toEqual(expected);
  ecms.forEach((l, i) => {
    expect(l.description).toEqual(saasLineDescription(l));
    expect(f.lines[i]!.description).toEqual(l.description);
  });
  // ECMS always sends lines to a v1.4 mediafish (never product_code), also for one line
  const sent = await createCall(ref);
  expect('lines' in sent && !('product_code' in sent), 'create_order with lines').toBe(true);
  return { ecms, fake: f };
}

/** A change refused: a quote's `blockedBy`, or a 409's `why` (plan_change_blocked). */
function whyBlocked(r: { status: number; body: unknown }): string | null {
  if (r.status === 200) return (r.body as SaasChangeQuote).available ? null : (r.body as SaasChangeQuote).blockedBy;
  return ((r.body as { details?: { why?: string } }).details?.why) ?? `HTTP ${r.status} ${(r.body as { code?: string }).code ?? ''}`;
}

/* ------------------------------------------------------------------ the run */

test.describe.serial('Phase 10: two plans and storage packs', () => {
  let platform: PlatformApi;
  let consolePage: Page;
  let caps = { b1: false, w1: false };
  const restore: (() => Promise<void>)[] = [];
  const stamp = Date.now().toString(36);
  let n = 0;
  const phone = () => `015${String((Date.now() + ++n * 7919) % 100_000_000).padStart(8, '0')}`;
  const centers: Center[] = [];
  /** the centers flows C–F follow, and G's */
  let paying: Center;
  let basic: Center;

  /** A center in the billing test list (billing is on for the listed centers only). */
  async function center(planCode?: string): Promise<Center> {
    const c = await createCenter(platform, `p10-${stamp}-${centers.length + 1}`, phone(), planCode);
    centers.push(c);
    const cur = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
    await platform.call('PUT', API.platform.settings('billing'), { value: { ...cur.value, testTenantIds: [...new Set([...cur.value.testTenantIds, c.id])] }, version: cur.version });
    return c;
  }

  /**
   * A center with a RUNNING paid period of `planCode` (a locked center pays its reactivation: a new period from today,
   * flow 2) — the plan in force (created on it), so it runs before B1 too. Pays at a Fawry outlet; checks the order's
   * one line at the fake (`lines` with B1, v1.3's `product_code` before it).
   */
  async function payingCenter(browser: Browser, planCode: typeof BASIC.code | typeof LEARNING.code): Promise<Center> {
    const plan = planCode === BASIC.code ? BASIC : LEARNING;
    const c = await center(planCode);
    await platform.forceState(c.id, 'locked');
    const o = await ownerOf(browser, c);
    await details(o, 'ar');
    const v = await o.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { period: 'month' });
    expect(v.order).toMatchObject({ kind: 'reactivation', amountGross: plan.month, periodStart: cairoDay() });
    if (caps.b1) await expectLines(o, v.order.ref, [[plan.product.month, 1, plan.month]]);
    else expect(await createCall(v.order.ref)).toMatchObject({ product_code: plan.product.month, price_gross: plan.month });
    await payReference(o, v.order.ref);
    await expect.poll(async () => (await o.view()).state, { timeout: 60_000 }).toBe('active');
    const view = await o.view();
    expect(view).toMatchObject({ plan: { code: planCode }, currentPeriodStart: cairoDay() });
    expect((await fakeOrder(v.order.ref)).invoice?.lines).toEqual([expect.objectContaining({ product_code: plan.product.month, quantity: 1, amount_total: plan.month })]);
    await o.close();
    return c;
  }

  /**
   * The subscription's period moved so that today is its 19th day: [today − 18, the end of that calendar month] (§3.7's
   * first example is 12 days of 30; review #4: a paid segment is one period of its price, so its length is the month's).
   */
  function midPeriod(c: Center): void {
    psql(`update subscriptions set current_period_start = '${SEG.start}', current_period_end = '${SEG.end}' where tenant_id = ${c.id};`);
  }

  test.beforeAll(async ({ browser }) => {
    test.skip(!ENV.platformEmail || !ENV.platformPassword || !ODOO, 'set E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD and E2E_ODOO_URL (e2e/helpers/billing-stack.sh)');
    const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width: 1440, height: 900 } });
    consolePage = await ctx.newPage();
    const token = await signIn(consolePage, CONSOLE, ENV.platformEmail!, ENV.platformPassword!);
    await expect(consolePage.getByTestId(TID.shell.sidebar)).toBeVisible();
    platform = new PlatformApi(consolePage.request, CONSOLE_API, token);

    // the Basic plan's prices (a fresh stack's DB has only the Learning plan's, from 0018)
    const plan = (await platform.call<SearchResponse>('POST', API.search('saas-plan'), { domain: ['code', '=', BASIC.code], fields: ['id'], limit: 1 })).records[0]!;
    const prices = await platform.call<SearchResponse>('POST', API.search('saas-plan-price'), { domain: { and: [['planId', '=', plan.id], ['active', '=', true]] }, fields: ['period'], limit: 5 });
    for (const period of ['month', 'year'] as const) {
      if (!prices.records.some((r) => r['period'] === period)) await platform.call('POST', API.m('saas-plan-price'), { planId: plan.id, period, amountGross: BASIC[period], active: true });
    }

    // billing on in CART mode; the learning setting as production has it (every center, by plan OFF) — both put back
    const billing = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
    await platform.call('PUT', API.platform.settings('billing'), { value: { ...billing.value, enabled: true, mode: 'cart' }, version: billing.version });
    restore.push(async () => {
      const now = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
      await platform.call('PUT', API.platform.settings('billing'), { value: billing.value, version: now.version });
    });
    const learning = await platform.call<PlatformSettingDto<'learning'>>('GET', API.platform.settings('learning'));
    await platform.call('PUT', API.platform.settings('learning'), { value: { ...learning.value, allCenters: true, byPlan: false }, version: learning.version });
    restore.push(async () => {
      const now = await platform.call<PlatformSettingDto<'learning'>>('GET', API.platform.settings('learning'));
      await platform.call('PUT', API.platform.settings('learning'), { value: learning.value, version: now.version });
    });
    // a v1.4 mediafish, read by a ping
    await fake('/__env', { lines: true, linesDrift: null, bookingDrift: 0 });
    await fake('/__callbacks', { hold: false });
    await platform.call('POST', API.platform.integrations.odooPing, {});
  });

  test.afterAll(async () => {
    for (const r of restore.reverse()) await r().catch(() => undefined);
    await fake('/__env', { lines: true }).catch(() => undefined);
    await platform?.call('POST', API.platform.integrations.odooPing, {}).catch(() => undefined);
    await consolePage?.context().close();
  });

  test('0. both plans are sold as one line (p10-0 onwards); a v1.3 mediafish takes it as product_code', async ({ browser }) => {
    test.setTimeout(6 * 60_000);
    const c = await center(LEARNING.code);
    const o = await ownerOf(browser, c);
    const bv = await o.billing();
    caps = { b1: Array.isArray(bv.checkout.plans), w1: false };
    await o.page.goto(`${c.url}/subscription`);
    await expect(o.page.getByTestId(TID.subscription.page)).toBeVisible();
    // the checkout card rendered (its billing view loaded) before W1's plan choice is looked for
    await expect(o.page.getByTestId(TID.subscription.cart.continue)).toBeVisible({ timeout: 30_000 });
    caps.w1 = (await o.page.getByTestId(W1.option(LEARNING.code)).count()) > 0;
    test.info().annotations.push({ type: 'groups', description: `B1 ${caps.b1 ? 'on' : 'absent'} · W1 ${caps.w1 ? 'on' : 'absent'}` });
    // on p10-int every group is in: the flows below take W1's page paths, never the API stand-ins
    if (!PARTIAL) {
      needs(caps.b1, 'B1 (the billing view\'s checkout.plans)');
      needs(caps.w1, 'W1 (the plan choice on the subscription page: TID.subscription.plans)');
    }

    // the Learning trial's price: 1,640 a month, VAT included
    expect(bv.checkout.periods).toEqual(expect.arrayContaining([expect.objectContaining({ period: 'month', amountGross: LEARNING.month })]));
    // a v1.3 mediafish first (the deploy state): a plan alone, as v1.3's product_code
    await fake('/__env', { lines: false });
    await platform.call('POST', API.platform.integrations.odooPing, {});
    const email = o.page.getByTestId(TID.subscription.detailsField('email'));
    await expect(o.page.getByTestId(TID.subscription.cart.continue)).toBeVisible({ timeout: 30_000 });
    if (await email.count()) await email.fill('billing@example.com');
    await o.page.getByTestId(TID.subscription.cart.continue).click();
    await expect(o.page.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
    expect(bidiFree(await o.page.getByTestId(TID.subscription.cart.amount).textContent())).toContain('1,640 ج.م');
    const ref = /\/subscription\/checkout\/([0-9a-f-]{36})/.exec(o.page.url())![1]!;
    const sent = await createCall(ref);
    expect(sent).toMatchObject({ product_code: LEARNING.product.month, price_gross: LEARNING.month });
    expect('lines' in sent).toBe(false);
    expect((await fakeOrder(ref)).lines).toMatchObject([{ product_code: LEARNING.product.month, quantity: 1, price_unit_gross: LEARNING.month, amount_gross: LEARNING.month }]);
    await noSideScroll(o.page);
    await payMyfawry(o, ref);
    expect((await fakeOrder(ref)).invoice).toMatchObject({ amount_total: LEARNING.month });
    await fake('/__env', { lines: true });
    await platform.call('POST', API.platform.integrations.odooPing, {});
    await o.close();

    // a locked Basic center pays its reactivation (one line, ECMS-STD-M) and its period is moved to the 19th day of its month:
    // flow C's center
    paying = await payingCenter(browser, BASIC.code);
    midPeriod(paying);
    const p = await ownerOf(browser, paying);
    await expect.poll(async () => (await p.view()).currentPeriodEnd, { timeout: 75_000 }).toBe(SEG.end);
    expect(await p.view()).toMatchObject({ state: 'active', plan: { code: BASIC.code }, currentPeriodStart: SEG.start });
    await p.close();
  });

  test('A. (AR, 1440) a trial on the Learning plan pays the Basic plan: one line; Basic pending from the trial\'s end', async ({ browser }) => {
    test.setTimeout(6 * 60_000);
    needs(caps.b1, 'B1 (the checkout\'s plans, POST orders {planCode})');
    const c = await center(); // B1: a new center is a Learning-plan trial
    const o = await ownerOf(browser, c);
    const view = await o.view();
    expect(view).toMatchObject({ state: 'trialing', plan: { code: LEARNING.code } });
    expect(view.planState?.entitlements).toMatchObject({ learning: true, video: true });
    const bv = await o.billing();
    // both plans offered with their prices; the trial's plan in force
    const plans = bv.checkout.plans!;
    expect(plans.map((p) => p.code).sort()).toEqual([LEARNING.code, BASIC.code].sort());
    expect(plans.find((p) => p.code === LEARNING.code)).toMatchObject({ current: true, entitlements: { learning: true }, includedStorageBytes: 5 * GiB });
    expect(plans.find((p) => p.code === BASIC.code)).toMatchObject({ current: false, entitlements: { learning: false } });
    expect(plans.find((p) => p.code === BASIC.code)!.prices).toEqual(expect.arrayContaining([{ period: 'month', amountGross: BASIC.month }, { period: 'year', amountGross: BASIC.year }]));
    expect(bv.checkout.linesSupported).toBe(true);
    const startsOn = bv.checkout.periodStart!;
    expect(startsOn).toBe(view.trialEndsAt);

    const ref = await checkout(o, { planCode: BASIC.code, period: 'month', lang: 'ar' }, caps.w1);
    expect(bidiFree(await o.page.getByTestId(TID.subscription.cart.amount).textContent())).toContain('1,140 ج.م');
    await expectLines(o, ref, [[BASIC.product.month, 1, BASIC.month]]);
    await payReference(o, ref);
    // paid during the trial: the Basic period starts when the trial ends; «التعلّم» stays until then (D13)
    await expect.poll(async () => (await o.view()).planState?.pendingPlan?.code, { timeout: 60_000 }).toBe(BASIC.code);
    const after = await o.view();
    expect(after.planState!.pendingPlan).toMatchObject({ code: BASIC.code, from: startsOn });
    expect(after.planState!.entitlements.learning).toBe(true);
    expect((await fakeOrder(ref)).invoice?.lines).toEqual([expect.objectContaining({ product_code: BASIC.product.month, quantity: 1, amount_total: BASIC.month })]);
    await noSideScroll(o.page);
    await o.close();
  });

  test('B. (EN, 390) a trial chooses the Learning plan + 2 packs: 1,940 in three products\' lines; the packs pending from the trial\'s end', async ({ browser }) => {
    test.setTimeout(6 * 60_000);
    needs(caps.b1, 'B1 (POST orders {planCode, addons})');
    const c = await center();
    const o = await ownerOf(browser, c, { lang: 'en', width: 390 });
    const bv = await o.billing();
    expect(bv.checkout.addons).toEqual([expect.objectContaining({ code: PACK, quantity: 0 })]);
    const ref = await checkout(o, { planCode: LEARNING.code, period: 'month', packs: 2, lang: 'en' }, caps.w1);
    expect(bidiFree(await o.page.getByTestId(TID.subscription.cart.amount).textContent())).toContain('EGP 1,940');
    if (caps.w1) {
      // the order's lines on the method list (W1's subscription-line-<n>): the plan, then the packs × 2
      await expect(o.page.getByTestId(W1.line(1))).toContainText('Learning plan');
      await expect.poll(async () => bidiFree(await o.page.getByTestId(W1.line(2)).innerText())).toMatch(/Extra learning storage 5 GB ×\s*2/);
    }
    await noSideScroll(o.page);
    const { ecms } = await expectLines(o, ref, [[LEARNING.product.month, 1, LEARNING.month], [STORAGE.product.month, 2, STORAGE.month]]);
    expect(ecms.map((l) => [l.kind, l.code, l.amountGross, l.prorated])).toEqual([['plan', LEARNING.code, 1640, false], ['addon', PACK, 300, false]]);
    await payMyfawry(o, ref);
    // the invoice booked at payment: one line per order line, in the partner's language (the billing details' — English
    // when the API path entered them)
    const lang = (await o.billing()).details?.lang ?? 'ar';
    if (!caps.w1) expect(lang).toBe('en');
    const inv = (await fakeOrder(ref)).invoice!;
    expect(inv.amount_total).toBe(1940);
    expect(inv.lines!.map((l) => [l.product_code, l.quantity, l.amount_total, l.description])).toEqual(ecms.map((l) => [l.productCode, l.quantity, l.amountGross, l.description[lang]]));
    // the trial keeps 5 GiB until its end; the packs are pending from the period's first day
    await expect.poll(async () => (await o.view()).planState?.addons.find((a) => a.code === PACK)?.pendingQuantity, { timeout: 60_000 }).toBe(2);
    const v = await o.view();
    expect(v.planState!.addons.find((a) => a.code === PACK)).toMatchObject({ quantity: 0, pendingQuantity: 2, pendingFrom: v.trialEndsAt });
    if (v.planState!.learningStorage) expect(v.planState!.learningStorage.limitBytes).toBe(5 * GiB);
    await noSideScroll(o.page);
    await o.close();
  });

  test('C. (AR, 390) Basic → Learning on the 19th day of its month: the prorated quote, a stale total refused, the change order paid → Learning at once', async ({ browser }) => {
    test.setTimeout(8 * 60_000);
    needs(caps.b1 && !!paying, 'B1 (change/quote, change)');
    const o = await ownerOf(browser, paying, { width: 390 });
    const before = await o.view();
    expect(before).toMatchObject({ state: 'active', plan: { code: BASIC.code }, currentPeriodEnd: SEG.end });
    expect(before.planState!.change).toEqual({ available: true, blockedBy: null });
    // the quote: (1,640 − 1,140) × days left ÷ the month's days (200.00 for 12 of 30) for [today, the period end]
    let quote!: SaasChangeQuote;
    await expect.poll(async () => {
      quote = await o.ok<SaasChangeQuote>('POST', API.saas.subscriptionOrders.changeQuote, { planCode: LEARNING.code });
      return quote.periodEnd;
    }, { timeout: 75_000 }).toBe(SEG.end);
    expect(quote).toMatchObject({ available: true, blockedBy: null, periodStart: cairoDay(), totalGross: UPGRADE, after: { planCode: LEARNING.code } });
    expect(quote.lines).toEqual([expect.objectContaining({
      kind: 'plan', code: LEARNING.code, productCode: LEARNING.product.month, quantity: 1, unitGross: UPGRADE, amountGross: UPGRADE, prorated: true,
      periodStart: cairoDay(), periodEnd: SEG.end, days: SEG.days, periodDays: SEG.periodDays,
    })]);
    expect(quote.lines[0]!.description.ar).toBe(`ترقية إلى باقة التعلّم — ${daysAr(SEG.days)} من ${cairoDay()} إلى ${SEG.end}`);

    // a total the page showed before the day or a price moved: 409 with the fresh quote, nothing created
    const stale = await o.call<{ code: string; details: { quote: SaasChangeQuote } }>('POST', API.saas.subscriptionOrders.change, { planCode: LEARNING.code, expectedGross: Math.round(UPGRADE * 100 - 1) / 100 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('change_quote_changed');
    expect(stale.body.details.quote.totalGross).toBe(UPGRADE);
    let ref: string;
    if (caps.w1) {
      await o.page.goto(`${paying.url}/subscription`);
      // «باقتك» on Basic: «ترقية إلى باقة التعلّم» (no «زيادة المساحة»: Basic sells no pack)
      await expect(o.page.getByTestId(W1.addStorage)).toHaveCount(0);
      await o.page.getByTestId(W1.change).click();
      await expect(o.page.getByTestId(W1.changeDialog)).toHaveAttribute('data-kind', 'upgrade');
      await expect(o.page.getByText('ترقية إلى باقة التعلّم').first()).toBeVisible();
      await expect(o.page.getByTestId(W1.changeLine(1))).toContainText(daysAr(SEG.days));
      await expect.poll(async () => bidiFree(await o.page.getByTestId(W1.changeTotal).textContent())).toContain(egp(UPGRADE, 'ar'));
      await noSideScroll(o.page);
      await o.page.getByTestId(W1.changeConfirm).click();
      await expect(o.page.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
      ref = /\/subscription\/checkout\/([0-9a-f-]{36})/.exec(o.page.url())![1]!;
      // the order's prorated line on the method list (W1's lines: subscription-line-<n>)
      await expect(o.page.getByTestId(W1.line(1))).toContainText('ترقية إلى باقة التعلّم');
      await expect(o.page.getByTestId(W1.line(1))).toContainText(daysAr(SEG.days));
    } else {
      const v = await o.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.change, { planCode: LEARNING.code, expectedGross: UPGRADE });
      ref = v.order.ref;
      await o.page.goto(`${paying.url}/subscription/checkout/${ref}`);
      await expect(o.page.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
    }
    const order = await orderOf(o, ref);
    expect(order).toMatchObject({ kind: 'change', amountGross: UPGRADE, periodStart: cairoDay(), periodEnd: SEG.end, dueDate: cairoDay() });
    const { fake: f } = await expectLines(o, ref, [[LEARNING.product.month, 1, UPGRADE]]);
    expect(f).toMatchObject({ period_start: cairoDay(), period_end: SEG.end, due_date: cairoDay() });
    expect(f.expires_at.slice(0, 10)).toBe(cairoDay(2)); // valid to the end of its Cairo day + 2 (§24.7)
    expect(bidiFree(await o.page.getByTestId(TID.subscription.cart.amount).textContent())).toContain(egp(UPGRADE, 'ar'));
    await payReference(o, ref);
    // at payment: the Learning plan at once, the period NOT extended, «التعلّم» by plan
    await expect.poll(async () => (await o.view()).plan.code, { timeout: 60_000 }).toBe(LEARNING.code);
    const after = await o.view();
    expect(after).toMatchObject({ state: 'active', currentPeriodEnd: SEG.end });
    expect(after.planState!.entitlements).toMatchObject({ learning: true, source: { learning: 'plan' } });
    expect(after.planState!.nextPlan).toBeNull();
    expect((await fakeOrder(ref)).invoice?.lines).toEqual([expect.objectContaining({ product_code: LEARNING.product.month, quantity: 1, price_unit_gross: UPGRADE, amount_total: UPGRADE })]);
    await noSideScroll(o.page);
    await o.close();
  });

  test('H. (AR, 1440) over the limit: the upload is refused with the upsell (addon, the owner); nothing else changes', async ({ browser }) => {
    test.setTimeout(4 * 60_000);
    needs(caps.b1 && !!paying, 'B1 (flow C\'s Learning center)');
    // a 10 MB limit for the center (the console's «الحدود»), then a 20 MB PDF
    await platform.call('PUT', LEARNING_PLATFORM_PATHS.tenantLimits(paying.id), { values: { learningStorageBytes: 10_000_000 }, reason: 'e2e: حد صغير لاختبار الامتلاء' });
    const o = await ownerOf(browser, paying);
    try {
      await expect.poll(async () => (await o.call('POST', LEARNING_PATHS.uploads, { kind: 'pdf', name: 'ملخص.pdf', bytes: 20_000_000, mime: 'application/pdf' })).status, { timeout: 75_000 }).toBe(409);
      const r = await o.call<{ code: string; details: LearnQuotaExceededDetails }>('POST', LEARNING_PATHS.uploads, { kind: 'pdf', name: 'ملخص.pdf', bytes: 20_000_000, mime: 'application/pdf' });
      expect(r.body.code).toBe('learn_quota_exceeded');
      expect(r.body.details).toMatchObject({ limit: 10_000_000, upsell: 'addon', owner: true });
      // a file that fits is still taken (the limit, not a lock) — then aborted (its reservation released)
      const small = await o.call<{ mediaId?: number; code?: string }>('POST', LEARNING_PATHS.uploads, { kind: 'pdf', name: 'صغير.pdf', bytes: 1_000_000, mime: 'application/pdf' });
      expect(small.body.code, JSON.stringify(small.body)).not.toBe('learn_quota_exceeded');
      if (small.body.mediaId) await o.call('DELETE', LEARNING_PATHS.upload(small.body.mediaId));
    } finally {
      await platform.call('PUT', LEARNING_PLATFORM_PATHS.tenantLimits(paying.id), { values: { learningStorageBytes: null }, reason: 'e2e: إلغاء الحد الصغير' });
    }
    await o.close();
  });

  test('D. (EN, 1440) a pack mid-period, prorated over the days left; the limit 5 + 5 GiB; a downgrade is a renewal choice', async ({ browser }) => {
    test.setTimeout(6 * 60_000);
    needs(caps.b1 && !!paying, 'B1 (flow C\'s center)');
    const o = await ownerOf(browser, paying, { lang: 'en' });
    // fewer / cheaper is refused now: a renewal choice
    expect(whyBlocked(await o.call('POST', API.saas.subscriptionOrders.changeQuote, { planCode: BASIC.code }))).toBe('downgrade');
    const quote = await o.ok<SaasChangeQuote>('POST', API.saas.subscriptionOrders.changeQuote, { addons: { [PACK]: 1 } });
    expect(quote).toMatchObject({ available: true, totalGross: PACK_PART, periodStart: cairoDay(), periodEnd: SEG.end, after: { planCode: LEARNING.code, addons: { [PACK]: 1 }, learningStorageBytes: 10 * GiB } });
    expect(quote.lines).toEqual([expect.objectContaining({ kind: 'addon', code: PACK, productCode: STORAGE.product.month, quantity: 1, unitGross: PACK_PART, amountGross: PACK_PART, days: SEG.days, periodDays: SEG.periodDays, prorated: true })]);
    let ref: string;
    if (caps.w1) {
      await o.page.goto(`${paying.url}/subscription`);
      // on the Learning plan the card offers «زيادة المساحة» (the dialog starts at one more pack); no upgrade left
      await expect(o.page.getByTestId(W1.change)).toHaveCount(0);
      await o.page.getByTestId(W1.addStorage).click();
      await expect(o.page.getByTestId(W1.changeDialog)).toHaveAttribute('data-kind', 'storage');
      await expect(o.page.getByTestId(W1.addonQty(PACK))).toHaveValue('1');
      // the packs set back to those in force: nothing to buy — the dialog's own block (subscription-change-quote-blocked)
      await o.page.getByTestId(W1.addonQty(PACK)).fill('0');
      await o.page.getByTestId(W1.addonQty(PACK)).blur();
      await expect(o.page.getByTestId(W1.quoteBlocked)).toHaveAttribute('data-why', 'nothing_to_change');
      await expect(o.page.getByTestId(W1.changeConfirm)).toBeDisabled();
      await o.page.getByTestId(W1.addonQty(PACK)).fill('1');
      await o.page.getByTestId(W1.addonQty(PACK)).blur();
      await expect.poll(async () => bidiFree(await o.page.getByTestId(W1.changeTotal).textContent())).toContain(egp(PACK_PART, 'en'));
      await expect(o.page.getByTestId(W1.changeLine(1))).toContainText(daysEn(SEG.days));
      await o.page.getByTestId(W1.changeConfirm).click();
      await expect(o.page.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
      ref = /\/subscription\/checkout\/([0-9a-f-]{36})/.exec(o.page.url())![1]!;
    } else {
      ref = (await o.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.change, { addons: { [PACK]: 1 }, expectedGross: PACK_PART })).order.ref;
    }
    await expectLines(o, ref, [[STORAGE.product.month, 1, PACK_PART]]);
    await payMyfawry(o, ref);
    await expect.poll(async () => (await o.view()).planState?.addons.find((a) => a.code === PACK)?.quantity, { timeout: 60_000 }).toBe(1);
    const v = await o.view();
    expect(v.currentPeriodEnd).toBe(SEG.end);
    expect(v.planState!.learningStorage).toMatchObject({ limitBytes: 10 * GiB, baseBytes: 5 * GiB, addonBytes: 5 * GiB });
    await o.close();
  });

  test('E. (AR, 1440) at the renewal: the pack removed, Basic chosen; the renewal paid early bills Basic alone, pending from its first day', async ({ browser }) => {
    test.setTimeout(6 * 60_000);
    needs(caps.b1 && !!paying, 'B1 (PUT renewal; flow C–D\'s center)');
    // Arabic again (D left the owner's language English: it is the member's own, kept by the API)
    const o = await ownerOf(browser, paying, { lang: 'ar' });
    if (caps.w1) {
      // «تغيير الباقة عند التجديد» (W1's renewal dialog): first the pack removed, then the Basic plan — each saved
      const p = o.page;
      await p.goto(`${paying.url}/subscription`);
      await p.getByTestId(W1.renewal).click();
      await expect(p.getByTestId(W1.renewalDialog)).toBeVisible();
      await expect(p.getByTestId(W1.renewalSave)).toBeDisabled();
      await p.getByTestId(W1.addonQty(PACK)).fill('0');
      await p.getByTestId(W1.addonQty(PACK)).blur();
      await expect.poll(async () => bidiFree(await p.getByTestId(W1.renewalPrice).innerText())).toContain('1,640');
      let put = p.waitForResponse((r) => r.request().method() === 'PUT' && pathIs(r.url(), API.saas.subscriptionBilling.renewal));
      await p.getByTestId(W1.renewalSave).click();
      expect((await put).status()).toBe(200);
      await expect(p.getByTestId(W1.renewalDialog)).toHaveCount(0);
      expect((await o.view()).planState!.addons.find((a) => a.code === PACK)).toMatchObject({ quantity: 1, nextQuantity: 0 });
      await p.getByTestId(W1.renewal).click();
      await p.getByTestId(W1.option(BASIC.code)).check();
      await expect(p.getByTestId(W1.warnStops)).toContainText('يتوقف التعلّم للمدرسين والطلاب');
      await expect.poll(async () => bidiFree(await p.getByTestId(W1.renewalPrice).innerText())).toContain('1,140');
      put = p.waitForResponse((r) => r.request().method() === 'PUT' && pathIs(r.url(), API.saas.subscriptionBilling.renewal));
      await p.getByTestId(W1.renewalSave).click();
      expect((await put).status()).toBe(200);
      await expect(p.getByTestId(W1.renewalDialog)).toHaveCount(0);
      await noSideScroll(p);
    } else {
      const removed = await o.ok<CenterSubscriptionView>('PUT', API.saas.subscriptionBilling.renewal, { addons: { [PACK]: 0 } });
      expect(removed.planState!.addons.find((a) => a.code === PACK)).toMatchObject({ quantity: 1, nextQuantity: 0 });
      await o.ok<CenterSubscriptionView>('PUT', API.saas.subscriptionBilling.renewal, { planCode: BASIC.code });
    }
    const downgraded = await o.view();
    expect(downgraded.planState!.nextPlan).toMatchObject({ code: BASIC.code });
    expect(downgraded.planState!.addons.find((a) => a.code === PACK)).toMatchObject({ quantity: 1, nextQuantity: 0 });
    expect(downgraded.plan.code).toBe(LEARNING.code); // in force until the renewal
    expect(downgraded.planState!.entitlements.learning).toBe(true);
    // a renewal with another plan's pack refused: Basic sells none
    const bad = await o.call<{ code: string; details?: { why?: string } }>('PUT', API.saas.subscriptionBilling.renewal, { addons: { [PACK]: 1 } });
    expect(bad.status).toBe(409);
    expect(bad.body.details?.why).toBe('addon_needs_plan');

    // the renewal (from the page's «الاستمرار إلى الدفع», or the one the lifecycle already offers): Basic, one line
    const bv = await o.billing();
    const ref = bv.openOrder?.kind === 'renewal'
      ? bv.openOrder.ref
      : (await o.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { period: 'month', planCode: BASIC.code })).order.ref;
    const order = await orderOf(o, ref);
    expect(order).toMatchObject({ kind: 'renewal', amountGross: BASIC.month, periodStart: NEXT });
    await expectLines(o, ref, [[BASIC.product.month, 1, BASIC.month]]);
    await payReference(o, ref);
    await expect.poll(async () => (await o.view()).planState?.pendingPlan?.code, { timeout: 60_000 }).toBe(BASIC.code);
    const v = await o.view();
    expect(v.planState!.pendingPlan).toMatchObject({ code: BASIC.code, from: NEXT });
    expect(v.planState!.addons.find((a) => a.code === PACK)).toMatchObject({ quantity: 1, pendingQuantity: 0, pendingFrom: NEXT });
    expect(v.plan.code).toBe(LEARNING.code);
    await o.close();
  });

  test('F. (AR 390, EN 1440) the next period paid: changes refused `renewal_paid`, the page names the day', async ({ browser }) => {
    test.setTimeout(4 * 60_000);
    needs(caps.b1 && !!paying, 'B1 (flow E\'s center)');
    const ar = await ownerOf(browser, paying, { width: 390, lang: 'ar' });
    expect(whyBlocked(await ar.call('POST', API.saas.subscriptionOrders.changeQuote, { addons: { [PACK]: 2 } }))).toBe('renewal_paid');
    expect((await ar.view()).planState!.change).toEqual({ available: false, blockedBy: 'renewal_paid' });
    const refused = await ar.call<{ code: string; details?: { why?: string } }>('POST', API.saas.subscriptionOrders.change, { addons: { [PACK]: 2 }, expectedGross: 0 });
    expect(refused.status).toBe(409);
    if (caps.w1) {
      await ar.page.goto(`${paying.url}/subscription`);
      // the card's block names the day (data-why renewal_paid); neither change is offered
      await expect(ar.page.getByTestId(W1.changeBlocked)).toHaveAttribute('data-why', 'renewal_paid');
      await expect(ar.page.getByTestId(W1.changeBlocked)).toContainText('يمكنك الترقية أو إضافة مساحة بدءًا من');
      await expect(ar.page.getByTestId(W1.change)).toHaveCount(0);
      await expect(ar.page.getByTestId(W1.addStorage)).toHaveCount(0);
      await noSideScroll(ar.page);
      const en = await ownerOf(browser, paying, { lang: 'en' });
      await en.page.goto(`${paying.url}/subscription`);
      await expect(en.page.getByTestId(W1.changeBlocked)).toHaveAttribute('data-why', 'renewal_paid');
      const shown = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${NEXT}T12:00:00Z`));
      await expect.poll(async () => bidiFree(await en.page.getByTestId(W1.changeBlocked).innerText())).toContain(`You can upgrade or add storage from ${shown}`);
      await en.close();
    }
    await ar.close();
  });

  test('G. (AR, 1440) «حسب الباقة» ON: a Basic center keeps «التعلّم» through its grace, loses it the day after, data kept', async ({ browser }) => {
    test.setTimeout(8 * 60_000);
    needs(caps.b1, 'B1 (the learning-grace override, planState) and B2 (entitlements)');
    basic = await payingCenter(browser, BASIC.code);
    const o = await ownerOf(browser, basic);
    // by plan OFF (the deploy): Phase 9's rule — every center
    expect((await o.boot()).learning?.available).toBe(true);
    const course = await o.ok<LrnCourseDto>('POST', LEARNING_PATHS.courses, { title: { ar: 'مقرر يبقى بعد الإيقاف', en: 'A course kept' } });

    const setLearning = async (byPlan: boolean) => {
      const cur = await platform.call<PlatformSettingDto<'learning'>>('GET', API.platform.settings('learning'));
      await platform.call('PUT', API.platform.settings('learning'), { value: { ...cur.value, allCenters: true, byPlan }, version: cur.version });
    };
    const learningOn = async () => (await o.boot()).learning?.available === true;
    await setLearning(true);
    try {
      // the switch never cuts a center at once (the second review, F2): the Basic center keeps «التعلّم» 14 days at least
      expect((await o.view()).planState).toMatchObject({ learningGraceUntil: cairoDay(14), entitlements: { learning: true, source: { learning: 'grace' } } });
      expect(await learningOn()).toBe(true);
      // the console ends that grace: a Basic center without a grace has no «التعلّم» (the limits cache ≤ 60 s)
      await platform.call('POST', API.platform.subscriptions.action(basic.id, 'learning-grace'), { learningGraceUntil: null, reason: 'e2e: بلا مهلة' });
      await expect.poll(learningOn, { timeout: 90_000, intervals: [3_000] }).toBe(false);
      expect((await o.call<{ code: string }>('GET', LEARNING_PATHS.courses)).body).toMatchObject({ code: 'learn_disabled' });
      // the console grants a grace until today + 3 (the migration's grace for an existing payer)
      await platform.call('POST', API.platform.subscriptions.action(basic.id, 'learning-grace'), { learningGraceUntil: cairoDay(3), reason: 'e2e: مهلة التعلّم' });
      await expect.poll(learningOn, { timeout: 90_000, intervals: [3_000] }).toBe(true);
      const v = await o.view();
      expect(v.planState).toMatchObject({ learningGraceUntil: cairoDay(3), entitlements: { learning: true, source: { learning: 'grace' } } });
      if (caps.w1) {
        // the shell's banner (data-kind learningGrace) on any page but the subscription page, then «باقتك»'s note
        await o.page.goto(`${basic.url}/`);
        const banner = o.page.getByTestId(TID.subscription.banner);
        await expect(banner).toHaveAttribute('data-kind', 'learningGrace', { timeout: 30_000 });
        await expect(banner).toContainText('يستمر التعلّم في باقتك حتى');
        await o.page.goto(`${basic.url}/subscription`);
        await expect(o.page.getByTestId(W1.learningGrace)).toContainText('يستمر التعلّم في باقتك حتى');
      }
      // the grace ends (its last day was yesterday): «التعلّم» off from today — nothing deleted
      psql(`update subscriptions set learning_grace_until = '${cairoDay(-1)}' where tenant_id = ${basic.id};`);
      await expect.poll(learningOn, { timeout: 90_000, intervals: [3_000] }).toBe(false);
      const off = await o.call<{ code: string }>('GET', LEARNING_PATHS.course(course.id));
      expect(off.status).toBe(404);
      expect(off.body.code).toBe('learn_disabled');
      expect((await o.view()).planState).toMatchObject({ learningGraceUntil: cairoDay(-1), entitlements: { learning: false } });
      await o.page.goto(`${basic.url}/`);
      await expect(o.page.getByTestId(TID.shell.sidebar)).toBeVisible();
      await expect(o.page.getByTestId(TID.shell.sidebar).getByText('التعلّم', { exact: true })).toHaveCount(0);
      // a new grace: back, with the course as it was
      await platform.call('POST', API.platform.subscriptions.action(basic.id, 'learning-grace'), { learningGraceUntil: cairoDay(1), reason: 'e2e: مهلة جديدة' });
      await expect.poll(learningOn, { timeout: 90_000, intervals: [3_000] }).toBe(true);
      expect((await o.ok<LrnCourseDto>('GET', LEARNING_PATHS.course(course.id))).title.ar).toBe('مقرر يبقى بعد الإيقاف');
    } finally {
      await setLearning(false);
    }
    await o.close();
  });

  test('I. (AR, 1440) the console schedules ANOTHER plan at the renewal (set-plan when=renewal)', async ({ browser }) => {
    test.setTimeout(4 * 60_000);
    needs(caps.b1 && !!basic, 'B1 (set-plan at the renewal for another plan; flow G\'s Basic center)');
    await platform.call('POST', API.platform.subscriptions.action(basic.id, 'set-plan'), { planCode: LEARNING.code, period: 'month', when: 'renewal', reason: 'e2e: الترقية عند التجديد' });
    // the console's detail: {subscription, events}
    const sub = (await platform.call<SaasSubscriptionDetail>('GET', API.platform.subscriptions.get(basic.id))).subscription;
    expect(sub.planState?.nextPlan).toMatchObject({ code: LEARNING.code });
    const o = await ownerOf(browser, basic);
    const v = await o.view();
    expect(v.plan.code).toBe(BASIC.code);
    expect(v.planState!.nextPlan).toMatchObject({ code: LEARNING.code });
    if (!PARTIAL) {
      // W2's subscription panel names the next plan
      await consolePage.goto(`${CONSOLE}/m/tenant/${basic.id}`);
      await expect(consolePage.getByText('باقة التعلّم').first()).toBeVisible({ timeout: 30_000 });
    }
    await o.close();
  });

  test('J. (EN, 390) a v1.3 mediafish: packs and changes not offered (lines_unsupported); a plan alone is still sold', async ({ browser }) => {
    test.setTimeout(6 * 60_000);
    needs(caps.b1, 'B1 (linesSupported, lines_unsupported)');
    await fake('/__env', { lines: false });
    await platform.call('POST', API.platform.integrations.odooPing, {});
    try {
      const c = await center();
      const o = await ownerOf(browser, c, { lang: 'en', width: 390 });
      await expect.poll(async () => (await o.billing()).checkout.linesSupported, { timeout: 60_000 }).toBe(false);
      await details(o, 'en');
      const packs = await o.call<{ code: string }>('POST', API.saas.subscriptionOrders.create, { period: 'month', planCode: LEARNING.code, addons: { [PACK]: 1 } });
      expect(packs.status).toBe(409);
      expect(packs.body.code).toBe('lines_unsupported');
      if (caps.w1) {
        await o.page.goto(`${c.url}/subscription`);
        await expect(o.page.getByTestId(TID.subscription.cart.continue)).toBeVisible({ timeout: 30_000 });
        await expect(o.page.getByTestId(W1.addonQty(PACK))).toHaveCount(0);
        await noSideScroll(o.page);
      }
      const ref = await checkout(o, { planCode: LEARNING.code, period: 'month', lang: 'en' }, caps.w1);
      const sent = await createCall(ref);
      expect(sent).toMatchObject({ product_code: LEARNING.product.month, price_gross: LEARNING.month });
      expect('lines' in sent).toBe(false);
      await payMyfawry(o, ref);
      await o.close();
      // a paying Basic center (G's, its period running, nothing pending): no mid-period change against a v1.3 mediafish
      if (basic) {
        const p = await ownerOf(browser, basic);
        expect(whyBlocked(await p.call('POST', API.saas.subscriptionOrders.changeQuote, { planCode: LEARNING.code }))).toBe('lines_unsupported');
        expect((await p.view()).planState!.change).toEqual({ available: false, blockedBy: 'lines_unsupported' });
        await p.close();
      }
    } finally {
      await fake('/__env', { lines: true });
      await platform.call('POST', API.platform.integrations.odooPing, {});
    }
  });
});
