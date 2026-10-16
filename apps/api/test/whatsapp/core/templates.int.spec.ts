/**
 * M1's templates against the fake Meta (wa-world.ts): the list (the current set, `draft`), «إرسال القوالب للمراجعة»
 * (the shared builders, Meta's ids, approval by SIGNED webhooks → processed), a rejection (reason + ONE notification), a
 * reclassification to MARKETING (category_changed_to, flagged + notified once), «تحديث الحالة» (sync without a
 * webhook), a submission Meta refuses, a name Meta already has (read back), a refused token (pause + 422), read_only,
 * and the OTP readiness drop on every change.
 */
import { connect, openWaWorld, resetWa, rowsOf, until, type WaWorld } from './wa-world.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { WA_TEMPLATE_KINDS, WA_TEMPLATE_SET } from '@ecms/shared';
import { drainWaCenter } from '../../../src/whatsapp/core/wa-drain.js';
import { onWaConfigChanged } from '../../../src/whatsapp/core/wa-listeners.js';
import { FAKE_META_ACCOUNT as A } from '../../fakes/fake-meta-graph.js';

const w: WaWorld = await openWaWorld();

beforeEach(async () => {
  if (w.up) await resetWa(w);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const N = WA_TEMPLATE_KINDS.length + 1; // otp in Arabic and English
const templates = () => rowsOf(w.a, sql`select kind, language, name, status, reason, category, category_changed_to, meta_id from wa_templates order by kind, language`);
const eventsCount = async () => Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_webhook_events`))[0].n);
const drain = () => drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
const notes = () => rowsOf(w.a, sql`select kind, params from notifications order by id`);

describe.skipIf(!w.up)('templates', () => {
  it('the list: one draft row per (kind, language) of the current set; submit → pending → approved by webhook; the OTP readiness drops', async () => {
    await connect(w);
    const list = await w.call('GET', '/api/whatsapp/templates', { who: 'admin' });
    expect(list.json.setVersion).toBe(1);
    expect(list.json.templates).toHaveLength(N);
    expect(new Set(list.json.templates.map((t: { status: string }) => t.status))).toEqual(new Set(['draft']));
    expect(list.json.templates.find((t: { kind: string; language: string }) => t.kind === 'otp' && t.language === 'en')).toMatchObject({ name: 'ecms_otp_v1', category: 'AUTHENTICATION' });
    const changed: number[] = [];
    const off = onWaConfigChanged((id) => changed.push(id));
    try {
      await w.control('/__env', { autoApprove: false });
      const sub = await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
      expect(sub.status).toBe(200);
      expect(new Set(sub.json.templates.map((t: { status: string }) => t.status))).toEqual(new Set(['pending']));
      expect(sub.json.templates.every((t: { metaId: string | null }) => /^\d+$/.test(t.metaId ?? ''))).toBe(true);
      expect(changed).toContain(w.a.tenant.id);
      // Meta has exactly the shared builders' bodies
      const atMeta = await w.control<any[]>('/__templates');
      expect(atMeta.map((t) => `${t.name}/${t.language}`).sort()).toEqual(WA_TEMPLATE_KINDS.flatMap((k) => WA_TEMPLATE_SET[k].languages.map((l) => `${WA_TEMPLATE_SET[k].name}/${l}`)).sort());
      // a second submit sends nothing (nothing draft / rejected)
      const posts = async () => (await w.control<any[]>('/__calls')).filter((c) => c.method === 'POST' && c.path.endsWith('/message_templates')).length;
      const before = await posts();
      expect(before).toBe(N);
      await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
      expect(await posts()).toBe(before);
      // Meta approves (signed webhooks) → processed
      changed.length = 0;
      for (const t of atMeta) await w.control('/__template-status', { name: t.name, language: t.language, event: 'APPROVED' });
      await until(async () => (await eventsCount()) === N, 5000, 'the approvals');
      expect((await drain()).events).toBe(N);
      expect(new Set((await templates()).map((t) => t.status))).toEqual(new Set(['approved']));
      expect(changed).toContain(w.a.tenant.id);
    } finally {
      off();
    }
  });

  it('a rejection (reason + ONE notification) and a reclassification to MARKETING (flagged + notified once)', async () => {
    await connect(w);
    await w.control('/__env', { rejectTemplates: { ecms_due_v1: 'INVALID_FORMAT' }, reclassify: { ecms_contact_v1: 'MARKETING' } });
    await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
    await until(async () => (await eventsCount()) === N + 1, 8000, 'the reviews');
    await drain();
    const rows = await templates();
    expect(rows.find((t) => t.kind === 'due')).toMatchObject({ status: 'rejected', reason: 'INVALID_FORMAT' });
    expect(rows.find((t) => t.kind === 'contact')).toMatchObject({ status: 'approved', category: 'UTILITY', category_changed_to: 'MARKETING' });
    expect(await notes()).toEqual([
      { kind: 'whatsapp.template_rejected', params: { kind: 'due', name: 'ecms_due_v1', reason: 'INVALID_FORMAT', category: null } },
      { kind: 'whatsapp.template_rejected', params: { kind: 'contact', name: 'ecms_contact_v1', reason: null, category: 'MARKETING' } },
    ]);
    // the list shows it to W1; a sync finds the same state and notifies nothing again
    const s = await w.call('POST', '/api/whatsapp/templates/sync', { who: 'admin' });
    expect(s.json.templates.find((t: { kind: string }) => t.kind === 'contact')).toMatchObject({ categoryChangedTo: 'MARKETING' });
    expect(await notes()).toHaveLength(2);
    // the boot's send modes: `due` stays a link (not approved)
    const { waReady } = await import('../../../src/whatsapp/core/wa-send-direct.js');
    const r = await waReady(w.a.conn, w.a.tenant);
    expect(r.modes).toMatchObject({ absence: 'api', due: 'link' });
  });

  it('O3: a template / account event older than 7 days (a redelivery after the event store forgot it) or older than the stored state is ignored; a fresh one, or one without a time, applies', async () => {
    await connect(w);
    await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
    await until(async () => (await eventsCount()) === N, 8000, 'the approvals');
    await drain();
    const name = WA_TEMPLATE_SET.absence.name;
    const status = async () => (await templates()).find((t) => t.kind === 'absence' && t.language === 'ar')!.status;
    const paused = async () => (await rowsOf(w.a, sql`select paused_reason from wa_settings`))[0].paused_reason;
    expect(await status()).toBe('approved');
    const event = (timeSec: number | null, field: string, value: Record<string, unknown>) => ({
      object: 'whatsapp_business_account', entry: [{ id: A.wabaId, ...(timeSec === null ? {} : { time: timeSec }), changes: [{ field, value }] }],
    });
    const tpl = (ev: string, t: number | null) => event(t, 'message_template_status_update', {
      event: ev, message_template_id: 1, message_template_name: name, message_template_language: 'ar', reason: 'NONE', at: Math.random(),
    });
    const deliver = async (p: unknown, stored = true) => {
      const n = await eventsCount();
      expect((await w.control<{ status: number | null }>('/__webhook', { payload: p })).status).toBe(200);
      if (stored) await until(async () => (await eventsCount()) === n + 1, 5000, 'the event stored');
      else expect(await eventsCount(), 'the hook keeps nothing of it').toBe(n);
      expect(await drain()).toMatchObject({ eventErrors: 0 });
    };
    const now = Math.floor(Date.now() / 1000);
    await deliver(tpl('PAUSED', now - 8 * 86_400), false); // a redelivery after 7 days: dropped at the hook
    expect(await status()).toBe('approved');
    // …and the processor's own rule, for one stored before (the payload keeps its entry time)
    await w.a.db.execute(sql`insert into wa_webhook_events (body_sha256, payload) values ('o3-old', ${JSON.stringify(tpl('PAUSED', now - 8 * 86_400))}::jsonb)`);
    expect(await drain()).toMatchObject({ events: 1, eventErrors: 0 });
    expect(await status()).toBe('approved');
    await deliver(tpl('PAUSED', now - 600)); // older than the approval stored a moment ago
    expect(await status()).toBe('approved');
    await deliver(tpl('PAUSED', now + 1)); // fresh
    expect(await status()).toBe('paused');
    await deliver(tpl('APPROVED', null)); // no time: nothing to judge it by
    expect(await status()).toBe('approved');
    // the account: an old ban, or one older than a passing connection test, does not pause; a fresh one does
    const ban = (t: number) => event(t, 'account_update', { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'DISABLE' }, at: Math.random() });
    await deliver(ban(now - 8 * 86_400), false);
    expect(await paused()).toBeNull();
    await deliver(ban(now - 600));
    expect(await paused()).toBeNull();
    await deliver(ban(now + 1));
    expect(await paused()).toBe('account_locked');
  });

  it('«تحديث الحالة» mirrors Meta without a webhook (a status change, a category change) and notifies once', async () => {
    await connect(w);
    await w.control('/__env', { autoApprove: false });
    await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
    const fake = w.meta.fake;
    for (const t of fake.templates) t.status = 'APPROVED';
    const exam = fake.templates.find((t) => t.name === 'ecms_exam_v1')!;
    exam.status = 'REJECTED';
    exam.rejectedReason = 'TAG_CONTENT_MISMATCH';
    fake.templates.find((t) => t.name === 'ecms_portal_link_v1')!.category = 'MARKETING';
    const r = await w.call('POST', '/api/whatsapp/templates/sync', { host: 'readonly', who: 'admin' });
    expect(r.status).toBe(200);
    const rows = await templates();
    expect(rows.find((t) => t.kind === 'exam')).toMatchObject({ status: 'rejected', reason: 'TAG_CONTENT_MISMATCH' });
    expect(rows.find((t) => t.kind === 'portal_link')).toMatchObject({ status: 'approved', category_changed_to: 'MARKETING' });
    expect(rows.filter((t) => t.status === 'approved')).toHaveLength(N - 1);
    expect((await notes()).map((n) => n.params.name)).toEqual(['ecms_exam_v1', 'ecms_portal_link_v1']);
    await w.call('POST', '/api/whatsapp/templates/sync', { who: 'admin' });
    expect(await notes()).toHaveLength(2);
  });

  it('Meta refuses a submission (recorded rejected with its message); a name Meta already has is read back; read_only cannot submit', async () => {
    await connect(w);
    await w.control('/__faults', { path: 'message_templates', kind: 'error', code: 100 });
    const r = await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
    expect(r.status).toBe(200);
    const refused = r.json.templates.filter((t: { status: string }) => t.status === 'rejected');
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toBeTruthy();
    // the local rows lost (a restore): Meta answers 2388024 → the state is read back
    await until(async () => (await eventsCount()) >= N - 1, 8000, 'the approvals');
    await drain();
    expect(refused[0].kind).toBe('absence'); // the first one submitted met the fault
    await w.a.db.execute(sql`update wa_templates set status = 'draft', meta_id = null where kind = 'due'`);
    const again = await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
    expect(again.json.templates.find((t: { kind: string }) => t.kind === 'due')).toMatchObject({ status: 'approved', metaId: expect.stringMatching(/^\d+$/) });
    expect(again.json.templates.find((t: { kind: string }) => t.kind === 'absence')).toMatchObject({ status: 'pending' });
    expect(await w.call('POST', '/api/whatsapp/templates/submit', { host: 'readonly', who: 'admin' })).toMatchObject({ status: 402, json: { code: 'subscription_read_only' } });
  });

  it('not configured: 409; a refused token pauses the center (422 wa_token_invalid)', async () => {
    expect(await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' })).toMatchObject({ status: 409, json: { code: 'wa_not_configured' } });
    expect(await w.call('POST', '/api/whatsapp/templates/sync', { who: 'admin' })).toMatchObject({ status: 409, json: { code: 'wa_not_configured' } });
    await connect(w);
    await w.control('/__faults', { path: 'message_templates', kind: 'error', code: 190 });
    expect(await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' })).toMatchObject({ status: 422, json: { code: 'wa_token_invalid' } });
    expect((await rowsOf(w.a, sql`select paused_reason from wa_settings`))[0].paused_reason).toBe('token_invalid');
    expect((await notes()).map((n) => n.kind)).toEqual(['whatsapp.paused']);
  });
});
