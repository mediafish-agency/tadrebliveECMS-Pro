/**
 * «واتساب للأعمال» on the staff side (Phase 5, W1; docs/PHASE5-PLAN.md §A, docs/CONTRACTS.md «Phase 5 — step 0 wa-0»),
 * end to end. Two parts:
 *
 *  A. the screens against a stand-in of M1's settings / templates (WA_PATHS) and M2's send / delivery (API.reminders.send
 *     / .delivery) through Playwright's routing — the boot's `whatsapp` flags follow the stand-in —, on any server (the
 *     console's availability uses the REAL platform API):
 *     1. the console: /admin/settings/whatsapp lists the center (all centers / a list), saved for real; the real boot
 *        then carries `whatsapp`; taken off again;
 *     2. the owner connects: «كيف أربط رقم المركز؟», a refused test, a passing one, «تسجيل الرقم» (PIN), save → the token
 *        and the App Secret are write-only («محفوظ», never in an answer), receiving («تم التحقق من رابط الاستقبال»), the
 *        templates (submit → «قيد المراجعة», refresh → «معتمد» / «مرفوض» + reason / MARKETING flagged), the notice gates
 *        «تفعيل» (locked until accepted), on → the boot reloads; the options are saved;
 *     3. an administrator reads «يقبله مالك المركز»; Meta paused the connection: the banner with its reason and «إلغاء الربط»;
 *     4. one-click send on /reminders: through the API (the key, never a text), the chip «في قائمة الإرسال» → the stream's
 *        `wa_status` → after a reload GET delivery; 409 wa_use_link → wa.me + /log (today's flow) and that kind is a link;
 *        wa_recently_sent → «إرسال مرة أخرى» with force; wa_opted_out → said, nothing opened; failed → «إعادة الإرسال»;
 *     5. the portal login link dialog: «إرسال عبر واتساب» sends a NEW link (send: true) and shows its status; the QR, the
 *        copy and «فتح واتساب» stay;
 *     6. the invariant: a center the platform has not listed (the REAL boot) sees exactly today's screens — wa.me links,
 *        no section, no request to /api/whatsapp, /api/reminders/send|delivery or the `whatsapp` texts.
 *  B. against M1 / M2's real API and the fake Meta Graph (needs them: E2E_WA_API=1, WA_GRAPH_URL → fake-meta-graph.ts;
 *     FOR THE INTEGRATOR): connect the fake account, receiving, templates auto-approved, the notice, «تفعيل», a one-click
 *     absence reaches «تم التسليم» through the signed status webhook.
 *
 * Runs on the dev servers or the door (`target(info)`); screenshots of every screen at 390 / 1440 go to E2E_SHOTS when
 * set (the W1 review).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import {
  API, DEFAULT_PORTAL_SETTINGS, and, cairoToday, PORTAL_PROCESSOR_NOTICE, TID, WA_PATHS, WA_SEND_KINDS, WA_TID, WHATSAPP_PROCESSOR_NOTICE, reminderKey, waAllLink,
  type AbsenceReminderRow, type PortalLinkedPhone, type PortalStudentAccessDto, type ReminderSendRequest, type WaBootFlags, type WaMessageStatus,
  type WaSettingsDto, type WaTemplateDto, type WhatsappPlatformSetting,
} from '@ecms/shared';
import { Api, freshPage, ownerApi, provisionCenter, runStamp, setPlatformSetting, signIn, target, uniqueMobile, type DoorCenter, type Target } from './helpers/door.js';
import { stubWhatsApp } from './helpers/reminders.js';
import { pickSuggestion } from './helpers/ui.js';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env['E2E_SHOTS']?.trim() || null;
const REAL = process.env['E2E_WA_API'] === '1';
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1440, height: 900 };
const TOKEN = 'EAAGm0PX4ZCpsBAKZB1234567890abcdefXYZf0aB';
const BAD_TOKEN = 'EAAGrevokedrevokedrevokedrevoked0000';
const SECRET = '0123456789abcdef0123456789abcdef';
const PIN = '123456';

let t: Target;
let center: DoorCenter;
let centerApi: Api;
let studentId = 0;
const guardian = uniqueMobile();
const admin = { phone: '', password: 'Staff-pw-2026' };

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(400); // the last fade-in
  // the app scrolls inside its shell: grow the window to the tallest scroller for the picture, then put it back
  const size = page.viewportSize()!;
  const tall = await page.evaluate(() => Math.max(...[...document.querySelectorAll<HTMLElement>('*')].map((e) => e.scrollHeight)));
  await page.setViewportSize({ width: size.width, height: Math.min(Math.max(size.height, tall + 40), 6000) });
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  await page.setViewportSize(size);
}

/** Closes a context whose routes may still be answering (the boot's stand-in fetches the real one). */
async function done(ctx: BrowserContext): Promise<void> {
  await ctx.unrouteAll({ behavior: 'ignoreErrors' });
  await ctx.close();
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.beforeAll(async ({}, info) => {
  t = target(info);
  // a unique name: the console's center picker searches by name
  center = await provisionCenter(await ownerApi(t), { nameAr: `مركز الرواد ${runStamp().slice(-5)}`, platform: t.platformUrl });
  centerApi = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  const roles = await centerApi.search<{ key: string }>('role', { fields: ['key'], limit: 50 });
  admin.phone = uniqueMobile().local;
  await centerApi.post('/api/users', { name: 'مدير المركز', phone: admin.phone, roleIds: [roles.records.find((r) => r.key === 'admin')!.id], password: admin.password });
  const grade = (await centerApi.search('grade', { fields: ['nameAr'], limit: 1 })).records[0]!;
  studentId = (await centerApi.post<{ id: number }>(API.m('student'), { nameAr: 'مريم خالد عبد الله', gradeId: grade.id, guardianPhone: guardian.local })).id;
});

/* ================================================================ the stand-in of M1 (WA_PATHS) and M2 (send / delivery) */

interface WaMock {
  /** the platform listed the center (the boot carries `whatsapp`) */
  available: boolean;
  s: WaSettingsDto;
  templates: WaTemplateDto[];
  /** the viewer is the center owner (accept-notice; else 403 wa_owner_only) */
  owner: boolean;
  calls: { method: string; path: string; body: Record<string, unknown> }[];
  /** scripted answers of POST API.reminders.send, by student (default: accepted) */
  sendPlan: Map<number, { status: number; body: unknown }[]>;
  /** what GET API.reminders.delivery answers, by log row */
  delivery: Map<number, { messageId: number; status: WaMessageStatus }>;
  /** `wa_status` events the next stream connection carries */
  stream: { messageId: number; logId: number | null; status: WaMessageStatus }[];
  /** the absences /reminders lists */
  absences: AbsenceReminderRow[];
  /** the portal's stand-in (A5): the boot says the portal is on; GET student access / POST links */
  portal: boolean;
  seq: number;
  bootCalls: number;
}

function notConnected(): WaSettingsDto {
  return {
    configured: false, enabled: false, active: false, phoneNumberId: null, wabaId: null, appId: null, hasToken: false, tokenHint: null, tokenExpiresAt: null,
    appSecretSet: false, displayPhone: null, verifiedName: null, quality: null, tier: null, registered: null,
    webhook: { url: null, verifyToken: null, verifiedAt: null, subscribedAt: null, lastEventAt: null },
    otpEnabled: false, autoAbsence: false, autoAbsenceDelayMin: 15, autoResults: false, autoResultsDelayMin: 30, autoExams: false, autoToStudents: false,
    chatEnabled: false, readReceipts: false, dailyCap: 1000, sentToday: 0,
    notice: { version: null, current: WHATSAPP_PROCESSOR_NOTICE.version, acceptedAt: null, acceptedBy: null }, canAcceptNotice: true,
    pausedReason: null, pausedAt: null, lastTest: null,
  };
}

const hookUrl = (n: number) => `https://ecms.tadreb.live/api/public/wa/hook/${'k'.repeat(40)}${String(n).padStart(3, '0')}`;

/** A connected, accepted, enabled center whose send kinds are all approved (A4, A5). */
function activeMock(): WaMock {
  const m = createMock();
  m.s = {
    ...m.s, configured: true, enabled: true, active: true, phoneNumberId: '109876543210987', wabaId: '209876543210987', appId: '309876543210987',
    hasToken: true, tokenHint: 'f0aB', appSecretSet: true, displayPhone: '+20 100 123 4567', verifiedName: center.nameAr, quality: 'GREEN', tier: 'TIER_1K',
    registered: true, webhook: { url: hookUrl(1), verifyToken: 'vt-7f3a', verifiedAt: '2026-10-15T08:00:00Z', subscribedAt: '2026-10-15T08:00:00Z', lastEventAt: '2026-10-15T09:00:00Z' },
    notice: { version: WHATSAPP_PROCESSOR_NOTICE.version, current: WHATSAPP_PROCESSOR_NOTICE.version, acceptedAt: '2026-10-15T08:00:00Z', acceptedBy: 'أ. هالة سمير' },
  };
  m.templates = [...WA_SEND_KINDS].map((k) => tpl(k, 'approved'));
  return m;
}

function createMock(): WaMock {
  return {
    available: true, s: notConnected(), templates: [], owner: true, calls: [], sendPlan: new Map(), delivery: new Map(), stream: [], absences: [], portal: false,
    seq: 500, bootCalls: 0,
  };
}

function tpl(kind: WaTemplateDto['kind'], status: WaTemplateDto['status'], patch: Partial<WaTemplateDto> = {}): WaTemplateDto {
  return {
    kind, language: 'ar', name: `ecms_${kind}_v1`, setVersion: 1, category: kind === 'otp' ? 'AUTHENTICATION' : 'UTILITY', status, reason: null,
    categoryChangedTo: null, metaId: status === 'draft' ? null : `9${kind.length}${status.length}`, updatedAt: new Date().toISOString(), ...patch,
  };
}

/** wa-state.ts, as M1 / the lead compute it: active = enabled + the notice + not paused; a kind is `api` once its Arabic template is approved. */
function bootFlags(m: WaMock): WaBootFlags {
  const s = m.s;
  const active = s.enabled && s.notice.version !== null && !s.pausedReason;
  const kinds = waAllLink();
  if (active) for (const k of WA_SEND_KINDS) if (m.templates.some((x) => x.kind === k && x.language === 'ar' && x.status === 'approved')) kinds[k] = 'api';
  return { available: true, active, paused: s.enabled && !!s.pausedReason, chat: s.enabled && s.notice.version !== null && s.chatEnabled, kinds };
}

async function installWaMock(ctx: BrowserContext, m: WaMock): Promise<void> {
  // the boot: the real one, its `whatsapp` (and, for A5, `portal`) flags the stand-in's
  await ctx.route((url) => url.pathname === API.boot, async (route) => {
    try {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      if (body['kind'] === 'tenant') {
        m.bootCalls++;
        if (m.available) body['whatsapp'] = bootFlags(m);
        else delete body['whatsapp'];
        if (m.portal) body['portal'] = { available: true, enabled: true };
      }
      await route.fulfill({ response: res, json: body });
    } catch {
      await route.continue().catch(() => undefined);
    }
  });
  await ctx.route((url) => url.pathname.startsWith('/api/whatsapp/'), (route) => handleSettings(route, m));
  await ctx.route((url) => url.pathname === API.reminders.send || url.pathname === API.reminders.delivery
    || url.pathname === API.reminders.absences || url.pathname === API.reminders.log, (route) => handleSend(route, m));
  if (m.portal) await ctx.route((url) => url.pathname.startsWith('/api/portal-admin/'), (route) => handlePortal(route, m));
}

const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const refuse = (route: Route, status: number, code: string, details?: Record<string, unknown>) =>
  json(route, status, { statusCode: status, code, message: { ar: code, en: code }, ...(details ? { details } : {}) });
const bodyOf = (route: Route): Record<string, unknown> => {
  try {
    return (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
};

/** M1's settings and templates as their skeletons' header comments state them (test-then-seal, write-only secrets). */
async function handleSettings(route: Route, m: WaMock): Promise<void> {
  const req = route.request();
  const path = new URL(req.url()).pathname;
  const method = req.method();
  const b = bodyOf(route);
  m.calls.push({ method, path, body: b });
  const now = new Date().toISOString();
  const s = () => json(route, 200, { ...m.s, canAcceptNotice: m.owner });

  if (path === WA_PATHS.settings && method === 'GET') return s();
  if (path === WA_PATHS.settings && method === 'PUT') {
    const creds = ['phoneNumberId', 'wabaId', 'appId', 'token', 'appSecret'].some((k) => k in b);
    if (creds && b['token'] === BAD_TOKEN) return refuse(route, 422, 'wa_test_failed', { code: 'wa_token_invalid', checks: { token: false } });
    if (b['enabled'] === true && m.s.notice.version !== m.s.notice.current) return refuse(route, 409, 'wa_notice_required');
    if (b['enabled'] === true && !(m.s.configured || creds)) return refuse(route, 409, 'wa_not_configured', { missing: ['token', 'phoneNumberId'] });
    if (b['enabled'] === true && m.s.registered !== true) return refuse(route, 409, 'wa_phone_unregistered');
    const { token, appSecret, ...rest } = b;
    m.s = { ...m.s, ...(rest as Partial<WaSettingsDto>) };
    if (creds) {
      m.s = {
        ...m.s, configured: true, hasToken: m.s.hasToken || !!token, tokenHint: token ? String(token).slice(-4) : m.s.tokenHint, appSecretSet: m.s.appSecretSet || !!appSecret,
        displayPhone: '+20 100 123 4567', verifiedName: center.nameAr, quality: 'GREEN', tier: 'TIER_1K', registered: m.s.registered ?? false,
        webhook: m.s.webhook.url ? m.s.webhook : { url: hookUrl(1), verifyToken: 'vt-7f3a', verifiedAt: null, subscribedAt: null, lastEventAt: null },
        pausedReason: null, pausedAt: null, lastTest: { at: now, ok: true, code: 'ok' },
      };
    }
    m.s.active = m.s.enabled && m.s.notice.version !== null && !m.s.pausedReason;
    return s();
  }
  if (path === WA_PATHS.settings && method === 'DELETE') {
    // M1: the credentials, the route and the templates go; the notice and the toggles stay
    const { otpEnabled, autoAbsence, autoAbsenceDelayMin, autoResults, autoResultsDelayMin, autoExams, autoToStudents, chatEnabled, readReceipts, dailyCap, notice } = m.s;
    m.s = { ...notConnected(), otpEnabled, autoAbsence, autoAbsenceDelayMin, autoResults, autoResultsDelayMin, autoExams, autoToStudents, chatEnabled, readReceipts, dailyCap, notice };
    m.templates = [];
    return route.fulfill({ status: 204 });
  }
  if (path === WA_PATHS.test && method === 'POST') {
    if (b['token'] === BAD_TOKEN) {
      return json(route, 200, { ok: false, code: 'wa_token_invalid', checks: { token: false, scopes: false, appSecret: false, phone: false, waba: false }, scopes: [], tokenExpiresAt: null, phone: null });
    }
    return json(route, 200, {
      ok: true, code: 'ok', checks: { token: true, scopes: true, appSecret: true, phone: true, waba: true }, scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
      tokenExpiresAt: null, phone: { displayPhone: '+20 100 123 4567', verifiedName: center.nameAr, quality: 'GREEN', tier: 'TIER_1K', registered: m.s.registered === true },
    });
  }
  if (path === WA_PATHS.register && method === 'POST') {
    if (b['pin'] !== PIN) return refuse(route, 422, 'wa_register_failed');
    m.s = { ...m.s, registered: true };
    return s();
  }
  if (path === WA_PATHS.webhook && method === 'POST') {
    if (!m.s.configured) return refuse(route, 409, 'wa_not_configured');
    m.s = { ...m.s, webhook: { ...m.s.webhook, subscribedAt: now, verifiedAt: now } };
    return json(route, 200, { ok: true, code: 'ok', url: m.s.webhook.url, subscribedAt: now, verifiedAt: now });
  }
  if (path === WA_PATHS.rotateHook && method === 'POST') {
    m.s = { ...m.s, webhook: { url: hookUrl(++m.seq), verifyToken: `vt-${m.seq}`, verifiedAt: null, subscribedAt: null, lastEventAt: null } };
    return s();
  }
  if (path === WA_PATHS.acceptNotice && method === 'POST') {
    if (!m.owner) return refuse(route, 403, 'wa_owner_only');
    m.s = { ...m.s, notice: { ...m.s.notice, version: Number(b['version']), acceptedAt: now, acceptedBy: 'أ. هالة سمير' } };
    return s();
  }
  const set = () => json(route, 200, { setVersion: 1, templates: m.templates });
  if (path === WA_PATHS.templates && method === 'GET') return set();
  if (path === WA_PATHS.templatesSubmit && method === 'POST') {
    if (!m.s.configured) return refuse(route, 409, 'wa_not_configured');
    const kinds = [...WA_SEND_KINDS, 'contact', 'otp'] as const;
    m.templates = kinds.flatMap((k) => (k === 'otp' ? [tpl(k, 'pending'), tpl(k, 'pending', { language: 'en' })] : [tpl(k, 'pending')]));
    return set();
  }
  if (path === WA_PATHS.templatesSync && method === 'POST') {
    m.templates = m.templates.map((x) => (x.kind === 'result_student' ? { ...x, status: 'rejected' as const, reason: 'INVALID_FORMAT' }
      : x.kind === 'exam_student' ? { ...x, status: 'approved' as const, categoryChangedTo: 'MARKETING' as const }
        : x.kind === 'otp' && x.language === 'en' ? x : { ...x, status: 'approved' as const }));
    return set();
  }
  return refuse(route, 404, 'not_found');
}

/** M2's send and delivery; the absences and the log of /reminders (a stand-in: the rows are not the DB's). */
async function handleSend(route: Route, m: WaMock): Promise<void> {
  const req = route.request();
  const url = new URL(req.url());
  const method = req.method();
  if (url.pathname === API.reminders.absences) return json(route, 200, m.absences);
  if (url.pathname === API.reminders.log && method === 'POST') {
    const b = bodyOf(route);
    m.calls.push({ method, path: url.pathname, body: b });
    return json(route, 201, { id: ++m.seq, ...b, channel: 'whatsapp', sentBy: null, sentByName: null, sentAt: new Date().toISOString() });
  }
  if (url.pathname === API.reminders.delivery) {
    const ids = (url.searchParams.get('logIds') ?? '').split(',').map(Number).filter(Boolean);
    m.calls.push({ method, path: `${url.pathname}?logIds=${ids.join(',')}`, body: {} });
    const items = ids.flatMap((logId) => {
      const d = m.delivery.get(logId);
      return d ? [{ logId, messageId: d.messageId, status: d.status, errorCode: d.status === 'failed' ? 131026 : null, at: new Date().toISOString() }] : [];
    });
    return json(route, 200, { items });
  }
  const b = bodyOf(route) as unknown as ReminderSendRequest;
  m.calls.push({ method, path: url.pathname, body: b as unknown as Record<string, unknown> });
  const plan = m.sendPlan.get(b.studentId)?.shift();
  if (plan) return json(route, plan.status, plan.body);
  const logId = ++m.seq;
  const messageId = ++m.seq;
  m.delivery.set(logId, { messageId, status: 'accepted' });
  return json(route, 201, { logId, messageId, status: 'accepted', replayed: false });
}

/** A6 / A7's portal panel, as far as the login link goes (A5): one linked number; a link made with `send` is sent. */
async function handlePortal(route: Route, m: WaMock): Promise<void> {
  const req = route.request();
  const path = new URL(req.url()).pathname.replace('/api/portal-admin', '');
  const b = bodyOf(route);
  m.calls.push({ method: req.method(), path: `/api/portal-admin${path}`, body: b });
  if (/^\/students\/\d+$/.test(path)) {
    const phones: PortalLinkedPhone[] = [{ phone: guardian.e164, via: 'guardian', contactId: null, relation: 'mother', block: null, eligible: true, identity: null }];
    return json(route, 200, { studentId, enabled: true, otpAvailable: false, phones, canManage: true } satisfies PortalStudentAccessDto);
  }
  if (path === '/sessions') return json(route, 200, []);
  if (path === '/settings') {
    return json(route, 200, {
      available: true, ...structuredClone(DEFAULT_PORTAL_SETTINGS), enabled: true, allowedStatuses: ['active'], platformOtpCap: 50, otpAvailable: false,
      processorNotice: { current: PORTAL_PROCESSOR_NOTICE.version, acceptedVersion: PORTAL_PROCESSOR_NOTICE.version, acceptedAt: '2026-10-15T08:00:00Z', acceptedBy: null },
      privacyNoticeVersion: 1, portalUrl: `${center.url}/portal`, updatedAt: null,
    });
  }
  if (path === '/links' && req.method() === 'POST') {
    const token = `${'L'.repeat(20)}${String(++m.seq).padStart(23, '0')}`.slice(0, 43);
    const link = `${center.url}/portal/login#t=${token}`;
    const messageId = ++m.seq;
    const sent = b['send'] === true && bootFlags(m).kinds.portal_link === 'api' ? { messageId, status: 'accepted' as const } : null;
    return json(route, 200, { url: link, expiresAt: new Date(Date.now() + 24 * 3600_000).toISOString(), message: `مرحبًا، هذا رابط الدخول إلى بوابة الطلاب وأولياء الأمور في ${center.nameAr}:\n${link}`, sent });
  }
  return refuse(route, 404, 'not_found');
}

/** The notifications stream, answered here: `hello`, the queued `wa_status` events, then closed (the app reconnects in ~2 s). */
async function installStream(ctx: BrowserContext, m: WaMock): Promise<void> {
  await ctx.route((url) => url.pathname === API.notifications.stream, (route) => {
    const events = m.stream.splice(0).map((e) => `event: wa_status\ndata: ${JSON.stringify(e)}\n\n`).join('');
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: `event: hello\ndata: {"unread":0,"lastId":0}\n\n${events}` });
  });
}

/**
 * The UI sign-in (helpers' signIn). Chromium sometimes drops the login response's body once the app has moved on to its
 * first page; the sign-in itself went through (the helper saw the side menu), so only that read is forgiven here.
 */
async function signInUi(page: Page, url: string, login: string, password: string): Promise<void> {
  await signIn(page, url, login, password).catch((e: unknown) => {
    if (!/getResponseBody|Response body is not available/.test(String(e))) throw e;
  });
}

async function staffPage(browser: Browser, who: 'owner' | 'admin', m: WaMock | null, viewport = WIDE) {
  const { page, ctx, w } = await freshPage(browser, { platform: t.platformUrl });
  if (m) await installWaMock(ctx, m);
  const [login, password] = who === 'owner' ? [center.ownerPhone, center.ownerPassword] : [admin.phone, admin.password];
  await signInUi(page, center.url, login, password);
  await page.setViewportSize(viewport);
  return { page, ctx, w };
}

const sends = (m: WaMock) => m.calls.filter((c) => c.path === API.reminders.send);
const logs = (m: WaMock) => m.calls.filter((c) => c.path === API.reminders.log);

function absence(id: number, name: string, phone: string): AbsenceReminderRow {
  return {
    studentId: id, studentName: name, code: `ST${String(id).padStart(5, '0')}`, guardianName: 'ولي الأمر', phone, phoneSource: 'guardian', groupId: 3,
    groupName: 'فيزياء الثالث الثانوي', sessionId: 77, date: new Date().toISOString().slice(0, 10), startTime: '16:00', lastSentAt: null,
  };
}

/* ================================================================ A. the screens */

test.describe('A. the staff screens (the stand-in API)', () => {
  test('the console: «واتساب للأعمال» lists the center (the real platform API); the real boot then carries `whatsapp`', async ({ browser }) => {
    const owner = await ownerApi(t);
    await setPlatformSetting<WhatsappPlatformSetting>(owner, 'whatsapp', (v) => ({ ...v, allCenters: false, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId) }));
    const { page, ctx, w } = await freshPage(browser, { platform: t.platformUrl });
    await signInUi(page, t.consoleUrl, t.ownerEmail!, t.ownerPassword!); // Phase 7: the console's host (t.consoleUrl)
    await page.goto(`${t.consoleUrl}/settings/whatsapp`);
    const section = page.getByTestId(WA_TID.consoleSection);
    await expect(section).toBeVisible();
    await expect(section).toContainText('إتاحة واتساب للأعمال لمركز لا تفعّله');
    await expect(page.getByTestId(WA_TID.consoleAll)).not.toBeChecked();
    await pickSuggestion(page, page.getByTestId(TID.admin.settingsField('whatsapp.addTenant')), center.nameAr);
    await expect(page.getByTestId(WA_TID.consoleTenants)).toContainText(center.nameAr);
    await shot(page, 'console-1440');
    await page.getByTestId(TID.admin.settingsSave).click();
    await expect.poll(async () => (await owner.get<{ value: WhatsappPlatformSetting }>(API.platform.settings('whatsapp'))).value.tenantIds).toContain(center.tenantId);
    await page.setViewportSize(PHONE);
    await page.reload();
    await expect(page.getByTestId(WA_TID.consoleTenants)).toContainText(center.slug);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'console-390');
    // the center's REAL boot now says «available» (wa-0's wa-state.ts): not active, every kind a link
    const boot = await (await page.request.get(`${center.url}${API.boot}`)).json() as { whatsapp?: WaBootFlags };
    expect(boot.whatsapp).toMatchObject({ available: true, active: false, kinds: waAllLink() });
    // taken off again (asked first): the rest of part A answers the boot itself; the last test needs the real one empty
    await page.getByRole('button', { name: /إزالة|Remove/ }).first().click();
    await page.getByTestId(TID.admin.settingsSave).click();
    await page.getByTestId(WA_TID.consoleConfirm).click();
    await expect.poll(async () => (await owner.get<{ value: WhatsappPlatformSetting }>(API.platform.settings('whatsapp'))).value.tenantIds).not.toContain(center.tenantId);
    expect(w.errors).toEqual([]);
    await done(ctx);
  });

  test('the owner connects the number: test, PIN, write-only secrets, receiving, templates, the notice gates «تفعيل»', async ({ browser }) => {
    const m = createMock();
    m.s.registered = false;
    const { page, ctx, w } = await staffPage(browser, 'owner', m);
    await page.goto(`${center.url}/settings/center/whatsapp-business`);
    const section = page.getByTestId(WA_TID.section);
    await expect(section).toBeVisible();
    const state = page.getByTestId(`${WA_TID.section}-state`);
    await expect(state).toHaveAttribute('data-conn', 'notConfigured');
    // nothing connected yet: the guide is open, the steps all to do, the switch locked with what it waits for
    await expect(section).toContainText('أنشئ تطبيقًا من نوع «Business»');
    await expect(section.locator('li[data-step][data-done="true"]')).toHaveCount(0);
    await expect(page.getByTestId(WA_TID.enable)).toBeDisabled();
    await expect(page.getByTestId(`${WA_TID.enable}-needs`)).toContainText('قبول إشعار معالجة البيانات');
    await expect(page.getByTestId(`${WA_TID.enable}-needs`)).toContainText('تسجيل الرقم');
    await expect(page.getByTestId(WA_TID.test)).toBeDisabled();
    await shot(page, 'section-new-1440');

    // the credentials, a revoked token first: the test says why, nothing is stored
    await page.getByTestId(WA_TID.field('phoneNumberId')).fill('109876543210987');
    await page.getByTestId(WA_TID.field('wabaId')).fill('209876543210987');
    await page.getByTestId(WA_TID.field('appId')).fill('309876543210987');
    await page.getByTestId(WA_TID.field('token')).fill(BAD_TOKEN);
    await page.getByTestId(WA_TID.field('appSecret')).fill(SECRET);
    await page.getByTestId(WA_TID.test).click();
    await expect(page.getByTestId(WA_TID.testResult)).toHaveAttribute('data-ok', 'false');
    await expect(page.getByTestId(WA_TID.testResult)).toContainText('رمز الوصول غير صالح أو انتهت صلاحيته');
    // a good token: the checks pass, what Meta says of the number
    await page.getByTestId(WA_TID.field('token')).fill(TOKEN);
    await page.getByTestId(WA_TID.test).click();
    await expect(page.getByTestId(WA_TID.testResult)).toHaveAttribute('data-ok', 'true');
    await expect(page.getByTestId(WA_TID.testResult)).toContainText('هذه نتيجة اختبار البيانات المكتوبة');
    await expect(page.getByTestId(WA_TID.testResult)).toContainText('whatsapp_business_management');
    expect(m.calls.filter((c) => c.path === WA_PATHS.test).map((c) => c.body['token'])).toEqual([BAD_TOKEN, TOKEN]);

    // save: the server tests and seals; the secrets become «محفوظ» (write-only) and never come back in an answer
    await page.getByTestId(WA_TID.save).click();
    await expect(page.getByTestId(`${WA_TID.field('token')}-saved`)).toContainText('رمز الوصول محفوظ');
    await expect(page.getByTestId(`${WA_TID.field('token')}-saved`)).toContainText('f0aB');
    await expect(page.getByTestId(`${WA_TID.field('appSecret')}-saved`)).toBeVisible();
    await expect(page.getByTestId(WA_TID.field('token'))).toHaveCount(0);
    const put = m.calls.find((c) => c.method === 'PUT')!;
    expect(put.body).toMatchObject({ phoneNumberId: '109876543210987', token: TOKEN, appSecret: SECRET });
    expect(JSON.stringify(m.s)).not.toContain(TOKEN);
    await expect(section.locator('li[data-step="creds"]')).toHaveAttribute('data-done', 'true');

    // «تسجيل الرقم»: the saved number is not registered — the PIN dialog (a wrong PIN said, then the right one)
    await page.getByTestId(WA_TID.test).click();
    await page.getByTestId(WA_TID.register).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByTestId(WA_TID.field('pin')).fill('111111');
    await dialog.getByTestId(`${WA_TID.register}-submit`).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await dialog.getByTestId(WA_TID.field('pin')).fill(PIN);
    await dialog.getByTestId(`${WA_TID.register}-submit`).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId(WA_TID.register)).toHaveCount(0);

    // receiving: the URL and the verify token to copy, the automatic setup, «تم التحقق»
    await expect(page.getByTestId(WA_TID.webhookUrl)).toContainText('/api/public/wa/hook/');
    await expect(page.getByTestId(WA_TID.verifyToken)).toHaveText('vt-7f3a');
    await page.getByTestId(WA_TID.webhookAuto).click();
    await expect(page.getByTestId(`${WA_TID.webhookUrl}-state`)).toHaveAttribute('data-verified', 'true');
    await expect(page.getByTestId(`${WA_TID.webhookUrl}-state`)).toContainText('تم التحقق من رابط الاستقبال');

    // the templates: submitted → «قيد المراجعة»; refreshed → «معتمد» / «مرفوض» + reason / MARKETING flagged
    await page.getByTestId(WA_TID.templatesSubmit).click();
    await expect(page.getByTestId(WA_TID.template('absence'))).toHaveAttribute('data-status', 'pending');
    await expect(page.getByTestId(WA_TID.template('absence'))).toContainText('قيد المراجعة');
    await page.getByTestId(WA_TID.templatesSync).click();
    await expect(page.getByTestId(WA_TID.template('absence'))).toHaveAttribute('data-status', 'approved');
    await expect(page.getByTestId(WA_TID.template('result_student'))).toContainText('مرفوض');
    await expect(page.getByTestId(WA_TID.template('result_student'))).toContainText('INVALID_FORMAT');
    await expect(page.getByTestId(WA_TID.template('exam_student'))).toContainText('صنّفت Meta هذا القالب تسويقيًا');
    await expect(page.getByTestId(WA_TID.template('otp-en'))).toHaveAttribute('data-status', 'pending');
    await shot(page, 'section-connected-1440');

    // the notice gates the switch: locked until the OWNER accepts the current version
    await expect(page.getByTestId(WA_TID.enable)).toBeDisabled();
    await expect(page.getByTestId(WA_TID.notice)).toHaveAttribute('data-state', 'none');
    await expect(page.getByTestId(WA_TID.notice)).toContainText(WHATSAPP_PROCESSOR_NOTICE.body.ar[2]!.slice(0, 30));
    await expect(page.getByTestId(WA_TID.acceptNotice)).toBeDisabled();
    await page.getByTestId(`${WA_TID.acceptNotice}-agree`).check();
    const bootsBefore = m.bootCalls;
    await page.getByTestId(WA_TID.acceptNotice).click();
    await expect(page.getByTestId(WA_TID.notice)).toHaveAttribute('data-state', 'accepted');
    expect(m.calls.find((c) => c.path === WA_PATHS.acceptNotice)!.body).toEqual({ version: WHATSAPP_PROCESSOR_NOTICE.version });
    await expect(page.getByTestId(WA_TID.enable)).toBeEnabled();

    // on (asked first) → «مفعّل», and the boot was read again (the send buttons follow)
    await page.getByTestId(WA_TID.enable).check();
    await page.getByTestId(WA_TID.toggle('autoAbsence')).check();
    await page.getByTestId(WA_TID.field('autoAbsenceDelayMin')).fill('20');
    await page.getByTestId(WA_TID.field('dailyCap')).fill('300');
    await page.getByTestId(WA_TID.save).click();
    await page.getByTestId(WA_TID.confirmEnable).click();
    await expect(state).toHaveAttribute('data-conn', 'on');
    expect(m.calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({ enabled: true, autoAbsence: true, autoAbsenceDelayMin: 20, dailyCap: 300 });
    expect(m.bootCalls).toBeGreaterThan(bootsBefore);
    await expect(page.getByTestId(WA_TID.sentToday)).toContainText('المرسلة اليوم');
    await shot(page, 'section-active-1440');
    await page.setViewportSize(PHONE);
    await page.reload();
    await expect(section).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'section-active-390');
    // the secrets never reached the page again after the save
    expect(m.calls.filter((c) => c.method === 'GET' && JSON.stringify(c.body).includes(TOKEN))).toEqual([]);
    expect(w.errors.filter((e) => !/422|wa_test_failed/.test(e))).toEqual([]);
    await done(ctx);
  });

  test('an administrator reads «يقبله مالك المركز»; Meta paused the connection: why, and «إلغاء الربط»', async ({ browser }) => {
    const m = activeMock();
    m.owner = false;
    m.s = { ...m.s, notice: { ...m.s.notice, version: null, acceptedAt: null, acceptedBy: null } };
    const { page, ctx, w } = await staffPage(browser, 'admin', m, PHONE);
    await page.goto(`${center.url}/settings/center/whatsapp-business`);
    await expect(page.getByTestId(WA_TID.notice)).toContainText('يقبله مالك المركز');
    await expect(page.getByTestId(WA_TID.acceptNotice)).toHaveCount(0);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'section-admin-390');

    // paused by Meta (token refused): the banner, the fallback said, «إلغاء الربط» asked first
    m.s = { ...activeMock().s, pausedReason: 'token_invalid', pausedAt: '2026-10-15T10:00:00Z' };
    await page.reload();
    const banner = page.getByTestId(WA_TID.paused);
    await expect(banner).toHaveAttribute('data-reason', 'token_invalid');
    await expect(banner).toContainText('توقف الإرسال المباشر عبر واتساب للأعمال');
    await expect(banner).toContainText('رفضت Meta رمز الوصول');
    await expect(banner).toContainText('حدّث رمز الوصول');
    await expect(page.getByTestId(`${WA_TID.paused}-token`)).toBeVisible();
    await shot(page, 'section-paused-390');
    await page.setViewportSize(WIDE);
    await shot(page, 'section-paused-1440');
    await page.getByTestId(`${WA_TID.disconnect}-paused`).click();
    await page.getByTestId(WA_TID.disconnectOk).click();
    await expect(page.getByTestId(`${WA_TID.section}-state`)).toHaveAttribute('data-conn', 'notConfigured');
    expect(m.calls.some((c) => c.method === 'DELETE' && c.path === WA_PATHS.settings)).toBe(true);
    expect(w.errors).toEqual([]);
    await done(ctx);
  });

  test('one-click send on /reminders: through the API, the chip moves; every refusal\'s fallback', async ({ browser }) => {
    const m = activeMock();
    const others = [uniqueMobile(), uniqueMobile(), uniqueMobile(), uniqueMobile()];
    m.absences = [
      absence(studentId, 'مريم خالد عبد الله', guardian.e164),
      absence(900_001, 'يوسف أحمد سامي', others[0]!.e164),
      absence(900_002, 'سلمى محمود حسن', others[1]!.e164),
      absence(900_003, 'عمر طارق فؤاد', others[2]!.e164),
      absence(900_004, 'ليلى عادل منصور', others[3]!.e164),
    ];
    m.sendPlan.set(900_001, [{ status: 409, body: { statusCode: 409, code: 'wa_recently_sent', details: { sentAt: new Date(Date.now() - 120_000).toISOString() } } }]);
    m.sendPlan.set(900_002, [{ status: 409, body: { statusCode: 409, code: 'wa_opted_out' } }]);
    m.sendPlan.set(900_003, [{ status: 409, body: { statusCode: 409, code: 'wa_use_link', details: { kind: 'absence' } } }]);
    const { page, ctx, w } = await staffPage(browser, 'owner', m);
    await installStream(ctx, m);
    await stubWhatsApp(page);
    await page.goto(`${center.url}/reminders`);
    const key = (id: number) => reminderKey('absence', id, 77);
    const send = (id: number) => page.getByTestId(TID.reminders.send(key(id)));
    // api mode: a button (no wa.me), sent through the center's number
    await expect(send(studentId)).toHaveAttribute('data-wa-send', 'api');
    await expect(send(studentId)).not.toHaveAttribute('href', /.*/);
    await send(studentId).click();
    const chip = page.getByTestId(WA_TID.status(key(studentId)));
    await expect(chip).toContainText('قيد الإرسال');
    const first = sends(m)[0]!.body;
    expect(Object.keys(first).sort()).toEqual(['clientKey', 'kind', 'ref', 'studentId']);
    expect(first).toMatchObject({ kind: 'absence', studentId, ref: { sessionId: 77 } });
    expect(String(first['clientKey'])).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(logs(m)).toEqual([]);
    // the stream's wa_status moves it (the next connection carries it)
    const sent = m.delivery.get(Math.min(...m.delivery.keys()))!;
    const logId = [...m.delivery.keys()][0]!;
    m.stream.push({ messageId: sent.messageId, logId, status: 'delivered' });
    await expect(chip).toContainText('تم التسليم', { timeout: 20_000 });

    // 409 wa_recently_sent: «إرسال مرة أخرى» → the same send with force
    await send(900_001).click();
    await page.getByTestId(WA_TID.sendAgain).click();
    await expect(page.getByTestId(WA_TID.status(key(900_001)))).toContainText('قيد الإرسال');
    expect(sends(m).filter((c) => c.body['studentId'] === 900_001).map((c) => c.body['force'])).toEqual([undefined, true]);

    // 409 wa_opted_out: said, nothing opened, nothing recorded
    await send(900_002).click();
    await expect(page.getByTestId(WA_TID.status(key(900_002)))).toContainText('طلب إيقاف الرسائل');
    await expect(send(900_002)).toBeDisabled();

    // 409 wa_use_link: today's flow at once — wa.me opens, POST /log records it; that kind is a link from now on
    const [popup] = await Promise.all([page.context().waitForEvent('page'), send(900_003).click()]);
    await popup.waitForURL(/^https:\/\/wa\.me\//);
    await popup.close();
    await expect.poll(() => logs(m).map((c) => c.body['studentId'])).toEqual([900_003]);
    expect(logs(m)[0]!.body).toMatchObject({ kind: 'absence', phone: others[2]!.e164 });
    await expect(send(900_004)).toHaveAttribute('href', /^https:\/\/wa\.me\//);
    await expect(page.getByTestId(TID.reminders.sent(key(900_003)))).toBeVisible();
    await shot(page, 'reminders-api-1440');

    // a reload: GET delivery on load brings the statuses back (read; a failed one with «إعادة الإرسال»)
    const failedLog = [...m.delivery.keys()].at(-1)!;
    m.delivery.set(logId, { ...sent, status: 'read' });
    m.delivery.set(failedLog, { ...m.delivery.get(failedLog)!, status: 'failed' });
    await page.setViewportSize(PHONE);
    await page.reload();
    await expect(chip).toContainText('تمت القراءة');
    const failed = page.getByTestId(WA_TID.status(key(900_001)));
    await expect(failed).toContainText('تعذّر الإرسال');
    expect(m.calls.some((c) => c.path.startsWith(`${API.reminders.delivery}?logIds=`))).toBe(true);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'reminders-api-390');
    // the row's own «إعادة الإرسال» resends a failed message (force: never «recently sent»); the chip has no second one
    await expect(page.getByTestId(`${WA_TID.status(key(900_001))}-resend`)).toHaveCount(0);
    await expect(send(900_001)).toContainText('إعادة الإرسال');
    await send(900_001).click();
    await expect(failed).toContainText('قيد الإرسال');
    expect(sends(m).filter((c) => c.body['studentId'] === 900_001).at(-1)!.body['force']).toBe(true);
    expect(w.errors.filter((e) => !/409/.test(e))).toEqual([]);
    await done(ctx);
  });

  test('the login link dialog: «إرسال عبر واتساب» sends a NEW link through the center\'s number; QR, copy and wa.me stay', async ({ browser }) => {
    const m = activeMock();
    m.portal = true;
    const { page, ctx, w } = await staffPage(browser, 'owner', m, PHONE);
    await installStream(ctx, m);
    await page.goto(`${center.url}/m/student/${studentId}`);
    await page.getByTestId(TID.form.tab('portal')).click();
    await page.getByTestId(TID.portalAdmin.link(0)).click();
    const dialog = page.getByRole('dialog');
    const firstUrl = await dialog.getByTestId(TID.portalAdmin.linkUrl).textContent();
    await expect(dialog.getByTestId(TID.portalAdmin.linkQr)).toBeVisible();
    await expect(dialog.getByTestId(`${TID.portalAdmin.linkWhatsapp}-open`)).toHaveAttribute('href', /^https:\/\/wa\.me\//);
    await dialog.getByTestId(TID.portalAdmin.linkWhatsapp).click();
    const chip = dialog.getByTestId(WA_TID.status(`portal_link:${studentId}:${guardian.e164}`));
    await expect(chip).toContainText('قيد الإرسال');
    expect(m.calls.filter((c) => c.path === '/api/portal-admin/links').map((c) => c.body['send'])).toEqual([undefined, true]);
    // the new link replaced the one shown (QR and text follow it)
    await expect(dialog.getByTestId(TID.portalAdmin.linkUrl)).not.toHaveText(firstUrl!);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'login-link-sent-390');
    expect(w.errors).toEqual([]);
    await done(ctx);
  });

  test('the attendance sheet: a saved absence and saved marks send through the center\'s number; the compact chips', async ({ browser }) => {
    // a real session of today with one absence and one present student with marks (the API's own fixtures)
    const today = cairoToday();
    const grade = (await centerApi.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await centerApi.search('payment-plan', { domain: ['type', '=', 'monthly'], limit: 1, fields: ['id'] })).records[0]!;
    const subject = await centerApi.post<{ id: number }>(API.m('subject'), { nameAr: 'الفيزياء' });
    const teacher = await centerApi.post<{ id: number }>(API.m('teacher'), { nameAr: 'سامح فؤاد', title: 'mr' });
    const daily = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
    const group = await centerApi.post<{ id: number }>(API.m('group'), {
      name: 'فيزياء الثالث الثانوي', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20, startDate: today, schedule: daily,
    });
    const present = await centerApi.post<{ id: number }>(API.m('student'), { nameAr: 'نور الدين سامي', gradeId: grade.id, guardianPhone: uniqueMobile().local, phone: uniqueMobile().local });
    await centerApi.post(API.groups.enroll(group.id), { studentIds: [studentId, present.id] });
    const sessions = await centerApi.search<{ date: string }>('session', { domain: and(['groupId', '=', group.id], ['date', '=', today]), fields: ['date'], limit: 1 });
    const sessionId = sessions.records[0]!.id;
    await centerApi.put(API.attendance.save(sessionId), { marks: [{ studentId, status: 'absent' }, { studentId: present.id, status: 'present', recitation: 8 }] });

    const m = activeMock();
    const { page, ctx, w } = await staffPage(browser, 'owner', m);
    await installStream(ctx, m);
    await page.goto(`${center.url}/attendance/${sessionId}`);
    const absenceBtn = page.getByTestId(TID.attendance.whatsapp(studentId));
    await expect(absenceBtn).toHaveAttribute('data-wa-send', 'api');
    await absenceBtn.click();
    const absenceChip = page.getByTestId(WA_TID.status(reminderKey('absence', studentId, sessionId)));
    await expect(absenceChip).toHaveAttribute('data-wa-state', /accepted|pending/);
    await expect(absenceBtn).toHaveAttribute('data-sent', 'yes');
    const toGuardian = page.getByTestId(TID.attendance.resultGuardian(present.id));
    await expect(toGuardian).toHaveAttribute('data-wa-send', 'api');
    await toGuardian.click();
    await expect(page.getByTestId(WA_TID.status(reminderKey('result', present.id, sessionId)))).toBeVisible();
    expect(sends(m).map((c) => `${c.body['kind']}:${c.body['studentId']}`)).toEqual([`absence:${studentId}`, `result:${present.id}`]);
    expect(sends(m).every((c) => !('message' in c.body) && !('phone' in c.body))).toBe(true);
    expect(logs(m)).toEqual([]);
    // the stream moves the absence's chip
    const first = [...m.delivery.entries()][0]!;
    m.stream.push({ messageId: first[1].messageId, logId: first[0], status: 'read' });
    await expect(absenceChip).toHaveAttribute('data-wa-state', 'read', { timeout: 20_000 });
    await shot(page, 'attendance-api-1440');
    await page.setViewportSize(PHONE);
    await page.reload();
    await expect(absenceChip).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'attendance-api-390');
    expect(w.errors).toEqual([]);
    await done(ctx);
  });

  test('the invariant: a center the platform has not listed sees exactly today\'s flow (the REAL boot)', async ({ browser }) => {
    const m = createMock();
    m.available = false;
    m.absences = [absence(studentId, 'مريم خالد عبد الله', guardian.e164)];
    const { page, ctx, w } = await freshPage(browser, { platform: t.platformUrl });
    // only the absences and the log are answered here: the boot and everything else are the real API's
    await ctx.route((url) => url.pathname === API.reminders.absences || url.pathname === API.reminders.log, (route) => handleSend(route, m));
    await stubWhatsApp(page);
    await signInUi(page, center.url, center.ownerPhone, center.ownerPassword);
    const boot = await (await page.request.get(`${center.url}${API.boot}`)).json() as Record<string, unknown>;
    expect(boot).not.toHaveProperty('whatsapp');
    await page.goto(`${center.url}/settings/center/identity`);
    await expect(page.getByTestId('settings-tab-identity')).toBeVisible();
    await expect(page.getByTestId('settings-tab-whatsapp-business')).toHaveCount(0);
    await page.goto(`${center.url}/reminders`);
    const key = reminderKey('absence', studentId, 77);
    const send = page.getByTestId(TID.reminders.send(key));
    await expect(send).toHaveAttribute('href', /^https:\/\/wa\.me\//);
    await expect(send).not.toHaveAttribute('data-wa-send', /.*/);
    const [popup] = await Promise.all([page.context().waitForEvent('page'), send.click()]);
    await popup.waitForURL(/^https:\/\/wa\.me\//);
    await popup.close();
    await expect.poll(() => logs(m).length).toBe(1);
    await expect(page.getByTestId(TID.reminders.sent(key))).toContainText('أُرسلت');
    const forbidden = w.requests.filter((r) => /\/api\/whatsapp\/|\/api\/reminders\/(send|delivery)|\/i18n\/whatsapp\//.test(new URL(r.url).pathname));
    expect(forbidden).toEqual([]);
    expect(w.errors).toEqual([]);
    await done(ctx);
  });
});

/* ================================================================ B. the real API (M1 + M2 + the fake Meta Graph) */

test.describe('B. the real API and the fake Meta Graph (E2E_WA_API=1; for the integrator)', () => {
  test.skip(!REAL, 'needs M1 / M2 merged and the API on WA_GRAPH_URL = the fake Meta Graph (apps/api/test/fakes/fake-meta-graph.ts)');
  // leave nothing behind: the connection goes (its route frees the fake's number for the next part B) and the center
  // leaves the platform's list (the console test of the next run expects only its own center there)
  test.afterAll(async () => {
    if (!REAL || !center) return;
    await centerApi.raw('DELETE', WA_PATHS.settings).catch(() => undefined);
    await setPlatformSetting<WhatsappPlatformSetting>(await ownerApi(t), 'whatsapp', (v) => ({ ...v, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId) }));
  });

  test('connect the fake account, receiving, approved templates, the notice, «تفعيل», then one absence reaches «تم التسليم»', async ({ browser }) => {
    const owner = await ownerApi(t);
    await setPlatformSetting<WhatsappPlatformSetting>(owner, 'whatsapp', (v) => ({ ...v, tenantIds: [...new Set([...v.tenantIds, center.tenantId])] }));
    const { FAKE_META_ACCOUNT: acct } = await import('../apps/api/test/fakes/fake-meta-graph.js');
    const { page, ctx, w } = await staffPage(browser, 'owner', null);
    await page.goto(`${center.url}/settings/center/whatsapp-business`);
    await page.getByTestId(WA_TID.field('phoneNumberId')).fill(acct.phoneNumberId);
    await page.getByTestId(WA_TID.field('wabaId')).fill(acct.wabaId);
    await page.getByTestId(WA_TID.field('appId')).fill(acct.appId);
    await page.getByTestId(WA_TID.field('token')).fill(acct.token);
    await page.getByTestId(WA_TID.field('appSecret')).fill(acct.appSecret);
    await page.getByTestId(WA_TID.test).click();
    await expect(page.getByTestId(WA_TID.testResult)).toHaveAttribute('data-ok', 'true');
    await page.getByTestId(WA_TID.save).click();
    await expect(page.getByTestId(`${WA_TID.field('token')}-saved`)).toBeVisible();
    await page.getByTestId(WA_TID.webhookAuto).click();
    await expect(page.getByTestId(`${WA_TID.webhookUrl}-state`)).toHaveAttribute('data-verified', 'true');
    await page.getByTestId(WA_TID.templatesSubmit).click();
    await expect.poll(async () => {
      await page.getByTestId(WA_TID.templatesSync).click();
      return page.getByTestId(WA_TID.template('absence')).getAttribute('data-status');
    }, { timeout: 30_000 }).toBe('approved');
    await page.getByTestId(`${WA_TID.acceptNotice}-agree`).check();
    await page.getByTestId(WA_TID.acceptNotice).click();
    await page.getByTestId(WA_TID.enable).check();
    await page.getByTestId(WA_TID.save).click();
    await page.getByTestId(WA_TID.confirmEnable).click();
    await expect(page.getByTestId(`${WA_TID.section}-state`)).toHaveAttribute('data-conn', 'on');

    // a saved absence of today (the API's own fixtures, as the attendance sheet test of A), sent with one click from the
    // sheet through the real M2 → M1's outbox → the fake Meta, whose signed status webhooks move the chip to «تم التسليم»
    const today = cairoToday();
    const grade = (await centerApi.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await centerApi.search('payment-plan', { domain: ['type', '=', 'monthly'], limit: 1, fields: ['id'] })).records[0]!;
    const subject = await centerApi.post<{ id: number }>(API.m('subject'), { nameAr: 'الكيمياء' });
    const teacher = await centerApi.post<{ id: number }>(API.m('teacher'), { nameAr: 'هشام عادل', title: 'mr' });
    const daily = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '19:00', end: '21:00' }));
    const group = await centerApi.post<{ id: number }>(API.m('group'), {
      name: 'كيمياء الثالث الثانوي', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20, startDate: today, schedule: daily,
    });
    await centerApi.post(API.groups.enroll(group.id), { studentIds: [studentId] });
    const sessions = await centerApi.search<{ date: string }>('session', { domain: and(['groupId', '=', group.id], ['date', '=', today]), fields: ['date'], limit: 1 });
    const sessionId = sessions.records[0]!.id;
    await centerApi.put(API.attendance.save(sessionId), { marks: [{ studentId, status: 'absent' }] });
    await page.goto(`${center.url}/attendance/${sessionId}`);
    const absenceBtn = page.getByTestId(TID.attendance.whatsapp(studentId));
    await expect(absenceBtn).toHaveAttribute('data-wa-send', 'api');
    await absenceBtn.click();
    const chip = page.getByTestId(WA_TID.status(reminderKey('absence', studentId, sessionId)));
    await expect(chip).toHaveAttribute('data-wa-state', /pending|accepted|sent|delivered/);
    await expect(chip).toHaveAttribute('data-wa-state', /delivered|read/, { timeout: 60_000 });
    // after a reload the sheet's own lastWa brings the chip back (the tab's memory aside: another tab sees it too)
    const other = await ctx.newPage();
    await other.goto(`${center.url}/attendance/${sessionId}`);
    await expect(other.getByTestId(WA_TID.status(reminderKey('absence', studentId, sessionId)))).toHaveAttribute('data-wa-state', /delivered|read/);
    await other.close();
    expect(w.errors).toEqual([]);
    await done(ctx);
  });
});
