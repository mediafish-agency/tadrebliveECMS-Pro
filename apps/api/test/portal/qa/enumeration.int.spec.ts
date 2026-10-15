/**
 * Q4 · 3 — no phone enumeration, over the REAL API process (stack.ts) with production's timing floor
 * (PORTAL_REQUEST_FLOOR_MS, never lowered here) and A7's real resolver:
 *  - `request`, `verify` and `link` answer byte for byte the same for a phone linked to a student and one linked to
 *    nobody — status, body (but the random challenge id), headers (but date / request id / etag) and no Set-Cookie —
 *    on success and on every refusal (a wrong code, the per-phone rate limit, the lock, the center's budget);
 *  - their timing distributions match: ≥ 50 tries each, interleaved, median and p90 within a tight bound
 *    (the numbers go to .tmp/qa/portal-qa/enumeration.json).
 */
import {
  API_LINK, API_REQUEST, API_VERIFY, PH, artefact, bulkPhone, freshIp, issueLink, openStack, platformDb, resetCounters, sql, unknownPhone, type Res, type Stack,
} from './stack.js';
import { afterAll, describe, expect, it } from 'vitest';
import { OTP_LIMITS, PORTAL_LIMITS } from '@ecms/shared';
import { PORTAL_REQUEST_FLOOR_MS } from '../../../src/portal/auth/timing.js';

const N = 60;
const s: Stack = await openStack({ bulk: N + 10 });

afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

/** what varies between two identical answers: the clock, ids — and the per-address throttle's seconds to its reset */
const VOLATILE = new Set(['date', 'x-request-id', 'etag', 'connection', 'keep-alive', 'x-ratelimit-reset']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** An answer with its random parts masked: what must be identical between a linked and an unknown phone. */
function shape(r: Res): unknown {
  const body = r.body && typeof r.body === 'object' ? { ...(r.body as Record<string, unknown>) } : r.body;
  if (body && typeof body === 'object' && 'challengeId' in body) {
    expect(String((body as { challengeId: unknown }).challengeId)).toMatch(UUID);
    (body as Record<string, unknown>)['challengeId'] = '<uuid>';
  }
  // a 5xx answer carries its request id (random; the error log's key)
  const details = body && typeof body === 'object' ? (body as { details?: Record<string, unknown> }).details : undefined;
  if (details && 'requestId' in details) (body as Record<string, unknown>)['details'] = { ...details, requestId: '<rid>' };
  return {
    status: r.status, body,
    headers: Object.fromEntries(Object.entries(r.headers).filter(([k]) => !VOLATILE.has(k)).sort(([a], [b]) => a.localeCompare(b))),
    setCookie: r.setCookie,
  };
}

const request = (phone: string, o: { ip?: string; lang?: 'ar' | 'en'; resendOf?: string } = {}) =>
  s.call<{ challengeId: string; code?: string }>('POST', API_REQUEST, { center: s.a, ip: o.ip ?? freshIp(), body: { phone, ...(o.lang ? { lang: o.lang } : {}), ...(o.resendOf ? { resendOf: o.resendOf } : {}) } });
const verify = (phone: string, challengeId: string, code: string, ip: string = freshIp()) =>
  s.call<{ code?: string }>('POST', API_VERIFY, { center: s.a, ip, body: { challengeId, phone, code } });

const quantile = (xs: number[], q: number) => {
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(q * a.length))]!;
};
const stats = (xs: number[]) => ({ n: xs.length, min: Math.min(...xs), median: quantile(xs, 0.5), p90: quantile(xs, 0.9), max: Math.max(...xs) });
const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 10) / 10]));

const report: Record<string, unknown> = {};

describe.skipIf(!s.up)('request / verify / link: one answer for linked and unknown phones', () => {
  it('request: identical status, body, headers, no cookie — Arabic, English and a resend; a code reaches the linked phone only', async () => {
    await resetCounters(s);
    const before = s.odoo.fake.deliveries.length;
    for (const lang of ['ar', 'en'] as const) {
      const k = await request(bulkPhone(N + 1), { lang });
      const u = await request(unknownPhone(N + 1), { lang });
      expect(k.status).toBe(200);
      expect(shape(u)).toEqual(shape(k));
      expect(k.setCookie).toEqual([]);
      // the resend of each (after the 60 s cooldown, moved back in the DB)
      await platformDb().execute(sql`update otp_challenges set last_sent_at = last_sent_at - interval '61 seconds'`);
      const kr = await request(bulkPhone(N + 1), { lang, resendOf: k.body.challengeId });
      const ur = await request(unknownPhone(N + 1), { lang, resendOf: u.body.challengeId });
      expect(kr.status).toBe(200);
      expect(shape(ur)).toEqual(shape(kr));
      // a resend of the OTHER phone's challenge: refused alike
      expect(shape(await request(unknownPhone(N + 1), { resendOf: k.body.challengeId }))).toEqual(shape(await request(bulkPhone(N + 1), { resendOf: u.body.challengeId })));
      await resetCounters(s);
    }
    await new Promise((r) => setTimeout(r, 300));
    const delivered = s.odoo.fake.deliveries.slice(before).map((d) => d.phone);
    expect(delivered.length).toBe(4);
    expect(new Set(delivered)).toEqual(new Set([bulkPhone(N + 1)]));
    // nothing created for either phone
    expect((await s.a.db.execute(sql`select count(*)::int as n from portal_identities`)).rows[0]).toEqual({ n: 0 });
  });

  it('verify: a wrong code, a used / foreign / made-up challenge — identical for both phones', async () => {
    await resetCounters(s);
    const k = await request(bulkPhone(N + 2));
    const u = await request(unknownPhone(N + 2));
    const kv = await verify(bulkPhone(N + 2), k.body.challengeId, '000000');
    const uv = await verify(unknownPhone(N + 2), u.body.challengeId, '000000');
    expect(kv.status).toBe(422);
    expect(kv.body).toMatchObject({ code: 'otp_invalid', details: { attemptsLeft: OTP_LIMITS.maxAttempts - 1 } });
    expect(shape(uv)).toEqual(shape(kv));
    // the other phone's challenge, a made-up one, a malformed one
    expect(shape(await verify(unknownPhone(N + 2), k.body.challengeId, '123456'))).toEqual(shape(await verify(bulkPhone(N + 2), u.body.challengeId, '123456')));
    expect(shape(await verify(unknownPhone(N + 2), '00000000-0000-4000-8000-000000000000', '123456'))).toEqual(shape(await verify(bulkPhone(N + 2), '00000000-0000-4000-8000-000000000000', '123456')));
    // the attempts used up
    for (let i = 0; i < OTP_LIMITS.maxAttempts; i++) {
      await verify(bulkPhone(N + 2), k.body.challengeId, '000000');
      await verify(unknownPhone(N + 2), u.body.challengeId, '000000');
    }
    expect(shape(await verify(unknownPhone(N + 2), u.body.challengeId, '000000'))).toEqual(shape(await verify(bulkPhone(N + 2), k.body.challengeId, '000000')));
  });

  it('every refusal alike: the per-phone limit (3 / 15 min), the phone lock (10 failures), the center\'s daily budget', async () => {
    await resetCounters(s);
    const kp = bulkPhone(N + 3);
    const up = unknownPhone(N + 3);
    // one address per phone: the limits hold whether they count per number or per (number, address)
    const ipK = freshIp();
    const ipU = freshIp();
    for (let i = 0; i < OTP_LIMITS.perPhonePer15Min; i++) {
      expect((await request(kp, { ip: ipK })).status).toBe(200);
      expect((await request(up, { ip: ipU })).status).toBe(200);
    }
    const k = await request(kp, { ip: ipK });
    expect(k.body).toMatchObject({ code: 'otp_rate_limited' });
    expect(shape(await request(up, { ip: ipU }))).toEqual(shape(k));

    // the lock: 10 wrong codes on real challenges of each phone
    await resetCounters(s);
    for (const [phone, ip] of [[kp, ipK], [up, ipU]] as const) {
      for (let left = PORTAL_LIMITS.failuresPerHourLock; left > 0;) {
        const r = await request(phone, { ip });
        expect(r.status, r.text).toBe(200);
        await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours' where id = ${r.body.challengeId}`);
        for (let i = 0; i < OTP_LIMITS.maxAttempts && left > 0; i++, left--) await verify(phone, r.body.challengeId, '000000', ip);
      }
    }
    const lk = await request(kp, { ip: ipK });
    expect(lk).toMatchObject({ status: 429, body: { code: 'portal_locked' } });
    expect(shape(await request(up, { ip: ipU }))).toEqual(shape(lk));
    expect(shape(await verify(up, '00000000-0000-4000-8000-000000000000', '123456', ipU))).toEqual(shape(await verify(kp, '00000000-0000-4000-8000-000000000000', '123456', ipK)));

    // the budget
    await resetCounters(s);
    await s.a.db.execute(sql`update portal_settings set daily_otp_cap = 1`);
    try {
      expect((await request(bulkPhone(N + 4))).status).toBe(200);
      const bk = await request(bulkPhone(N + 5));
      expect(bk).toMatchObject({ status: 503, body: { code: 'otp_budget_exhausted' } });
      expect(shape(await request(unknownPhone(N + 5)))).toEqual(shape(bk));
    } finally {
      await s.a.db.execute(sql`update portal_settings set daily_otp_cap = 5000`);
    }
  });

  it('link: an unknown, used, expired, malformed token, or one whose phone lost that student — one answer', async () => {
    const staff = await s.staffToken(s.a, 'secretary');
    const used = await issueLink(s, s.a, s.a.seed.students.A1, PH.guardianA);
    expect((await s.call('POST', API_LINK, { center: s.a, body: { token: used.token } })).status).toBe(200);
    const expired = await issueLink(s, s.a, s.a.seed.students.B1, PH.guardianB);
    await s.a.db.execute(sql`update portal_login_links set created_at = created_at - interval '2 days', expires_at = now() - interval '1 second' where used_at is null and phone_e164 = ${PH.guardianB}`);
    // a link issued for A2, then A2 moved to another guardian: the phone still sees A1, not the link's student
    const moved = await issueLink(s, s.a, s.a.seed.students.A2, PH.guardianA);
    await s.a.db.execute(sql`update students set guardian_phone = ${PH.fresh} where id = ${s.a.seed.students.A2}`);
    try {
      const answers = await Promise.all([
        'Z'.repeat(43), used.token, expired.token, moved.token, 'short', `${'A'.repeat(42)}!`, 12345, null, '',
      ].map((token) => s.call('POST', API_LINK, { center: s.a, ip: freshIp(), body: { token } })));
      const first = shape(answers[0]!);
      expect(answers[0]).toMatchObject({ status: 400, body: { code: 'portal_link_invalid' } });
      for (const a of answers) expect(shape(a)).toEqual(first);
      // no body at all
      expect(shape(await s.call('POST', API_LINK, { center: s.a, ip: freshIp() }))).toEqual(first);
    } finally {
      await s.a.db.execute(sql`update students set guardian_phone = ${PH.guardianA} where id = ${s.a.seed.students.A2}`);
    }
    void staff;
  });
});

describe.skipIf(!s.up)('timing: linked and unknown phones are indistinguishable', () => {
  it(`request: ${N} linked vs ${N} unknown, interleaved — both at the ${PORTAL_REQUEST_FLOOR_MS} ms floor, medians and p90s within bounds`, async () => {
    await resetCounters(s);
    // warm-up (first connections of the pools, JIT) — not measured
    for (let i = 0; i < 5; i++) {
      await request(bulkPhone(N + 6 + (i % 2)));
      await request(unknownPhone(N + 6 + (i % 2)));
      await resetCounters(s);
    }
    const known: number[] = [];
    const unknown: number[] = [];
    const shapes = new Set<string>();
    for (let i = 0; i < N; i++) {
      // alternate which goes first, so drift and load hit both sides alike
      const pair = i % 2 === 0 ? [['k', bulkPhone(i)], ['u', unknownPhone(i)]] : [['u', unknownPhone(i)], ['k', bulkPhone(i)]];
      for (const [side, phone] of pair) {
        const r = await request(phone!);
        expect(r.status, r.text).toBe(200);
        shapes.add(JSON.stringify(shape(r)));
        (side === 'k' ? known : unknown).push(r.ms);
      }
    }
    expect(shapes.size).toBe(1);
    const k = stats(known);
    const u = stats(unknown);
    report['request'] = { floorMs: PORTAL_REQUEST_FLOOR_MS, linked: round(k), unknown: round(u), deltaMedian: Math.round((k.median - u.median) * 10) / 10, deltaP90: Math.round((k.p90 - u.p90) * 10) / 10 };
    artefact('enumeration.json', JSON.stringify(report, null, 2));
    console.log('[q4 timing] request', JSON.stringify(report['request']));
    expect(k.min).toBeGreaterThanOrEqual(PORTAL_REQUEST_FLOOR_MS - 2);
    expect(u.min).toBeGreaterThanOrEqual(PORTAL_REQUEST_FLOOR_MS - 2);
    expect(Math.abs(k.median - u.median)).toBeLessThan(10);
    expect(Math.abs(k.p90 - u.p90)).toBeLessThan(25);
    // every code went to a linked phone, none to an unknown one
    expect((await platformDb().execute(sql`select count(*)::int as n from otp_challenges where delivery_status = 'skipped'`)).rows[0]).toEqual({ n: N });
  }, 180_000);

  it(`verify (a wrong code): ${N} linked vs ${N} unknown — no floor needed, the same work`, async () => {
    await resetCounters(s);
    const challenges: { k: string; u: string }[] = [];
    for (let i = 0; i < N; i++) {
      challenges.push({ k: (await request(bulkPhone(i))).body.challengeId, u: (await request(unknownPhone(i))).body.challengeId });
      if (i % 3 === 2) await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours'`);
    }
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < N; i++) {
      const order = i % 2 === 0 ? (['k', 'u'] as const) : (['u', 'k'] as const);
      for (const side of order) {
        const r = await verify(side === 'k' ? bulkPhone(i) : unknownPhone(i), challenges[i]![side], '000000');
        expect(r.status).toBe(422);
        (side === 'k' ? known : unknown).push(r.ms);
      }
    }
    const k = stats(known);
    const u = stats(unknown);
    report['verify'] = { linked: round(k), unknown: round(u), deltaMedian: Math.round((k.median - u.median) * 10) / 10, deltaP90: Math.round((k.p90 - u.p90) * 10) / 10 };
    artefact('enumeration.json', JSON.stringify(report, null, 2));
    console.log('[q4 timing] verify', JSON.stringify(report['verify']));
    // tight on an idle machine (≤ 5 / 15 ms), relative under a loaded run (the full suite on 6 workers)
    expect(Math.abs(k.median - u.median)).toBeLessThan(Math.max(5, 0.2 * Math.max(k.median, u.median)));
    expect(Math.abs(k.p90 - u.p90)).toBeLessThan(Math.max(15, 0.35 * Math.max(k.p90, u.p90)));
  }, 180_000);
});
