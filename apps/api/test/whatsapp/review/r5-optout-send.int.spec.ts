/**
 * R5 review (adversarial): an opt-out recorded AFTER a send was queued must still stop it. A guardian who writes «إيقاف»
 * while a reminder / automatic send / portal link / chat template waits in the outbox (a pause, a retry backoff, the
 * pair spacing, an automatic send's delay) must never receive it — docs/WHATSAPP.md §5 «from then on no reminder, no
 * automatic send and no template goes to it». A free-text chat reply still answers them (they wrote to us).
 */
import { connect, openWaWorld, resetWa, rowsOf, until, type WaWorld } from '../core/wa-world.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { WA_TEMPLATE_SET, templateMessage, templateParams, type WaUtilityTemplateDef } from '@ecms/shared';
import type { TenantConn } from '../../../src/db/types.js';
import { drainWaCenter } from '../../../src/whatsapp/core/wa-drain.js';
import { resetPairSpacingForTests, waOutbox, type WaQueueMessageInput } from '../../../src/whatsapp/core/wa-outbox.js';

const w: WaWorld = await openWaWorld();

beforeEach(async () => {
  if (w.up) await resetWa(w);
  resetPairSpacingForTests();
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const PHONE = '+201012345678';
const absence = WA_TEMPLATE_SET.absence as WaUtilityTemplateDef;
const params = templateParams('absence', { student: 'يوسف', group: 'رياضيات', day: 'السبت', date: '03/10/2026', time: '4:00 م', center: 'مركز النور' });
const tplPayload = () => ({ type: 'template' as const, template: templateMessage(absence, params) });

const queue = (o: Partial<WaQueueMessageInput> & { key: string }) => w.a.db.transaction(async (tx) => waOutbox.queueMessage(tx as unknown as TenantConn, {
  phoneE164: o.phoneE164 ?? PHONE, purpose: o.purpose ?? 'reminder', idemKey: o.key, kind: o.kind ?? 'template', body: o.body ?? 'نص الرسالة',
  templateKind: o.kind === 'text' ? null : 'absence', templateName: o.kind === 'text' ? null : absence.name, templateLanguage: o.kind === 'text' ? null : 'ar',
  payload: o.payload ?? tplPayload(), studentId: w.a.studentId,
}));
const drain = () => drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
const sendCalls = async () => (await w.control<any[]>('/__calls')).filter((c) => c.path.endsWith('/messages') && c.method === 'POST');
const eventsCount = async () => Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_webhook_events`))[0].n);

async function readyWithTemplates(): Promise<void> {
  await connect(w);
  const r = await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
  expect(r.status).toBe(200);
  await until(async () => (await eventsCount()) >= 10, 8000, 'the approvals');
  await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
}

describe.skipIf(!w.up)('R5: an opt-out stops what is already queued', () => {
  // (an automatic send is re-checked by M2's pre-send hook already, opt-out included: wa-auto.ts recheck)
  it('a queued reminder and portal link to a number that opted out meanwhile never reach Meta', async () => {
    await readyWithTemplates();
    const rem = await queue({ key: 'ui:1:r5optoutreminder00' });
    const link = await queue({ key: 'portal_link:1', purpose: 'portal_link' });
    // the guardian writes «إيقاف» before the worker runs (the keyword path), or a secretary presses «إيقاف الرسائل»
    await w.a.db.execute(sql`insert into wa_optouts (phone_e164, source) values (${PHONE}, 'keyword')`);
    const before = (await sendCalls()).length;
    await drain();
    expect((await sendCalls()).length).toBe(before);
    const ob = await rowsOf(w.a, sql`select id, status, last_error from wa_outbox order by id`);
    expect(ob).toEqual([rem, link].map((q) => ({ id: q.outboxId, status: 'cancelled', last_error: 'wa_opted_out' })));
    const msgs = await rowsOf(w.a, sql`select status, error_title from wa_messages where direction = 'out' order by id`);
    expect(msgs).toEqual([{ status: 'failed', error_title: 'wa_opted_out' }, { status: 'failed', error_title: 'wa_opted_out' }]);
  });

  it('a chat TEMPLATE queued before the opt-out is stopped too; a chat free-text reply still goes (they wrote to us)', async () => {
    await readyWithTemplates();
    const tpl = await queue({ key: 'chat:r5optouttemplate000', purpose: 'chat' });
    const text = await queue({ key: 'chat:r5optouttext0000000', purpose: 'chat', kind: 'text', payload: { type: 'text', text: { body: 'أهلًا', preview_url: false } }, body: 'أهلًا' });
    await w.a.db.execute(sql`insert into wa_optouts (phone_e164, source) values (${PHONE}, 'staff')`);
    // the pair spacing would defer the second call: send them one pass at a time
    await drain();
    resetPairSpacingForTests();
    await drain();
    const ob = await rowsOf(w.a, sql`select id, status, last_error from wa_outbox order by id`);
    expect(ob).toEqual([
      { id: tpl.outboxId, status: 'cancelled', last_error: 'wa_opted_out' },
      { id: text.outboxId, status: 'sent', last_error: null },
    ]);
    expect((await w.control<any[]>('/__messages')).map((m) => m.type)).toEqual(['text']);
  });
});
