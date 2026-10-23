/**
 * Phase 10 (W2) — the console's two plans and storage add-ons (docs/PHASE10-PLANS-PLAN.md §3.6 flow 12), on the dev
 * setup (the chromium project: `ng serve` + the API; E2E_PLATFORM_URL / E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD):
 *  1. «الباقات والأسعار»: each card says what the plan includes (Basic: no «التعلّم»; Learning: «التعلّم» + 5 GB +
 *     protected video) and «الإضافات» lists the storage pack with its prices per pack;
 *  2. a plan's «ما تشمله الباقة»: protected video saved off and on again (the PATCH carries `entitlements`), the Basic
 *     plan's video switch disabled; a new price proposes its own mediafish product code (ECMS-LRN-M / -Y), required;
 *  3. the add-on page: what a pack raises (5 GB, «التعلّم», fixed), its prices with their codes, the preview;
 *  4. the wizard: a Learning-plan trial by default, a Basic-plan trial chosen — the center is on `standard`;
 *  5. the center page: «الباقة وما تشمله» (planState: entitlements, «يستمر التعلّم حتى», a pending plan, the plan at the
 *     renewal, the packs, the storage meter), «استمرار التعلّم» sends `learningGraceUntil`, the limits' `addon`
 *     source — B1 / B2 answer these from their merge: here the API's answer is completed in the browser (page.route);
 *  6. an order and its mirror invoice with lines (a `change`: 200.00 + 2 packs 120.00 = 320.00) — the console's own
 *     endpoints answered in the browser the same way;
 *  7. Settings › «التعلّم» › «حسب الباقة»: on asks with the number of centers that lose «التعلّم», saves byPlan, the
 *     wording follows; off asks again; put back after.
 * Every page: axe 0 serious / critical at 1440 and 390 px, Arabic and English; no sideways scroll at 390; no console
 * error. Everything it changes is put back (the plan's entitlements, the learning setting).
 */
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import {
  API, LEARNING_PLATFORM_PATHS, LRN_TID, SAAS_STORAGE_PACK_BYTES, TID, addDays, cairoToday, saasLineDescription,
  type LearningPlatformSetting, type SaasConsolePlanState, type SaasLineDto, type SaasSubscriptionDetail, type TenantLimitsDto,
} from '@ecms/shared';
import { freshPage, getPlatformSetting, ownerApi, setPlatformSetting, signIn, target, uniqueMobile, uniqueSlug, type Api, type Target, type Watch } from './helpers/door.js';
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

const GiB = 1024 ** 3;
const SHOTS = process.env['E2E_SHOTS'];
let t: Target;
let api: Api;
let basicId = 0;
let learningId = 0;
let addonId = 0;
let learningEntBefore: unknown = null;
let settingBefore: LearningPlatformSetting | null = null;
let center: { tenantId: number; slug: string; nameAr: string } | null = null;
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

test.afterAll(async () => {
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
  const tenantId = ((await res.json()) as { tenantId: number }).tenantId;
  await expect(page.getByTestId(T.tenantStart)).toContainText('فترة تجريبية على الباقة الأساسية', { timeout: 90_000 });
  const sub = await api.get<SaasSubscriptionDetail>(API.platform.subscriptions.get(tenantId));
  expect(sub.subscription.plan.code).toBe('standard');
  expect(sub.subscription.state).toBe('trialing');
  center = { tenantId, slug, nameAr };
});

/** the plan state B1 answers (here added to the API's answer in the browser) */
function planStateFixture(today: string): SaasConsolePlanState {
  return {
    entitlements: { learning: true, video: true, source: { learning: 'grace', video: 'grace' }, graceUntil: addDays(today, 20) },
    learningGraceUntil: addDays(today, 20),
    pendingPlan: { code: 'learning', name: { ar: 'باقة التعلّم', en: 'Learning plan' }, from: addDays(today, 21) },
    nextPlan: { code: 'learning', name: { ar: 'باقة التعلّم', en: 'Learning plan' } },
    addons: [{
      code: 'learning_storage_5gb', name: { ar: 'مساحة تعلّم إضافية 5 جيجابايت', en: 'Extra learning storage 5 GB' }, limitKey: 'learningStorageBytes',
      unitValue: SAAS_STORAGE_PACK_BYTES, quantity: 2, nextQuantity: 1, pendingQuantity: 1, pendingFrom: addDays(today, 21),
    }],
    learningStorage: { usedBytes: 6.5 * GiB, limitBytes: 15 * GiB, baseBytes: 5 * GiB, addonBytes: 10 * GiB },
  };
}

test('the center page: «الباقة وما تشمله», «استمرار التعلّم» and the limits\' packs', async () => {
  test.skip(!center, 'the wizard\'s center');
  const { page } = owner;
  const c = center!;
  const today = cairoToday();
  const ps = planStateFixture(today);
  // B1's answer: the subscription with its plan state, and an override that accepts the grace
  await page.route(`**${API.platform.subscriptions.get(c.tenantId)}`, async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = (await res.json()) as SaasSubscriptionDetail;
    body.subscription.planState = ps;
    body.events = [
      { id: 900001, at: new Date().toISOString(), kind: 'note', fromState: 'trialing', toState: 'trialing', actor: 'system', reason: 'learning_grace', shadow: false, details: { until: ps.learningGraceUntil, migration: '0018' } },
      ...body.events,
    ];
    await route.fulfill({ response: res, json: body });
  });
  let graceBody: Record<string, unknown> | null = null;
  await page.route(`**${API.platform.subscriptions.action(c.tenantId, 'learning-grace')}`, async (route: Route) => {
    graceBody = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
    await route.fulfill({ json: { ok: true } });
  });
  // B2's answer: the learning storage raised by 2 packs over the plan's 5 GB
  await page.route(`**${LEARNING_PLATFORM_PATHS.tenantLimits(c.tenantId)}`, async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = (await res.json()) as TenantLimitsDto;
    (body.effective as Record<string, unknown>)['learningStorageBytes'] = { value: 15 * GiB, source: 'addon', base: { value: 5 * GiB, source: 'plan' }, addon: 10 * GiB };
    await route.fulfill({ response: res, json: body });
  });

  await page.goto(`${t.consoleUrl}/m/tenant/${c.tenantId}`);
  const state = page.getByTestId(T.planState);
  await expect(state.getByTestId(T.psEnt('learning'))).toHaveAttribute('data-source', 'grace');
  await expect(state.getByTestId(T.psEnt('learning'))).toContainText('يستمر حتى');
  await expect(state.getByTestId(T.psGrace)).toHaveAttribute('data-grace', 'running');
  await expect(state.getByTestId(T.psPending)).toContainText('باقة التعلّم');
  await expect(state.getByTestId(T.psNext)).toContainText('باقة التعلّم');
  await expect(state.getByTestId(T.psStorage)).toContainText('6.5');
  await expect(state.getByTestId(T.psStorage)).toContainText('15');
  const pack = state.getByTestId(T.psPack('learning_storage_5gb'));
  await expect(pack).toHaveAttribute('data-quantity', '2');
  await expect(pack).toContainText('عند التجديد');
  await expect(page.getByTestId(TID.admin.timeline)).toContainText('يستمر التعلّم في هذا المركز حتى');
  const row = page.getByTestId(LRN_TID.console.limits.row('learningStorageBytes'));
  await expect(row).toHaveAttribute('data-source', 'addon');
  await expect(row).toContainText('مع الحزم الإضافية');
  await expect(row).toContainText('من الحزم الإضافية');
  await everyWay(page, 'center-plan-state', async () => { await expect(page.getByTestId(T.planState)).toBeVisible(); }, TID.admin.subscriptionPanel);

  // «استمرار التعلّم»: a date today or later and a reason
  await page.getByTestId(TID.admin.override('learning-grace')).click();
  const date = page.getByTestId(T.graceDate);
  await expect(date).toBeVisible();
  expect(await axeCheck(page, 'the grace dialog')).toEqual([]);
  await shot(page, 'grace-dialog');
  await page.getByTestId(TID.admin.overrideReason).fill('مركز مدفوع يستكمل مقرراته قبل الترقية');
  await page.getByTestId(TID.admin.overrideSubmit).click();
  await expect(page.getByTestId(TID.admin.overrideSubmit)).toBeHidden();
  expect(graceBody).toEqual({ reason: 'مركز مدفوع يستكمل مقرراته قبل الترقية', learningGraceUntil: ps.learningGraceUntil });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

/** a `change` order (the plan's §3.7: 12 of 30 days, + 2 packs) and its mirror invoice, as B1's console endpoints answer them */
function orderFixtures(tenantId: number, slug: string, nameAr: string) {
  const start = '2026-11-19';
  const end = '2026-11-30';
  const mk = (p: Omit<SaasLineDto, 'description'>): SaasLineDto => ({ ...p, description: saasLineDescription(p) });
  const lines = [
    mk({ lineNo: 1, kind: 'plan', code: 'learning', name: { ar: 'باقة التعلّم', en: 'Learning plan' }, productCode: 'ECMS-LRN-M', period: 'month', quantity: 1, unitGross: 200,
      amountGross: 200, listGross: 500, prorated: true, periodStart: start, periodEnd: end, days: 12, periodDays: 30 }),
    mk({ lineNo: 2, kind: 'addon', code: 'learning_storage_5gb', name: { ar: 'مساحة تعلّم إضافية 5 جيجابايت', en: 'Extra learning storage 5 GB' }, productCode: 'ECMS-STG5-M',
      period: 'month', quantity: 2, unitGross: 60, amountGross: 120, listGross: 150, prorated: true, periodStart: start, periodEnd: end, days: 12, periodDays: 30 }),
  ];
  const at = '2026-11-19T10:00:00.000Z';
  const invoice = {
    id: 990002, ref: '00000000-0000-4000-8000-000000990002', number: 'SUB-2026-990002', odooName: 'ECMS/2026/99002', kind: 'change', state: 'paid', period: 'month',
    periodStart: start, periodEnd: end, amountGross: 320, amountTotal: 320, amountResidual: 0, currency: 'EGP', invoiceDate: start, dueDate: start, paidAt: at,
    pendingReference: null, cancelReason: null, createdAt: at, lines, tenantId, tenantSlug: slug, tenantName: nameAr, subscriptionId: 1, environment: 'test',
    odooMoveId: 99002, odooState: 'posted', odooPaymentState: 'paid', amountUntaxed: 280.7, amountTax: 39.3, overpaidAmount: null, offeredAt: at, lastPulledAt: at,
    reconcileStatus: 'ok', odooUrl: null, createdBy: 'owner:1', orderId: 990001, orderNumber: 'ORD-2026-990001',
  };
  const order = {
    id: 990001, ref: '00000000-0000-4000-8000-000000990001', invoiceRef: invoice.ref, number: 'ORD-2026-990001', tenantId, tenantSlug: slug, tenantName: nameAr, subscriptionId: 1,
    environment: 'test', kind: 'change', state: 'paid', period: 'month', periodStart: start, periodEnd: end, dueDate: start, amountGross: 320, currency: 'EGP',
    cancelReason: null, method: 'card', attemptNo: 1, attempt: null, paymentInProgress: false, odooOrderId: 99001, odooState: 'sale', amountTotal: 320,
    amountUntaxed: 280.7, amountTax: 39.3, invoiceId: invoice.id, invoiceNumber: invoice.number, expiresAt: null, offeredAt: at, payStartedAt: at, paidAt: at,
    lastPulledAt: at, createdAt: at, updatedAt: at, paidAfterVoid: false, reconcileStatus: 'ok', createdBy: 'owner:1', odooUrl: null, lines, planCode: 'learning',
  };
  return {
    order: { order, attempts: [], invoice, payments: [], events: [], ops: [], lateApplyBlockedBy: null },
    invoice: { invoice, payments: [], events: [], ops: [] },
  };
}

test('an order and its mirror invoice with lines: the plan\'s 200.00 and 2 packs 120.00 make 320.00', async () => {
  test.skip(!center, 'the wizard\'s center');
  const { page } = owner;
  const f = orderFixtures(center!.tenantId, center!.slug, center!.nameAr);
  await page.route(`**${API.platform.billing.order(990001)}`, (route: Route) => route.fulfill({ json: f.order }));
  await page.route(`**${API.platform.billing.invoice(990002)}`, (route: Route) => route.fulfill({ json: f.invoice }));
  await page.route(`**${API.record('saas-order', 990001)}*`, (route: Route) => route.fulfill({ json: { id: 990001, number: 'ORD-2026-990001' } }));
  await page.route(`**${API.record('saas-invoice', 990002)}*`, (route: Route) => route.fulfill({ json: { id: 990002, number: 'SUB-2026-990002' } }));

  for (const [path, label] of [[`/m/saas-order/990001`, 'order-lines'], [`/m/saas-invoice/990002`, 'invoice-lines']] as const) {
    await page.goto(`${t.consoleUrl}${path}`);
    const lines = page.getByTestId(T.lines);
    await expect(lines.getByTestId(T.line(1))).toHaveAttribute('data-kind', 'plan');
    // numbers read left to right inside Arabic (LRI … PDI around them)
    await expect(lines.getByTestId(T.line(1))).toContainText(/\u2066?12\u2069? من \u2066?30\u2069? يومًا/);
    await expect(lines.getByTestId(T.line(2))).toContainText(/×\s*\u2066?2/);
    await expect(lines.getByTestId(T.line(2))).toContainText('ECMS-STG5-M');
    await expect(lines.getByTestId(T.linesTotal)).toHaveAttribute('data-matches', 'true');
    await expect(page.getByText('ترقية أو إضافة مساحة').first()).toBeVisible();
    await everyWay(page, label, async () => { await expect(page.getByTestId(T.lines)).toBeVisible(); }, T.lines);
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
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
  // the wizard's Basic trial at least: its plan has no «التعلّم»
  await expect(page.getByRole('dialog')).toContainText(/وعددها \u2066?[1-9١-٩][0-9٠-٩]*/);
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
