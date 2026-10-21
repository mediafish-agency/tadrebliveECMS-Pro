/**
 * «نسيت كلمة المرور؟» — what leaves the process, in PRODUCTION mode (isProd() mocked true for this file: the verbose
 * request log): the whole reset surface — codes through the fake Odoo (OTP_DELIVERY=odoo, so no code is ever logged by
 * design), an unknown number, a wrong code, the cooldown, a refused password, the success, delivery off — runs with
 * every log level on while stdout / stderr / console are captured: no code, no password and no number in any spelling
 * appears; the owner's number shows only masked (+2010****0001).
 */
import { vi } from 'vitest';

vi.mock('../../../src/config/env.js', async (orig) => ({ ...(await orig<typeof import('../../../src/config/env.js')>()), isProd: () => true }));

import { API_CONFIRM, API_REQUEST, NEW_PASSWORD, PHONES, local, odoo, openWorld, resetCodes, setOtpDeliveryModeForTests, sql, type World } from './world.js';
import { afterAll, describe, expect, it } from 'vitest';

const w: World = await openWorld({ logLevels: ['log', 'error', 'warn', 'debug', 'verbose', 'fatal'] });

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

/** Everything written to stdout / stderr / console while `fn` runs. */
async function capture(fn: () => Promise<void>): Promise<string> {
  const out: string[] = [];
  const keep = (chunk: unknown) => out.push(typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
  const spies = [
    vi.spyOn(process.stdout, 'write').mockImplementation(((c: unknown) => (keep(c), true)) as typeof process.stdout.write),
    vi.spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => (keep(c), true)) as typeof process.stderr.write),
    ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => keep(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')))),
  ];
  try {
    await fn();
    await new Promise((r) => setTimeout(r, 300)); // background deliveries and their bookkeeping
  } finally {
    for (const s of spies) s.mockRestore();
  }
  return out.join('\n');
}

/** Every way a number could be written: E.164, without +, local, without the leading 0. */
const phoneForms = (e164: string) => [e164, e164.slice(1), local(e164), e164.slice(3)];

describe.skipIf(!w.up)('production mode: no code, password or number in any log line', () => {
  it('the whole reset surface, with every log level on', async () => {
    await resetCodes();
    setOtpDeliveryModeForTests('odoo');
    odoo.fake.reset();
    const codes: string[] = [];
    const log = await capture(async () => {
      expect((await w.call('POST', API_REQUEST, { body: { mobile: '010 0111 0001' } })).status).toBe(200);
      expect((await w.call('POST', API_REQUEST, { body: { mobile: PHONES.NOBODY } })).status).toBe(200);
      expect((await w.call('POST', API_REQUEST, { body: { mobile: PHONES.ADMIN1 } })).status).toBe(200);
      await expect.poll(() => odoo.fake.deliveries.length).toBe(1);
      const code = odoo.fake.deliveries[0]!.code;
      codes.push(code);
      // the cooldown, a wrong code, a refused password, the right one
      expect((await w.call('POST', API_REQUEST, { body: { mobile: PHONES.OWNER1 } })).status).toBe(429);
      expect((await w.call('POST', API_CONFIRM, { body: { mobile: PHONES.OWNER1, code: code === '999999' ? '888888' : '999999', password: NEW_PASSWORD } })).status).toBe(422);
      expect((await w.call('POST', API_CONFIRM, { body: { mobile: PHONES.OWNER1, code, password: 'short' } })).status).toBe(422);
      expect((await w.call('POST', API_CONFIRM, { body: { mobile: PHONES.OWNER1, code, password: NEW_PASSWORD } })).status).toBe(200);
      // delivery off: 503 for every number
      setOtpDeliveryModeForTests('off');
      expect((await w.call('POST', API_REQUEST, { body: { mobile: PHONES.OWNER1 } })).status).toBe(503);
    });
    setOtpDeliveryModeForTests('odoo');
    // the capture saw the request log (it was on)
    expect(log).toContain('/api/auth/password-reset/confirm');
    for (const secret of [...codes, NEW_PASSWORD, ...phoneForms(PHONES.OWNER1), ...phoneForms(PHONES.NOBODY), ...phoneForms(PHONES.ADMIN1)]) {
      expect(log, `the log must not contain ${secret.slice(0, 3)}…`).not.toContain(secret);
    }
    // the owner's number only masked
    expect(log).toContain('+2010****0001');
    // and nothing in the platform's or the center's stored rows either
    const stored = JSON.stringify([
      (await w.c1.db.execute(sql`select row_to_json(a) as r from audit_log a`)).rows,
      (await (await import('../../../src/db/platform-db.js')).platformDb().execute(sql`select row_to_json(p) as r from platform_audit p`)).rows,
      (await (await import('../../../src/db/platform-db.js')).platformDb().execute(sql`select row_to_json(o) as r from otp_challenges o`)).rows,
    ]);
    for (const secret of [...codes, NEW_PASSWORD, ...phoneForms(PHONES.OWNER1)]) expect(stored).not.toContain(secret);
  });
});
