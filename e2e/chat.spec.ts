/**
 * «محادثات واتساب» — the center's WhatsApp inbox (Phase 5, W2; docs/PHASE5-PLAN.md §B, docs/CONTRACTS.md «Phase 5 —
 * step 0 wa-0»), end to end. Two parts:
 *
 *  A. the screens against a stand-in of C1's API (CHAT_PATHS, through Playwright's routing; the boot's `whatsapp` flags,
 *     the menu badge and the notifications stream follow the stand-in), on any server — the student search of
 *     «محادثة جديدة» and everything else is the REAL API:
 *     1. the owner at 1440: the list (filters, search), a conversation with every message kind (text, template, reply
 *        quote, reactions, photo, voice note, document, video still downloading, sticker, location, unsupported, a
 *        failed send with «إعادة الإرسال», an automatic send cancelled on purpose), read on open, a reply (Enter), the
 *        attachment rules (> 10 MB refused; a PDF sent as multipart), the stream's delta (a new message, a tick);
 *     2. the window closed: the banner, «اختيار قالب» → the student → `contact` sent;
 *     3. the details: «إسناد إلى», close / reopen, «إيقاف الرسائل لهذا الرقم» (asked), «رقم غير مسجّل لدى المركز»,
 *        «حذف المحادثة» (asked: «هل تريد حذف هذه المحادثة نهائيًا؟»);
 *     4. who: the front desk (no «حذف المحادثة»), a reader without chat:reply (no composer, nothing marked read), a
 *        teacher (no menu item, /chat → home);
 *     5. a phone (390): the list → /chat/:id with «رجوع» → the details as a sheet;
 *     6. the empty inbox «لا توجد محادثات», and «محادثة جديدة» from a real student;
 *     7. the invariant: a center the platform has not listed (the REAL boot) has no inbox.
 *  B. against C1 / M1's real API and the fake Meta Graph (E2E_CHAT_API=1, the API on WA_GRAPH_URL = the fake, its
 *     control URL in E2E_META_URL; FOR THE INTEGRATOR): connect, an inbound message appears live, the reply reaches
 *     «تم التسليم».
 *
 * Runs on the dev servers or the door (`target(info)`; the door's production CSP has `media-src 'self' blob:`, so a
 * voice note / video plays from its blob there too — media-csp.ts); every test checks 0 console errors. Screenshots at 390 / 1440 go to E2E_SHOTS when set.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page, type Request, type Route } from '@playwright/test';
import {
  API, CHAT_PATHS, CHAT_TID, TID, WA_PATHS, WA_TEMPLATE_SET, WHATSAPP_PROCESSOR_NOTICE,
  type ChatConversationDto, type ChatMessageDto, type ChatTemplateOption, type WaBootFlags, type WhatsappPlatformSetting,
} from '@ecms/shared';
import { Api, ownerApi, provisionCenter, freshPage, runStamp, setPlatformSetting, signIn, target, uniqueMobile, type DoorCenter, type Target } from './helpers/door.js';
import { switchLanguage } from './helpers/auth.js';
import { png } from './helpers/png.js';
import { expectTextContains } from './helpers/ui.js';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env['E2E_SHOTS']?.trim() || null;
const REAL = process.env['E2E_CHAT_API'] === '1';
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1440, height: 900 };

/** The W2 test ids the shared CHAT_TID does not name (features/chat/chat.scope.ts CHAT_TID_W2). */
const W2 = {
  info: 'chat-info', context: 'chat-context', ctxClose: 'chat-context-close', text: 'chat-text', file: 'chat-file', fileChip: 'chat-file-chip',
  composeError: 'chat-compose-error', readOnly: 'chat-read-only', resend: (k: string | number) => `chat-resend-${k}`, tick: (id: number) => `chat-tick-${id}`,
  templateSend: 'chat-template-send', templateStudent: (id: number) => `chat-template-student-${id}`, startSearch: 'chat-start-search',
  startStudent: (id: number) => `chat-start-student-${id}`, startSend: 'chat-start-send', assignee: (id: number | 'none') => `chat-assignee-${id}`,
  empty: 'chat-empty', pick: 'chat-pick', image: (id: number) => `chat-image-${id}`, download: (id: number) => `chat-download-${id}`,
};

let t: Target;
let center: DoorCenter;
let centerApi: Api;
let studentId = 0;
const guardian = uniqueMobile();
const users: Record<'secretary' | 'reader' | 'teacher', { phone: string; password: string; id: number }> = {
  secretary: { phone: '', password: 'Staff-pw-2026', id: 0 }, reader: { phone: '', password: 'Staff-pw-2026', id: 0 }, teacher: { phone: '', password: 'Staff-pw-2026', id: 0 },
};
let ownerId = 0;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(500); // the last fade-in, blob images
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function done(ctx: BrowserContext): Promise<void> {
  await ctx.unrouteAll({ behavior: 'ignoreErrors' });
  await ctx.close();
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.beforeAll(async ({}, info) => {
  t = target(info);
  center = await provisionCenter(await ownerApi(t), { nameAr: `مركز النور ${runStamp().slice(-4)}`, platform: t.platformUrl });
  centerApi = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  ownerId = centerApi.auth.user.id;
  const roles = await centerApi.search<{ key: string }>('role', { fields: ['key'], limit: 50 });
  const roleId = (key: string) => roles.records.find((r) => r.key === key)!.id;
  const reader = await centerApi.post<{ id: number }>(API.m('role'), { key: `chat_reader_${runStamp()}`, nameAr: 'قارئ المحادثات', permissions: ['chat:read', 'student:read'] });
  for (const [who, role] of [['secretary', roleId('secretary')], ['reader', reader.id], ['teacher', roleId('teacher')]] as const) {
    users[who].phone = uniqueMobile().local;
    users[who].id = (await centerApi.post<{ id: number }>('/api/users', { name: `مستخدم ${who}`, phone: users[who].phone, roleIds: [role], password: users[who].password })).id;
  }
  const grade = (await centerApi.search('grade', { fields: ['nameAr'], limit: 1 })).records[0]!;
  studentId = (await centerApi.post<{ id: number }>(API.m('student'), { nameAr: 'مريم خالد عبد الله', gradeId: grade.id, guardianPhone: guardian.local })).id;
});

/* ================================================================ the stand-in of C1 (CHAT_PATHS) */

const iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const MEDIA = {
  photo: 101, voice: 102, doc: 103, video: 104, sticker: 105, later: 106,
} as const;

interface ChatWorld {
  /** the platform listed the center and the inbox is on (the boot carries `whatsapp.chat`) */
  on: boolean;
  convs: ChatConversationDto[];
  threads: Map<number, ChatMessageDto[]>;
  templates: ChatTemplateOption[];
  calls: { method: string; path: string; query: string; body: unknown; raw: string | null }[];
  /** `chat` / `wa_status` frames the next stream connection carries */
  stream: string[];
  seq: number;
  meId: number;
}

const contactBody = (WA_TEMPLATE_SET.contact as unknown as { body: string }).body;

function seed(meId: number): ChatWorld {
  const me = { id: meId, name: 'أ. هالة سمير' };
  const maryam = { studentId, name: 'مريم خالد عبد الله', code: 'S-0012', via: 'guardian' as const, archived: false };
  const convs: ChatConversationDto[] = [
    {
      id: 1, phone: guardian.e164, profileName: 'أم مريم', status: 'open', assignedTo: me, unread: 2, lastMessageAt: iso(8), lastInboundAt: iso(20),
      windowOpenUntil: new Date(Date.now() + 5 * 3600_000).toISOString(), lastPreview: 'تم استلام الصور، شكرًا.', optedOut: false, optOutSource: null, matches: [maryam],
    },
    {
      id: 2, phone: '+201112223344', profileName: 'Ahmed Samir', status: 'open', assignedTo: null, unread: 0, lastMessageAt: iso(60 * 26), lastInboundAt: iso(60 * 50),
      windowOpenUntil: null, lastPreview: '[document]', optedOut: false, optOutSource: null,
      matches: [{ studentId: 9101, name: 'أحمد سمير', code: 'S-0101', via: 'student', archived: false }, { studentId: 9102, name: 'عمر سمير', code: 'S-0102', via: 'guardian', archived: true }],
    },
    {
      id: 3, phone: '+201223334455', profileName: null, status: 'open', assignedTo: null, unread: 1, lastMessageAt: iso(40), lastInboundAt: iso(40),
      windowOpenUntil: new Date(Date.now() + 23 * 3600_000).toISOString(), lastPreview: 'مساء الخير، ما مواعيد مجموعة الثالث الثانوي؟', optedOut: false, optOutSource: null, matches: [],
    },
    {
      id: 4, phone: '+201554445566', profileName: 'Karim', status: 'open', assignedTo: { id: 77, name: 'أ. كريم فؤاد' }, unread: 0, lastMessageAt: iso(60 * 30),
      lastInboundAt: iso(60 * 30), windowOpenUntil: null, lastPreview: 'إيقاف', optedOut: true, optOutSource: 'keyword',
      matches: [{ studentId: 9103, name: 'يوسف كريم', code: 'S-0103', via: 'guardian', archived: false }],
    },
    {
      id: 5, phone: '+201009998877', profileName: 'نادية', status: 'closed', assignedTo: null, unread: 0, lastMessageAt: iso(60 * 24 * 9), lastInboundAt: iso(60 * 24 * 9),
      windowOpenUntil: null, lastPreview: 'شكرًا لكم', optedOut: false, optOutSource: null, matches: [],
    },
  ];
  const m = (id: number, p: Partial<ChatMessageDto>): ChatMessageDto => ({
    id, direction: 'in', kind: 'text', body: null, template: null, media: null, location: null, reaction: null, replyTo: null, status: 'received', error: null,
    source: 'inbound', studentId: null, sentBy: null, at: iso(60), ...p,
  });
  const hala = { id: meId, name: 'أ. هالة سمير' };
  const t1: ChatMessageDto[] = [
    m(1, { direction: 'out', kind: 'template', status: 'read', source: 'reminder', studentId, template: { kind: 'absence', name: 'ecms_absence_v1' }, at: iso(60 * 20),
      body: 'نحيطكم علمًا بأن الطالب مريم خالد عبد الله تغيّب عن حصة الفيزياء اليوم الساعة 4:00 م.\nمع تحيات إدارة مركز النور، وتمنياتنا لكم بالتوفيق.' }),
    m(2, { body: 'شكرًا على التنبيه، كانت مريضة اليوم.', replyTo: 1, at: iso(60 * 19.5) }),
    m(3, { kind: 'reaction', reaction: { emoji: '👍', messageId: 1 }, at: iso(60 * 19.4) }),
    m(4, { direction: 'out', status: 'delivered', source: 'chat', sentBy: hala, body: 'سلامتها، نتمنى لها الشفاء العاجل.', at: iso(60 * 19) }),
    m(5, { kind: 'image', body: 'صورة الواجب', media: { id: MEDIA.photo, mime: 'image/png', bytes: 182_000, filename: null, status: 'stored' }, at: iso(50) }),
    m(6, { kind: 'audio', media: { id: MEDIA.voice, mime: 'audio/ogg', bytes: 24_576, filename: null, status: 'stored' }, at: iso(49) }),
    m(7, { kind: 'document', media: { id: MEDIA.doc, mime: 'application/pdf', bytes: 1_310_720, filename: 'جدول المراجعة.pdf', status: 'stored' }, at: iso(48) }),
    m(8, { kind: 'video', media: { id: MEDIA.video, mime: 'video/mp4', bytes: null, filename: null, status: 'pending' }, at: iso(47) }),
    m(9, { kind: 'sticker', media: { id: MEDIA.sticker, mime: 'image/png', bytes: 9_000, filename: null, status: 'stored' }, at: iso(46) }),
    m(10, { kind: 'location', location: { lat: 30.0384, lng: 31.2113, name: 'مركز النور التعليمي', address: 'شارع التحرير، الدقي، الجيزة' }, at: iso(45) }),
    m(11, { kind: 'unsupported', at: iso(44) }),
    m(12, { direction: 'out', status: 'failed', source: 'chat', sentBy: hala, body: 'سنرسل لكم جدول المراجعة الجديد غدًا.', error: { code: 131026, title: 'Message undeliverable' }, at: iso(30) }),
    m(13, { direction: 'out', kind: 'template', status: 'failed', source: 'auto', studentId, template: { kind: 'result', name: 'ecms_result_v1' },
      error: { code: 0, title: 'skipped:not_due' }, body: 'نتيجة حصة اليوم للطالب مريم خالد عبد الله: التسميع 9 من 10، الواجب 10 من 10.\nمع تحيات إدارة مركز النور، وتمنياتنا لكم بالتوفيق.', at: iso(20) }),
    m(14, { direction: 'out', status: 'sent', source: 'chat', sentBy: hala, body: 'تم استلام الصور، شكرًا.', at: iso(8) }),
    m(15, { direction: 'out', kind: 'reaction', reaction: { emoji: '❤️', messageId: 5 }, source: 'chat', status: 'sent', at: iso(7) }),
    // a photo M1 has not downloaded from Meta yet (a `message` frame follows once it is stored)
    m(16, { kind: 'image', media: { id: MEDIA.later, mime: 'image/png', bytes: null, filename: null, status: 'pending' }, at: iso(6) }),
  ];
  const t2: ChatMessageDto[] = [
    m(1, { body: 'مساء الخير، أرسلت لكم الإيصال.', at: iso(60 * 50) }),
    m(2, { kind: 'document', media: { id: MEDIA.doc, mime: 'application/pdf', bytes: 220_000, filename: 'إيصال.pdf', status: 'stored' }, at: iso(60 * 49) }),
    m(3, { direction: 'out', status: 'read', source: 'chat', sentBy: hala, body: 'تم استلام الإيصال، شكرًا لكم.', at: iso(60 * 26) }),
  ];
  const t3: ChatMessageDto[] = [m(1, { body: 'مساء الخير، ما مواعيد مجموعة الثالث الثانوي؟', at: iso(40) })];
  return {
    on: true, convs, threads: new Map([[1, t1], [2, t2], [3, t3], [4, [m(1, { body: 'إيقاف', at: iso(60 * 30) })]], [5, [m(1, { body: 'شكرًا لكم', at: iso(60 * 24 * 9) })]]]),
    templates: [{ kind: 'contact', name: 'ecms_contact_v1', body: contactBody }], calls: [], stream: [], seq: 500, meId,
  };
}

const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const refuse = (route: Route, status: number, code: string) => json(route, status, { statusCode: status, code, message: { ar: `رفض: ${code}`, en: code } });

function bodyOf(req: Request): unknown {
  try {
    return req.postDataJSON();
  } catch {
    return null;
  }
}

const FLAGS = (on: boolean): WaBootFlags => ({
  available: true, active: true, paused: false, chat: on,
  kinds: { absence: 'api', due: 'api', result: 'api', result_student: 'api', exam: 'api', exam_student: 'api', portal_link: 'api' },
});

function matches(c: ChatConversationDto, filter: string, me: number): boolean {
  if (filter === 'closed') return c.status === 'closed';
  if (c.status !== 'open') return false;
  if (filter === 'unread') return c.unread > 0;
  if (filter === 'mine') return c.assignedTo?.id === me;
  if (filter === 'unassigned') return !c.assignedTo;
  return true;
}

async function handleChat(route: Route, w: ChatWorld): Promise<void> {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname;
  const method = req.method();
  w.calls.push({ method, path, query: url.search, body: bodyOf(req), raw: req.postData() });
  const byId = (id: number) => w.convs.find((c) => c.id === id);
  if (method === 'GET' && path === CHAT_PATHS.conversations) {
    const filter = url.searchParams.get('filter') ?? 'all';
    const q = url.searchParams.get('q');
    let items = w.convs.filter((c) => matches(c, filter, w.meId));
    if (q) items = items.filter((c) => [c.profileName ?? '', c.phone, ...c.matches.map((m) => m.name)].some((s) => s.includes(q)));
    items.sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
    return json(route, 200, { items, next: null });
  }
  if (method === 'GET' && path === CHAT_PATHS.templates) return json(route, 200, w.templates);
  // «إسناد إلى» (C1's GET assignees, the integration): the user and the colleague the seeded list names, by name
  if (method === 'GET' && path === CHAT_PATHS.assignees) return json(route, 200, [{ id: w.meId, name: 'أ. هالة سمير' }, { id: 77, name: 'أ. كريم فؤاد' }]);
  if (method === 'POST' && path === CHAT_PATHS.start) {
    const b = bodyOf(req) as { studentId: number; phone?: string };
    const id = 7;
    const c: ChatConversationDto = {
      id, phone: b.phone ?? guardian.e164, profileName: null, status: 'open', assignedTo: null, unread: 0, lastMessageAt: new Date().toISOString(), lastInboundAt: null,
      windowOpenUntil: null, lastPreview: 'نود التواصل معكم', optedOut: false, optOutSource: null, matches: [{ studentId: b.studentId, name: 'مريم خالد عبد الله', code: 'S-0012', via: 'guardian', archived: false }],
    };
    w.convs = [c, ...w.convs.filter((x) => x.id !== id)];
    w.threads.set(id, [{
      id: 1, direction: 'out', kind: 'template', body: contactBody.replace('{{center}}', center.nameAr).replace('{{student}}', 'مريم خالد عبد الله'), template: { kind: 'contact', name: 'ecms_contact_v1' },
      media: null, location: null, reaction: null, replyTo: null, status: 'pending', error: null, source: 'chat', studentId: b.studentId, sentBy: { id: w.meId, name: 'أ. هالة سمير' }, at: new Date().toISOString(),
    }]);
    return json(route, 200, c);
  }
  const media = /^\/api\/chat\/media\/(\d+)$/.exec(path);
  if (method === 'GET' && media) {
    const id = Number(media[1]);
    if (id === MEDIA.photo || id === MEDIA.sticker || id === MEDIA.later) {
      const img = id !== MEDIA.sticker
        ? png(480, 360, (x, y) => [40 + Math.round((x / 480) * 120), 90 + Math.round((y / 360) * 90), 150, 255])
        : png(128, 128, (x, y) => ((x - 64) ** 2 + (y - 64) ** 2 < 3600 ? [255, 196, 0, 255] : [0, 0, 0, 0]));
      return route.fulfill({ status: 200, contentType: 'image/png', body: img, headers: { 'X-Content-Type-Options': 'nosniff' } });
    }
    if (id === MEDIA.voice) return route.fulfill({ status: 200, contentType: 'audio/ogg', body: Buffer.from('OggS\0fake-voice-note') });
    if (id === MEDIA.doc) return route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4\n%fake\n'), headers: { 'Content-Disposition': 'attachment' } });
    return refuse(route, 404, 'chat_media_not_found');
  }
  const m = /^\/api\/chat\/conversations\/(\d+)(\/messages|\/media|\/read)?$/.exec(path);
  const c = m ? byId(Number(m[1])) : undefined;
  if (!m || !c) return refuse(route, 404, 'chat_not_found');
  const thread = w.threads.get(c.id) ?? [];
  const sub = m[2];
  if (!sub && method === 'GET') return json(route, 200, c);
  if (sub === '/messages' && method === 'GET') {
    const before = Number(url.searchParams.get('before') ?? 0);
    const older = before ? thread.filter((x) => x.id < before) : thread;
    const items = older.slice(-50);
    return json(route, 200, { conversation: c, items, before: older.length > 50 ? items[0]!.id : null });
  }
  if (sub === '/read' && method === 'POST') {
    c.unread = 0;
    return json(route, 200, c);
  }
  if (sub === '/messages' && method === 'POST') {
    const b = bodyOf(req) as { text?: string; template?: string; studentId?: number; clientKey: string };
    if (b.text && !c.windowOpenUntil) return refuse(route, 409, 'wa_window_closed');
    const id = ++w.seq;
    const msg: ChatMessageDto = {
      id, direction: 'out', kind: b.template ? 'template' : 'text', body: b.text ?? contactBody.replace('{{center}}', center.nameAr).replace('{{student}}', 'أحمد سمير'),
      template: b.template ? { kind: 'contact', name: 'ecms_contact_v1' } : null, media: null, location: null, reaction: null, replyTo: null, status: 'pending', error: null,
      source: 'chat', studentId: b.studentId ?? null, sentBy: { id: w.meId, name: 'أ. هالة سمير' }, at: new Date().toISOString(),
    };
    thread.push(msg);
    w.threads.set(c.id, thread);
    c.lastMessageAt = msg.at;
    c.lastPreview = msg.body;
    return json(route, 200, msg);
  }
  if (sub === '/media' && method === 'POST') {
    const id = ++w.seq;
    const msg: ChatMessageDto = {
      id, direction: 'out', kind: 'document', body: null, template: null, media: { id: MEDIA.doc, mime: 'application/pdf', bytes: 1200, filename: 'خطة المذاكرة.pdf', status: 'stored' },
      location: null, reaction: null, replyTo: null, status: 'pending', error: null, source: 'chat', studentId: null, sentBy: { id: w.meId, name: 'أ. هالة سمير' }, at: new Date().toISOString(),
    };
    thread.push(msg);
    return json(route, 200, msg);
  }
  if (!sub && method === 'PATCH') {
    const b = bodyOf(req) as { assignTo?: number | null; status?: 'open' | 'closed'; optedOut?: boolean };
    if (b.assignTo !== undefined) c.assignedTo = b.assignTo === null ? null : { id: b.assignTo, name: b.assignTo === w.meId ? 'أ. هالة سمير' : 'مستخدم' };
    if (b.status) c.status = b.status;
    if (b.optedOut !== undefined) {
      c.optedOut = b.optedOut;
      c.optOutSource = b.optedOut ? (c.optOutSource ?? 'staff') : null;
    }
    return json(route, 200, c);
  }
  if (!sub && method === 'DELETE') {
    w.convs = w.convs.filter((x) => x.id !== c.id);
    return route.fulfill({ status: 204, body: '' });
  }
  return refuse(route, 405, 'method');
}

async function install(ctx: BrowserContext, w: ChatWorld): Promise<void> {
  // the boot: the real one with the stand-in's `whatsapp` flags
  await ctx.route((url) => url.pathname === API.boot, async (route) => {
    try {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      if (body['kind'] === 'tenant') {
        if (w.on) body['whatsapp'] = FLAGS(true);
        else delete body['whatsapp'];
      }
      await route.fulfill({ response: res, json: body });
    } catch {
      await route.continue().catch(() => undefined);
    }
  });
  // the menu counts: the real ones + the inbox's (C1 registers chatUnread)
  await ctx.route((url) => url.pathname === API.notifications.badges, async (route) => {
    try {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      if (w.on) body['chatUnread'] = w.convs.filter((c) => c.status === 'open' && c.unread > 0).length;
      await route.fulfill({ response: res, json: body });
    } catch {
      await route.continue().catch(() => undefined);
    }
  });
  // the stream: `hello`, the queued frames, then closed (the app reconnects in ~2 s)
  await ctx.route((url) => url.pathname === API.notifications.stream, (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: `event: hello\ndata: {"unread":0,"lastId":0}\n\n${w.stream.splice(0).join('')}` }));
  await ctx.route((url) => url.pathname.startsWith('/api/chat/'), (route) => handleChat(route, w));
}

const chatFrame = (c: number, k: string) => `event: chat\ndata: ${JSON.stringify({ c, k })}\n\n`;
const statusFrame = (messageId: number, status: string) => `event: wa_status\ndata: ${JSON.stringify({ messageId, logId: null, status })}\n\n`;

async function signInUi(page: Page, url: string, login: string, password: string): Promise<void> {
  await signIn(page, url, login, password).catch((e: unknown) => {
    if (!/getResponseBody|Response body is not available/.test(String(e))) throw e;
  });
}

type Who = 'owner' | 'secretary' | 'reader' | 'teacher';

async function staffPage(browser: Browser, who: Who, w: ChatWorld | null, viewport = WIDE) {
  // the sign-in waits for the side menu, which a phone keeps in its drawer: sign in wide, then take the size
  const { page, ctx, w: watch } = await freshPage(browser, { platform: t.platformUrl, viewport: WIDE });
  if (w) await install(ctx, w);
  const [login, password] = who === 'owner' ? [center.ownerPhone, center.ownerPassword] : [users[who].phone, users[who].password];
  await signInUi(page, center.url, login, password);
  await page.setViewportSize(viewport);
  return { page, ctx, watch };
}

const calls = (w: ChatWorld, method: string, path: string) => w.calls.filter((c) => c.method === method && c.path === path);

/* ================================================================ A. the screens */

test.describe('A. the inbox (the stand-in API)', () => {
  test('1. the owner at 1440: the list, every message kind, read on open, a reply, attachments, the stream', async ({ browser }) => {
    const w = seed(ownerId);
    const { page, ctx, watch } = await staffPage(browser, 'owner', w);
    await page.goto(`${center.url}/chat`);
    const list = page.getByTestId(CHAT_TID.list);
    await expect(list).toBeVisible();
    // «الكل» = the open conversations, newest first; «اختر محادثة» beside them
    await expect(list.locator('a')).toHaveCount(4);
    await expect(list.locator('a').first()).toHaveAttribute('data-testid', CHAT_TID.item(1));
    await expect(page.getByTestId(W2.pick)).toBeVisible();
    await expectTextContains(page.getByTestId(CHAT_TID.item(3)), '012 2333 4455'); // no name: the number, left to right
    await shot(page, 'chat-1440-list');

    // the filters (each asks the API with its name)
    await page.getByTestId(CHAT_TID.filter('unread')).click();
    await expect(list.locator('a')).toHaveCount(2);
    await page.getByTestId(CHAT_TID.filter('closed')).click();
    await expect(list.locator('a')).toHaveCount(1);
    await expect(page.getByTestId(CHAT_TID.item(5))).toContainText('مغلقة');
    await page.getByTestId(CHAT_TID.filter('mine')).click();
    await expect(list.locator('a')).toHaveCount(1);
    await page.getByTestId(CHAT_TID.filter('all')).click();
    expect(calls(w, 'GET', CHAT_PATHS.conversations).map((c) => new URLSearchParams(c.query).get('filter'))).toEqual(['all', 'unread', 'closed', 'mine', 'all']);
    // the search: a student's name (from two characters)
    await page.getByTestId(CHAT_TID.search).fill('م');
    await expect(page.getByText('اكتب حرفين على الأقل للبحث.')).toBeVisible();
    await page.getByTestId(CHAT_TID.search).fill('مريم');
    await expect(list.locator('a')).toHaveCount(1);
    expect(calls(w, 'GET', CHAT_PATHS.conversations).at(-1)!.query).toContain(`q=${encodeURIComponent('مريم')}`);
    await page.getByTestId(CHAT_TID.search).fill('');
    await expect(list.locator('a')).toHaveCount(4);

    // a conversation: every kind of message
    await page.getByTestId(CHAT_TID.item(1)).click();
    await expect(page).toHaveURL(/\/chat\/1$/);
    const thread = page.getByTestId(CHAT_TID.thread);
    await expect(thread.getByTestId(CHAT_TID.message(14))).toBeVisible();
    await expect(thread.getByTestId(CHAT_TID.message(1))).toContainText('إشعار غياب');
    await expect(thread.getByTestId(CHAT_TID.message(1))).toContainText('رسالة تذكير');
    await expect(thread.getByTestId(W2.tick(1))).toHaveAttribute('data-tick', 'read');
    await expect(thread.getByTestId(W2.tick(4))).toHaveAttribute('data-tick', 'delivered');
    await expect(thread.getByTestId(W2.tick(14))).toHaveAttribute('data-tick', 'sent');
    await expect(thread.getByTestId(CHAT_TID.message(2)).locator('.quote')).toContainText('أنت'); // the quote of the reminder
    await expect(thread.getByTestId(CHAT_TID.message(1))).toContainText('👍'); // the contact's reaction on it
    await expect(thread.getByTestId(CHAT_TID.message(5))).toContainText('❤️');
    await expect(thread.getByTestId(CHAT_TID.message(3))).toHaveCount(0); // a reaction is no bubble
    // photos load as they come into view (a blob through the API, never a URL with a token)
    await thread.getByTestId(W2.image(MEDIA.photo)).scrollIntoViewIfNeeded();
    await expect(thread.getByTestId(W2.image(MEDIA.photo)).locator('img')).toHaveAttribute('src', /^blob:/);
    // a tap opens it large (the same blob; «تنزيل» / «إغلاق»)
    await thread.getByTestId(W2.image(MEDIA.photo)).click();
    await expect(page.getByTestId('chat-lightbox').locator('img')).toHaveAttribute('src', /^blob:/);
    await page.getByRole('dialog').getByRole('button', { name: 'إغلاق', exact: true }).last().click();
    await expect(page.getByTestId('chat-lightbox')).toHaveCount(0);
    expect(w.calls.filter((c) => c.path === CHAT_PATHS.mediaFile(MEDIA.photo))).toHaveLength(1);
    await expect(thread.getByTestId(CHAT_TID.message(7))).toContainText('جدول المراجعة.pdf');
    await expect(thread.getByTestId(CHAT_TID.message(8))).toContainText('جارٍ تنزيل الملف…');
    await thread.getByTestId(CHAT_TID.message(9)).scrollIntoViewIfNeeded();
    await expect(thread.getByTestId(CHAT_TID.message(9)).locator('img')).toHaveAttribute('src', /^blob:/);
    await expect(thread.getByTestId(CHAT_TID.message(10))).toContainText('فتح في الخريطة');
    await expect(thread.getByTestId(CHAT_TID.message(10)).locator('a')).toHaveAttribute('href', /google\.com\/maps\?q=30\.038400,31\.211300/);
    await expect(thread.getByTestId(CHAT_TID.message(11))).toContainText('رسالة من نوع غير مدعوم');
    await expect(thread.getByTestId(CHAT_TID.message(12))).toContainText('تعذّر الإرسال');
    await expect(thread.getByTestId(W2.resend(12))).toBeVisible();
    await expect(thread.getByTestId(CHAT_TID.message(13))).toContainText('لم يُرسل (تم إلغاؤه تلقائيًا)');
    await expect(thread.getByTestId(W2.resend(13))).toHaveCount(0);
    // a voice note: a player from its blob — the dev server sends no CSP, the door production's (media-src 'self' blob:)
    await expect(thread.getByTestId(CHAT_TID.message(6)).locator('audio')).toHaveAttribute('src', /^blob:/);
    // read on open (2 unread), the window line
    await expect.poll(() => calls(w, 'POST', CHAT_PATHS.read(1)).length).toBe(1);
    await expect(page.getByTestId(CHAT_TID.window)).toHaveAttribute('data-state', 'open');
    await expect(page.getByTestId(CHAT_TID.window)).toContainText('نافذة الرد مفتوحة حتى');
    // the details column: the student and «فتح ملف الطالب»
    const details = page.getByTestId(W2.context);
    await expect(details.getByTestId(CHAT_TID.match(studentId))).toContainText('مريم خالد عبد الله');
    await expect(details.getByTestId(CHAT_TID.match(studentId)).getByRole('link')).toHaveAttribute('href', new RegExp(`/m/student/${studentId}$`));
    await page.getByTestId(CHAT_TID.message(14)).scrollIntoViewIfNeeded();
    await shot(page, 'chat-1440-thread');
    await thread.getByTestId(CHAT_TID.message(5)).scrollIntoViewIfNeeded();
    await shot(page, 'chat-1440-thread-media');

    // a reply: Shift+Enter is a new line, Enter sends (an optimistic bubble, then the API's)
    const text = page.getByTestId(W2.text);
    await text.fill('نعم، حضرت مريم الحصة كاملة.');
    await text.press('Shift+Enter');
    await expect(text).toHaveValue('نعم، حضرت مريم الحصة كاملة.\n');
    await text.press('Enter');
    await expect.poll(() => calls(w, 'POST', CHAT_PATHS.messages(1)).length).toBe(1);
    const sent = calls(w, 'POST', CHAT_PATHS.messages(1))[0]!.body as { text: string; clientKey: string };
    expect(sent.text).toBe('نعم، حضرت مريم الحصة كاملة.');
    expect(sent.clientKey).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    await expect(thread.getByTestId(CHAT_TID.message(501))).toContainText('نعم، حضرت مريم الحصة كاملة.');
    await expect(text).toHaveValue('');

    // «إعادة الإرسال» of the failed one: a new send of its text
    await thread.getByTestId(W2.resend(12)).click();
    await expect.poll(() => calls(w, 'POST', CHAT_PATHS.messages(1)).length).toBe(2);
    expect((calls(w, 'POST', CHAT_PATHS.messages(1))[1]!.body as { text: string }).text).toBe('سنرسل لكم جدول المراجعة الجديد غدًا.');

    // attachments: > 10 MB refused here; a PDF goes as multipart (file + clientKey)
    await page.getByTestId(W2.file).setInputFiles({ name: 'كبير.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 10, 32) });
    await expectTextContains(page.getByTestId(W2.composeError), 'الملف أكبر من الحد المسموح به (10 ميجابايت)');
    await page.getByTestId(W2.file).setInputFiles({ name: 'برنامج.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') });
    await expect(page.getByTestId(W2.composeError)).toHaveText('نوع الملف غير مدعوم.');
    await page.getByTestId(W2.file).setInputFiles({ name: 'خطة المذاكرة.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%plan\n') });
    await expect(page.getByTestId(W2.fileChip)).toContainText('خطة المذاكرة.pdf');
    await text.fill('الخطة الأسبوعية');
    await page.getByTestId(CHAT_TID.send).click();
    await expect.poll(() => calls(w, 'POST', CHAT_PATHS.upload(1)).length).toBe(1);
    const raw = calls(w, 'POST', CHAT_PATHS.upload(1))[0]!.raw ?? '';
    expect(raw).toContain('name="file"');
    expect(raw).toContain('name="caption"');
    expect(raw).toContain('الخطة الأسبوعية');
    expect(raw).toMatch(/name="clientKey"\r\n\r\n[A-Za-z0-9_-]{16,64}/);
    // a large photo is compressed here first: ≤ 1600 px, re-encoded as JPEG (the metadata dropped)
    const photo = png(2400, 1800, (x, y) => [(x * 7) % 256, (y * 5) % 256, ((x + y) * 3) % 256, 255]);
    await page.getByTestId(W2.file).setInputFiles({ name: 'واجب.png', mimeType: 'image/png', buffer: photo });
    await expect(page.getByTestId(W2.fileChip)).toContainText('واجب.jpg');
    await page.getByTestId(CHAT_TID.send).click();
    await expect.poll(() => calls(w, 'POST', CHAT_PATHS.upload(1)).length).toBe(2);
    const rawPhoto = calls(w, 'POST', CHAT_PATHS.upload(1))[1]!.raw ?? '';
    expect(rawPhoto).toContain('Content-Type: image/jpeg');
    expect(rawPhoto).toContain('filename="واجب.jpg"');

    // the stream: a new inbound message appears (and is read out); a tick moves
    const thread1 = w.threads.get(1)!;
    await expect(thread.getByTestId(CHAT_TID.message(16))).toContainText('جارٍ تنزيل الملف…');
    thread1.find((x) => x.id === 16)!.media = { id: MEDIA.later, mime: 'image/png', bytes: 182_000, filename: null, status: 'stored' };
    thread1.push({ ...thread1[1]!, id: 600, replyTo: null, body: 'جزاكم الله خيرًا.', at: new Date().toISOString() });
    w.convs[0]!.unread = 1;
    w.stream.push(chatFrame(1, 'message'), statusFrame(14, 'read'));
    await expect(thread.getByTestId(CHAT_TID.message(600))).toContainText('جزاكم الله خيرًا.', { timeout: 15_000 });
    await expect(page.locator('[aria-live="polite"]').filter({ hasText: 'رسالة جديدة: جزاكم الله خيرًا.' })).toHaveCount(1);
    await expect(thread.getByTestId(W2.tick(14))).toHaveAttribute('data-tick', 'read');
    // the photo that was still downloading: stored now, it loads in place
    await thread.getByTestId(W2.image(MEDIA.later)).scrollIntoViewIfNeeded();
    await expect(thread.getByTestId(W2.image(MEDIA.later)).locator('img')).toHaveAttribute('src', /^blob:/);

    // the English UI reads left to right (a screenshot)
    if (SHOTS) {
      await switchLanguage(page, 'en');
      await expect(page.getByTestId(CHAT_TID.window)).toContainText('Reply window open until');
      await shot(page, 'chat-1440-thread-en');
      await switchLanguage(page, 'ar');
      // and dark
      await page.getByTestId('theme-toggle').click();
      await shot(page, 'chat-1440-thread-dark');
      await page.getByTestId('theme-toggle').click();
    }
    expect(watch.errors).toEqual([]);
    await done(ctx);
  });

  test('2. the window closed: the banner, «اختيار قالب» → the student → the `contact` template', async ({ browser }) => {
    const w = seed(ownerId);
    const { page, ctx, watch } = await staffPage(browser, 'owner', w);
    await page.goto(`${center.url}/chat/2`);
    const win = page.getByTestId(CHAT_TID.window);
    await expect(win).toHaveAttribute('data-state', 'closed');
    await expect(win).toContainText('انتهت نافذة الرد (24 ساعة). يمكنك إرسال قالب معتمد فقط.');
    await expect(page.getByTestId(W2.text)).toHaveCount(0);
    await expect(page.getByTestId(CHAT_TID.attach)).toHaveCount(0);
    await shot(page, 'chat-1440-window-closed');
    await page.getByTestId(CHAT_TID.templatePicker).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg.getByTestId(CHAT_TID.template('contact'))).toHaveAttribute('aria-checked', 'true');
    // two students: the active one first; choosing the other changes the preview
    await expect(dlg.getByTestId(W2.templateStudent(9101))).toHaveAttribute('aria-checked', 'true');
    await expect(dlg).toContainText('أحمد سمير');
    await dlg.getByTestId(W2.templateStudent(9102)).click();
    // the `contact` body as it will read: {{center}} and {{student}} filled
    const filled = contactBody.replace('{{center}}', center.nameAr).replace('{{student}}', 'عمر سمير').replace(/\s+/g, ' ').trim();
    await expect(dlg.locator('.preview p')).toHaveText(filled);
    await shot(page, 'chat-1440-template-picker');
    await dlg.getByTestId(W2.templateSend).click();
    await expect.poll(() => calls(w, 'POST', CHAT_PATHS.messages(2)).length).toBe(1);
    const body = calls(w, 'POST', CHAT_PATHS.messages(2))[0]!.body as Record<string, unknown>;
    expect(body).toMatchObject({ template: 'contact', studentId: 9102 });
    expect(Object.keys(body).sort()).toEqual(['clientKey', 'studentId', 'template']);
    await expect(page.getByTestId(CHAT_TID.message(501))).toContainText('بدء محادثة');
    expect(watch.errors).toEqual([]);
    await done(ctx);
  });

  test('3. the details: assign, close / reopen, opt-out (asked), an unknown number, delete (asked)', async ({ browser }) => {
    const w = seed(ownerId);
    const { page, ctx, watch } = await staffPage(browser, 'owner', w);
    await page.goto(`${center.url}/chat/3`);
    const details = page.getByTestId(W2.context);
    await expect(details).toContainText('رقم غير مسجّل لدى المركز');
    await shot(page, 'chat-1440-context-unknown');
    // «إسناد إلى» → the user himself
    await details.getByTestId(CHAT_TID.assign).click();
    await page.getByTestId(W2.assignee(ownerId)).click();
    await expect.poll(() => calls(w, 'PATCH', CHAT_PATHS.conversation(3)).map((c) => c.body)).toEqual([{ assignTo: ownerId }]);
    await expect(details).toContainText('(أنت)');
    // close → reopen
    await details.getByTestId(CHAT_TID.close).click();
    await expect(details.getByTestId(CHAT_TID.reopen)).toBeVisible();
    await details.getByTestId(CHAT_TID.reopen).click();
    await expect(details.getByTestId(CHAT_TID.close)).toBeVisible();
    // «إيقاف الرسائل لهذا الرقم»: asked first
    await details.getByTestId(CHAT_TID.optOut).click();
    await expect(page.getByRole('dialog')).toContainText('هل تريد إيقاف الرسائل لهذا الرقم؟');
    await page.getByTestId('confirm-ok').click();
    await expect(details).toContainText('طلب إيقاف الرسائل');
    await expect(details.getByTestId(CHAT_TID.optOut)).toHaveText(/السماح بالرسائل مرة أخرى/);
    expect(calls(w, 'PATCH', CHAT_PATHS.conversation(3)).map((c) => c.body)).toEqual([{ assignTo: ownerId }, { status: 'closed' }, { status: 'open' }, { optedOut: true }]);
    // «حذف المحادثة» (the owner: whatsapp:manage): asked, then back to the list
    await details.getByTestId(CHAT_TID.delete).click();
    await expect(page.getByRole('dialog')).toContainText('هل تريد حذف هذه المحادثة نهائيًا؟');
    await page.getByTestId('confirm-ok').click();
    await expect(page).toHaveURL(/\/chat$/);
    expect(calls(w, 'DELETE', CHAT_PATHS.conversation(3))).toHaveLength(1);
    await expect(page.getByTestId(CHAT_TID.item(3))).toHaveCount(0);
    expect(watch.errors).toEqual([]);
    await done(ctx);
  });

  test('4. who: the front desk (no delete), a reader (no composer, nothing marked read), a teacher (no inbox)', async ({ browser }) => {
    {
      const w = seed(users.secretary.id);
      const { page, ctx, watch } = await staffPage(browser, 'secretary', w);
      await page.goto(`${center.url}/chat/1`);
      await expect(page.getByTestId(CHAT_TID.composer)).toBeVisible();
      await expect(page.getByTestId(W2.context).getByTestId(CHAT_TID.assign)).toBeVisible();
      await expect(page.getByTestId(CHAT_TID.delete)).toHaveCount(0);
      await expect.poll(() => calls(w, 'POST', CHAT_PATHS.read(1)).length).toBe(1);
      expect(watch.errors).toEqual([]);
      await done(ctx);
    }
    {
      const w = seed(users.reader.id);
      const { page, ctx, watch } = await staffPage(browser, 'reader', w);
      await page.goto(`${center.url}/chat/1`);
      await expect(page.getByTestId(CHAT_TID.message(14))).toBeVisible();
      await expect(page.getByTestId(W2.readOnly)).toContainText('يمكنك قراءة هذه المحادثة فقط');
      await expect(page.getByTestId(CHAT_TID.composer)).toHaveCount(0);
      await expect(page.getByTestId(CHAT_TID.assign)).toHaveCount(0);
      await expect(page.getByTestId(CHAT_TID.delete)).toHaveCount(0);
      await expect(page.getByTestId(CHAT_TID.start)).toHaveCount(0);
      await page.waitForTimeout(800);
      expect(calls(w, 'POST', CHAT_PATHS.read(1))).toHaveLength(0);
      await shot(page, 'chat-1440-reader');
      expect(watch.errors).toEqual([]);
      await done(ctx);
    }
    {
      const w = seed(users.teacher.id);
      const { page, ctx, watch } = await staffPage(browser, 'teacher', w);
      await expect(page.getByTestId(TID.shell.nav('chat'))).toHaveCount(0);
      await page.goto(`${center.url}/chat`);
      await expect(page).not.toHaveURL(/\/chat/);
      expect(w.calls).toEqual([]);
      expect(watch.errors).toEqual([]);
      await done(ctx);
    }
  });

  test('5. a phone (390): the list → /chat/:id with «رجوع» → the details as a sheet', async ({ browser }) => {
    const w = seed(ownerId);
    const { page, ctx, watch } = await staffPage(browser, 'owner', w, PHONE);
    await page.goto(`${center.url}/chat`);
    await expect(page.getByTestId(CHAT_TID.list)).toBeVisible();
    await expect(page.getByTestId(CHAT_TID.thread)).toHaveCount(0);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'chat-390-list');
    await page.getByTestId(CHAT_TID.item(1)).click();
    await expect(page).toHaveURL(/\/chat\/1$/);
    await expect(page.getByTestId(CHAT_TID.list)).toBeHidden();
    await expect(page.getByTestId(CHAT_TID.back)).toBeVisible();
    await expect(page.getByTestId(CHAT_TID.message(14))).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'chat-390-thread');
    await page.getByTestId(W2.info).click();
    await expect(page.getByTestId(W2.context)).toBeVisible();
    await shot(page, 'chat-390-context');
    if (SHOTS) {
      await page.getByTestId('theme-toggle').click();
      await shot(page, 'chat-390-context-dark');
      await page.getByTestId('theme-toggle').click();
    }
    await page.getByTestId(W2.ctxClose).click();
    await expect(page.getByTestId(W2.context)).toBeHidden();
    await page.getByTestId(CHAT_TID.back).click();
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByTestId(CHAT_TID.list)).toBeVisible();
    await page.getByTestId(CHAT_TID.item(2)).click();
    await expect(page.getByTestId(CHAT_TID.window)).toHaveAttribute('data-state', 'closed');
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'chat-390-window-closed');
    expect(watch.errors).toEqual([]);
    await done(ctx);
  });

  test('6. the empty inbox «لا توجد محادثات»; «محادثة جديدة» from a real student', async ({ browser }) => {
    const w = seed(ownerId);
    w.convs = [];
    for (const viewport of [PHONE, WIDE]) {
      const { page, ctx, watch } = await staffPage(browser, 'owner', w, viewport);
      await page.goto(`${center.url}/chat`);
      await expect(page.getByTestId(W2.empty)).toContainText('لا توجد محادثات');
      await shot(page, `chat-${viewport.width}-empty`);
      if (viewport === WIDE) {
        await page.getByTestId(CHAT_TID.start).click();
        const dlg = page.getByRole('dialog');
        await dlg.getByTestId(W2.startSearch).fill('مريم خالد');
        await dlg.getByTestId(W2.startStudent(studentId)).click();
        await expect(dlg.getByTestId(CHAT_TID.startPhone)).toContainText('رقم محمول ولي الأمر');
        await expect(dlg).toContainText('مريم خالد عبد الله');
        await shot(page, 'chat-1440-start');
        await dlg.getByTestId(W2.startSend).click();
        await expect(page).toHaveURL(/\/chat\/7$/);
        const body = calls(w, 'POST', CHAT_PATHS.start)[0]!.body as Record<string, unknown>;
        expect(body).toMatchObject({ studentId, phone: guardian.e164 });
        await expect(page.getByTestId(CHAT_TID.message(1))).toContainText('بدء محادثة');
        // /chat?student=<id> (a link other pages may use): the dialog opens with that student chosen
        await page.goto(`${center.url}/chat?student=${studentId}`);
        const again = page.getByRole('dialog');
        await expect(again).toContainText('محادثة جديدة');
        await expect(again).toContainText('مريم خالد عبد الله');
        await expect(again.getByTestId(CHAT_TID.startPhone)).toContainText('رقم محمول ولي الأمر');
        await again.getByRole('button', { name: 'إلغاء' }).click();
        await expect(again).toBeHidden();
      }
      expect(watch.errors).toEqual([]);
      await done(ctx);
    }
  });

  test('7. the invariant: a center the platform has not listed (the REAL boot) has no inbox', async ({ browser }) => {
    const { page, ctx, watch } = await staffPage(browser, 'owner', null);
    const boot = await (await page.request.get(`${center.url}${API.boot}`)).json() as Record<string, unknown>;
    expect(boot).not.toHaveProperty('whatsapp');
    await expect(page.getByTestId(TID.shell.nav('chat'))).toHaveCount(0);
    await page.goto(`${center.url}/chat`);
    await expect(page).not.toHaveURL(/\/chat/);
    expect(watch.requests.filter((r) => new URL(r.url).pathname.startsWith('/api/chat'))).toEqual([]);
    expect(watch.errors).toEqual([]);
    await done(ctx);
  });
});

/* ================================================================ B. the real API */

test.describe('B. the real C1 / M1 API and the fake Meta Graph (E2E_CHAT_API=1; for the integrator)', () => {
  test.skip(!REAL, 'needs C1 + M1 merged and the API on WA_GRAPH_URL = the fake Meta Graph (E2E_META_URL = its control URL)');
  // leave nothing behind: the connection goes (its route frees the fake's number for the next part B) and the center
  // leaves the platform's list (the console test of the next run expects only its own center there)
  test.afterAll(async () => {
    if (!REAL || !center) return;
    await centerApi.raw('DELETE', WA_PATHS.settings).catch(() => undefined);
    await setPlatformSetting<WhatsappPlatformSetting>(await ownerApi(t), 'whatsapp', (v) => ({ ...v, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId) }));
  });

  test('connect, an inbound message appears live, the reply reaches «تم التسليم»', async ({ browser }) => {
    const META = process.env['E2E_META_URL'] ?? 'http://127.0.0.1:3570';
    const owner = await ownerApi(t);
    await setPlatformSetting<WhatsappPlatformSetting>(owner, 'whatsapp', (v) => ({ ...v, tenantIds: [...new Set([...v.tenantIds, center.tenantId])] }));
    const { FAKE_META_ACCOUNT: acct } = await import('../apps/api/test/fakes/fake-meta-graph.js');
    // the connection through M1's API: credentials (tested, sealed), receiving, the templates (auto-approved), the notice, on + the inbox
    await centerApi.put(WA_PATHS.settings, { phoneNumberId: acct.phoneNumberId, wabaId: acct.wabaId, appId: acct.appId, token: acct.token, appSecret: acct.appSecret });
    await centerApi.post(WA_PATHS.webhook);
    await centerApi.post(WA_PATHS.templatesSubmit);
    await expect.poll(async () => (await centerApi.post<{ templates: { kind: string; status: string }[] }>(WA_PATHS.templatesSync)).templates
      .some((x) => x.kind === 'contact' && x.status === 'approved'), { timeout: 30_000 }).toBe(true);
    await centerApi.post(WA_PATHS.acceptNotice, { version: WHATSAPP_PROCESSOR_NOTICE.version });
    await centerApi.put(WA_PATHS.settings, { enabled: true, chatEnabled: true });

    const { page, ctx, watch } = await staffPage(browser, 'owner', null);
    await page.goto(`${center.url}/chat`);
    await expect(page.getByTestId(CHAT_TID.page)).toBeVisible();
    // the guardian writes (a signed inbound webhook from the fake Meta)
    const res = await page.request.post(`${META}/__inbound`, { data: { from: guardian.e164.replace('+', ''), type: 'text', text: 'السلام عليكم، متى موعد الحصة القادمة؟', name: 'أم مريم' } });
    expect(res.ok()).toBe(true);
    const row = page.getByTestId(CHAT_TID.list).locator('a').filter({ hasText: 'أم مريم' });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    await expect(page.getByTestId(CHAT_TID.thread)).toContainText('متى موعد الحصة القادمة؟');
    await expect(page.getByTestId(CHAT_TID.window)).toHaveAttribute('data-state', 'open');
    await page.getByTestId(W2.text).fill('يوم السبت الساعة 4:00 م.');
    await page.getByTestId(W2.text).press('Enter');
    // the outbox sends it through the fake; its status webhooks move the tick
    await expect(page.locator('[data-tick="delivered"], [data-tick="read"]').last()).toBeVisible({ timeout: 60_000 });
    expect(watch.errors).toEqual([]);
    await done(ctx);
  });
});
