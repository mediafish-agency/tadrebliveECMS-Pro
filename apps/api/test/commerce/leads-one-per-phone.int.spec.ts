/**
 * One customer, one lead (integration): a form and a signup with the same phone share a lead, a repeat contact reopens it and
 * goes back to `new` without losing the follow-up or the earlier message, the signup's stage follows to the lead, and the
 * console cannot create a second lead for a phone.
 */
import { eventually, startHarness } from './harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { API, type SignupStartResponse } from '@ecms/shared';
import { issueFormToken } from '../../src/commerce/common/form-guard.js';
import { setOtpDeliveryModeForTests } from '../../src/commerce/otp/otp-delivery.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { platformDb } from '../../src/db/platform-db.js';
import { leadActivities, leads, signups } from '../../src/db/platform.schema.js';

const h = await startHarness();

const form = (phone: string, extra: Record<string, unknown> = {}) => ({
  kind: 'contact', name: 'سارة محمود', phone, centerName: 'مركز الأمل', governorate: 'giza', studentsRange: '150_400', message: 'الرسالة الأولى',
  sourcePath: '/contact', lang: 'ar', consent: { privacy: true, marketing: false }, formToken: issueFormToken(new Date(Date.now() - 10_000)), ...extra,
});
const signup = (phone: string) => ({
  phone, ownerName: 'مالك المركز', lang: 'ar', formToken: issueFormToken(new Date(Date.now() - 10_000)),
  consents: { terms: true, privacy: true, marketing: false },
});
const allFor = (phoneE164: string) => platformDb().select().from(leads).where(eq(leads.phoneE164, phoneE164));
const history = (leadId: number) => platformDb().select().from(leadActivities).where(eq(leadActivities.leadId, leadId)).orderBy(asc(leadActivities.id));

describe.skipIf(!h.up)('one lead per phone (integration)', () => {
  let admin: { id: number; token: string };

  beforeAll(async () => {
    admin = await h.adminToken();
    setOtpDeliveryModeForTests('log');
    await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
  });
  afterAll(async () => {
    setOtpDeliveryModeForTests(null);
    await h.dropAll();
  });

  it('a repeat form reopens the same lead as new; the follow-up stays, an empty field wipes nothing, the old message stays in its history', async () => {
    expect((await h.call('POST', API.publicSite.leads, { body: form('01055500001') })).status).toBe(200);
    const [first] = await allFor('+201055500001');
    const follow = new Date(Date.now() + 86_400_000);
    await h.call('PATCH', API.record('lead', first!.id), { token: admin.token, body: { status: 'lost', assignedTo: admin.id } });
    await platformDb().update(leads).set({ nextFollowUpAt: follow }).where(eq(leads.id, first!.id));
    expect((await allFor('+201055500001'))[0]!.closedAt).toBeInstanceOf(Date);

    const again = await h.call('POST', API.publicSite.leads, { body: form('01055500001', { kind: 'demo', name: 'سارة', message: 'الرسالة الثانية', centerName: null }) });
    expect(again.status).toBe(200);
    const rows = await allFor('+201055500001');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first!.id, number: first!.number, status: 'new', closedAt: null, kind: 'demo', name: 'سارة', message: 'الرسالة الثانية', centerName: 'مركز الأمل', assignedTo: admin.id });
    expect(rows[0]!.nextFollowUpAt!.getTime()).toBe(follow.getTime());
    expect(rows[0]!.lastInboundAt.getTime()).toBeGreaterThan(first!.lastInboundAt.getTime());

    const log = await history(first!.id);
    expect(log.filter((a) => a.kind === 'inbound').map((a) => [a.leadKind, a.body])).toEqual([['contact', 'الرسالة الأولى'], ['demo', 'الرسالة الثانية']]);
    expect(log.filter((a) => a.kind === 'status').map((a) => a.body)).toEqual(['lost', 'new']);
  });

  it('a lead already new logs the contact and adds no status change', async () => {
    await h.call('POST', API.publicSite.leads, { body: form('01055500002') });
    await h.call('POST', API.publicSite.leads, { body: form('01055500002') });
    const [row] = await allFor('+201055500002');
    expect((await history(row!.id)).map((a) => a.kind)).toEqual(['inbound', 'inbound']);
  });

  it('the limit per phone still holds with one row: 3 forms a day', async () => {
    for (let i = 0; i < 3; i++) expect((await h.call('POST', API.publicSite.leads, { body: form('01055500003') })).status).toBe(200);
    const fourth = await h.call<{ code: string }>('POST', API.publicSite.leads, { body: form('01055500003') });
    expect(fourth.status).toBe(429);
    expect(fourth.body.code).toBe('lead_rate_limited');
    expect(await allFor('+201055500003')).toHaveLength(1);
  });

  it('a signup is a lead from its first step, and shares the lead of an earlier form; a new signup reopens a closed lead', async () => {
    await h.call('POST', API.publicSite.leads, { body: form('01055500004') });
    const [before] = await allFor('+201055500004');
    await h.call('PATCH', API.record('lead', before!.id), { token: admin.token, body: { status: 'spam' } });

    const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: signup('01055500004') });
    expect(r.status).toBe(200);
    const rows = await allFor('+201055500004');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: before!.id, status: 'new', kind: 'signup', name: 'مالك المركز', message: 'الرسالة الأولى' });
    const [s] = await platformDb().select().from(signups).where(eq(signups.publicId, r.body.signupId));
    expect(s!.leadId).toBe(before!.id);
    await eventually(async () => expect((await allFor('+201055500004'))[0]!.signupStage).toBe('otp_sent'));

    const fresh = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: signup('01055500005') });
    expect(fresh.status).toBe(200);
    expect(await allFor('+201055500005')).toMatchObject([{ kind: 'signup', status: 'new', name: 'مالك المركز' }]);
  });

  it('the console refuses a second lead for a phone, and names the first', async () => {
    await h.call('POST', API.publicSite.leads, { body: form('01055500006') });
    const [row] = await allFor('+201055500006');
    const dup = await h.call<{ code: string; message: { ar: string } }>('POST', API.m('lead'), { token: admin.token, body: { kind: 'contact', status: 'new', name: 'نسخة', phoneE164: '01055500006', lang: 'ar' } });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('lead_phone_exists');
    expect(JSON.stringify(dup.body)).toContain(row!.number);

    await h.call('POST', API.publicSite.leads, { body: form('01055500007') });
    const [other] = await allFor('+201055500007');
    expect((await h.call('PATCH', API.record('lead', other!.id), { token: admin.token, body: { phoneE164: '01055500006' } })).status).toBe(409);
    expect((await h.call('PATCH', API.record('lead', other!.id), { token: admin.token, body: { phoneE164: '01055500007', name: 'الاسم الجديد' } })).status).toBe(200);
  });

  it('an inbound activity cannot be logged by hand', async () => {
    const [row] = await allFor('+201055500001');
    expect((await h.call('POST', API.m('lead-activity'), { token: admin.token, body: { leadId: row!.id, kind: 'inbound', body: 'x' } })).status).toBe(422);
  });

});
