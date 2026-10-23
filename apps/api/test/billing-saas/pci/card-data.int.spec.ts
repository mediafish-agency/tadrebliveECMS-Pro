/**
 * PCI: no card data ever reaches ECMS, and what is sent anyway stays nowhere (docs/PCI.md §2, §4; docs/ODOO-ECMS-API.md
 * §23). Since v1.3 a card is typed only on Fawry's plugin page; ECMS answers the plugin URL and pays a saved card by its
 * Odoo token id. Over the real HTTP stack:
 *  - «إضافة بطاقة جديدة» (`pay/card/add`) → the fake Fawry plugin → back with `card=added&token_id`, then `pay/card`
 *    `{tokenId}` through 3DS, frictionless and declined — init_payment carried the token id only;
 *  - every way a card could be sent anyway — a `card` object, a `cvv` beside the token, `number` / `pan` / `expMonth` /
 *    `CVV` / `Card` / `card_number` / `exp_month` keys at any depth, a PAN as a value, a key or a JSON number, an array —
 *    on `pay/card` and on `pay/card/add`: `400 card_data_not_accepted`, a FIXED answer (no path, no value); a malformed,
 *    form-encoded or oversized body; an injected exception carrying the number; a transport error; an R2P wallet phone;
 * then ZERO hits for the PAN (plain, spaced, dashed, last 12 digits), the CVV and the wallet phone — and none for the
 * plugin session's nonce — in everything the process wrote (every log level on), in every row of every platform table
 * and of the center's database, and in every response. And: the card routes never carry `req.rawBody`, every cart
 * answer is no-store, and the fake Odoo never saw a card (its `/__card_seen` is empty, no init_payment had a card or a
 * CVV key).
 */
import { CARDS, startCartHarness } from '../orders/order-harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsoleLogger } from '@nestjs/common';
import { API, type SaasCardAddResponse, type SaasOrderView, type SaasPayStep } from '@ecms/shared';
import pg from 'pg';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { CARD_PATH_RE } from '../../../src/commerce/billing/orders/pci.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { sql } from 'drizzle-orm';
import type { Res } from '../harness.js';

/** what the card / wallet routes saw after the body parsers (the spy runs before the routes) */
const seen: { path: string; rawBody: boolean; parsed: boolean }[] = [];
const t = await startCartHarness({
  beforeListen: (app) => app.use((req: { originalUrl: string; method: string; rawBody?: unknown; body?: unknown }, _res: unknown, next: () => void) => {
    const path = req.originalUrl.split('?')[0]!;
    if (req.method === 'POST' && CARD_PATH_RE.test(path)) seen.push({ path, rawBody: req.rawBody !== undefined, parsed: !!req.body && typeof req.body === 'object' });
    next();
  }),
});
const h = t.h;

const PAN = '4242424242424242';
const CVV = '739';
const WALLET = '01198765432';
/** the plugin's test cards typed on the fake Fawry page (they must never reach ECMS either) */
const TYPED = [CARDS.threeDs, CARDS.frictionless, CARDS.declined];
const nonces: string[] = [];

/** Every form a card value could take, the wallet phone and the plugin sessions' nonces (docs/PCI.md §4; e2e/helpers/pci-scan.ts's forms). */
function needles(): { what: string; re: RegExp }[] {
  const out: { what: string; re: RegExp }[] = [];
  for (const pan of [PAN, ...TYPED]) {
    const g = pan.match(/.{4}/g)!;
    out.push({ what: `pan ${pan.slice(-4)}`, re: new RegExp(pan) }, { what: `spaced ${pan.slice(-4)}`, re: new RegExp(g.join('\\s+')) },
      { what: `dashed ${pan.slice(-4)}`, re: new RegExp(g.join('-')) }, { what: `last12 ${pan.slice(-4)}`, re: new RegExp(`(?<![0-9])${pan.slice(-12)}`) });
  }
  out.push({ what: 'cvv', re: new RegExp(`(?:["'=]|:\\s*)${CVV}(?=["',}\\]\\s&]|$)`) });
  out.push({ what: 'wallet phone', re: new RegExp(`${WALLET.slice(1)}`) });
  for (const n of nonces) out.push({ what: 'plugin nonce', re: new RegExp(n.replace(/[-]/g, '\\-')) });
  return out;
}
const hits = (where: string, text: string) => needles().filter((n) => n.re.test(text)).map((n) => `${where}: ${n.what}`);

describe.skipIf(!h.up)('PCI: no card data reaches ECMS, and none stays (integration, the real HTTP stack)', () => {
  const captured: string[] = [];
  const responses: Res<unknown>[] = [];
  const restore: (() => void)[] = [];
  let center: Awaited<ReturnType<typeof h.provisionCenter>>;
  let ref = '';

  const call = async <T>(method: string, path: string, o: Parameters<typeof h.call>[2] = {}): Promise<Res<T>> => {
    const r = await h.call<T>(method, path, { host: center.host, token: center.ownerToken, ...o });
    responses.push(r as Res<unknown>);
    return r;
  };
  /** a fresh order of the center (the previous one paid / reset away): its ref */
  const freshOrder = async (period: 'month' | 'year' = 'month') => {
    // the order before was paid (its next period pending): that period has started — Phase 10 review #1 refuses a period
    // after a pending one (checkout_blocked renewal_paid)
    await platformDb().execute(sql`update subscriptions set pending_plan_id = null, pending_from = null where tenant_id = ${center.tenantId}`);
    const r = await call<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { body: { period } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.order.ref;
  };
  const payCard = (body: unknown, raw?: string, headers?: Record<string, string>) =>
    call<SaasPayStep & { code?: string }>('POST', API.saas.subscriptionOrders.payCard(ref), raw === undefined ? { body } : { raw, headers });
  const addCard = (body: unknown = {}, raw?: string, headers?: Record<string, string>) =>
    call<SaasCardAddResponse & { code?: string }>('POST', API.saas.subscriptionOrders.addCard(ref), raw === undefined ? { body } : { raw, headers });
  /** «إضافة بطاقة جديدة» → the fake Fawry plugin with `number` → back: the token id */
  const added = async (number: string): Promise<number> => {
    const a = await addCard();
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    nonces.push(new URL(a.body.pluginUrl).searchParams.get('returnUrl')!.split('/').at(-1)!);
    const back = await t.plugin(a.body.pluginUrl, number);
    expect(back.searchParams.get('card'), back.href).toBe('added');
    return Number(back.searchParams.get('token_id'));
  };

  beforeAll(async () => {
    await t.boot();
    // every log level on, and everything the process writes captured
    h.app.useLogger(new ConsoleLogger('ecms', { logLevels: ['log', 'error', 'warn', 'debug', 'verbose', 'fatal'] }));
    for (const stream of [process.stdout, process.stderr]) {
      const orig = stream.write.bind(stream);
      (stream as { write: unknown }).write = (chunk: unknown, ...rest: unknown[]) => {
        captured.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
        return (orig as (...a: unknown[]) => boolean)(chunk, ...rest);
      };
      restore.push(() => ((stream as { write: unknown }).write = orig));
    }
    for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      const orig = console[k];
      console[k] = (...a: unknown[]) => {
        captured.push(a.map((x) => (typeof x === 'string' ? x : x instanceof Error ? `${x.message}\n${x.stack}` : JSON.stringify(x))).join(' '));
        orig(...a);
      };
      restore.push(() => (console[k] = orig));
    }
    center = await h.provisionCenter('01022233344');
    await h.app.get(CenterBillingService).saveDetails(center.tenantId, center.ownerId, {
      legalName: 'مركز الاختبار', legalNameEn: null, phoneE164: '+201022233344', email: null, taxId: null, nationalId: null, address: null, lang: 'ar',
    });
    ref = await freshOrder();
  }, 120_000);

  afterAll(async () => {
    for (const r of restore) r();
    await h.dropAll();
  }, 120_000);

  it('a card added on Fawry\'s plugin is paid by its token only: through 3DS, frictionless, declined', async () => {
    const threeDs = await added(CARDS.threeDs);
    const step = await payCard({ tokenId: threeDs });
    expect(step.status, JSON.stringify(step.body)).toBe(200);
    expect(step.body.step).toBe('redirect_3ds');
    // the attempt is reset so the next ones can run
    expect((await call('POST', API.saas.subscriptionOrders.reset(ref))).status).toBe(200);
    const declined = await added(CARDS.declined);
    const no = await payCard({ tokenId: declined });
    expect(no.status).toBe(402);
    expect(no.body.code).toBe('payment_declined');
    const frictionless = await added(CARDS.frictionless);
    expect((await payCard({ tokenId: frictionless })).body.step).toBe('paid');
    await t.settle();
    // init_payment carried exactly the four keys of a token charge
    for (const c of h.odoo.fake.callsOf('init_payment').filter((x) => x.data['method'] === 'card')) {
      expect(Object.keys(c.data).sort()).toEqual(['ecms_order_ref', 'idempotency_key', 'method', 'token_id']);
    }
    ref = await freshOrder();
  });

  it('a card sent anyway: 400 card_data_not_accepted, a fixed answer with no path or value — on pay/card and pay/card/add', async () => {
    const spaced = PAN.match(/.{4}/g)!.join(' ');
    const bodies: unknown[] = [
      { card: { number: PAN, expMonth: '09', expYear: '2039', cvv: CVV, holder: 'TEST HOLDER' } },
      { tokenId: 1, cvv: CVV }, { number: PAN }, { pan: PAN }, { tokenId: 1, CVV }, { Card: { Number: spaced } }, { tokenId: 1, extra: { cvc: CVV } },
      { tokenId: 1, expMonth: '09', expYear: '39' }, { tokenId: 1, exp_month: '09' }, { tokenId: 1, card_number: PAN }, { tokenId: 1, note: spaced },
      { tokenId: Number(PAN) }, { [PAN]: 1 }, [{ cvv: CVV }], { tokenId: 1, cardholder_name: 'TEST HOLDER' }, { 'card[number]': PAN },
    ];
    for (const b of bodies) {
      for (const send of [payCard, addCard]) {
        const r = await send(b);
        expect(r.status, JSON.stringify(b).slice(0, 40)).toBe(400);
        expect(r.body, JSON.stringify(b).slice(0, 40)).toEqual({
          statusCode: 400, code: 'card_data_not_accepted',
          message: { ar: 'لا يقبل ECMS بيانات البطاقة. أضف البطاقة في صفحة فوري الآمنة، ثم ادفع بها.', en: 'ECMS does not accept card details. Add the card on Fawry\'s secure page, then pay with it.' },
        });
      }
    }
    // any other shape is card_invalid (paths only, never a value); nothing reached Odoo
    const calls = h.odoo.fake.callsOf('init_payment').length;
    for (const b of [{}, { tokenId: 'x' }, { tokenId: 1.5 }, { tokenId: 1, other: true }, null]) {
      const r = await payCard(b);
      expect(r.status, JSON.stringify(b)).toBe(400);
      expect(r.body.code).toBe('card_invalid');
    }
    expect(JSON.stringify((await payCard({ tokenId: 'x' })).body)).toContain('tokenId');
    expect((await addCard({ other: true })).body.code).toBe('card_invalid');
    expect(h.odoo.fake.callsOf('init_payment').length).toBe(calls);
  });

  it('a malformed, a non-JSON and an oversized body: fixed refusals, the body never echoed', async () => {
    for (const send of [payCard, addCard]) {
      const malformed = await send(null, `{"card":{"number":"${PAN}","cvv":"${CVV}"`, { 'content-type': 'application/json' });
      expect(malformed.status).toBe(400);
      expect(malformed.body.code).toBe('card_invalid');
      const text = await send(null, `number=${PAN}&cvv=${CVV}`, { 'content-type': 'application/x-www-form-urlencoded' });
      expect(text.status).toBe(400);
      const big = await send(null, JSON.stringify({ card: { number: PAN, expMonth: '09', expYear: '39', cvv: CVV, holder: 'x'.repeat(5000) } }), { 'content-type': 'application/json' });
      expect(big.status).toBe(413);
    }
  });

  it('a transport error (a timeout), an injected exception carrying the number: fixed 503s', async () => {
    h.odoo.fake.faults.push({ callname: 'start_card_tokenization', kind: 'timeout', delayMs: 4_000 });
    const slow = await addCard();
    expect(slow.status).toBe(503);
    expect(slow.body.code).toBe('billing_unavailable');
    const odoo = h.app.get(OdooService);
    const orig = odoo.paymentSlot.bind(odoo);
    let thrown = 0;
    odoo.paymentSlot = (async () => {
      thrown++;
      throw new Error(`boom ${PAN} cvv=${CVV}`);
    }) as typeof odoo.paymentSlot;
    try {
      // the add first (a card attempt left `starting` by the second would make the add a payment_in_progress)
      for (const r of [await addCard(), await payCard({ tokenId: 1 })]) {
        expect(r.status).toBe(503);
        expect(r.body.code).toBe('billing_unavailable');
      }
      expect(thrown).toBeGreaterThanOrEqual(2);
    } finally {
      odoo.paymentSlot = orig;
    }
  });

  it('an R2P wallet phone travels once and stays nowhere', async () => {
    // the injected exception left its attempt starting: stale now, so Odoo settles it and a new attempt may start
    await platformDb().execute(`update billing_orders set attempt = jsonb_set(attempt, '{started_at}', to_jsonb((now() - interval '10 minutes')::text)) where ref = '${ref}' and attempt is not null`);
    const r = await call<SaasPayStep>('POST', API.saas.subscriptionOrders.payWallet(ref), { body: { subtype: 'r2p', phone: WALLET } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.step).toBe('wallet_approval');
  });

  it('nothing stayed: logs, every platform and center table, the responses; no rawBody; no-store; the fake Odoo never saw a card', async () => {
    await t.settle();
    expect(nonces.length).toBeGreaterThanOrEqual(3);
    // the parsers: never a raw copy on the card / card-add / wallet routes, and they did parse
    expect(seen.length).toBeGreaterThanOrEqual(30);
    expect(seen.filter((s) => s.rawBody)).toEqual([]);
    expect(seen.some((s) => s.path.endsWith('/pay/card/add'))).toBe(true);
    // every cart answer is no-store (errors included)
    for (const r of responses) {
      expect(String(r.headers['cache-control'] ?? ''), JSON.stringify(r.body).slice(0, 80)).toContain('no-store');
      expect(r.headers['pragma']).toBe('no-cache');
    }
    // the responses (the plugin URL is answered once, to the owner: its nonce is not a leak there)
    const answered = responses.map((r) => JSON.stringify(r.body).replace(/"pluginUrl":"[^"]*"/, '"pluginUrl":"…"') + JSON.stringify(r.headers));
    expect(answered.flatMap((x, i) => hits(`response ${i}`, x))).toEqual([]);
    // everything the process wrote
    expect(captured.length).toBeGreaterThan(0);
    expect(hits('logs', captured.join('\n'))).toEqual([]);
    // every row of every platform table
    const tables = (await platformDb().execute(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`)).rows as { table_name: string }[];
    expect(tables.length).toBeGreaterThan(20);
    const found: string[] = [];
    for (const { table_name } of tables) {
      const rows = (await platformDb().execute(`select t::text as x from "${table_name}" t`)).rows as { x: string }[];
      found.push(...hits(`platform.${table_name}`, rows.map((r) => r.x).join('\n')));
    }
    // and the center's own database
    const db = (await platformDb().execute(`select db_name from tenants where id = ${center.tenantId}`)).rows[0] as { db_name: string };
    const c = new pg.Client({ host: process.env['DB_HOST'], port: Number(process.env['DB_PORT']), user: process.env['DB_USER'], password: process.env['DB_PASSWORD'], database: db.db_name });
    await c.connect();
    try {
      const ct = (await c.query<{ table_name: string }>(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)).rows;
      for (const { table_name } of ct) {
        const rows = (await c.query<{ x: string }>(`select t::text as x from "${table_name}" t`)).rows;
        found.push(...hits(`center.${table_name}`, rows.map((r) => r.x).join('\n')));
      }
    } finally {
      await c.end();
    }
    expect(found).toEqual([]);
    // no card ever reached the fake Odoo: nothing seen, no init_payment with a card or a CVV
    expect(h.odoo.fake.cardSeen).toEqual([]);
    for (const call of h.odoo.fake.callsOf('init_payment')) {
      expect(call.data).not.toHaveProperty('card');
      expect(call.data).not.toHaveProperty('cvv');
      expect(['[dropped]', undefined]).toContain(call.data['wallet']);
    }
    expect(JSON.stringify(h.odoo.fake.calls)).not.toMatch(new RegExp(`${PAN}|${CARDS.threeDs}|${CARDS.frictionless}|${CARDS.declined}`));
  });
});
