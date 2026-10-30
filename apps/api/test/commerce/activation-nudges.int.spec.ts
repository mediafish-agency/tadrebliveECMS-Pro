/**
 * The getting-started messages over the real queue (commerce/lifecycle/activation-nudges.ts; integration: the billing
 * harness — a throw-away platform DB, the real issuer, the fake mediafish): off by default; on, one send_notification op
 * per due center, in the owner's language, once; never for a console center, a declined marketing consent, a center that
 * took attendance, or at night; at most ten in one tick. Skipped without the local Postgres.
 */
import { startBillingHarness } from '../billing-saas/harness.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, cairoToday } from '@ecms/shared';
import { and, eq, sql } from 'drizzle-orm';
import { BillingWorker } from '../../src/commerce/billing/billing-worker.js';
import { runActivationNudges } from '../../src/commerce/lifecycle/activation-nudges.js';
import { SubscriptionBilling } from '../../src/commerce/lifecycle/subscription-billing.js';
import { OdooService } from '../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { platformDb } from '../../src/db/platform-db.js';
import { saasBillingOps, signups, tenantActivity, tenants } from '../../src/db/platform.schema.js';

const h = await startBillingHarness();

const NOON = new Date(`${new Date().toISOString().slice(0, 10)}T10:00:00Z`); // 12:00 or 13:00 Cairo
const NIGHT = new Date(`${new Date().toISOString().slice(0, 10)}T23:00:00Z`);
const hoursAgo = (n: number): Date => new Date(NOON.getTime() - n * 3_600_000);

/** A self-serve trial, 30 hours old, that was read an hour ago and has no student. */
async function trial(o: { marketing?: boolean; source?: 'signup' | 'console'; lang?: 'ar' | 'en'; attendance?: boolean; student?: boolean; ageHours?: number } = {}) {
  const c = await h.center({ state: 'trialing', trialEndsAt: addDays(cairoToday(NOON), 10) });
  const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, c.tenantId));
  const [s] = await platformDb().insert(signups).values({
    publicId: randomUUID(), status: 'done', phoneE164: `+2010${String(c.tenantId).padStart(8, '0')}`, ownerName: 'أحمد سامي', centerNameAr: t!.nameAr, slug: t!.slug,
    governorate: 'giza', studentsRange: '50_150', consents: { terms: true, privacy: true, marketing: o.marketing ?? true }, tenantId: c.tenantId, lang: o.lang ?? 'ar',
  }).returning();
  await platformDb().update(tenants).set({ signupId: s!.id, source: o.source ?? 'signup', createdAt: hoursAgo(o.ageHours ?? 30) }).where(eq(tenants.id, c.tenantId));
  await platformDb().insert(tenantActivity).values({
    tenantId: c.tenantId, metrics: { students: o.student ? 5 : 0, groups: 0, sessionsTaken: 0, attendanceMarks: 0, payments: 0 },
    firstStudentAt: o.student ? hoursAgo(26) : null, firstAttendanceAt: o.attendance ? hoursAgo(2) : null, computedAt: hoursAgo(1),
  });
  return t!;
}

const opsOf = (tenantId: number) => platformDb().select().from(saasBillingOps)
  .where(and(eq(saasBillingOps.kind, 'send_notification'), eq(saasBillingOps.tenantId, tenantId)));

describe.skipIf(!h.up)('the getting-started messages (integration)', () => {
  const issuer = () => h.app.get(SubscriptionBilling).issuer();

  beforeAll(async () => {
    h.app.get(BillingWorker).autoWake = false;
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    h.resetOdoo();
    await h.app.get(OdooService).ping();
    await platformDb().execute(sql`delete from billing_ops where kind = 'send_notification'`);
    await platformDb().execute(sql`delete from tenant_activity`);
    await putSetting('sales', { trialAlert: { enabled: false, phone: null }, activationNudges: { enabled: true } }, platformDb());
  });

  it('off (a row saved before the switch existed): nothing', async () => {
    const t = await trial();
    await platformDb().execute(sql`update platform_settings set value = '{"trialAlert":{"enabled":false,"phone":null}}' where key = 'sales'`);
    expect(await runActivationNudges(issuer(), NOON)).toBe(0);
    expect(await opsOf(t.id)).toEqual([]);
  });

  it('on: one op with the template, the owner\'s phone, the language and the sign-in link; never twice', async () => {
    const t = await trial({ lang: 'en' });
    expect(await runActivationNudges(issuer(), NOON)).toBe(1);
    const ops = await opsOf(t.id);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ subjectRef: `${t.id}.activation_students`, state: 'pending' });
    expect(ops[0]!.params).toMatchObject({ template_code: 'activation_students', lang: 'en', prefer: 'whatsapp_first', phone_e164: expect.stringMatching(/^\+2010/) });
    const p = (ops[0]!.params as { params: { center: string; link: string } }).params;
    expect(p.center).toBe(t.nameEn);
    expect(p.link).toMatch(new RegExp(`^https?://${t.slug}\\..*/admin/login$`));
    expect(await runActivationNudges(issuer(), NOON)).toBe(0);
    expect(await opsOf(t.id)).toHaveLength(1);
  });

  it('students and no attendance: the attendance message', async () => {
    const t = await trial({ student: true, ageHours: 50 });
    expect(await runActivationNudges(issuer(), NOON)).toBe(1);
    expect((await opsOf(t.id))[0]!.params).toMatchObject({ template_code: 'activation_attendance' });
  });

  it('never: no marketing consent, a console center, attendance taken, the first day, at night', async () => {
    const skipped = [await trial({ marketing: false }), await trial({ source: 'console' }), await trial({ attendance: true }), await trial({ ageHours: 5 })];
    expect(await runActivationNudges(issuer(), NOON)).toBe(0);
    const t = await trial();
    expect(await runActivationNudges(issuer(), NIGHT)).toBe(0);
    for (const c of [...skipped, t]) expect(await opsOf(c.id)).toEqual([]);
  });

  it('at most ten in one tick; the next tick takes the rest', async () => {
    for (let i = 0; i < 12; i++) await trial();
    expect(await runActivationNudges(issuer(), NOON)).toBe(10);
    expect(await runActivationNudges(issuer(), NOON)).toBe(2);
  });
});
