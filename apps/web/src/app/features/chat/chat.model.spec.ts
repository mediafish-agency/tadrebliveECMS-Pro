/**
 * W2 (Phase 5) «محادثات واتساب»: the inbox's pure rules — who may do what (a reader without chat:reply has no composer
 * and no actions; «حذف المحادثة» only for whatsapp:manage), the list's filters / search / order, the thread's merge (a
 * status only moves up), its view items (day separators, runs, reactions on their message), every message kind's parts,
 * the ticks (an automatic send cancelled on purpose is not a failure), the reply window, the composer's limits, the
 * attachment rules, the template preview, the student numbers, the media CSP probe and the photo's geometry.
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (the shared harness imports the store)
import { describe, expect, it } from 'vitest';
import { CHAT_FILTERS, WA_LIMITS, clientKeySchema, type ChatMessageDto, type PermUser } from '@ecms/shared';
import {
  ATTACH_ACCEPT, appendPage, applyStatus, attachKind, attachProblem, avatarName, bubbleParts, byActivity, canResend, chatAbilities, composeLimit,
  composeProblem, composerMode, contactName, contextActions, dayKind, fileSize, fillTemplate, initials, isSkipped, listTimeKind, mapLink,
  matchesFilter, mergeMessages, newClientKey, pickable, previewOf, removeConversation, replyWindow, searchParam, sendsOnEnter, snippet,
  studentNumbers, takesCaption, templateStudents, threadItems, tickOf, upsertConversation,
} from '@ecms/client/chat/chat.model';
import { cspAllowsBlobMedia } from './media-csp';
import { fitEdge, jpegName, keepAsIs } from './image-compress';
import { NOW, conv, msg } from './chat-harness.testing';

const user = (perms: string[], patch: Partial<PermUser> = {}): PermUser => ({ isOwner: false, roles: ['secretary'], perms, ...patch });

describe('access: who reads, replies, deletes', () => {
  it('the owner and an administrator do everything; the front desk reads and replies but never deletes', () => {
    expect(chatAbilities(user([], { isOwner: true }))).toEqual({ read: true, reply: true, manage: true });
    expect(chatAbilities(user(['chat:read', 'chat:reply', 'whatsapp:manage']))).toEqual({ read: true, reply: true, manage: true });
    expect(chatAbilities(user(['chat:read', 'chat:reply']))).toEqual({ read: true, reply: true, manage: false });
  });

  it('a reader (chat:read without chat:reply) has no composer and no actions; whatsapp:manage alone is not the inbox', () => {
    const reader = chatAbilities(user(['chat:read']));
    expect(reader).toEqual({ read: true, reply: false, manage: false });
    expect(composerMode(reader, true, false, false)).toEqual({ mode: 'readonly', templates: false, send: false, paused: false });
    expect(contextActions(reader, conv(1))).toEqual([]);
    expect(chatAbilities(user(['whatsapp:manage']))).toEqual({ read: false, reply: false, manage: false });
    expect(chatAbilities(null)).toEqual({ read: false, reply: false, manage: false });
  });

  it('a teacher-limited user never gets the inbox, whatever the role says', () => {
    expect(chatAbilities(user(['chat:read', 'chat:reply', 'whatsapp:manage'], { roles: ['teacher'] }))).toEqual({ read: false, reply: false, manage: false });
  });

  it('«حذف المحادثة» only for whatsapp:manage; close / reopen and opt-out / allow follow the conversation', () => {
    const desk = chatAbilities(user(['chat:read', 'chat:reply']));
    const admin = chatAbilities(user(['chat:read', 'chat:reply', 'whatsapp:manage']));
    expect(contextActions(desk, conv(1))).toEqual(['assign', 'close', 'optOut']);
    expect(contextActions(desk, conv(1, { status: 'closed', optedOut: true }))).toEqual(['assign', 'reopen', 'optIn']);
    // R5 Q4: the number's own opt-out (its keyword) — only whatsapp:manage lifts it; a staff-set one the front desk too
    expect(contextActions(desk, conv(1, { optedOut: true, optOutSource: 'keyword' }))).toEqual(['assign', 'close']);
    expect(contextActions(desk, conv(1, { optedOut: true, optOutSource: 'staff' }))).toEqual(['assign', 'close', 'optIn']);
    expect(contextActions(admin, conv(1, { optedOut: true, optOutSource: 'keyword' }))).toEqual(['assign', 'close', 'optIn', 'delete']);
    expect(contextActions(admin, conv(1))).toEqual(['assign', 'close', 'optOut', 'delete']);
    expect(contextActions({ read: true, reply: false, manage: true }, conv(1))).toEqual(['delete']);
  });
});

describe('the list: filters, order, search', () => {
  it('every filter but «المغلقة» shows open conversations only (the API\'s rules)', () => {
    const me = 5;
    const rows = [
      conv(1), conv(2, { unread: 3 }), conv(3, { assignedTo: { id: me, name: 'أنا', avatar: null } }), conv(4, { assignedTo: { id: 9, name: 'هالة', avatar: null } }),
      conv(5, { status: 'closed', unread: 2, assignedTo: { id: me, name: 'أنا', avatar: null } }),
    ];
    const shown = (f: (typeof CHAT_FILTERS)[number]) => rows.filter((c) => matchesFilter(c, f, me)).map((c) => c.id);
    expect(shown('all')).toEqual([1, 2, 3, 4]);
    expect(shown('unread')).toEqual([2]);
    expect(shown('mine')).toEqual([3]);
    expect(shown('unassigned')).toEqual([1, 2]);
    expect(shown('closed')).toEqual([5]);
    expect(rows.filter((c) => matchesFilter(c, 'mine', null))).toEqual([]);
  });

  it('newest activity first, then the higher id; a next page never repeats a row', () => {
    const a = conv(1, { lastMessageAt: '2026-10-15T10:00:00.000Z' });
    const b = conv(2, { lastMessageAt: '2026-10-15T11:00:00.000Z' });
    const c = conv(3, { lastMessageAt: '2026-10-15T11:00:00.000Z' });
    expect([a, b, c].sort(byActivity).map((x) => x.id)).toEqual([3, 2, 1]);
    expect(appendPage([a, b], [b, c]).map((x) => x.id)).toEqual([1, 2, 3]);
    expect(removeConversation([a, b], 1).map((x) => x.id)).toEqual([2]);
  });

  it('a changed conversation moves to its place, leaves a filter it no longer belongs to (unless open), and a search only updates', () => {
    const rules = { filter: 'unread' as const, meId: 1, searching: false, keepId: null };
    const list = [conv(1, { unread: 1 }), conv(2, { unread: 1 })];
    // new activity on 2 → first
    const moved = upsertConversation(list, conv(2, { unread: 2, lastMessageAt: NOW.toISOString() }), rules);
    expect(moved.map((c) => c.id)).toEqual([2, 1]);
    // read → leaves «غير المقروءة» … unless it is the open one
    expect(upsertConversation(list, conv(1, { unread: 0 }), rules).map((c) => c.id)).toEqual([2]);
    expect(upsertConversation(list, conv(1, { unread: 0 }), { ...rules, keepId: 1 }).map((c) => c.id)).toEqual([1, 2]);
    // a new one enters the list, not a search
    expect(upsertConversation(list, conv(9, { unread: 1, lastMessageAt: NOW.toISOString() }), rules).map((c) => c.id)).toEqual([9, 1, 2]);
    expect(upsertConversation(list, conv(9, { unread: 1 }), { ...rules, searching: true }).map((c) => c.id)).toEqual([1, 2]);
    // closed → out of every open filter
    expect(upsertConversation(list, conv(2, { unread: 1, status: 'closed' }), { ...rules, filter: 'all' }).map((c) => c.id)).toEqual([1]);
  });

  it('the search starts at two characters (spaces folded), at most 80', () => {
    expect(searchParam(' ')).toBeNull();
    expect(searchParam('م')).toBeNull();
    expect(searchParam('  أحمد   محمد ')).toBe('أحمد محمد');
    expect(searchParam('010')).toBe('010');
    expect(searchParam('x'.repeat(100))).toHaveLength(80);
  });

  it('a row\'s preview: the text, or the token of a media message without a caption → its kind', () => {
    expect(previewOf('[image]')).toEqual({ kind: 'image' });
    expect(previewOf('[location]')).toEqual({ kind: 'location' });
    expect(previewOf('[unsupported]')).toEqual({ kind: 'unsupported' });
    expect(previewOf('شكرًا [image]')).toEqual({ text: 'شكرًا [image]' });
    expect(previewOf('[nothing]')).toEqual({ text: '[nothing]' });
    expect(previewOf('  ')).toBeNull();
    expect(previewOf(null)).toBeNull();
  });

  it('names and initials: the profile name, else the matched student; one Arabic letter, two Latin', () => {
    expect(contactName(conv(1, { profileName: '  ' }))).toBeNull();
    expect(contactName(conv(1, { profileName: 'Mona Adel' }))).toBe('Mona Adel');
    expect(initials('Mona Adel')).toBe('MA');
    expect(initials('أحمد محمد')).toBe('أ');
    expect(initials('🙂 mona')).toBe('M');
    expect(initials(null)).toBeNull();
    const m = { studentId: 4, name: 'مريم خالد', code: 'S-4', via: 'guardian' as const, archived: false };
    expect(avatarName(conv(1, { matches: [m] }))).toBe('مريم خالد');
    expect(avatarName(conv(1, { profileName: 'Mona', matches: [m] }))).toBe('Mona');
  });

  it('times: today the time, yesterday «أمس», this week the weekday, older the date (Cairo days)', () => {
    expect(listTimeKind('2026-10-15T06:00:00Z', NOW)).toBe('time');
    expect(listTimeKind('2026-10-14T21:30:00Z', NOW)).toBe('time'); // 00:30 Cairo (UTC+3): already today
    expect(listTimeKind('2026-10-14T20:30:00Z', NOW)).toBe('yesterday'); // 23:30 Cairo
    expect(listTimeKind('2026-10-14T10:00:00Z', NOW)).toBe('yesterday');
    expect(listTimeKind('2026-10-11T10:00:00Z', NOW)).toBe('weekday');
    expect(listTimeKind('2026-10-01T10:00:00Z', NOW)).toBe('date');
    expect(dayKind('2026-10-15', NOW)).toBe('today');
    expect(dayKind('2026-10-14', NOW)).toBe('yesterday');
    expect(dayKind('2026-10-10', NOW)).toBe('date');
  });
});

describe('the reply window', () => {
  it('open until last inbound + 24 h; the clock closes it while shown', () => {
    const c = conv(1, { windowOpenUntil: '2026-10-15T15:40:00Z' });
    expect(replyWindow(c, NOW.getTime())).toEqual({ open: true, until: new Date('2026-10-15T15:40:00Z') });
    expect(replyWindow(c, Date.parse('2026-10-15T15:40:00Z'))).toEqual({ open: false, until: null });
    expect(replyWindow(conv(1), NOW.getTime()).open).toBe(false);
    expect(replyWindow(null, NOW.getTime()).open).toBe(false);
  });

  it('closed → the template picker (none for an opted-out number, none while paused); open → the field; paused sends nothing', () => {
    const desk = { read: true, reply: true, manage: false };
    expect(composerMode(desk, false, false, false)).toEqual({ mode: 'closed', templates: true, send: false, paused: false });
    expect(composerMode(desk, false, true, false).templates).toBe(false);
    expect(composerMode(desk, false, false, true).templates).toBe(false);
    expect(composerMode(desk, true, false, false)).toEqual({ mode: 'open', templates: false, send: true, paused: false });
    expect(composerMode(desk, true, true, false).send).toBe(true); // free text still answers an opted-out number
    expect(composerMode(desk, true, false, true)).toEqual({ mode: 'open', templates: false, send: false, paused: true });
  });
});

describe('the thread: merge, statuses, view items', () => {
  it('pages merge by id, oldest first; a late page never moves a status down', () => {
    const shown = [msg(1), msg(2, { direction: 'out', status: 'read', source: 'chat' })];
    const page = [msg(2, { direction: 'out', status: 'sent', source: 'chat' }), msg(3)];
    const out = mergeMessages(shown, page);
    expect(out.map((m) => [m.id, m.status])).toEqual([[1, 'received'], [2, 'read'], [3, 'received']]);
    expect(mergeMessages([], [msg(5), msg(4)]).map((m) => m.id)).toEqual([4, 5]);
    const failed = mergeMessages([msg(2, { direction: 'out', status: 'sent' })], [msg(2, { direction: 'out', status: 'failed', error: { code: 131047, title: 'Re-engagement message' } })]);
    expect(failed[0]).toMatchObject({ status: 'failed', error: { code: 131047 } });
  });

  it('wa_status moves one tick up, never down; an unknown message changes nothing', () => {
    const list = [msg(7, { direction: 'out', status: 'sent' })];
    expect(applyStatus(list, 7, 'delivered')![0]!.status).toBe('delivered');
    expect(applyStatus(list, 7, 'accepted')).toBeNull();
    expect(applyStatus(list, 8, 'read')).toBeNull();
  });

  it('ticks: ✓ sent, ✓✓ delivered, blue ✓✓ read, the clock before Meta answers, failed, and a cancelled automatic send', () => {
    const out = (status: ChatMessageDto['status'], error: ChatMessageDto['error'] = null) => tickOf(msg(1, { direction: 'out', status, error }));
    expect(out('pending')).toBe('clock');
    expect(out('accepted')).toBe('clock');
    expect(out('sent')).toBe('sent');
    expect(out('delivered')).toBe('delivered');
    expect(out('read')).toBe('read');
    expect(out('failed', { code: 131026, title: 'Message undeliverable' })).toBe('failed');
    expect(out('failed', { code: 0, title: 'skipped:not_absent' })).toBe('skipped');
    expect(isSkipped(msg(1, { status: 'failed', error: { code: 0, title: 'skipped:cancelled' } }))).toBe(true);
    expect(tickOf(msg(1))).toBeNull();
  });

  it('«إعادة الإرسال»: the inbox\'s own text (window open) or `contact` template; never a reminder, an automatic or a skipped send', () => {
    const failedText = msg(1, { direction: 'out', status: 'failed', source: 'chat', error: { code: 1, title: 'x' } });
    expect(canResend(failedText, true)).toBe(true);
    expect(canResend(failedText, false)).toBe(false);
    const contact = msg(2, { direction: 'out', kind: 'template', status: 'failed', source: 'chat', template: { kind: 'contact', name: 'ecms_contact_v1' }, studentId: 4 });
    expect(canResend(contact, false)).toBe(true);
    expect(canResend({ ...failedText, source: 'reminder' }, true)).toBe(false);
    expect(canResend({ ...failedText, source: 'auto', error: { code: 0, title: 'skipped:x' } }, true)).toBe(false);
    expect(canResend({ ...failedText, kind: 'image' }, true)).toBe(false);
    expect(canResend({ ...failedText, status: 'sent' }, true)).toBe(false);
  });

  it('day separators per Cairo day, runs of one side within 5 minutes', () => {
    const items = threadItems([
      msg(1, { at: '2026-10-14T09:00:00Z' }),
      msg(2, { at: '2026-10-14T09:02:00Z' }),
      msg(3, { at: '2026-10-14T09:03:00Z', direction: 'out' }),
      msg(4, { at: '2026-10-14T09:30:00Z', direction: 'out' }),
      msg(5, { at: '2026-10-15T08:00:00Z' }),
    ]);
    expect(items.map((i) => (i.type === 'day' ? `day:${i.day}` : i.type === 'msg' ? `${i.m.id}${i.first ? '*' : ''}` : 'r'))).toEqual([
      'day:2026-10-14', '1*', '2', '3*', '4*', 'day:2026-10-15', '5*',
    ]);
  });

  it('reactions: each side\'s latest on its message, a removed one gone, an unknown target a line, an older page\'s target waits', () => {
    const r = (id: number, target: number | null, emoji: string, direction: 'in' | 'out' = 'in') =>
      msg(id, { kind: 'reaction', body: null, direction, reaction: { emoji, messageId: target } });
    const items = threadItems([msg(1), msg(2), r(3, 1, '👍'), r(4, 1, '❤️'), r(5, 1, '🙏', 'out'), r(6, 2, '😂'), r(7, 2, ''), r(8, null, '👏'), r(9, 99, '😮')]);
    const bubble = (id: number) => items.find((i) => i.type === 'msg' && i.m.id === id) as Extract<(typeof items)[number], { type: 'msg' }>;
    expect(bubble(1).reactions).toEqual([{ emoji: '❤️', direction: 'in' }, { emoji: '🙏', direction: 'out' }]);
    expect(bubble(2).reactions).toEqual([]);
    expect(items.filter((i) => i.type === 'reaction').map((i) => i.m.id)).toEqual([8]);
    expect(items.some((i) => i.type === 'msg' && i.m.kind === 'reaction')).toBe(false);
  });

  it('every kind\'s parts: text, photo, sticker, voice, video, document, location, template, unsupported; the source of a send no one made', () => {
    const media = { id: 3, mime: 'image/jpeg', bytes: 2048, filename: null, status: 'stored' as const };
    expect(bubbleParts(msg(1))).toMatchObject({ media: null, text: 'm1', location: false, unsupported: false, tick: null });
    expect(bubbleParts(msg(1, { kind: 'image', body: 'صورة الواجب', media }))).toMatchObject({ media: 'image', mediaMissing: false, text: 'صورة الواجب' });
    expect(bubbleParts(msg(1, { kind: 'image', body: null, media: null }))).toMatchObject({ media: 'image', mediaMissing: true, text: null });
    expect(bubbleParts(msg(1, { kind: 'sticker', body: null, media: { ...media, mime: 'image/webp' } })).media).toBe('sticker');
    expect(bubbleParts(msg(1, { kind: 'audio', body: null, media: { ...media, mime: 'audio/ogg' } })).media).toBe('audio');
    expect(bubbleParts(msg(1, { kind: 'video', body: null, media: { ...media, mime: 'video/mp4' } })).media).toBe('video');
    expect(bubbleParts(msg(1, { kind: 'document', body: null, media: { ...media, mime: 'application/pdf', filename: 'جدول.pdf' } })).media).toBe('document');
    expect(bubbleParts(msg(1, { kind: 'location', body: null, location: { lat: 30.04, lng: 31.23, name: 'المركز', address: null } })).location).toBe(true);
    expect(bubbleParts(msg(1, { kind: 'unsupported', body: 'raw' }))).toMatchObject({ unsupported: true, text: null });
    const tpl = msg(1, { direction: 'out', kind: 'template', status: 'delivered', source: 'reminder', template: { kind: 'absence', name: 'ecms_absence_v1' }, body: 'نحيطكم علمًا…' });
    expect(bubbleParts(tpl)).toMatchObject({ templateTag: 'absence', text: 'نحيطكم علمًا…', source: 'reminder', tick: 'delivered' });
    expect(bubbleParts({ ...tpl, source: 'chat', sentBy: { id: 2, name: 'هالة' } }).source).toBeNull();
    expect(bubbleParts({ ...tpl, source: 'auto' }).source).toBe('auto');
    expect(mapLink({ lat: 30.0444196, lng: 31.2357116 })).toBe('https://www.google.com/maps?q=30.044420,31.235712');
  });

  it('a snippet for a quote: the text (cut at 90), the file name, the place — else the kind label', () => {
    expect(snippet(msg(1, { body: '  مرحبًا\n بكم ' }))).toBe('مرحبًا بكم');
    expect(snippet(msg(1, { body: 'x'.repeat(120) }))).toHaveLength(90);
    expect(snippet(msg(1, { body: null, media: { id: 1, mime: 'application/pdf', bytes: 1, filename: 'a.pdf', status: 'stored' } }))).toBe('a.pdf');
    expect(snippet(msg(1, { body: null }))).toBeNull();
  });
});

describe('the composer', () => {
  it('≤ 4096 characters of text, ≤ 1024 for a caption; empty sends nothing unless a file goes', () => {
    expect(composeLimit(false)).toBe(WA_LIMITS.textMax);
    expect(composeLimit(true)).toBe(WA_LIMITS.captionMax);
    expect(composeProblem('   ', false)).toBe('empty');
    expect(composeProblem('', true)).toBeNull();
    expect(composeProblem('a'.repeat(4096), false)).toBeNull();
    expect(composeProblem('a'.repeat(4097), false)).toBe('too_long');
    expect(composeProblem('a'.repeat(1025), true)).toBe('too_long');
  });

  it('Enter sends, Shift+Enter and an IME composition make a new line', () => {
    const k = (p: Partial<KeyboardEvent>) => sendsOnEnter({ key: 'Enter', shiftKey: false, isComposing: false, ctrlKey: false, altKey: false, metaKey: false, ...p });
    expect(k({})).toBe(true);
    expect(k({ shiftKey: true })).toBe(false);
    expect(k({ isComposing: true })).toBe(false);
    expect(k({ key: 'a' })).toBe(false);
  });

  it('a client key per send that the API takes (16–64 of [A-Za-z0-9_-]), different each time', () => {
    const a = newClientKey();
    expect(clientKeySchema.safeParse(a).success).toBe(true);
    expect(newClientKey()).not.toBe(a);
    expect(newClientKey(() => new Uint8Array(24).fill(255))).toBe(`w2${'-'.repeat(24)}`);
  });

  it('attachments: the API\'s types, ≤ 10 MB (a photo is compressed first, up to 30 MB in), no caption on a voice note', () => {
    const mb = 1024 * 1024;
    expect(attachKind({ name: 'IMG_1.JPG', type: 'image/jpeg' })).toBe('image');
    expect(attachKind({ name: 'photo', type: 'image/webp' })).toBe('image');
    expect(attachKind({ name: 'note.ogg', type: 'audio/ogg' })).toBe('audio');
    expect(attachKind({ name: 'clip.mp4', type: 'video/mp4' })).toBe('video');
    expect(attachKind({ name: 'جدول.pdf', type: '' })).toBe('document');
    expect(attachKind({ name: 'a.gif', type: 'image/gif' })).toBeNull();
    expect(attachKind({ name: 'a.exe', type: 'application/x-msdownload' })).toBeNull();
    expect(attachProblem({ name: 'a.exe', type: '', size: 10 })).toBe('type');
    expect(attachProblem({ name: 'a.pdf', type: 'application/pdf', size: 10 * mb })).toBeNull();
    expect(attachProblem({ name: 'a.pdf', type: 'application/pdf', size: 10 * mb + 1 })).toBe('too_large');
    expect(attachProblem({ name: 'big.jpg', type: 'image/jpeg', size: 15 * mb })).toBeNull();
    expect(attachProblem({ name: 'huge.jpg', type: 'image/jpeg', size: 31 * mb })).toBe('too_large');
    expect(takesCaption('audio')).toBe(false);
    expect(takesCaption('image')).toBe(true);
    expect(ATTACH_ACCEPT).toContain('.pdf');
    expect(ATTACH_ACCEPT).not.toContain('.gif');
  });

  it('a photo: the longer side ≤ 1600 px, a small JPEG / PNG kept as it is, re-encoded as .jpg', () => {
    expect(fitEdge(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitEdge(800, 600)).toEqual({ width: 800, height: 600 });
    expect(keepAsIs('image/jpeg', 300_000, 1200, 900)).toBe(true);
    expect(keepAsIs('image/jpeg', 3_000_000, 1200, 900)).toBe(false);
    expect(keepAsIs('image/png', 300_000, 2400, 900)).toBe(false);
    expect(keepAsIs('image/webp', 100_000, 400, 300)).toBe(false);
    expect(jpegName('IMG_2001.webp')).toBe('IMG_2001.jpg');
    expect(jpegName('.png')).toBe('photo.jpg');
  });

  it('sizes: «350 كيلوبايت» / «1.2 ميجابايت»', () => {
    expect(fileSize(350 * 1024)).toEqual({ n: 350, unit: 'kb' });
    expect(fileSize(100)).toEqual({ n: 1, unit: 'kb' });
    expect(fileSize(1.25 * 1024 * 1024)).toEqual({ n: 1.3, unit: 'mb' });
    expect(fileSize(null)).toBeNull();
  });
});

describe('templates and «محادثة جديدة»', () => {
  it('the preview fills {{center}} / {{student}}; a missing value shows «…»; `otp` is never offered', () => {
    const body = 'نود التواصل معكم بخصوص الطالب {{student}}.\nمع تحيات إدارة {{center}}، وتمنياتنا لكم بالتوفيق.';
    expect(fillTemplate(body, { center: 'مركز النور', student: 'مريم خالد' })).toBe('نود التواصل معكم بخصوص الطالب مريم خالد.\nمع تحيات إدارة مركز النور، وتمنياتنا لكم بالتوفيق.');
    expect(fillTemplate(body, { center: 'مركز النور' })).toContain('الطالب ….');
    expect(pickable([{ kind: 'contact', name: 'ecms_contact_v1', body }, { kind: 'otp', name: 'ecms_otp_v1', body: '' }]).map((t) => t.kind)).toEqual(['contact']);
    expect(pickable(null)).toEqual([]);
  });

  it('the template\'s student: the matches, active first', () => {
    const m = (studentId: number, archived: boolean) => ({ studentId, name: `s${studentId}`, code: '', via: 'guardian' as const, archived });
    expect(templateStudents([m(1, true), m(2, false)]).map((s) => s.studentId)).toEqual([2, 1]);
  });

  it('a student\'s numbers: mobiles only, each once, the guardian\'s first (the number reminders use)', () => {
    expect(studentNumbers({ guardianPhone: '01012345678', phone: '+201112345678', whatsapp: '01012345678' })).toEqual([
      { phone: '+201012345678', via: 'guardian' }, { phone: '+201112345678', via: 'student' },
    ]);
    expect(studentNumbers({ guardianPhone: '0223456789', phone: null, whatsapp: '٠١٥١٢٣٤٥٦٧٨' })).toEqual([{ phone: '+201512345678', via: 'whatsapp' }]);
    expect(studentNumbers({})).toEqual([]);
  });
});

describe('media: may blob: audio / video play under the page\'s CSP?', () => {
  it('production\'s SPA policy (blob: for images only): no — the inbox offers «تنزيل» instead (never a blocked load)', () => {
    expect(cspAllowsBlobMedia("default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'")).toBe(false);
  });
  it('media-src with blob: (or a default-src that allows it), or no policy at all (the dev server): yes', () => {
    expect(cspAllowsBlobMedia("default-src 'self'; media-src 'self' blob:")).toBe(true);
    expect(cspAllowsBlobMedia("default-src 'self' blob:")).toBe(true);
    expect(cspAllowsBlobMedia('')).toBe(true);
    expect(cspAllowsBlobMedia(null)).toBe(true);
    expect(cspAllowsBlobMedia("img-src 'self'")).toBe(true);
    expect(cspAllowsBlobMedia("media-src 'self' blob:, default-src 'self'")).toBe(false);
  });
});
