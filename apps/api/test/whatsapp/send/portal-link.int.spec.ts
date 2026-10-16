/**
 * M2 — the portal login link sent through the center's own WhatsApp Business number (PortalLoginLinkCreate.send →
 * portal-staff.service.ts issueLink → whatsapp/send/wa-portal-link.ts) against the fake Meta and fresh databases: the
 * `portal_link` template (the link in the body) when the window is closed, the wa.me text when it is open, `sent` null
 * (wa.me as before) while the kind is `link` or the number opted out, nothing without `send`; the token never rests in
 * the inbox (the stored text masks it). The access resolver is a stand-in (the phone sees the student); the rest is real.
 */
import { addStudent, approveTemplates, drain, inCenter, metaMessages, openM2World, resetM2, rowsOf, sql, until, type M2World } from './m2-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PortalLinksAdminController } from '../../../src/portal/auth/portal-links-admin.controller.js';
import { PortalStaffService } from '../../../src/portal/auth/portal-staff.service.js';
import type { PortalAuthService } from '../../../src/portal/auth/portal-auth.service.js';

const w: M2World = await openM2World();

beforeEach(async () => {
  if (w.up) await resetM2(w);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

/** The staff service over a stand-in of the sign-in service: the phone sees the student now. */
const staff = (studentId: number) => new PortalStaffService({
  settings: async () => ({}),
  links: async () => [{ studentId, via: 'guardian' }],
} as unknown as PortalAuthService);

const issue = (studentId: number, phone: string, send?: boolean) => inCenter(w.a, () => staff(studentId).issueLink(studentId, phone, send === undefined ? {} : { send }));
const tokenOf = (url: string) => /#t=([A-Za-z0-9_-]+)$/.exec(url)![1]!;

describe.skipIf(!w.up)('the portal login link through the center\'s number', () => {
  it('window closed → the portal_link template with the link in its body; the stored text masks the token; message still returned', async () => {
    await approveTemplates(w);
    const phone = '+201066600001';
    const st = await addStudent(w.a, { guardian: phone });
    const r = await issue(st, phone, true);
    const token = tokenOf(r.url);
    expect(r.message).toContain(r.url);
    expect(r.sent).toEqual({ messageId: expect.any(Number), status: 'pending' });
    const [ob] = await rowsOf(w.a, sql`select source, idem_key, kind, payload, phone_e164 from wa_outbox`);
    expect(ob).toMatchObject({ source: 'portal_link', kind: 'template', phone_e164: phone, idem_key: expect.stringMatching(/^portal_link:\d+$/) });
    const params = Object.fromEntries(ob.payload.template.components[0].parameters.map((p: any) => [p.parameter_name, p.text]));
    expect(params).toEqual({ center: `مركز النور ${w.a.tenant.id}`, link: r.url });
    const [m] = await rowsOf(w.a, sql`select id, body, source, kind, template_name from wa_messages`);
    expect(m).toMatchObject({ id: r.sent!.messageId, source: 'portal_link', kind: 'template', template_name: 'ecms_portal_link_v1' });
    expect(m.body).toContain('#t=…');
    expect(m.body).not.toContain(token);
    const [conv] = await rowsOf(w.a, sql`select last_preview from wa_conversations`);
    expect(conv.last_preview).not.toContain(token);
    expect((await drain(w.a)).sent).toBe(1);
    const [meta] = await metaMessages(w);
    expect(meta.body.template.components[0].parameters.find((p: any) => p.parameter_name === 'link').text).toBe(r.url);
  });

  it('window open → the wa.me text itself (the guardian\'s language), the template as altPayload', async () => {
    await approveTemplates(w);
    const phone = '+201066600002';
    const st = await addStudent(w.a, { guardian: phone });
    const before = Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_webhook_events`))[0].n);
    await w.control('/__inbound', { from: phone, text: 'أريد رابط البوابة' });
    await until(async () => Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_webhook_events`))[0].n) > before, 5000, 'the inbound');
    await drain(w.a);
    const r = await issue(st, phone, true);
    const [ob] = await rowsOf(w.a, sql`select kind, payload, alt_payload from wa_outbox`);
    expect(ob).toMatchObject({ kind: 'text', payload: { type: 'text', text: { body: r.message, preview_url: false } } });
    expect(ob.alt_payload).toMatchObject({ type: 'template', template: { name: 'ecms_portal_link_v1' } });
    expect(ob.alt_payload._ecms.body).not.toContain(tokenOf(r.url));
    const [m] = await rowsOf(w.a, sql`select body from wa_messages where direction = 'out'`);
    expect(m.body).not.toContain(tokenOf(r.url));
    expect((await drain(w.a)).sent).toBe(1);
    expect((await metaMessages(w))[0].body.text.body).toBe(r.message);
  });

  it('not sent (null: wa.me as before) while the kind is `link` or the number opted out; nothing without `send`', async () => {
    const phone = '+201066600003';
    const st = await addStudent(w.a, { guardian: phone });
    let r = await issue(st, phone, true);
    expect(r.sent).toBeNull();
    expect(r.message).toContain(r.url);
    await approveTemplates(w);
    r = await issue(st, phone);
    expect(r).not.toHaveProperty('sent');
    r = await issue(st, phone, false);
    expect(r).not.toHaveProperty('sent');
    await w.a.db.execute(sql`insert into wa_optouts (phone_e164, source) values (${phone}, 'staff')`);
    r = await issue(st, phone, true);
    expect(r.sent).toBeNull();
    expect(await rowsOf(w.a, sql`select id from wa_outbox`)).toHaveLength(0);
  });

  it('POST /api/portal-admin/links hands `send` to issueLink (true only when the body says true)', async () => {
    const seen: unknown[] = [];
    const ctl = new PortalLinksAdminController({ issueLink: async (...a: unknown[]) => (seen.push(a), { url: 'u', message: 'm' }) } as unknown as PortalStaffService);
    await inCenter(w.a, async () => {
      await ctl.createLink({ studentId: 7, phone: '+201066600009', send: true });
      await ctl.createLink({ studentId: 7, phone: '+201066600009' });
      await ctl.createLink({ studentId: 7, phone: '+201066600009', send: false });
    });
    expect(seen).toEqual([[7, '+201066600009', { send: true }], [7, '+201066600009', { send: false }], [7, '+201066600009', { send: false }]]);
  });
});
