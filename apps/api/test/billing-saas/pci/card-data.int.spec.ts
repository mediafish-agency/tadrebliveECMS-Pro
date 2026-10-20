/**
 * PCI: card data never stays anywhere (docs/PCI.md §3, §5; docs/CART-PAYMENTS-PLAN.md §B.8, §D). Every card path of the
 * real HTTP stack — a new card through 3DS (typed with spaces), a frictionless card, a saved card + CVV, a decline (an
 * Odoo error), the 422s (number, expiry, CVV, a number typed into the holder, an unknown key), a transport error (a
 * timeout), an injected exception carrying the number, a malformed / non-JSON / oversized body, and an R2P wallet
 * phone — then ZERO hits for the PAN, the spaced PAN, its last 12 digits and the CVV (and the wallet phone):
 *  - in everything the process wrote (stdout / stderr / console, every log level on);
 *  - in every row of every platform table (`select t::text`) and of the center's own database;
 *  - in every response (bodies and headers).
 * And: the card / wallet routes never carry `req.rawBody`, every cart answer is no-store, the fake Odoo saw the card
 * (its last 4 digits only) — so the data did travel, and only there.
 */
import { CARDS, startCartHarness } from '../orders/order-harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsoleLogger } from '@nestjs/common';
import { API, type SaasOrderView, type SaasPayStep } from '@ecms/shared';
import pg from 'pg';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { CARD_PATH_RE } from '../../../src/commerce/billing/orders/pci.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { platformDb } from '../../../src/db/platform-db.js';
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
const DECLINED = CARDS.declined;
const FRICTIONLESS = CARDS.frictionless;

/** Every form a card value could take, and the wallet phone (docs/PCI.md §5; e2e/helpers/pci-scan.ts's forms). */
function needles(): { what: string; re: RegExp }[] {
  const out: { what: string; re: RegExp }[] = [];
  for (const pan of [PAN, DECLINED, FRICTIONLESS]) {
    const g = pan.match(/.{4}/g)!;
    out.push({ what: `pan ${pan.slice(-4)}`, re: new RegExp(pan) }, { what: `spaced ${pan.slice(-4)}`, re: new RegExp(g.join('\\s+')) },
      { what: `dashed ${pan.slice(-4)}`, re: new RegExp(g.join('-')) }, { what: `last12 ${pan.slice(-4)}`, re: new RegExp(`(?<![0-9])${pan.slice(-12)}`) });
  }
  out.push({ what: 'cvv', re: new RegExp(`(?:["'=]|:\\s*)${CVV}(?=["',}\\]\\s&]|$)`) });
  out.push({ what: 'wallet phone', re: new RegExp(`${WALLET.slice(1)}`) });
  return out;
}
const hits = (where: string, text: string) => needles().filter((n) => n.re.test(text)).map((n) => `${where}: ${n.what}`);

describe.skipIf(!h.up)('PCI: card data never stays (integration, the real HTTP stack)', () => {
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
    const r = await call<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { body: { period } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.order.ref;
  };
  const payCard = (body: unknown, raw?: string, headers?: Record<string, string>) =>
    call<SaasPayStep & { code?: string }>('POST', API.saas.subscriptionOrders.payCard(ref), raw === undefined ? { body } : { raw, headers });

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
        captured.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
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

  it('a new card typed with spaces goes through 3DS; the 422s answer fixed codes with paths only', async () => {
    const ok = await payCard({ card: { number: PAN.match(/.{4}/g)!.join(' '), expMonth: '09', expYear: '2039', cvv: CVV, holder: 'TEST HOLDER' } });
    expect(ok.status).toBe(200);
    expect(ok.body.step).toBe('redirect_3ds');
    // the attempt is reset so the next ones can run
    expect((await call('POST', API.saas.subscriptionOrders.reset(ref))).status).toBe(200);
    const bad = async (card: Record<string, unknown>, code: string, status = 422) => {
      const r = await payCard({ card: { number: PAN, expMonth: '09', expYear: '39', cvv: CVV, ...card } });
      expect(r.status, code).toBe(status);
      expect((r.body as { code: string }).code).toBe(code);
    };
    await bad({ number: '4242424242424241' }, 'card_number');
    await bad({ expMonth: '01', expYear: '20' }, 'card_expiry');
    await bad({ cvv: '73' }, 'card_cvv');
    await bad({ holder: `MR ${PAN}` }, 'card_invalid', 400);
    await bad({ extra: PAN }, 'card_invalid', 400);
    const issues = await payCard({ card: { number: 4242424242424242, expMonth: '09', expYear: '39', cvv: CVV } });
    expect(issues.status).toBe(400);
    expect(JSON.stringify(issues.body)).toContain('card.number');
  });

  it('an Odoo error (declined), a frictionless card, then a saved card + CVV', async () => {
    const declined = await payCard({ card: { number: DECLINED, expMonth: '09', expYear: '39', cvv: CVV } });
    expect(declined.status).toBe(402);
    expect((declined.body as { code: string }).code).toBe('payment_declined');
    const paid = await payCard({ card: { number: FRICTIONLESS, expMonth: '09', expYear: '39', cvv: CVV } });
    expect(paid.body.step).toBe('paid');
    await t.settle();
    // the next period's order: the saved card + CVV
    ref = await freshOrder();
    const saved = await call<{ savedCards: { tokenId: number }[] }>('GET', API.saas.subscriptionOrders.savedCards(ref));
    expect(saved.body.savedCards).toHaveLength(1);
    const again = await payCard({ tokenId: saved.body.savedCards[0]!.tokenId, cvv: CVV });
    expect(again.body.step).toBe('paid');
    await t.settle();
  });

  it('a transport error (a timeout: «checking»), an injected exception carrying the number (a fixed 503)', async () => {
    ref = await freshOrder();
    h.odoo.fake.faults.push({ callname: 'init_payment', kind: 'timeout', delayMs: 4_000 });
    const checking = await payCard({ card: { number: PAN, expMonth: '09', expYear: '39', cvv: CVV } });
    expect(checking.body.step).toBe('checking');
    // the attempt is starting: let it be stale so the next path runs
    await platformDb().execute(`update billing_orders set attempt = jsonb_set(attempt, '{started_at}', to_jsonb((now() - interval '10 minutes')::text)) where ref = '${ref}'`);
    const odoo = h.app.get(OdooService);
    const orig = odoo.paymentSlot.bind(odoo);
    let thrown = false;
    odoo.paymentSlot = (async () => {
      thrown = true;
      throw new Error(`boom ${PAN} cvv=${CVV}`);
    }) as typeof odoo.paymentSlot;
    try {
      const boom = await payCard({ card: { number: PAN, expMonth: '09', expYear: '39', cvv: CVV } });
      expect(thrown).toBe(true);
      expect(boom.status).toBe(503);
      expect((boom.body as { code: string }).code).toBe('billing_unavailable');
    } finally {
      odoo.paymentSlot = orig;
    }
  });

  it('a malformed, a non-JSON and an oversized body: fixed refusals, the body never echoed', async () => {
    const malformed = await payCard(null, `{"card":{"number":"${PAN}","cvv":"${CVV}"`, { 'content-type': 'application/json' });
    expect(malformed.status).toBe(400);
    expect((malformed.body as { code: string }).code).toBe('card_invalid');
    const text = await payCard(null, `number=${PAN}&cvv=${CVV}`, { 'content-type': 'application/x-www-form-urlencoded' });
    expect(text.status).toBe(400);
    const big = await payCard(null, JSON.stringify({ card: { number: PAN, expMonth: '09', expYear: '39', cvv: CVV, holder: 'x'.repeat(5000) } }), { 'content-type': 'application/json' });
    expect(big.status).toBe(413);
  });

  it('an R2P wallet phone travels once and stays nowhere', async () => {
    // the injected exception left its attempt starting: stale now, so Odoo settles it and a new attempt may start
    await platformDb().execute(`update billing_orders set attempt = jsonb_set(attempt, '{started_at}', to_jsonb((now() - interval '10 minutes')::text)) where ref = '${ref}'`);
    const r = await call<SaasPayStep>('POST', API.saas.subscriptionOrders.payWallet(ref), { body: { subtype: 'r2p', phone: WALLET } });
    expect(r.status).toBe(200);
    expect(r.body.step).toBe('wallet_approval');
  });

  it('nothing stayed: logs, every platform and center table, the responses; no rawBody; no-store; the fake saw the card', async () => {
    await t.settle();
    // the parsers: never a raw copy on the card / wallet routes, and they did parse
    expect(seen.length).toBeGreaterThanOrEqual(10);
    expect(seen.filter((s) => s.rawBody)).toEqual([]);
    // every cart answer is no-store (errors included)
    for (const r of responses) {
      expect(String(r.headers['cache-control'] ?? ''), JSON.stringify(r.body).slice(0, 80)).toContain('no-store');
      expect(r.headers['pragma']).toBe('no-cache');
    }
    // the responses
    expect(responses.flatMap((r, i) => hits(`response ${i}`, JSON.stringify(r.body) + JSON.stringify(r.headers)))).toEqual([]);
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
    // the data did travel — to Odoo, and only its last 4 digits are kept there (the fake's call log drops it)
    expect(h.odoo.fake.cardSeen).toEqual(expect.arrayContaining(['4242', '0010', '1111']));
    for (const call of h.odoo.fake.callsOf('init_payment')) {
      expect(['[dropped]', undefined]).toContain(call.data['card']);
      expect(['[dropped]', undefined]).toContain(call.data['cvv']);
      expect(['[dropped]', undefined]).toContain(call.data['wallet']);
    }
  });
});
