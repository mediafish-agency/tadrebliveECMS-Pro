/**
 * The ECMS Odoo client (commerce/odoo/odoo-client.ts) against the fake (test/fakes/fake-odoo-server.ts) over real HTTP:
 * the §2 validation order, `ping`, `send_otp` idempotency (a retry of one send is replayed, a resend with a new
 * send_count really sends), the in-doubt transport failures (a JSON-RPC error on a write included), and the secret
 * never leaving the header. Also the keys parser of cli/odoo-credentials.ts.
 */
import '../core/test-env.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { inspect } from 'node:util';
import { otpSendKey } from '@ecms/shared';
import { OdooClient, OdooTransportError, type SendOtpInput } from '../../src/commerce/odoo/odoo-client.js';
import { OdooKeysParseError, parseOdooKeys } from '../../src/commerce/odoo/credentials.js';
import { startFakeOdooServer } from '../fakes/fake-odoo-server.js';

const fake = await startFakeOdooServer(0);
const PK = `pk_ecms_${'ab12'.repeat(8)}`;
const SECRET = 'S3cr3t-value_With-43-characters-xxxxxxxxxxx';
const client = (o: { secret?: string; environment?: 'test' | 'production'; writeTimeoutMs?: number } = {}) =>
  new OdooClient({ publicKey: PK, secret: o.secret ?? SECRET, environment: o.environment ?? 'test' }, { url: fake.url, writeTimeoutMs: o.writeTimeoutMs ?? 2_000, readTimeoutMs: 2_000 });

const otp = (n: number, code = '090817'): SendOtpInput => ({
  idempotencyKey: otpSendKey('3f0b8c1e-2a4d-4b8e-9c1f-0123456789ab', n), phoneE164: '+201012345678', code, lang: 'ar', purpose: 'signup',
  prefer: n === 1 ? 'sms_first' : 'whatsapp_only', smsText: `رمز التحقق ${code}`, isResend: n > 1,
});

afterAll(() => new Promise<void>((r) => fake.server.close(() => r())));
beforeEach(() => fake.fake.reset());

describe('Odoo client', () => {
  it('ping: the readiness checklist, dry run without a sandbox company', async () => {
    const r = await client().ping();
    expect(r.outcome).toEqual({ kind: 'ok', code: 200 });
    expect(r.dryRun).toBe(false);
    expect(r.data).toMatchObject({ journal_ok: true, tax_ok: true, portal_payment_enabled: true, otp: { installed: true, sms: true }, schema_version: '1.0' });
    fake.fake.env.sandbox = false;
    const dry = await client().ping();
    expect(dry.dryRun).toBe(true);
    expect(dry.data?.company).toEqual({ id: 0, name: 'ECMS Dry Run', vat: null });
    expect(dry.data?.otp.sms).toBe(false);
  });

  it('the validation order: wrong secret → 401 invalid_credentials; production without opt-in → 403', async () => {
    expect((await client({ secret: 'wrong-secret' }).ping()).outcome).toMatchObject({ kind: 'error', code: 401, error: 'invalid_credentials' });
    fake.fake.env.productionEnabled = false;
    expect((await client({ environment: 'production' }).ping()).outcome).toMatchObject({ kind: 'error', code: 403, error: 'production_disabled' });
    fake.fake.env.suspended = true;
    expect((await client().ping()).outcome).toMatchObject({ code: 403, error: 'client_suspended' });
  });

  it('send_otp: a network retry of one send is replayed (one delivery); a resend is a new key and really sends', async () => {
    const first = await client().sendOtp(otp(1));
    expect(first.data).toEqual({ sent: true, channel: 'sms', reason_code: null });
    const retry = await client().sendOtp(otp(1));
    expect(retry.replayed).toBe(true);
    expect(fake.fake.deliveries).toHaveLength(1);
    const resend = await client().sendOtp(otp(2, '654321'));
    expect(resend.replayed).toBe(false);
    expect(resend.data).toEqual({ sent: true, channel: 'whatsapp', reason_code: null });
    expect(fake.fake.deliveries.map((d) => [d.key.split(':').at(-1), d.code, d.channel])).toEqual([['1', '090817', 'sms'], ['2', '654321', 'whatsapp']]);
    // the code is never in the fake's call log (like the addon's redacted audit)
    expect(JSON.stringify(fake.fake.calls)).not.toContain('090817');
  });

  it('the params hash leaves the code out (a retry with another code is still a replay); other data → 409', async () => {
    await client().sendOtp(otp(1, '111111'));
    expect((await client().sendOtp(otp(1, '222222'))).replayed).toBe(true);
    const conflict = await client().sendOtp({ ...otp(1), lang: 'en' });
    expect(conflict.outcome).toMatchObject({ kind: 'error', code: 409, error: 'idempotency_key_conflict' });
    expect(fake.fake.deliveries).toHaveLength(1);
  });

  it('otp_not_installed (501); invalid fields (400 invalid_field)', async () => {
    fake.fake.env.otpInstalled = false;
    expect((await client().sendOtp(otp(1))).outcome).toMatchObject({ code: 501, error: 'otp_not_installed' });
    fake.fake.env.otpInstalled = true;
    expect(() => client().sendOtp({ ...otp(1), idempotencyKey: 'nope' })).toThrow(/idempotency key/);
    expect(() => client().sendOtp({ ...otp(1), code: '12' })).toThrow(/4–8 digits/);
    const bad = await client().sendOtp({ ...otp(1), phoneE164: '01012345678' });
    expect(bad.outcome).toMatchObject({ code: 400, error: 'invalid_field' });
  });

  it('a JSON-RPC error on a write is IN DOUBT (unlike the LMS); resending the same key does not deliver twice', async () => {
    fake.fake.faults.push({ callname: 'send_otp', kind: 'rpc_error', applied: true });
    const err = await client().sendOtp(otp(1)).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(OdooTransportError);
    expect((err as OdooTransportError).kind).toBe('rpc');
    expect((err as OdooTransportError).inDoubt).toBe(true);
    const again = await client().sendOtp(otp(1));
    expect(again.replayed).toBe(true);
    expect(fake.fake.deliveries).toHaveLength(1);
  });

  it('transport failures: http 500, a dropped answer, a timeout, a broken envelope', async () => {
    const kindOf = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e instanceof OdooTransportError ? [e.kind, e.inDoubt] : String(e)));
    fake.fake.faults.push({ kind: 'http500' });
    expect(await kindOf(client().ping())).toEqual(['http', false]);
    fake.fake.faults.push({ callname: 'send_otp', kind: 'drop_response' });
    expect(await kindOf(client().sendOtp(otp(1)))).toEqual(['network', true]);
    expect(fake.fake.deliveries).toHaveLength(1); // it ran: the retry must use the same key
    fake.fake.faults.push({ callname: 'ping', kind: 'timeout', delayMs: 3_000 });
    expect(await kindOf(client().ping())).toEqual(['timeout', false]);
    fake.fake.faults.push({ kind: 'envelope' });
    expect(await kindOf(client().ping())).toEqual(['envelope', false]);
  });

  it('the secret never appears in errors, JSON or inspect output', async () => {
    const c = client();
    fake.fake.faults.push({ kind: 'http500' });
    const err = await c.ping().then(() => null, (e: unknown) => e);
    for (const text of [JSON.stringify(err), String(err), JSON.stringify(c), inspect(c)]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(PK);
    }
  });
});

describe('get_config.cart: the card only with Fawry\'s plugin (v1.3; never a coerced card_entry)', () => {
  it('fawry_plugin offers the card; native (a v1.2 cart addon) or an unknown value does not — the other methods stay', async () => {
    const ok = await client().getConfig();
    // v1.4 (the fake's default): get_config.cart.lines / max_lines are read as they come
    expect(ok.data?.cart).toEqual({ available: true, card_entry: 'fawry_plugin', saved_cards: true, methods: ['card', 'pay_at_fawry', 'wallet', 'myfawry'], reference_hours: 48, card_mode: 'server_side', lines: true, max_lines: 10 });
    for (const [sent, read] of [['native', 'native'], ['fawry_plugin_v2', 'unknown'], ['', 'unknown'], ['FAWRY_PLUGIN', 'unknown']] as const) {
      fake.fake.env.cardEntry = sent;
      const r = await client().getConfig();
      expect(r.data?.cart, sent).toMatchObject({ available: true, card_entry: read, saved_cards: false, methods: ['pay_at_fawry', 'wallet', 'myfawry'] });
    }
    // an express_checkout card provider is read as such (the card is not offered by Odoo either)
    fake.fake.env.cardEntry = 'fawry_plugin';
    fake.fake.env.cardMode = 'express_checkout';
    expect((await client().getConfig()).data?.cart).toMatchObject({ card_entry: 'fawry_plugin', card_mode: 'express_checkout', methods: ['pay_at_fawry', 'wallet', 'myfawry'] });
    // a v1.3 cart addon: no `lines` (read as absent: packs and changes are not offered)
    fake.fake.env.lines = false;
    const v13 = (await client().getConfig()).data?.cart;
    expect(v13?.lines).toBeUndefined();
    expect(v13?.max_lines).toBeUndefined();
    fake.fake.env.lines = true;
  });
});

describe('Odoo keys from a free-text note (cli/odoo-credentials.ts)', () => {
  it('finds the public key, the secret and the optional callback secret', () => {
    const note = `ECMS API client\nPublic key: ${PK}\nSecret:\n  ${SECRET}\n\nCallback secret: cb_${'x'.repeat(40)}\n`;
    expect(parseOdooKeys(note)).toEqual({ publicKey: PK, secret: SECRET, callbackSecret: `cb_${'x'.repeat(40)}` });
    expect(parseOdooKeys(`﻿${PK}\r\n- **Secret**: \`${SECRET}\``)).toEqual({ publicKey: PK, secret: SECRET, callbackSecret: null });
    expect(() => parseOdooKeys('Secret: abc')).toThrow(OdooKeysParseError);
    expect(() => parseOdooKeys(`${PK}\nno secret here`)).toThrow(/secret/);
  });
});
