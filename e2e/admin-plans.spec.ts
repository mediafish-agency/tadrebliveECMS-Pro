/**
 * Phase 10 (W2) — the console's two plans and storage add-ons (docs/PHASE10-PLANS-PLAN.md §3.6 flow 12), on the dev
 * setup (the chromium project: `ng serve` + the API; E2E_PLATFORM_URL / E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD):
 *  1. «الباقات والأسعار»: each card says what the plan includes (Basic: no «التعلّم»; Learning: «التعلّم» + 5 GB +
 *     protected video) and «الإضافات» lists the storage pack with its prices per pack;
 *  2. a plan's «ما تشمله الباقة»: protected video saved off and on again (the PATCH carries `entitlements`), the Basic
 *     plan's video switch disabled; a new price proposes its own mediafish product code (ECMS-LRN-M / -Y), required;
 *  3. the add-on page: what a pack raises (5 GB, «التعلّم», fixed), its prices with their codes, the preview;
 *  4. the wizard: a Learning-plan trial by default, a Basic-plan trial chosen — the center is on `standard`;
 *  5. the center page on the REAL API (integration; W2 first ran it on browser-side stand-ins of B1 / B2's answers):
 *     a paying Basic center — «استمرار التعلّم» through the dialog (its period's end), the plan chosen for the renewal;
 *     the wizard's Basic trial that paid the Learning plan + 2 packs early (pending from the trial's end); a paying
 *     Learning center with 2 packs, 6.5 GB of learning files and one pack fewer at the renewal — «الباقة وما تشمله»,
 *     the packs, the storage meter and the limits' `addon` source (e2e/helpers/plans-world.ts builds them: the
 *     owner's orders paid through the fake Fawry, a learning-storage filler);
 *  6. an order and its mirror invoice with lines (a real `change`: Basic → Learning on the 19th day of its month with 2
 *     packs, prorated over the days left — 200.00 + 120.00 = 320.00 for 12 of 30 — paid);
 *  7. Settings › «التعلّم» › «حسب الباقة»: on asks with the number of centers that lose «التعلّم», saves byPlan, the
 *     wording follows; off asks again; put back after.
 * Every page: axe 0 serious / critical at 1440 and 390 px, Arabic and English; no sideways scroll at 390; no console
 * error. Everything it changes is put back (the plan's entitlements, the learning setting, billing).
 * Runs on the billing stack (e2e/helpers/billing-stack.sh up --cart: payments need the fake mediafish's keys and
 * callbacks, which the front door's stack.sh does not set up): E2E_ODOO_URL, E2E_PLATFORM_DB as plans-world.ts says.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API, LRN_TID, SAAS_STORAGE_ADDON, TID,
  type LearningPlatformSetting, type SaasChangeQuote, type SaasOrderView, type SaasSubscriptionDetail, type SearchResponse,
} from '@ecms/shared';
import { PlatformApi } from './helpers/access.js';
import { centerUrl } from './helpers/env.js';
import { freshPage, getPlatformSetting, ownerApi, setPlatformSetting, signIn, target, uniqueMobile, uniqueSlug, type Api, type Target, type Watch } from './helpers/door.js';
import { GiB, OwnerApi, billingWorld, fillLearningStorage, midSegment, paidCenter, worldReady, type WorldCenter } from './helpers/plans-world.js';
import { prorate, sumEgp } from './helpers/period-math.js';
import { switchLanguage } from './helpers/auth.js';
import { axeCheck, expectNoSideScroll } from './learning-staff-setup.js';

test.describe.configure({ mode: 'serial' });

/* the console's own test ids (apps/web features/admin: plans/plan-entitlements.ts, plans.page.ts, addon-*.ts, centers/*, billing/billing-lines.ts, settings/learning.section.ts) */
const T = {
  included: (planId: number) => `plan-included-${planId}`,
  addons: 'plans-addons',
  addonRow: (id: number) => `addon-row-${id}`,
  entSection: 'plan-entitlements',
  ent: (k: 'learning' | 'video') => `plan-entitlement-${k}`,
  priceCode: 'price-product-code',
  addonPage: 'addon-page',
  addonPreview: 'addon-preview',
  addonUnit: 'addon-unit-value',
  addonRequires: 'addon-requires',
  basicTrial: 'admin-trial-basic',
  tenantStart: 'tenant-start',
  planState: 'subscription-plan-state',
  psEnt: (k: string) => `plan-state-${k}`,
  psGrace: 'plan-state-grace',
  psPending: 'plan-state-pending',
  psNext: 'plan-state-next',
  psStorage: 'plan-state-storage',
  psPack: (code: string) => `plan-state-pack-${code}`,
  graceDate: 'grace-until',
  lines: 'billing-lines',
  line: (n: number) => `billing-line-${n}`,
  linesTotal: 'billing-lines-total',
  byPlan: 'learning-console-by-plan',
} as const;

const SHOTS = process.env['E2E_SHOTS'];
let t: Target;
let api: Api;
let basicId = 0;
let learningId = 0;
let addonId = 0;
let learningEntBefore: unknown = null;
let settingBefore: LearningPlatformSetting | null = null;
let center: { tenantId: number; slug: string; nameAr: string; owner: WorldCenter } | null = null;
let world: PlatformApi | null = null;
const stamp = Date.now().toString(36);
let owner: { ctx: BrowserContext; page: Page; w: Watch };
const watches: Watch[] = [];

/** E2E_SHOTS=<dir>: a screenshot of the page (or of one part of it) for the report */
async function shot(page: Page, name: string, focus?: string): Promise<void> {
  if (!SHOTS) return;
  if (focus) await page.getByTestId(focus).first().screenshot({ path: `${SHOTS}/${name}.png` });
  else await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

/** axe (0 serious / critical) at 1440 and 390, Arabic and English; no sideways scroll at 390; back to Arabic, 1440 */
async function everyWay(page: Page, label: string, ready: () => Promise<void>, focus?: string, exclude: string[] = []): Promise<void> {
  for (const lang of ['ar', 'en'] as const) {
    await switchLanguage(page, lang);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      // axe measures the page at rest: the pointer left on the language toggle may hover a button the new layout put under it
      await page.mouse.move(1, 1);
      await ready();
      // and after the language's re-render: no colour transition half way (finite CSS transitions only)
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || (a.effect?.getTiming().iterations ?? 1) === Infinity),
        undefined, { timeout: 3_000 }).catch(() => undefined);
      expect(await axeCheck(page, `${label} ${lang} ${width}`, exclude), `${label} ${lang} ${width}`).toEqual([]);
      if (width === 390) await expectNoSideScroll(page, `${label} ${lang}`);
      await shot(page, `${label.replace(/[^a-z0-9]+/gi, '-')}-${lang}-${width}`, focus);
    }
  }
  await switchLanguage(page, 'ar');
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(3 * 60_000);
  t = target(info);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD (the platform owner)');
  api = await ownerApi(t);
  const plans = (await api.search<{ code: string; entitlements: unknown }>('saas-plan', { fields: ['code', 'entitlements'], active: 'all' })).records;
  basicId = plans.find((p) => p.code === 'standard')!.id;
  learningId = plans.find((p) => p.code === 'learning')!.id;
  learningEntBefore = plans.find((p) => p.code === 'learning')!.entitlements;
  addonId = (await api.search('saas-addon', { domain: ['code', '=', 'learning_storage_5gb'], fields: ['code'] })).records[0]!.id;
  settingBefore = await getPlatformSetting<LearningPlatformSetting>(api, 'learning');
  const { page, ctx, w } = await freshPage(browser, { viewport: { width: 1440, height: 900 }, platform: t.platformUrl });
  watches.push(w);
  await signIn(page, t.consoleUrl, t.ownerEmail!, t.ownerPassword!);
  // the language is the member's own (an earlier run may have stopped in English)
  await switchLanguage(page, 'ar');
  owner = { ctx, page, w };
});

const restoreBilling: (() => Promise<void>)[] = [];
test.afterAll(async () => {
  for (const r of restoreBilling) await r().catch(() => undefined);
  if (api && learningId && learningEntBefore) await api.patch(API.record('saas-plan', learningId), { entitlements: learningEntBefore }).catch(() => undefined);
  if (api && settingBefore) await setPlatformSetting<LearningPlatformSetting>(api, 'learning', () => settingBefore!).catch(() => undefined);
  await owner?.ctx.close();
  for (const w of watches) expect(w.errors, 'console errors').toEqual([]);
});

test('«الباقات والأسعار»: what each plan includes, and «الإضافات» with the pack\'s prices', async () => {
  const { page } = owner;
  await page.goto(`${t.consoleUrl}/plans`);
  await expect(page.getByTestId(T.included(basicId))).toContainText('لا تشمل التعلّم');
  const learning = page.getByTestId(T.included(learningId));
  await expect(learning).toContainText('يشمل التعلّم ومساحة');
  await expect(learning).toContainText('5');
  await expect(learning).toContainText('يشمل الفيديو المحمي');
  const pack = page.getByTestId(T.addons).getByTestId(T.addonRow(addonId));
  await expect(pack).toContainText('مساحة تعلّم إضافية 5 جيجابايت');
  await expect(pack).toContainText('150');
  await expect(pack).toContainText('1,500');
  await expect(pack).toContainText('مع باقة تشمل التعلّم');
  await everyWay(page, 'plans', async () => { await expect(page.getByTestId(T.addonRow(addonId))).toBeVisible(); });
  // the menu's «الإضافات» opens the engine list
  await page.goto(`${t.consoleUrl}/m/saas-addon`);
  await expect(page.getByText('مساحة تعلّم إضافية 5 جيجابايت').first()).toBeVisible();
});

test('a plan\'s «ما تشمله الباقة»: protected video off then on (saved with the plan); a new price proposes its own product code', async () => {
  const { page } = owner;
  await page.goto(`${t.consoleUrl}/plans/${learningId}`);
  const section = page.getByTestId(T.entSection);
  await expect(section.getByTestId(T.ent('learning'))).toBeChecked();
  await expect(section.getByTestId(T.ent('video'))).toBeChecked();
  await section.getByTestId(T.ent('video')).click();
  let saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === API.record('saas-plan', learningId));
  await page.getByTestId(TID.form.save).click();
  let res = await saved;
  expect(res.status()).toBe(200);
  expect(JSON.parse(res.request().postData() ?? '{}').entitlements).toEqual({ learning: true, video: false });
  await page.reload();
  await expect(page.getByTestId(T.ent('video'))).not.toBeChecked();
  // «التعلّم» off takes video with it; on again, video is a choice of its own
  await page.getByTestId(T.ent('video')).click();
  saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === API.record('saas-plan', learningId));
  await page.getByTestId(TID.form.save).click();
  res = await saved;
  expect(JSON.parse(res.request().postData() ?? '{}').entitlements).toEqual({ learning: true, video: true });

  // a new price: the proposed code follows the period; it is required
  await page.getByTestId(TID.admin.priceAdd).click();
  const code = page.getByTestId(T.priceCode);
  await expect(code).toHaveValue('ECMS-LRN-M');
  await page.getByTestId(TID.admin.pricePeriod).getByText('سنوي').click();
  await expect(code).toHaveValue('ECMS-LRN-Y');
  await code.fill('');
  await page.getByTestId(TID.admin.priceAmount).fill('16400');
  let created = false;
  page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === API.m('saas-plan-price')) created = true; });
  await page.getByTestId(TID.admin.priceSubmit).click();
  await expect(page.getByText('رمز المنتج مطلوب')).toBeVisible();
  expect(created).toBe(false);
  expect(await axeCheck(page, 'the price dialog')).toEqual([]);
  await shot(page, 'price-dialog');
  await page.getByRole('button', { name: 'إلغاء' }).click();
  await everyWay(page, 'plan-learning', async () => { await expect(page.getByTestId(T.entSection)).toBeVisible(); }, T.entSection);

  // the Basic plan: no «التعلّم», so protected video cannot be chosen
  await page.goto(`${t.consoleUrl}/plans/${basicId}`);
  await expect(page.getByTestId(T.ent('learning'))).not.toBeChecked();
  await expect(page.getByTestId(T.ent('video'))).toBeDisabled();
});

test('the add-on page: what a pack raises (fixed), its prices per pack with their codes, the preview', async () => {
  const { page } = owner;
  await page.goto(`${t.consoleUrl}/m/saas-addon/${addonId}`);
  await expect(page.getByTestId(T.addonUnit)).toHaveValue(/^5 /);
  await expect(page.getByTestId(T.addonUnit)).toBeDisabled();
  await expect(page.getByTestId(T.addonRequires)).toHaveValue('التعلّم');
  const history = page.getByTestId(TID.admin.priceHistory);
  await expect(history).toContainText('ECMS-STG5-M');
  await expect(history).toContainText('ECMS-STG5-Y');
  const preview = page.getByTestId(T.addonPreview);
  await expect(preview).toContainText(/تزيد\s*\u2066?5\u2069?\s*جيجابايت لكل حزمة/);
  await expect(preview).toContainText('شهريًا لكل حزمة');
  await everyWay(page, 'addon', async () => { await expect(page.getByTestId(T.addonPreview)).toBeVisible(); });
});

test('the wizard: a Learning-plan trial by default; a Basic-plan trial chosen puts the center on the Basic plan', async () => {
  test.setTimeout(3 * 60_000);
  const { page } = owner;
  await page.goto(`${t.consoleUrl}/centers/new`);
  await expect(page.getByTestId(TID.admin.trial)).toBeChecked();
  await expect(page.getByText('فترة تجريبية على باقة التعلّم')).toBeVisible();
  await everyWay(page, 'create-center', async () => { await expect(page.getByTestId(T.basicTrial)).toBeVisible(); });
  const slug = uniqueSlug('p10w');
  const nameAr = `مركز الباقة الأساسية ${slug.slice(-4)}`;
  await page.getByTestId(TID.platform.slug).fill(slug);
  await page.getByTestId(TID.platform.nameAr).fill(nameAr);
  await page.getByTestId(TID.platform.ownerName).fill('أ. منى فؤاد');
  await page.getByTestId(TID.platform.ownerPhone).fill(uniqueMobile().local);
  await page.getByTestId(T.basicTrial).click();
  const made = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === API.platform.tenants);
  await page.getByTestId(TID.platform.create).click();
  const res = await made;
  expect(JSON.parse(res.request().postData() ?? '{}').subscription).toEqual({ planCode: 'standard' });
  const made2 = (await res.json()) as { tenantId: number; ownerLogin: string; ownerPassword: string };
  const tenantId = made2.tenantId;
  await expect(page.getByTestId(T.tenantStart)).toContainText('فترة تجريبية على الباقة الأساسية', { timeout: 90_000 });
  const sub = await api.get<SaasSubscriptionDetail>(API.platform.subscriptions.get(tenantId));
  expect(sub.subscription.plan.code).toBe('standard');
  expect(sub.subscription.state).toBe('trialing');
  center = { tenantId, slug, nameAr, owner: { id: tenantId, slug, url: centerUrl(slug), phone: made2.ownerLogin, password: made2.ownerPassword } };
});

/** The console's API as plans-world.ts takes it, with billing in cart mode and the Basic plan's prices (put back after). */
async function worldApi(): Promise<PlatformApi> {
  if (world) return world;
  world = new PlatformApi(api.ctx, api.origin, api.auth.accessToken);
  restoreBilling.push(await billingWorld(world));
  return world;
}

/** A center's billing test-list entry (the wizard's center was created outside plans-world). */
async function listForBilling(p: PlatformApi, tenantId: number): Promise<void> {
  const cur = await p.call<{ value: { testTenantIds: number[] }; version: number }>('GET', API.platform.settings('billing'));
  await p.call('PUT', API.platform.settings('billing'), { value: { ...cur.value, testTenantIds: [...new Set([...cur.value.testTenantIds, tenantId])] }, version: cur.version });
}

test('the center page: «الباقة وما تشمله», «استمرار التعلّم» and the limits\' packs (the real API)', async () => {
  test.setTimeout(8 * 60_000);
  test.skip(!center, 'the wizard\'s center');
  test.skip(!worldReady(), 'E2E_ODOO_URL and E2E_PLATFORM_DB (the billing stack: the owners pay their orders)');
  const { page } = owner;
  const p = await worldApi();

  await test.step('a paying Basic center: «استمرار التعلّم» until its period\'s end (the dialog), the Learning plan at the renewal', async () => {
    const { c } = await paidCenter(p, api.ctx, `p10g-${stamp}`, { planCode: 'standard' });
    await page.goto(`${t.consoleUrl}/m/tenant/${c.id}`);
    const state = page.getByTestId(T.planState);
    await expect(state.getByTestId(T.psEnt('learning'))).toHaveAttribute('data-source', 'none');
    await page.getByTestId(TID.admin.override('learning-grace')).click();
    await expect(page.getByTestId(T.graceDate)).toBeVisible();
    expect(await axeCheck(page, 'the grace dialog')).toEqual([]);
    await shot(page, 'grace-dialog');
    await page.getByTestId(TID.admin.overrideReason).fill('مركز مدفوع يستكمل مقرراته قبل الترقية');
    const sent = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === API.platform.subscriptions.action(c.id, 'learning-grace'));
    await page.getByTestId(TID.admin.overrideSubmit).click();
    const body = JSON.parse((await sent).postData() ?? '{}') as { reason: string; learningGraceUntil: string };
    await expect(page.getByTestId(TID.admin.overrideSubmit)).toBeHidden();
    const sub = (await p.call<SaasSubscriptionDetail>('GET', API.platform.subscriptions.get(c.id))).subscription;
    expect(body).toEqual({ reason: 'مركز مدفوع يستكمل مقرراته قبل الترقية', learningGraceUntil: sub.currentPeriodEnd });
    expect(sub.planState).toMatchObject({ learningGraceUntil: sub.currentPeriodEnd, entitlements: { learning: true, source: { learning: 'grace' } } });
    // the Learning plan at the renewal (the console's set-plan for another plan)
    await p.call('POST', API.platform.subscriptions.action(c.id, 'set-plan'), { planCode: 'learning', period: 'month', when: 'renewal', reason: 'e2e: الترقية عند التجديد' });
    await page.reload();
    await expect(state.getByTestId(T.psEnt('learning'))).toHaveAttribute('data-source', 'grace');
    await expect(state.getByTestId(T.psEnt('learning'))).toContainText('يستمر حتى');
    await expect(state.getByTestId(T.psGrace)).toHaveAttribute('data-grace', 'running');
    await expect(state.getByTestId(T.psNext)).toContainText('باقة التعلّم');
    // the override in the timeline: «استمرار التعلّم — يستمر التعلّم حتى …» with its reason
    await expect(page.getByTestId(TID.admin.timeline)).toContainText('يستمر التعلّم حتى');
    await expect(page.getByTestId(TID.admin.timeline)).toContainText('مركز مدفوع يستكمل مقرراته قبل الترقية');
    await everyWay(page, 'center-grace', async () => { await expect(page.getByTestId(T.planState)).toBeVisible(); }, TID.admin.subscriptionPanel);
  });

  await test.step('the wizard\'s Basic trial pays the Learning plan + 2 packs early: both pending from the trial\'s end', async () => {
    const c = center!;
    await listForBilling(p, c.tenantId);
    const o = await OwnerApi.login(api.ctx, c.owner);
    await o.details();
    const v = await o.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { period: 'month', planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 } });
    expect(v.order).toMatchObject({ kind: 'initial', amountGross: 1940 });
    await o.pay(v.order.ref);
    await expect.poll(async () => (await o.view()).planState?.pendingPlan?.code, { timeout: 60_000 }).toBe('learning');
    await page.goto(`${t.consoleUrl}/m/tenant/${c.tenantId}`);
    const state = page.getByTestId(T.planState);
    await expect(state.getByTestId(T.psPending)).toContainText('باقة التعلّم بدءًا من');
    const pack = state.getByTestId(T.psPack('learning_storage_5gb'));
    await expect(pack).toHaveAttribute('data-quantity', '0');
    await expect(pack).toContainText('مدفوعة بدءًا من');
    // the payment in the timeline («سداد», then «تمديد المدة» of the period it paid)
    await expect(page.getByTestId(TID.admin.timeline)).toContainText('سداد');
    await expect(page.getByTestId(TID.admin.timeline)).toContainText('تمديد المدة');
  });

  await test.step('a paying Learning center with 2 packs and 6.5 GB of files, one pack fewer at the renewal: the packs, the meter, the limits\' `addon` source', async () => {
    const { c, owner: o } = await paidCenter(p, api.ctx, `p10z-${stamp}`, { planCode: 'learning', packs: 2 });
    fillLearningStorage(c.id, 6.5 * GiB);
    await o.ok('PUT', API.saas.subscriptionBilling.renewal, { addons: { [SAAS_STORAGE_ADDON]: 1 } });
    await page.goto(`${t.consoleUrl}/m/tenant/${c.id}`);
    const state = page.getByTestId(T.planState);
    await expect(state.getByTestId(T.psEnt('learning'))).toHaveAttribute('data-source', 'plan');
    await expect(state.getByTestId(T.psStorage)).toContainText('6.5');
    await expect(state.getByTestId(T.psStorage)).toContainText('15');
    const pack = state.getByTestId(T.psPack('learning_storage_5gb'));
    await expect(pack).toHaveAttribute('data-quantity', '2');
    await expect(pack).toHaveAttribute('data-renewal', '1');
    await expect(pack).toContainText('عند التجديد');
    const row = page.getByTestId(LRN_TID.console.limits.row('learningStorageBytes'));
    await expect(row).toHaveAttribute('data-source', 'addon');
    await expect(row).toContainText('مع الحزم الإضافية');
    await expect(row).toContainText('من الحزم الإضافية');
    await everyWay(page, 'center-plan-state', async () => { await expect(page.getByTestId(T.planState)).toBeVisible(); }, TID.admin.subscriptionPanel);
  });
});

test('an order and its mirror invoice with lines: the plan\'s prorated difference and 2 packs (a real change, paid)', async () => {
  test.setTimeout(6 * 60_000);
  test.skip(!worldReady(), 'E2E_ODOO_URL and E2E_PLATFORM_DB (the billing stack)');
  const { page } = owner;
  const p = await worldApi();
  const { c, owner: o } = await paidCenter(p, api.ctx, `p10o-${stamp}`, { planCode: 'standard', midPeriod: true });
  const seg = midSegment();
  const total = sumEgp(prorate(500, seg), prorate(150, seg), prorate(150, seg));
  const quote = await o.ok<SaasChangeQuote>('POST', API.saas.subscriptionOrders.changeQuote, { planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 } });
  expect(quote).toMatchObject({ available: true, totalGross: total });
  const v = await o.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.change, { planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 }, expectedGross: total });
  await o.pay(v.order.ref);
  const order = (await p.call<SearchResponse>('POST', API.search('saas-order'), { domain: ['number', '=', v.order.number], fields: ['id', 'invoiceId'], limit: 1 })).records[0]!;
  const orderId = order.id as number;
  // the mirror invoice the payment booked (the order's invoiceId)
  let invoiceId = 0;
  await expect.poll(async () => {
    const r = await p.call<SearchResponse>('POST', API.search('saas-order'), { domain: ['id', '=', orderId], fields: ['invoiceId'], limit: 1 });
    const inv = r.records[0]?.['invoiceId'] as { id: number } | number | null | undefined;
    invoiceId = typeof inv === 'object' && inv ? inv.id : (inv ?? 0);
    return invoiceId;
  }, { timeout: 60_000 }).toBeGreaterThan(0);

  for (const [path, label] of [[`/m/saas-order/${orderId}`, 'order-lines'], [`/m/saas-invoice/${invoiceId}`, 'invoice-lines']] as const) {
    await page.goto(`${t.consoleUrl}${path}`);
    const lines = page.getByTestId(T.lines);
    await expect(lines.getByTestId(T.line(1))).toHaveAttribute('data-kind', 'plan');
    // numbers read left to right inside Arabic (LRI … PDI around them)
    await expect(lines.getByTestId(T.line(1))).toContainText(new RegExp(`⁦?${seg.days}⁩? من ⁦?${seg.periodDays}⁩? يومًا`));
    await expect(lines.getByTestId(T.line(2))).toContainText(/×\s*⁦?2/);
    await expect(lines.getByTestId(T.line(2))).toContainText('ECMS-STG5-M');
    await expect(lines.getByTestId(T.linesTotal)).toHaveAttribute('data-matches', 'true');
    await expect(page.getByText('ترقية أو مساحة إضافية').first()).toBeVisible();
    await everyWay(page, label, async () => { await expect(page.getByTestId(T.lines)).toBeVisible(); }, T.lines);
  }
});

test('Settings › «التعلّم» › «حسب الباقة»: on asks with the centers that lose «التعلّم», saves byPlan, the wording follows; off asks again', async () => {
  test.setTimeout(3 * 60_000);
  const { page } = owner;
  // «جميع المراكز» on, by plan off, protected video for every learning center (the state the switch is meant for)
  await setPlatformSetting<LearningPlatformSetting>(api, 'learning', (v) => ({ ...v, allCenters: true, byPlan: false, video: { ...v.video, allCenters: true } }));
  await page.goto(`${t.consoleUrl}/settings/learning`);
  const section = page.getByTestId(LRN_TID.console.settings.section);
  const byPlan = section.getByTestId(T.byPlan);
  await expect(byPlan).not.toBeChecked();
  await expect(section).toContainText('إتاحة التعلّم لجميع المراكز');
  await byPlan.click();
  await expect(section).toContainText('إتاحة التعلّم لكل مركز تشمل باقته التعلّم');
  await expect(section).toContainText('مراكز الباقات التي تشمل الفيديو المحمي');
  await page.getByTestId(TID.admin.settingsSave).click();
  const confirm = page.getByTestId('learning-console-confirm');
  await expect(confirm).toBeVisible();
  // the wizard's Basic trial at least: its plan has no «التعلّم» — they keep it 14 days at least (the second review, F2)
  await expect(page.getByRole('dialog')).toContainText(/عددها \u2066?[1-9١-٩][0-9٠-٩]*/);
  await expect(page.getByRole('dialog')).toContainText('على الأقل (14 يومًا');
  expect(await axeCheck(page, 'the by-plan confirmation')).toEqual([]);
  await shot(page, 'by-plan-confirm');
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('learning'));
  await confirm.click();
  const res = await saved;
  expect(res.status()).toBe(200);
  const sent = JSON.parse(res.request().postData() ?? '{}') as { value: LearningPlatformSetting };
  expect(sent.value.byPlan).toBe(true);
  expect(sent.value.worker).toEqual(settingBefore!.worker);
  expect((await getPlatformSetting<LearningPlatformSetting>(api, 'learning')).byPlan).toBe(true);
  await page.reload();
  await expect(page.getByTestId(T.byPlan)).toBeChecked();
  await everyWay(page, 'settings-by-plan', async () => { await expect(page.getByTestId(T.byPlan)).toBeVisible(); }, LRN_TID.console.settings.section);

  // off: every center has «التعلّم» again — asked first
  await page.getByTestId(T.byPlan).click();
  await page.getByTestId(TID.admin.settingsSave).click();
  await expect(page.getByRole('dialog')).toContainText('أيًا كانت باقته');
  const off = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('learning'));
  await page.getByTestId('learning-console-confirm').click();
  expect((await off).status()).toBe(200);
  expect((await getPlatformSetting<LearningPlatformSetting>(api, 'learning')).byPlan).toBe(false);
});
