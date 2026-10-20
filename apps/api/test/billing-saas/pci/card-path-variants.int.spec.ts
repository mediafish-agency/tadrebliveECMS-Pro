/**
 * PCI (integration review; v1.3 defence in depth): the card / card-add / wallet routes keep their own parser whatever
 * spelling of the path reaches them. Express routes case-insensitively (and ignores a trailing slash), so `…/PAY/CARD`
 * reaches the card route too: it must get the same 4 KB parser WITHOUT a rawBody copy, the same fixed refusals (a
 * malformed JSON body's parser error quotes the body — it must never reach a log line or a response; a card sent anyway
 * is `card_data_not_accepted`) and no-store. And a malformed JSON body on ANY other route never has its text logged or
 * echoed either (the parser error's message quotes it).
 */
import { CARDS, startCartHarness } from '../orders/order-harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsoleLogger } from '@nestjs/common';
import { API, type SaasOrderView } from '@ecms/shared';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import type { Res } from '../harness.js';

/** what any POST .../pay/(card|card/add|wallet) saw after the body parsers — matched case-insensitively here, on purpose */
const seen: { path: string; rawBody: boolean }[] = [];
const t = await startCartHarness({
  beforeListen: (app) => app.use((req: { originalUrl: string; method: string; rawBody?: unknown }, _res: unknown, next: () => void) => {
    const path = req.originalUrl.split('?')[0]!;
    if (req.method === 'POST' && /\/pay\/(?:card(?:\/add)?|wallet)\/?$/i.test(path)) seen.push({ path, rawBody: req.rawBody !== undefined });
    next();
  }),
});
const h = t.h;
const PAN = CARDS.frictionless;
const CVV = '739';

describe.skipIf(!h.up)('PCI: the card route\'s parser for every spelling of its path (integration)', () => {
  const captured: string[] = [];
  const restore: (() => void)[] = [];
  let center: Awaited<ReturnType<typeof h.provisionCenter>>;
  let ref = '';
  const leaks = (text: string) => [PAN, PAN.slice(-12), `"${CVV}"`].filter((n) => text.includes(n));

  beforeAll(async () => {
    await t.boot();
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
    center = await h.provisionCenter('01022233355');
    await h.app.get(CenterBillingService).saveDetails(center.tenantId, center.ownerId, {
      legalName: 'مركز المسارات', legalNameEn: null, phoneE164: '+201022233355', email: null, taxId: null, nationalId: null, address: null, lang: 'ar',
    });
    const r = await h.call<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { host: center.host, token: center.ownerToken, body: { period: 'month' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    ref = r.body.order.ref;
  }, 120_000);

  afterAll(async () => {
    for (const r of restore) r();
    await h.dropAll();
  }, 120_000);

  it('…/PAY/CARD, …/Pay/Card/, …/PAY/CARD/ADD and …/pay/WALLET: the card parser (no rawBody), its fixed refusals, no-store — nothing logged or echoed', async () => {
    const as = { host: center.host, token: center.ownerToken };
    const base = API.saas.subscriptionOrders.payCard(ref);
    const responses: Res<unknown>[] = [];
    const send = async (path: string, raw: string, type = 'application/json') => {
      const r = await h.call('POST', path, { ...as, raw, headers: { 'content-type': type } });
      responses.push(r);
      return r;
    };
    // malformed JSON quoting the card: the fixed refusal of the card parser
    for (const path of [base.replace(/pay\/card$/, 'PAY/CARD'), base.replace(/pay\/card$/, 'Pay/Card/'), `${base.replace(/pay\/card$/, 'PAY/CARD')}/ADD`]) {
      const bad = await send(path, `{"card":{"number":"${PAN}","cvv":"${CVV}"`);
      expect(bad.status, path).toBe(400);
      expect((bad.body as { code: string }).code, path).toBe('card_invalid');
      const form = await send(path, `number=${PAN}&cvv=${CVV}`, 'application/x-www-form-urlencoded');
      expect(form.status, path).toBe(400);
    }
    const wallet = await send(API.saas.subscriptionOrders.payWallet(ref).replace(/wallet$/, 'WALLET'), `{"subtype":"r2p","phone":"01198765432"`);
    expect(wallet.status).toBe(400);
    expect((wallet.body as { code: string }).code).toBe('wallet_phone');
    // a well-formed card on the upper-case paths reaches the routes through the same parser — and is refused there
    for (const path of [base.replace(/pay\/card$/, 'PAY/CARD'), `${base}/Add/`]) {
      const card = await send(path, JSON.stringify({ card: { number: PAN, expMonth: '09', expYear: '39', cvv: CVV } }));
      expect(card.status, path).toBe(400);
      expect(card.body, path).toEqual({ statusCode: 400, code: 'card_data_not_accepted', message: expect.any(Object) });
    }
    // a saved card's token on the upper-case path is paid through the same parser
    const ok = await send(base.replace(/pay\/card$/, 'PAY/CARD'), JSON.stringify({ tokenId: t.savedCard(ref, CARDS.frictionless) }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((ok.body as { step: string }).step).toBe('paid');

    // the malformed ones never reach the routes (the card parser answered them); the others did, without a raw copy
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(seen.filter((s) => s.rawBody)).toEqual([]);
    for (const r of responses) {
      expect(String(r.headers['cache-control'] ?? '')).toContain('no-store');
      expect(leaks(JSON.stringify(r.body))).toEqual([]);
    }
    expect(leaks(captured.join('\n'))).toEqual([]);
  });

  it('a malformed JSON body on any other route: its text never logged, never echoed', async () => {
    const r = await h.call('POST', API.saas.subscriptionOrders.create, { host: center.host, token: center.ownerToken, raw: `{"period":"month","x":"${PAN}`, headers: { 'content-type': 'application/json' } });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(leaks(JSON.stringify(r.body))).toEqual([]);
    expect(leaks(captured.join('\n'))).toEqual([]);
  });
});
