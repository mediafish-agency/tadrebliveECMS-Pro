/**
 * C1's writes over HTTP against the fake Meta (chat-world.ts), every send through M1's outbox and worker:
 *  - compose inside the 24-hour window (free text, a reply's context, the clientKey replay, another conversation's key
 *    refused) and outside it (409 wa_window_closed → the `contact` template about one of the matched students; the
 *    named parameters Meta checks; not approved 409; not a chat kind 422; an opted-out number 409 for a template, free
 *    text still answers it); GET templates;
 *  - POST start: the student's own numbers only (guardian by default, a portal contact, 422 wa_no_number otherwise),
 *    the conversation (re)opened, the replay;
 *  - 409 wa_paused / wa_daily_cap;
 *  - media up: sniffed (a PNG named .exe goes as an image; an executable named .png → 415), ≤ 10 MB (413), the
 *    caption, a document's sanitized name, outside the window 409, the replay never uploads twice;
 *  - read: unread → 0, Meta's read receipt of the last inbound only when `read_receipts` is on and there was something
 *    to read;
 *  - assign (chat:reply holders only: never a teacher-limited user, the accountant, an inactive account) / unassign,
 *    close / reopen, opt-out on / off (wa_optouts + the audit with the number masked);
 *  - delete: the private objects first, then the rows; audited with the number masked; the opt-out stays; 403 for the
 *    front desk (whatsapp:manage only).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WA_LIMITS, WA_TEMPLATE_SET, type WaUtilityTemplateDef } from '@ecms/shared';
import { privateMedia } from '../../../src/core/storage/object-store.js';
import { resetPairSpacingForTests } from '../../../src/whatsapp/core/wa-outbox.js';
import { P, approveTemplates, chatOn, drain, inbound, key, openChatWorld, resetChat, rowsOf, type ChatWorld } from './chat-world.js';

const w: ChatWorld = await openChatWorld();

beforeEach(async () => {
  if (w.up) {
    await resetChat(w);
    await w.control('/__env', { pairSpacingMs: 0 });
  }
}, 30_000);
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF fake image bytes')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png body')]);
const PDF = Buffer.from('%PDF-1.4\n% fake\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 1)]);

/** Send everything queued (the worker; the pair spacing forgotten between rows). */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    // the pair spacing (6 s between two messages to one number) is M1's: forgotten here, the deferred rows due now
    resetPairSpacingForTests();
    await w.a.db.execute(sql`update wa_outbox set due_at = now() where status = 'queued'`);
    await drain(w);
    const left = await rowsOf(w.a, sql`select 1 from wa_outbox where status = 'queued'`);
    if (!left.length) return;
  }
}
const metaMessages = () => w.control<any[]>('/__messages');
const convId = async (phone: string): Promise<number> => (await rowsOf(w.a, sql`select id from wa_conversations where phone_e164 = ${phone}`))[0]?.id;
const closeWindow = (id: number) => w.a.db.execute(sql`update wa_conversations set last_inbound_at = now() - interval '25 hours' where id = ${id}`);
const send = (id: number, body: Record<string, unknown>, o: { who?: any; host?: any } = {}) => w.call('POST', `/api/chat/conversations/${id}/messages`, { body: { clientKey: key(), ...body }, ...o });
const upload = (id: number, file: { bytes: Buffer; name: string; type?: string } | null, fields: Record<string, string> = {}) => {
  const fd = new FormData();
  if (file) fd.set('file', new Blob([new Uint8Array(file.bytes)], { type: file.type ?? 'application/octet-stream' }), file.name);
  for (const [k, v] of Object.entries({ clientKey: key(), ...fields })) fd.set(k, v);
  return w.call('POST', `/api/chat/conversations/${id}/media`, { raw: fd });
};
const contactBody = (student: string) => (WA_TEMPLATE_SET.contact as WaUtilityTemplateDef).body.replace('{{center}}', 'مركز النور').replace('{{student}}', student);

describe.skipIf(!w.up)('compose', () => {
  it('inside the window: free text queued (pending, chat, sent_by), sent by the worker; a reply carries Meta\'s context; the clientKey replays', async () => {
    await chatOn(w);
    const { row: first } = await inbound(w, { from: P.guardian, text: 'متى موعد الحصة؟', name: 'أبو يوسف' });
    const id = first.conversation_id;
    const k = key();
    const r = await send(id, { text: '  الحصة غدًا الساعة الرابعة  ', clientKey: k, replyTo: first.id });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ direction: 'out', kind: 'text', body: 'الحصة غدًا الساعة الرابعة', status: 'pending', source: 'chat', replyTo: first.id,
      sentBy: { id: w.a.users.admin, name: 'user admin' }, template: null, media: null });
    const [ob] = await rowsOf(w.a, sql`select idem_key, source, kind from wa_outbox`);
    expect(ob).toEqual({ idem_key: `chat:${k}`, source: 'chat', kind: 'text' });
    await flush();
    const [sent] = await metaMessages();
    expect(sent).toMatchObject({ to: P.guardian.slice(1), type: 'text' });
    expect(sent.body.text).toEqual({ body: 'الحصة غدًا الساعة الرابعة', preview_url: false });
    expect(sent.body.context).toEqual({ message_id: first.wamid });
    const msg = (await w.call('GET', `/api/chat/conversations/${id}/messages`)).json.items.at(-1);
    expect(msg).toMatchObject({ id: r.json.id, status: 'accepted' });
    // the same clientKey: the first call's message, nothing queued again
    const again = await send(id, { text: 'نص آخر', clientKey: k });
    expect(again.json).toMatchObject({ id: r.json.id, body: 'الحصة غدًا الساعة الرابعة' });
    expect(await rowsOf(w.a, sql`select id from wa_outbox`)).toHaveLength(1);
    // used in another conversation: refused
    const { row: other } = await inbound(w, { from: P.s1, text: 'مرحبًا' });
    expect(await send(other.conversation_id, { text: 'x', clientKey: k })).toMatchObject({ status: 422, json: { code: 'validation', issues: [{ path: 'clientKey' }] } });
    // a reply to a message Meta does not know (another thread's, or none): 422
    expect(await send(id, { text: 'x', replyTo: other.id })).toMatchObject({ status: 422, json: { issues: [{ path: 'replyTo' }] } });
    // text XOR template; the 4096 cap; an unknown field
    expect(await send(id, { text: 'x', template: 'contact' })).toMatchObject({ status: 422 });
    expect(await send(id, { text: 'ب'.repeat(WA_LIMITS.textMax + 1) })).toMatchObject({ status: 422 });
    expect(await send(id, { text: 'x', to: '+201000000000' })).toMatchObject({ status: 422 });
    expect(await send(id, { template: 'otp' })).toMatchObject({ status: 422 });
    expect(await send(999999, { text: 'x' })).toMatchObject({ status: 404, json: { code: 'chat_not_found' } });
  });

  it('a portal login link in the inbox: stored and previewed with its token masked (`#t=…`, a percent-encoded `#` too) — out, in a caption and in; Meta gets the text as typed', async () => {
    await chatOn(w);
    const token = 'k3J9xQ2vT8mN4pR6wZ1aBcD5eF7gH9iJ0kL2mN4oP6q';
    const link = `https://p5c.ecms.tadreb.live/portal/login#t=${token}`;
    const { row } = await inbound(w, { from: P.guardian, text: `رابطي لا يعمل: ${link.replace('#', '%23')}` });
    const id = row.conversation_id;
    const [inb] = await rowsOf(w.a, sql`select body from wa_messages where id = ${row.id}`);
    expect(inb.body).toBe('رابطي لا يعمل: https://p5c.ecms.tadreb.live/portal/login%23t=…');
    const r = await send(id, { text: `جرّب هذا الرابط: ${link}` });
    expect(r.status, r.text).toBe(200);
    expect(r.json.body).toBe('جرّب هذا الرابط: https://p5c.ecms.tadreb.live/portal/login#t=…');
    const img = await upload(id, { bytes: PNG, name: 'a.png' }, { caption: `الرابط ${link}` });
    expect(img.json.body).toBe('الرابط https://p5c.ecms.tadreb.live/portal/login#t=…');
    // nothing the inbox keeps or shows holds the token: messages, previews, the list
    expect(JSON.stringify(await rowsOf(w.a, sql`select body from wa_messages`))).not.toContain(token);
    expect(JSON.stringify(await rowsOf(w.a, sql`select last_preview from wa_conversations`))).not.toContain(token);
    expect((await w.call('GET', '/api/chat/conversations')).text).not.toContain(token);
    expect((await w.call('GET', `/api/chat/conversations/${id}/messages`)).text).not.toContain(token);
    // what goes to Meta is the link itself (the outbox payload; retention masks it there after 24 hours)
    await flush();
    const sent = await metaMessages();
    expect(sent.find((m: any) => m.type === 'text').body.text.body).toBe(`جرّب هذا الرابط: ${link}`);
    expect(sent.find((m: any) => m.type === 'image').body.image.caption).toBe(`الرابط ${link}`);
  });

  it('outside the window: 409 wa_window_closed → the contact template about a matched student (Meta\'s named parameters); not approved 409; GET templates', async () => {
    await chatOn(w);
    expect((await w.call('GET', '/api/chat/templates')).json).toEqual([]);
    const { row } = await inbound(w, { from: P.guardian, text: 'شكرًا' });
    const id = row.conversation_id;
    await closeWindow(id);
    expect(await send(id, { text: 'مرحبًا' })).toMatchObject({ status: 409, json: { code: 'wa_window_closed' } });
    expect(await send(id, { template: 'contact', studentId: w.a.students.s2 })).toMatchObject({ status: 409, json: { code: 'wa_template_not_approved' } });
    await approveTemplates(w);
    const t = await w.call('GET', '/api/chat/templates', { who: 'secretary' });
    expect(t.json).toEqual([{ kind: 'contact', name: 'ecms_contact_v1', body: (WA_TEMPLATE_SET.contact as WaUtilityTemplateDef).body }]);
    // two students on the guardian's number: which one must be said; never a student of another number
    expect(await send(id, { template: 'contact' })).toMatchObject({ status: 422, json: { issues: [{ path: 'studentId', code: 'student_required' }] } });
    expect(await send(id, { template: 'contact', studentId: w.a.students.s4 })).toMatchObject({ status: 422, json: { issues: [{ code: 'student_not_matched' }] } });
    expect(await send(id, { template: 'absence', studentId: w.a.students.s2 })).toMatchObject({ status: 422, json: { issues: [{ path: 'template' }] } });
    const r = await send(id, { template: 'contact', studentId: w.a.students.s2 });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ kind: 'template', template: { kind: 'contact', name: 'ecms_contact_v1' }, body: contactBody('مريم أحمد'), studentId: w.a.students.s2, status: 'pending' });
    await flush();
    const [sent] = await metaMessages();
    expect(sent.type).toBe('template');
    expect(sent.body.template.name).toBe('ecms_contact_v1');
    expect(sent.body.template.components[0].parameters).toEqual([
      { type: 'text', parameter_name: 'center', text: 'مركز النور' }, { type: 'text', parameter_name: 'student', text: 'مريم أحمد' },
    ]);
    expect((await rowsOf(w.a, sql`select status from wa_messages where id = ${r.json.id}`))[0].status).toBe('accepted');
    // one matched student: no need to name them
    const { row: s1 } = await inbound(w, { from: P.s1, text: 'نعم' });
    await closeWindow(s1.conversation_id);
    expect(await send(s1.conversation_id, { template: 'contact' })).toMatchObject({ status: 200, json: { studentId: w.a.students.s1 } });
  });

  it('an opted-out number: a template is refused (409 wa_opted_out), free text still answers it inside the window', async () => {
    await chatOn(w);
    await approveTemplates(w);
    const { row } = await inbound(w, { from: P.s1, text: 'إيقاف' });
    const id = row.conversation_id;
    expect((await w.call('GET', `/api/chat/conversations/${id}`)).json.optedOut).toBe(true);
    expect(await send(id, { template: 'contact' })).toMatchObject({ status: 409, json: { code: 'wa_opted_out' } });
    expect(await send(id, { text: 'تم إيقاف الرسائل، شكرًا لك.' })).toMatchObject({ status: 200 });
  });

  it('R5 Q4: the NUMBER\'s own opt-out (its keyword) is lifted only with whatsapp:manage (the owner, an admin) — 403 chat_optout_keyword for the front desk; a staff-set one any chat:reply holder lifts', async () => {
    await chatOn(w);
    const patch = (body: Record<string, unknown>, who: 'secretary' | 'admin' | 'owner') => w.call('PATCH', `/api/chat/conversations/${id}`, { who, body });
    const { row } = await inbound(w, { from: P.s1, text: 'ايقاف' }); // without the hamza (Q3)
    const id = row.conversation_id;
    expect((await w.call('GET', `/api/chat/conversations/${id}`, { who: 'secretary' })).json).toMatchObject({ optedOut: true, optOutSource: 'keyword' });
    expect(await patch({ optedOut: false }, 'secretary')).toMatchObject({ status: 403, json: { code: 'chat_optout_keyword' } });
    expect(await rowsOf(w.a, sql`select source from wa_optouts where phone_e164 = ${P.s1}`)).toEqual([{ source: 'keyword' }]);
    // asking again (true) is harmless for the front desk; the keyword's row stays the number's
    expect((await patch({ optedOut: true }, 'secretary')).json).toMatchObject({ optedOut: true, optOutSource: 'keyword' });
    expect((await patch({ optedOut: false }, 'owner')).json).toMatchObject({ optedOut: false, optOutSource: null });
    // staff-set: the front desk sets and lifts it
    expect((await patch({ optedOut: true }, 'secretary')).json).toMatchObject({ optedOut: true, optOutSource: 'staff' });
    expect((await patch({ optedOut: false }, 'secretary')).json).toMatchObject({ optedOut: false, optOutSource: null });
    // the number writes it again: an admin lifts it
    await inbound(w, { from: P.s1, text: 'STOP' });
    expect((await patch({ optedOut: false }, 'admin')).json).toMatchObject({ optedOut: false });
    expect(await rowsOf(w.a, sql`select 1 from wa_optouts`)).toHaveLength(0);
  });

  it('paused by Meta: 409 wa_paused (reading, assigning, closing still work); the daily cap spent: 409 wa_daily_cap', async () => {
    await chatOn(w);
    const { row } = await inbound(w, { from: P.s1, text: 'مرحبًا' });
    const id = row.conversation_id;
    await w.a.db.execute(sql`update wa_settings set paused_reason = 'token_invalid', paused_at = now()`);
    expect(await send(id, { text: 'x' })).toMatchObject({ status: 409, json: { code: 'wa_paused' } });
    expect(await upload(id, { bytes: PNG, name: 'a.png' })).toMatchObject({ status: 409, json: { code: 'wa_paused' } });
    expect(await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s1, clientKey: key() } })).toMatchObject({ status: 409, json: { code: 'wa_paused' } });
    expect((await w.call('GET', '/api/chat/conversations')).status).toBe(200);
    expect((await w.call('PATCH', `/api/chat/conversations/${id}`, { body: { assignTo: w.a.users.secretary } })).status).toBe(200);
    expect((await w.call('POST', `/api/chat/conversations/${id}/read`)).status).toBe(200);
    await w.a.db.execute(sql`update wa_settings set paused_reason = null, paused_at = null, daily_cap = 0`);
    expect(await send(id, { text: 'x' })).toMatchObject({ status: 409, json: { code: 'wa_daily_cap' } });
  });
});

describe.skipIf(!w.up)('start a conversation', () => {
  it('the contact template to the student\'s own number (the guardian\'s by default, a portal contact on request); never another number', async () => {
    await chatOn(w);
    expect(await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s4, clientKey: key() } })).toMatchObject({ status: 409, json: { code: 'wa_template_not_approved' } });
    await approveTemplates(w);
    const k = key();
    const r = await w.call('POST', '/api/chat/start', { who: 'secretary', body: { studentId: w.a.students.s4, clientKey: k } });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ phone: P.s4g, status: 'open', matches: [{ studentId: w.a.students.s4, via: 'guardian' }], windowOpenUntil: null });
    const [m] = (await w.call('GET', `/api/chat/conversations/${r.json.id}/messages`)).json.items;
    expect(m).toMatchObject({ kind: 'template', template: { kind: 'contact' }, body: contactBody('سارة حسن'), sentBy: { id: w.a.users.secretary }, studentId: w.a.students.s4 });
    // the replay: the same conversation, nothing queued again
    expect((await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s4, clientKey: k } })).json.id).toBe(r.json.id);
    expect(await rowsOf(w.a, sql`select id from wa_outbox`)).toHaveLength(1);
    // the portal contact, in any Egyptian format
    const c = await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s4, phone: '010 3333 4444', clientKey: key() } });
    expect(c.json).toMatchObject({ phone: P.s4c, matches: [{ via: 'contact' }] });
    // not one of THIS student's numbers (another student's guardian, a stranger): 422 wa_no_number
    expect(await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s4, phone: P.guardian, clientKey: key() } })).toMatchObject({ status: 422, json: { code: 'wa_no_number' } });
    expect(await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s4, phone: P.stranger, clientKey: key() } })).toMatchObject({ status: 422, json: { code: 'wa_no_number' } });
    // a student with no mobile at all; an unknown student; a malformed number
    await w.a.db.execute(sql`update students set phone = '+20223456789' where id = ${w.a.students.s3}`);
    expect(await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s3, clientKey: key() } })).toMatchObject({ status: 422, json: { code: 'wa_no_number' } });
    expect(await w.call('POST', '/api/chat/start', { body: { studentId: 999999, clientKey: key() } })).toMatchObject({ status: 422, json: { issues: [{ path: 'studentId' }] } });
    expect(await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s4, phone: '12345', clientKey: key() } })).toMatchObject({ status: 422 });
    // a closed conversation is reopened; an opted-out number refused
    await w.a.db.execute(sql`update wa_conversations set status = 'closed' where id = ${r.json.id}`);
    expect((await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s4, clientKey: key() } })).json).toMatchObject({ id: r.json.id, status: 'open' });
    // sent before the opt-out below (R5: a send still queued when the number opts out is cancelled at send time)
    await flush();
    await w.a.db.execute(sql`insert into wa_optouts (phone_e164, source) values (${P.s4g}, 'keyword')`);
    expect(await w.call('POST', '/api/chat/start', { body: { studentId: w.a.students.s4, clientKey: key() } })).toMatchObject({ status: 409, json: { code: 'wa_opted_out' } });
    await flush();
    expect((await metaMessages()).map((x) => x.to).sort()).toEqual([P.s4c.slice(1), P.s4g.slice(1), P.s4g.slice(1)].sort());
  });
});

describe.skipIf(!w.up)('media out', () => {
  it('sniffed, ≤ 10 MB, the caption, a document\'s sanitized name; 413 / 415 / 409 outside the window / 422 without a file; the replay uploads once', async () => {
    await chatOn(w);
    const { row } = await inbound(w, { from: P.guardian, text: 'أرسل الجدول من فضلك' });
    const id = row.conversation_id;
    // a PNG whatever its name or declared type
    const img = await upload(id, { bytes: PNG, name: 'صورة.exe', type: 'application/x-msdownload' }, { caption: 'جدول الأسبوع' });
    expect(img.status, img.text).toBe(200);
    expect(img.json).toMatchObject({ kind: 'image', body: 'جدول الأسبوع', media: { mime: 'image/png', bytes: PNG.length, status: 'stored' }, status: 'pending', sentBy: { id: w.a.users.admin } });
    const doc = await upload(id, { bytes: PDF, name: 'جدول الحصص.html', type: 'text/html' });
    expect(doc.json).toMatchObject({ kind: 'document', body: null, media: { mime: 'application/pdf', filename: 'جدول الحصص.html' } });
    const k = key();
    const voice = await upload(id, { bytes: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(32, 2)]), name: 'voice.ogg' }, { caption: 'لا يرسل', clientKey: k });
    expect(voice.json).toMatchObject({ kind: 'audio', body: null, media: { mime: 'audio/ogg' } });
    const uploads = (await w.control<any[]>('/__calls')).filter((c) => c.method === 'POST' && c.path.endsWith('/media')).length;
    expect(uploads).toBe(3);
    // the replay: the same message, no second upload
    expect((await upload(id, { bytes: JPEG, name: 'x.jpg' }, { clientKey: k })).json.id).toBe(voice.json.id);
    expect((await w.control<any[]>('/__calls')).filter((c) => c.method === 'POST' && c.path.endsWith('/media')).length).toBe(3);
    await flush();
    const sent = await metaMessages();
    expect(sent.map((s) => s.type)).toEqual(['image', 'document', 'audio']);
    expect(sent[0].body.image).toEqual({ id: expect.stringMatching(/^\d+$/), caption: 'جدول الأسبوع' });
    expect(sent[1].body.document).toEqual({ id: expect.stringMatching(/^\d+$/), filename: 'جدول الحصص.pdf' });
    expect(sent[2].body.audio).toEqual({ id: expect.stringMatching(/^\d+$/) });
    // the stored copies are private (the media dir, never under the public files)
    const keys = (await rowsOf(w.a, sql`select storage_key from wa_media where direction = 'out' order by id`)).map((r) => r.storage_key as string);
    expect(keys.every((x) => x.startsWith(`t${w.a.tenant.id}/wa/out/`))).toBe(true);
    for (const x of keys) expect(existsSync(join(w.mediaDir, x))).toBe(true);
    // refusals
    expect(await upload(id, { bytes: Buffer.alloc(WA_LIMITS.mediaOutMaxBytes + 1, 0x41), name: 'big.txt', type: 'text/plain' })).toMatchObject({ status: 413, json: { code: 'wa_media_too_large' } });
    expect(await upload(id, { bytes: EXE, name: 'صورة.png', type: 'image/png' })).toMatchObject({ status: 415, json: { code: 'wa_media_type' } });
    expect(await upload(id, null)).toMatchObject({ status: 422, json: { issues: [{ path: 'file' }] } });
    expect(await upload(id, { bytes: PNG, name: 'a.png' }, { caption: 'x'.repeat(WA_LIMITS.captionMax + 1) })).toMatchObject({ status: 422 });
    expect(await upload(id, { bytes: PNG, name: 'a.png' }, { other: 'x' })).toMatchObject({ status: 422 });
    const noKey = new FormData();
    noKey.set('file', new Blob([new Uint8Array(PNG)]), 'a.png');
    expect(await w.call('POST', `/api/chat/conversations/${id}/media`, { raw: noKey })).toMatchObject({ status: 422 });
    await closeWindow(id);
    expect(await upload(id, { bytes: PNG, name: 'a.png' })).toMatchObject({ status: 409, json: { code: 'wa_window_closed' } });
    // nothing left behind by the refusals
    expect(await rowsOf(w.a, sql`select id from wa_media where direction = 'out'`)).toHaveLength(3);
  });
});

describe.skipIf(!w.up)('read, assign, close, opt-out, delete', () => {
  it('read: unread → 0; the read receipt of the LAST inbound only when read_receipts is on and something was unread', async () => {
    await chatOn(w, 'a', { readReceipts: true });
    await inbound(w, { from: P.s1, text: 'الأولى' });
    const { row } = await inbound(w, { from: P.s1, text: 'الثانية' });
    const id = row.conversation_id;
    expect((await w.call('GET', `/api/chat/conversations/${id}`)).json.unread).toBe(2);
    const spy = vi.spyOn(w.meta.fake as any, 'send');
    const r = await w.call('POST', `/api/chat/conversations/${id}/read`, { who: 'secretary' });
    expect(r).toMatchObject({ status: 200, json: { id, unread: 0 } });
    const receipts = spy.mock.calls.map((c) => c[1] as any).filter((b) => b.status === 'read');
    expect(receipts).toEqual([{ messaging_product: 'whatsapp', status: 'read', message_id: row.wamid }]);
    // nothing new to read: no second receipt
    await w.call('POST', `/api/chat/conversations/${id}/read`);
    expect(spy.mock.calls.filter((c) => (c[1] as any).status === 'read')).toHaveLength(1);
    // receipts off: unread cleared, nothing sent to Meta
    await w.call('PUT', '/api/whatsapp/settings', { who: 'owner', body: { readReceipts: false } });
    await inbound(w, { from: P.s1, text: 'الثالثة' });
    await w.call('POST', `/api/chat/conversations/${id}/read`);
    expect(spy.mock.calls.filter((c) => (c[1] as any).status === 'read')).toHaveLength(1);
    expect((await w.call('GET', `/api/chat/conversations/${id}`)).json.unread).toBe(0);
    spy.mockRestore();
    expect(await w.call('POST', '/api/chat/conversations/999999/read')).toMatchObject({ status: 404 });
  });

  it('GET assignees: exactly whom assign accepts (the owner, chat:read + chat:reply holders), by name; never a teacher-limited user, the accountant, an inactive account; chat:reply only', async () => {
    await chatOn(w);
    const names = async (who: any = 'admin') => {
      const r = await w.call('GET', '/api/chat/assignees', { who });
      expect(r.status, `${who} ${r.text.slice(0, 200)}`).toBe(200);
      return (r.json as { id: number; name: string }[]);
    };
    const list = await names();
    expect(list.map((u) => u.id).sort((a, b) => a - b)).toEqual([w.a.users.owner, w.a.users.admin, w.a.users.secretary].sort((a, b) => a - b));
    expect(list).toEqual([...list].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id - b.id));
    expect(list.find((u) => u.id === w.a.users.secretary)).toEqual({ id: w.a.users.secretary, name: 'user secretary', avatar: null });
    // «الصورة الشخصية»: the picker shows each assignee's photo (the same query: no lookup per person)
    const photo = `/files/t1/u/ab/${'ab'.repeat(32)}-256.webp`;
    await w.a.db.execute(sql`update users set avatar_path = ${photo} where id = ${w.a.users.secretary}`);
    expect((await names()).find((u) => u.id === w.a.users.secretary)).toEqual({ id: w.a.users.secretary, name: 'user secretary', avatar: photo });
    await w.a.db.execute(sql`update users set avatar_path = null where id = ${w.a.users.secretary}`);
    expect(await names('secretary')).toEqual(list);
    // a custom role with both inbox permissions joins the list (and assign accepts it), then leaves it
    await w.a.db.execute(sql`update user_roles set role_id = (select id from roles where key = 'chatter') where user_id = ${w.a.users.accountant}`);
    expect((await names()).map((u) => u.id)).toContain(w.a.users.accountant);
    await w.a.db.execute(sql`update user_roles set role_id = (select id from roles where key = 'accountant') where user_id = ${w.a.users.accountant}`);
    expect((await names()).map((u) => u.id)).not.toContain(w.a.users.accountant);
    for (const who of ['teacher', 'teacherchat', 'accountant'] as const) {
      expect(await w.call('GET', '/api/chat/assignees', { who }), who).toMatchObject({ status: 403, json: { code: 'forbidden' } });
    }
  });

  it('assign to a chat:reply holder only; unassign; close / reopen; opt-out on / off audited with the number masked', async () => {
    await chatOn(w);
    const { row } = await inbound(w, { from: P.guardian, text: 'مرحبًا' });
    const id = row.conversation_id;
    const patch = (body: unknown, who: any = 'admin') => w.call('PATCH', `/api/chat/conversations/${id}`, { who, body });
    expect((await patch({ assignTo: w.a.users.secretary })).json.assignedTo).toEqual({ id: w.a.users.secretary, name: 'user secretary', avatar: null });
    expect((await patch({ assignTo: w.a.users.owner })).json.assignedTo).toMatchObject({ id: w.a.users.owner });
    for (const who of ['teacher', 'teacherchat', 'accountant', 'inactive'] as const) {
      expect(await patch({ assignTo: w.a.users[who] }), who).toMatchObject({ status: 422, json: { code: 'chat_assignee_invalid' } });
    }
    expect(await patch({ assignTo: 987654 })).toMatchObject({ status: 422, json: { code: 'chat_assignee_invalid' } });
    // a custom role with both inbox permissions (not a teacher) is fine
    await w.a.db.execute(sql`update user_roles set role_id = (select id from roles where key = 'chatter') where user_id = ${w.a.users.accountant}`);
    expect((await patch({ assignTo: w.a.users.accountant })).status).toBe(200);
    await w.a.db.execute(sql`update user_roles set role_id = (select id from roles where key = 'accountant') where user_id = ${w.a.users.accountant}`);
    expect((await patch({ assignTo: null }, 'secretary')).json.assignedTo).toBeNull();
    expect((await patch({ status: 'closed' })).json.status).toBe('closed');
    expect((await w.call('GET', '/api/chat/conversations?filter=closed')).json.items.map((i: any) => i.id)).toEqual([id]);
    expect((await patch({ status: 'open' })).json.status).toBe('open');
    // a new inbound reopens a closed conversation too
    await patch({ status: 'closed' });
    await inbound(w, { from: P.guardian, text: 'هل من جديد؟' });
    expect((await w.call('GET', `/api/chat/conversations/${id}`)).json.status).toBe('open');
    // «إيقاف الرسائل لهذا الرقم»
    expect((await patch({ optedOut: true }, 'secretary')).json.optedOut).toBe(true);
    expect(await rowsOf(w.a, sql`select phone_e164, source, opted_out_by from wa_optouts`)).toEqual([{ phone_e164: P.guardian, source: 'staff', opted_out_by: w.a.users.secretary }]);
    expect((await patch({ optedOut: true })).json.optedOut).toBe(true); // again: nothing changes
    expect((await patch({ optedOut: false })).json.optedOut).toBe(false);
    expect(await rowsOf(w.a, sql`select 1 from wa_optouts`)).toHaveLength(0);
    const audits = await rowsOf(w.a, sql`select user_id, model, record_id, action, changes from audit_log where model = 'wa-optout' order by id`);
    expect(audits).toEqual([
      { user_id: w.a.users.secretary, model: 'wa-optout', record_id: id, action: 'create', changes: { phone: [null, '010****5678'] } },
      { user_id: w.a.users.admin, model: 'wa-optout', record_id: id, action: 'delete', changes: { phone: ['010****5678', null] } },
    ]);
    expect(JSON.stringify(audits)).not.toContain('12345678');
    // several at once; nothing; 404
    expect((await patch({ assignTo: w.a.users.admin, status: 'closed', optedOut: true })).json).toMatchObject({ assignedTo: { id: w.a.users.admin }, status: 'closed', optedOut: true });
    expect(await patch({})).toMatchObject({ status: 422 });
    expect(await patch({ status: 'archived' })).toMatchObject({ status: 422 });
    expect(await w.call('PATCH', '/api/chat/conversations/999999', { body: { status: 'closed' } })).toMatchObject({ status: 404, json: { code: 'chat_not_found' } });
  });

  it('delete (whatsapp:manage): the private objects first, then the rows; audited with the number masked; the opt-out stays', async () => {
    await chatOn(w);
    const { row } = await inbound(w, { from: P.guardian, type: 'image', media: JPEG.toString('base64') });
    const id = row.conversation_id;
    expect((await rowsOf(w.a, sql`select status from wa_media`))[0].status).toBe('stored');
    await upload(id, { bytes: PNG, name: 'رد.png' });
    await w.a.db.execute(sql`insert into wa_optouts (phone_e164, source) values (${P.guardian}, 'keyword')`);
    await w.a.db.execute(sql`insert into reminder_log (kind, student_id, phone, message, channel, wa_message_id) values ('absence', ${w.a.students.s1}, ${P.guardian}, 'x', 'wa_api', ${row.id})`);
    const keys = (await rowsOf(w.a, sql`select storage_key from wa_media`)).map((r) => r.storage_key as string);
    expect(keys).toHaveLength(2);
    for (const k of keys) expect(await privateMedia().get(k)).not.toBeNull();
    expect(await w.call('DELETE', `/api/chat/conversations/${id}`, { who: 'secretary' })).toMatchObject({ status: 403 });
    const del = vi.spyOn(privateMedia(), 'delete');
    const r = await w.call('DELETE', `/api/chat/conversations/${id}`, { who: 'admin' });
    expect(r.status, r.text).toBe(204);
    expect(del.mock.calls[0]![0]).toEqual(expect.arrayContaining(keys));
    del.mockRestore();
    for (const k of keys) expect(await privateMedia().get(k)).toBeNull();
    for (const t of ['wa_conversations', 'wa_messages', 'wa_media', 'wa_outbox']) expect(await rowsOf(w.a, sql.raw(`select 1 from ${t}`)), t).toHaveLength(0);
    expect(await rowsOf(w.a, sql`select phone_e164 from wa_optouts`)).toEqual([{ phone_e164: P.guardian }]);
    expect(await rowsOf(w.a, sql`select wa_message_id from reminder_log`)).toEqual([{ wa_message_id: null }]);
    const [a] = await rowsOf(w.a, sql`select user_id, model, record_id, action, changes from audit_log where model = 'wa-conversation'`);
    expect(a).toEqual({ user_id: w.a.users.admin, model: 'wa-conversation', record_id: id, action: 'delete', changes: { phone: ['010****5678', null], messages: [2, null], media: [2, null] } });
    expect(await w.call('DELETE', `/api/chat/conversations/${id}`)).toMatchObject({ status: 404, json: { code: 'chat_not_found' } });
    expect(await w.call('GET', `/api/chat/conversations/${id}`)).toMatchObject({ status: 404 });
  });
});
