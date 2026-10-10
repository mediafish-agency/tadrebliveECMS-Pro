#!/usr/bin/env node
/**
 * Billing smoke test against a REAL Odoo (docs/SAAS-DESIGN.md §3.8 step 5; docs/BILLING.md «Smoke test»), driven
 * through the ECMS API exactly as an owner and the console use it:
 *
 *   1. console: sign in, «اختبار الاتصال» (ping: journal, VAT 14 % included, portal payment, providers) and
 *      «جاهزية الفوترة» (readiness, printed), billing on, the standard plan's prices (created when missing);
 *   2. a new center (console create) → its owner signs in on the center host;
 *   3. «بيانات الفاتورة» → upsert_customer; «الاشتراك الآن» → upsert_product + create_invoice → the pay link; the
 *      totals are checked (VAT included: 1140.00 = 1000.00 + 140.00);
 *   4. Odoo's branded pay page in Chromium (Playwright): the Demo provider (or a Fawry staging card) pays; the browser
 *      lands on Odoo's return route → the ECMS return URL `?inv=<ref>`;
 *   5. Odoo's signed callback reaches ECMS (no `refresh` is called before it: the doorbell alone must do it), the worker
 *      pulls get_invoice → paid → the subscription is extended through SubscriptionPaymentSink;
 *   6. optional (--extended): a second center checks out monthly then yearly before paying (the monthly invoice is
 *      cancelled in Odoo, plan_change), pays with a Demo «pending» payment, sees the pending reference, cancels it
 *      «إلغاء الرقم المرجعي» and pays by card; the console credits half of the first (paid) invoice and resyncs it;
 *   7. optional (--otp <phone>): a real send_otp and one resend to that phone through «إرسال رمز تجريبي».
 *
 *   node scripts/test/odoo-billing-smoke.mjs --admin-email a@b.c --owner-phone 01012345678 [--api http://127.0.0.1:3321]
 *        [--period month|year] [--extended] [--otp 010…] [--headed] [--callback-timeout 180]
 *   (the admin password from env SMOKE_ADMIN_PASSWORD; never an argument)
 *
 * Prints what it did and the ids it created (the center's database stays: drop it with the platform DB of the run).
 * Exit 0 = every step passed. Never prints a token, a secret or a pay link's access token.
 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    api: { type: 'string', default: process.env.SMOKE_API ?? 'http://127.0.0.1:3321' },
    'platform-host': { type: 'string', default: process.env.PLATFORM_HOST ?? 'ecms.localhost' },
    'tenant-base': { type: 'string', default: process.env.TENANT_BASE_DOMAIN ?? 'ecms.localhost' },
    'admin-email': { type: 'string', default: process.env.SMOKE_ADMIN_EMAIL },
    'owner-phone': { type: 'string', default: process.env.SMOKE_OWNER_PHONE ?? '01012345678' },
    period: { type: 'string', default: 'month' },
    otp: { type: 'string' },
    headed: { type: 'boolean', default: false },
    'callback-timeout': { type: 'string', default: '180' },
    extended: { type: 'boolean', default: false },
  },
});
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD;
if (!args['admin-email'] || !ADMIN_PASSWORD) {
  console.error('usage: SMOKE_ADMIN_PASSWORD=… node scripts/test/odoo-billing-smoke.mjs --admin-email <email> [--owner-phone 010…] [--otp 010…]');
  process.exit(2);
}
const API = args.api.replace(/\/$/, '');
const PLATFORM = args['platform-host'];
const OWNER_PASSWORD = `Smoke-${Math.random().toString(36).slice(2, 10)}-26`;
const started = Date.now();
const results = [];

const mask = (s) => String(s).replace(/access_token=[^&\s"]+/g, 'access_token=***');
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const out = await fn();
    results.push({ name, ok: true, ms: Date.now() - t });
    console.log(`✓ ${name}${out ? `  — ${mask(out)}` : ''}`);
    return out;
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t });
    console.log(`✗ ${name}  — ${mask(e?.message ?? e)}`);
    throw e;
  }
};

/** One API call with the Host header of a center or the platform (fetch cannot set Host: node:http). */
function call(method, path, { host = PLATFORM, token, body } = {}) {
  const url = new URL(`${API}${path}`);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers = { host, 'x-ecms': '1', accept: 'application/json', 'accept-language': 'ar' };
  if (payload !== undefined) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = String(Buffer.byteLength(payload));
  }
  if (token) headers.authorization = `Bearer ${token}`;
  const lib = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = lib({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => {
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = text;
        }
        resolve({ status: res.statusCode ?? 0, body: json });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}
const expectOk = (r, what) => {
  if (r.status < 200 || r.status > 299) throw new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`);
  return r.body;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (n) => Math.round(n * 100) / 100;

let admin = '';
let center = null;
let owner = '';
let invoice = null;
let payUrl = '';

try {
  await step('console sign-in', async () => {
    const r = expectOk(await call('POST', '/api/auth/login', { body: { login: args['admin-email'], password: ADMIN_PASSWORD } }), 'login');
    admin = r.accessToken;
    return args['admin-email'];
  });

  const ping = await step('«اختبار الاتصال» (ping)', async () => {
    const p = expectOk(await call('POST', '/api/platform/integrations/odoo/ping', { token: admin }), 'ping');
    if (!p.ok) throw new Error(`ping failed: ${p.error}`);
    for (const k of ['journalOk', 'taxOk', 'outstandingAccountOk', 'portalPaymentEnabled']) if (!p[k]) throw new Error(`${k} is false`);
    if (!p.tax?.priceInclude || p.tax.amount !== 14) throw new Error(`the tax is not «VAT 14% included»: ${JSON.stringify(p.tax)}`);
    if (!p.billingReady) throw new Error('billingReady is false');
    return `${p.environment}${p.dryRun ? ' (DRY RUN)' : ''} · company ${p.company?.name} · journal ${p.journal?.code} · ${p.tax.name} · providers ${p.providers.map((x) => `${x.code}:${x.state}`).join(', ')} · skew ${p.clockSkewSec}s`;
  });
  if (ping.includes('DRY RUN')) throw new Error('the test environment has no sandbox company: a dry run cannot be paid');

  await step('«جاهزية الفوترة» (readiness)', async () => {
    const r = expectOk(await call('GET', '/api/platform/billing/readiness', { token: admin }), 'readiness');
    const failed = r.items.filter((i) => i.required && !i.ok).map((i) => i.key);
    return `ready=${r.ready}${failed.length ? ` · not yet: ${failed.join(', ')}` : ''}`;
  });

  await step('billing on (platform_settings.billing)', async () => {
    const cur = expectOk(await call('GET', '/api/platform/settings/billing', { token: admin }), 'settings');
    if (cur.value.enabled) return 'already on';
    expectOk(await call('PUT', '/api/platform/settings/billing', { token: admin, body: { value: { ...cur.value, enabled: true }, version: cur.version } }), 'enable billing');
    return 'enabled';
  });

  await step('the standard plan has its prices', async () => {
    const plans = expectOk(await call('POST', '/api/m/saas-plan/search', { token: admin, body: { domain: [['code', '=', 'standard']], fields: ['id', 'code'] } }), 'plans');
    const plan = (plans.records ?? plans.rows ?? plans.items ?? [])[0];
    if (!plan) throw new Error('no standard plan');
    const prices = expectOk(await call('POST', '/api/m/saas-plan-price/search', { token: admin, body: { domain: [['planId', '=', plan.id], ['active', '=', true]], fields: ['id', 'period', 'amountGross'] } }), 'prices');
    const list = prices.records ?? prices.rows ?? prices.items ?? [];
    const out = [];
    for (const [period, amountGross] of [['month', 1140], ['year', 11400]]) {
      const p = list.find((x) => x.period === period);
      if (p) {
        out.push(`${period} ${p.amountGross}`);
        continue;
      }
      expectOk(await call('POST', '/api/m/saas-plan-price', { token: admin, body: { planId: plan.id, period, amountGross } }), `price ${period}`);
      out.push(`${period} ${amountGross} (created)`);
    }
    return out.join(' · ');
  });

  await step('a new center (console) and its owner on the center host', async () => {
    const c = await newCenter('smoke');
    center = c;
    owner = c.owner;
    return `${c.slug} (tenant ${c.tenantId})`;
  });

  await step('«بيانات الفاتورة» → upsert_customer', async () => {
    const v = expectOk(await call('GET', '/api/subscription/billing', { host: center.host, token: owner }), 'view');
    if (v.checkout.blockedBy !== 'details_required') throw new Error(`expected details_required first, got ${v.checkout.blockedBy}`);
    const d = expectOk(await call('PUT', '/api/subscription/billing-details', {
      host: center.host, token: owner,
      body: { legalName: 'مركز اختبار الفوترة', legalNameEn: 'Billing smoke center', phone: args['owner-phone'], email: 'smoke@example.com', taxId: null, nationalId: null, address: { governorate: 'القاهرة', city: 'مدينة نصر', street: 'شارع الاختبار' }, lang: 'ar' },
    }), 'details');
    return `phone ${d.phone.slice(0, 6)}…`;
  });

  await step(`«الاشتراك الآن» (${args.period}) → create_invoice → the pay link; VAT-included totals`, async () => {
    const r = expectOk(await call('POST', '/api/subscription/checkout', { host: center.host, token: owner, body: { period: args.period } }), 'checkout');
    invoice = r.invoice;
    payUrl = r.payUrl;
    if (!payUrl) throw new Error('no pay link (a dry run?)');
    if (invoice.state !== 'open') throw new Error(`invoice state ${invoice.state}`);
    if (round2(invoice.amountTotal) !== round2(invoice.amountGross)) throw new Error(`Odoo total ${invoice.amountTotal} ≠ list price ${invoice.amountGross}`);
    const detail = expectOk(await call('GET', `/api/platform/billing/invoices/${await invoiceId()}`, { token: admin }), 'detail');
    const net = round2(invoice.amountGross / 1.14);
    if (round2(detail.invoice.amountUntaxed) !== net || round2(detail.invoice.amountTax) !== round2(invoice.amountGross - net)) {
      throw new Error(`VAT split ${detail.invoice.amountUntaxed} + ${detail.invoice.amountTax} ≠ ${net} + ${round2(invoice.amountGross - net)}`);
    }
    return `${invoice.number} / ${invoice.odooName} · ${invoice.amountGross} = ${detail.invoice.amountUntaxed} + ${detail.invoice.amountTax} VAT · ${invoice.periodStart} → ${invoice.periodEnd} · ${new URL(payUrl).origin}${new URL(payUrl).pathname}`;
  });

  await step('the branded pay page: pay with Demo (Playwright) → back to ECMS', async () => {
    const back = await payOnPage(payUrl, invoice, 'done');
    if (!back) throw new Error('never redirected to the ECMS return URL');
    const u = new URL(back);
    return `landed on ${u.host}${u.pathname}?inv=…`;
  });

  await step('Odoo\'s signed callback → pull → paid (no refresh: the doorbell alone)', async () => {
    const until = Date.now() + Number(args['callback-timeout']) * 1000;
    const id = await invoiceId();
    for (;;) {
      const d = expectOk(await call('GET', `/api/platform/billing/invoices/${id}`, { token: admin }), 'detail');
      const cb = d.events.find((e) => e.source === 'callback' && e.eventId && e.type === 'invoice.paid');
      if (d.invoice.state === 'paid' && cb) {
        if (cb.signatureOk !== true) throw new Error('the callback was not verified');
        const pay = d.payments[0];
        // which doorbell's pull applied it (the callback's, or the 60 s pull after «الدفع الآن» when it came first)
        const applied = d.events.find((e) => e.type === 'pull' && e.outcome === 'applied');
        return `${cb.type} (event ${cb.eventId.slice(0, 8)}…, signature ok) · applied by the ${applied?.source ?? '?'} pull · paid ${pay?.amount} by ${pay?.method} (${pay?.odooPaymentRef}) after ${Math.round((Date.now() - started) / 1000)} s`;
      }
      if (Date.now() > until) throw new Error(`not paid after ${args['callback-timeout']} s (state ${d.invoice.state}, events ${d.events.map((e) => `${e.source}:${e.type}:${e.outcome}`).join(', ')})`);
      await sleep(3000);
    }
  });

  await step('the subscription is extended (SubscriptionPaymentSink)', async () => {
    const s = expectOk(await call('GET', '/api/subscription', { host: center.host, token: owner }), 'subscription');
    if (s.state !== 'active') throw new Error(`subscription state ${s.state}`);
    if (s.currentPeriodEnd < invoice.periodEnd) throw new Error(`period end ${s.currentPeriodEnd} < ${invoice.periodEnd}`);
    const v = expectOk(await call('GET', '/api/subscription/billing', { host: center.host, token: owner }), 'view');
    const inv = v.invoices.find((i) => i.ref === invoice.ref);
    return `state ${s.state} · period end ${s.currentPeriodEnd} · invoice ${inv?.state} · PDF ${inv?.pdfUrl ? 'yes' : 'no'}`;
  });

  if (args.extended) {
    let c2 = null;
    let owner2 = '';
    let monthly = null;
    let yearly = null;
    let yearUrl = '';
    await step('extended: a second center checks out monthly, then switches to yearly before paying (plan_change)', async () => {
      c2 = await newCenter('smokex');
      owner2 = c2.owner;
      expectOk(await call('PUT', '/api/subscription/billing-details', { host: c2.host, token: owner2, body: { legalName: 'مركز الاختبار الثاني', phone: args['owner-phone'], lang: 'en' } }), 'details');
      monthly = expectOk(await call('POST', '/api/subscription/checkout', { host: c2.host, token: owner2, body: { period: 'month' } }), 'checkout month').invoice;
      const y = expectOk(await call('POST', '/api/subscription/checkout', { host: c2.host, token: owner2, body: { period: 'year' } }), 'checkout year');
      yearly = y.invoice;
      yearUrl = y.payUrl;
      const old = expectOk(await call('GET', `/api/platform/billing/invoices/${await invoiceIdOf(monthly.number)}`, { token: admin }), 'monthly detail');
      if (old.invoice.state !== 'cancelled' || old.invoice.cancelReason !== 'plan_change') throw new Error(`the monthly invoice is ${old.invoice.state}/${old.invoice.cancelReason}`);
      return `${monthly.number} cancelled in Odoo (${old.invoice.odooState}) → ${yearly.number} ${yearly.amountGross} ${yearly.periodStart} → ${yearly.periodEnd}`;
    });
    await step('extended: a pending payment (Demo «pending») → its doorbell → «إلغاء الرقم المرجعي» → paid by card', async () => {
      await payOnPage(yearUrl, yearly, 'pending');
      const until = Date.now() + Number(args['callback-timeout']) * 1000;
      let pending = null;
      while (!pending) {
        const v = expectOk(await call('GET', '/api/subscription/billing', { host: c2.host, token: owner2 }), 'view');
        pending = v.openInvoice?.pendingReference ?? null;
        if (!pending && Date.now() > until) throw new Error('the pending payment never showed');
        if (!pending) await sleep(3000);
      }
      const blocked = await call('POST', `/api/subscription/invoices/${yearly.ref}/pay`, { host: c2.host, token: owner2 });
      if (blocked.status !== 409) throw new Error(`«الدفع الآن» with a pending payment: HTTP ${blocked.status}`);
      const cancelled = expectOk(await call('POST', `/api/subscription/invoices/${yearly.ref}/cancel-reference`, { host: c2.host, token: owner2 }), 'cancel reference');
      if (cancelled.invoice.pendingReference) throw new Error('still pending after the cancellation');
      const p = expectOk(await call('POST', `/api/subscription/invoices/${yearly.ref}/pay`, { host: c2.host, token: owner2 }), 'pay');
      await payOnPage(p.payUrl, yearly, 'done');
      for (;;) {
        const s = expectOk(await call('GET', '/api/subscription', { host: c2.host, token: owner2 }), 'subscription');
        if (s.state === 'active' && s.currentPeriodEnd >= yearly.periodEnd) return `pending ${pending.method} ${pending.reference ? 'ref …' + String(pending.reference).slice(-4) : ''} cancelled → paid → active until ${s.currentPeriodEnd}`;
        if (Date.now() > until) throw new Error(`not active (${s.state})`);
        await sleep(3000);
      }
    });
    await step('extended: console «إشعار دائن» (half) on the paid invoice → an Odoo credit note; «مزامنة»', async () => {
      const id = await invoiceId();
      const cr = expectOk(await call('POST', `/api/platform/billing/invoices/${id}/credit`, { token: admin, body: { reason: 'smoke: a partial refund', amount: round2(invoice.amountGross / 2) } }), 'credit');
      const op = cr.ops.find((o) => o.kind === 'credit_invoice');
      if (op?.state !== 'done') throw new Error(`credit op ${op?.state} ${op?.lastError ?? ''}`);
      const rs = expectOk(await call('POST', `/api/platform/billing/invoices/${id}/resync`, { token: admin, body: { reason: 'smoke: check' } }), 'resync');
      if (rs.invoice.state !== 'paid') throw new Error(`after the credit the invoice is ${rs.invoice.state} (a paid invoice stays paid)`);
      if (JSON.stringify(rs).includes('access_token')) throw new Error('a token leaked into the console answer');
      return `credit note ${op.opKey.split('-').pop()} done · invoice stays ${rs.invoice.state} (refund by hand: billing_refund_manual) · odoo ${rs.invoice.odooPaymentState}`;
    });
  }

  if (args.otp) {
    await step(`a real OTP and one resend to ${args.otp.slice(0, 5)}…`, async () => {
      const a = expectOk(await call('POST', '/api/platform/integrations/odoo/test-otp', { token: admin, body: { phone: args.otp, lang: 'ar', prefer: 'sms_first' } }), 'otp');
      const b = expectOk(await call('POST', '/api/platform/integrations/odoo/test-otp', { token: admin, body: { phone: args.otp, lang: 'ar', prefer: 'whatsapp_only' } }), 'otp resend');
      if (!a.sent || !b.sent) throw new Error(`sent ${a.sent}/${b.sent} (${a.reasonCode}/${b.reasonCode})`);
      return `${a.channel} + ${b.channel} — check that BOTH arrived`;
    });
  }
} catch {
  // reported by step()
}

/** The console (engine) id of the run's invoice, found by its ECMS number. */
function invoiceId() {
  return invoiceIdOf(invoice.number);
}

/** A new center through the console, and its owner signed in on its host. */
async function newCenter(tag) {
  const slug = `${tag}${Date.now().toString(36)}`;
  const r = expectOk(await call('POST', '/api/platform/tenants', {
    token: admin, body: { slug, nameAr: 'مركز اختبار الفوترة', nameEn: 'Billing smoke center', ownerName: 'مالك الاختبار', ownerPhone: args['owner-phone'], ownerPassword: OWNER_PASSWORD },
  }), 'create center');
  const c = { slug, tenantId: r.tenantId, host: `${slug}.${args['tenant-base']}`, owner: '' };
  for (let i = 0; i < 120; i++) {
    const login = await call('POST', '/api/auth/login', { host: c.host, body: { login: args['owner-phone'], password: OWNER_PASSWORD } });
    if (login.status === 200 || login.status === 201) {
      c.owner = login.body.accessToken;
      return c;
    }
    await sleep(1000);
  }
  throw new Error('the center never became ready');
}

/**
 * Odoo's branded pay page in Chromium: the Demo provider with a simulated state (`done` | `pending`); resolves with
 * the ECMS return URL the browser was sent to (null if it was not within 90 s — a pending payment may stay on Odoo).
 */
async function payOnPage(url, inv, simulated) {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ headless: !args.headed });
  try {
    const page = await browser.newPage();
    const landed = new Promise((resolve) => {
      page.on('request', (req) => {
        if (req.isNavigationRequest() && req.url().includes(`inv=${inv.ref}`)) resolve(req.url());
      });
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const text = await page.textContent('body');
    if (inv.odooName && !text?.includes(inv.odooName)) throw new Error('the pay page does not show the invoice number');
    const radio = page.locator('input[name="o_payment_radio"]');
    if ((await radio.count()) > 1) await radio.first().check();
    const state = page.locator('#simulated_payment_state');
    if (await state.count()) await state.selectOption(simulated);
    else if (simulated !== 'done') throw new Error('no Demo simulated state on the page');
    const pay = page.locator('button[name="o_payment_submit_button"]');
    await pay.waitFor({ state: 'visible', timeout: 30_000 });
    for (let i = 0; i < 300 && (await pay.isDisabled()); i++) await sleep(100);
    await pay.click();
    return await Promise.race([landed, sleep(simulated === 'done' ? 90_000 : 15_000).then(() => null)]);
  } finally {
    await browser.close();
  }
}

/** The console id of an invoice by its ECMS number. */
async function invoiceIdOf(number) {
  const r = expectOk(await call('POST', '/api/m/saas-invoice/search', { token: admin, body: { domain: [['number', '=', number]], fields: ['id'] } }), 'invoice search');
  const row = (r.records ?? r.rows ?? r.items ?? [])[0];
  if (!row) throw new Error('invoice not found in the console');
  return row.id;
}


const failed = results.filter((r) => !r.ok).length;
console.log(`\n${failed ? 'FAILED' : 'PASSED'}: ${results.length - failed}/${results.length} steps in ${Math.round((Date.now() - started) / 1000)} s${center ? ` · center ${center.slug} (tenant ${center.tenantId})` : ''}`);
process.exit(failed ? 1 : 0);
