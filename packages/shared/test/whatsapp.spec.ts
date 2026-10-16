/**
 * Phase 5's shared contract (wa-0, docs/CONTRACTS.md «Phase 5 — step 0 wa-0»): the template set obeys Meta's rules and
 * maps every parameter from REMINDER_PLACEHOLDERS, sanitizeParam, the Graph payload builders, the availability and send
 * modes, the status rank, the permissions and their seeded roles, the platform setting, the notice, the validators,
 * the lazy paths, the stream events and mediaHref.
 */
import { describe, expect, it } from 'vitest';
import {
  API, CHAT_PATHS, ChatPatchSchema, ChatSendSchema, ChatStartSchema, DEFAULT_PLATFORM_SETTINGS, FILES_PATH_PREFIX, NOTIF_KINDS, NOTIF_STREAM_EVENTS,
  REMINDER_KINDS, ReminderDeliveryQuerySchema, ReminderSendSchema, SEEDED_ROLES, SPECIAL_PERMS, WA_ERRORS, waTokenOtherAppMessage, WA_HOOK_KEY_RE, WA_HOOK_PATH_PREFIX, WA_LIMITS,
  WA_PATHS, WA_SEND_KINDS, WA_STATUS_RANK, WA_TEMPLATE_KINDS, WA_TEMPLATE_SET, WA_TEMPLATE_SET_V1, WA_EMPTY_PARAM, WA_NO_MARK, WHATSAPP_PROCESSOR_NOTICE,
  WaSettingsWriteSchema, WaTestSchema, absenceReminderVars, absoluteMediaUrl, canManageWhatsApp, canReadChat, canReplyChat, dueReminderVars,
  examReminderVars, isUtilityTemplate, mediaHref, otpTemplateMessage, parsePlatformSetting, renderTemplateBody, renderWhatsappNotice,
  resultReminderVars, sanitizeParam, templateMessage, templateParams, templateRuleViolations, templateSubmissions, unmappedTemplateParams,
  waAllLink, waHookUrl, waSendMode, waStatusMax, whatsappAvailableFor, type PermUser, type WaBootFlags, type WaUtilityTemplateDef,
} from '../src/index.js';

const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions;
const user = (roles: string[], perms: string[], isOwner = false): PermUser => ({ isOwner, roles, perms });
const utility = (kind: keyof typeof WA_TEMPLATE_SET) => WA_TEMPLATE_SET[kind] as WaUtilityTemplateDef;

describe('the template set v1', () => {
  it('has one template per kind, named ecms_<kind>_v1, UTILITY Arabic except the AUTHENTICATION otp (Arabic + English)', () => {
    expect(Object.keys(WA_TEMPLATE_SET_V1).sort()).toEqual([...WA_TEMPLATE_KINDS].sort());
    for (const kind of WA_TEMPLATE_KINDS) {
      const def = WA_TEMPLATE_SET_V1[kind];
      expect(def.kind).toBe(kind);
      expect(def.name).toBe(`ecms_${kind}_v1`);
      if (kind === 'otp') {
        expect(def.category).toBe('AUTHENTICATION');
        expect(def.languages).toEqual(['ar', 'en']);
      } else {
        expect(def.category).toBe('UTILITY');
        expect(def.languages).toEqual(['ar']);
      }
    }
  });

  it('every template obeys Meta\'s rules (no parameter at either end, none adjacent, names, length, words, examples)', () => {
    for (const kind of WA_TEMPLATE_KINDS) expect(templateRuleViolations(WA_TEMPLATE_SET[kind]), kind).toEqual([]);
  });

  it('the rule checker catches each broken rule', () => {
    const base = utility('absence');
    const broken = (body: string, params = base.params) => templateRuleViolations({ ...base, body, params });
    expect(broken('{{student}} غاب اليوم عن الحصة مع أن الحصة كانت مهمة جدًا {{group}} {{day}} {{date}} {{time}} {{center}} نص')).toContain('starts with a parameter');
    expect(broken(`${base.body}\nإدارة {{center}}.`).some((v) => v.startsWith('parameter center used'))).toBe(true);
    expect(broken(base.body.replace('الموافق ', ''))).toContain('adjacent parameters');
    expect(broken(base.body.replace(SIGN_OFF_TAIL, '.'))).toContain('ends with a parameter');
    expect(broken(`${base.body}\n\n\nنص`)).toContain('three newlines in a row');
    expect(broken(base.body + 'ا'.repeat(1024)).some((v) => v.startsWith('too long'))).toBe(true);
    expect(broken('غاب {{student}} و{{group}} و{{day}} و{{date}} و{{time}} و{{center}} اليوم')).toContainEqual(expect.stringMatching(/^too few words/));
    expect(broken(base.body.replace('{{student}}', '{{Student}}')).some((v) => v.startsWith('parameter name: Student'))).toBe(true);
    expect(templateRuleViolations({ ...base, name: 'Absence-V1' })).toContain('name: Absence-V1');
  });

  it('maps every parameter of the reminder kinds from REMINDER_PLACEHOLDERS', () => {
    for (const kind of REMINDER_KINDS) expect(unmappedTemplateParams(kind), kind).toEqual([]);
  });

  it('is Egyptian MSA: no colloquial word, the glossary\'s terms', () => {
    const all = WA_TEMPLATE_KINDS.map((k) => WA_TEMPLATE_SET[k]).filter(isUtilityTemplate).map((d) => d.body).join('\n');
    for (const bad of ['مش ', 'اللي', 'عشان', 'دلوقتي', 'الموبايل', 'الكورس', 'السنتر', 'امتحان']) expect(all, bad).not.toContain(bad);
    expect(utility('absence').body).toContain('ولي أمر الطالب');
    expect(utility('result').body).toContain('التسميع');
    expect(utility('exam').body).toContain('التقدير');
  });

  it('portal_link carries the link in the BODY (its #t= fragment survives)', () => {
    const def = utility('portal_link');
    expect(def.params.map((p) => p.name)).toEqual(['center', 'link']);
    const params = templateParams('portal_link', { center: 'مركز النور', link: 'https://alnour.ecms.tadreb.live/portal/login#t=abc' });
    expect(renderTemplateBody(def, params)).toContain('https://alnour.ecms.tadreb.live/portal/login#t=abc');
  });
});

/** The sign-off's words after {{center}} (removed to test the end rule). */
const SIGN_OFF_TAIL = '، وتمنياتنا لكم بالتوفيق.';

describe('parameter values', () => {
  it('sanitizeParam: no newline / tab / space run, trimmed, capped, never empty', () => {
    expect(sanitizeParam('التسميع: 9 من 10 (ممتاز)\nالواجب: 8 من 10')).toBe('التسميع: 9 من 10 (ممتاز) - الواجب: 8 من 10');
    expect(sanitizeParam('  a\t\tb   c  ')).toBe('a - b c');
    expect(sanitizeParam('a\r\n\r\nb')).toBe('a - b');
    expect(sanitizeParam('')).toBe(WA_EMPTY_PARAM);
    expect(sanitizeParam(null)).toBe(WA_EMPTY_PARAM);
    expect(sanitizeParam(' \n ')).toBe(WA_EMPTY_PARAM);
    expect(sanitizeParam(18)).toBe('18');
    const long = sanitizeParam('ب'.repeat(400));
    expect(long).toHaveLength(300);
    expect(long.endsWith('…')).toBe(true);
    for (const v of ['x\ny', 'a    b', '\tq']) expect(sanitizeParam(v)).not.toMatch(/[\n\t]| {2,}/);
  });

  it('templateParams from the reminder vars: absence, due, result (marks split; a missing mark «لم تُرصد»), exam', () => {
    const absence = templateParams('absence', absenceReminderVars({ studentName: 'يوسف أحمد', guardianName: null, groupName: 'رياضيات', date: '2026-10-03', startTime: '16:00' }, 'مركز النور'));
    expect(absence).toEqual({ student: 'يوسف أحمد', group: 'رياضيات', day: 'السبت', date: '03/10/2026', time: '4:00 م', center: 'مركز النور' });
    expect(Object.keys(templateParams('due', dueReminderVars({ studentName: 'س', guardianName: null, dueNow: 350, overdue: 0, oldestDueDate: '2026-10-01', nextDue: null }, 'م'))))
      .toEqual(['student', 'amount', 'due_date', 'center']);
    const result = templateParams('result', resultReminderVars({
      studentName: 'يوسف', guardianName: null, groupName: 'رياضيات', subject: null, date: '2026-10-03', recitation: { score: 9, max: 10 }, homework: null,
    }, 'https://x/s/t', 'مركز النور'));
    expect(result).toMatchObject({ recitation: '9 من 10', homework: WA_NO_MARK, link: 'https://x/s/t' });
    const exam = templateParams('exam_student', examReminderVars({
      studentName: 'يوسف', guardianName: null, groupName: 'رياضيات', subject: null, examTitle: 'اختبار\nالوحدة', examDate: '2026-10-03', score: 18, max: 20,
    }, 'https://x/s/t', 'مركز النور'));
    expect(exam).toMatchObject({ exam: 'اختبار - الوحدة', score: '18', max: '20', percent: '90%', rating: 'ممتاز' });
    expect(() => templateParams('otp', {})).toThrow();
  });

  it('renderTemplateBody inserts values verbatim in one pass', () => {
    const def = utility('contact');
    expect(renderTemplateBody(def, { center: '$& {{student}}', student: 'يوسف' })).toContain('إدارة $& {{student}} بخصوص الطالب يوسف.');
  });
});

describe('Graph payloads', () => {
  it('a utility submission: named parameters with their examples; a send: the body parameters by name', () => {
    const [sub] = templateSubmissions(utility('absence'));
    expect(sub).toMatchObject({ name: 'ecms_absence_v1', language: 'ar', category: 'UTILITY', parameter_format: 'named' });
    const body = (sub!['components'] as { text: string; example: { body_text_named_params: { param_name: string }[] } }[])[0]!;
    expect(body.example.body_text_named_params.map((p) => p.param_name)).toEqual(['student', 'group', 'day', 'date', 'time', 'center']);
    const msg = templateMessage(utility('due'), { student: 'س', amount: '350 جنيه', due_date: '01/10/2026', center: 'م' });
    expect(msg).toMatchObject({ name: 'ecms_due_v1', language: { code: 'ar' } });
    expect((msg['components'] as { parameters: { parameter_name: string }[] }[])[0]!.parameters.map((p) => p.parameter_name)).toEqual(['student', 'amount', 'due_date', 'center']);
  });

  it('the otp: two submissions (ar, en) with the security text, a 5-minute footer and COPY_CODE; the send carries the code twice', () => {
    const subs = templateSubmissions(WA_TEMPLATE_SET.otp);
    expect(subs.map((s) => s['language'])).toEqual(['ar', 'en']);
    expect(JSON.stringify(subs[0])).toContain('"code_expiration_minutes":5');
    expect(JSON.stringify(subs[0])).toContain('"otp_type":"COPY_CODE"');
    const msg = JSON.stringify(otpTemplateMessage('123456', 'en'));
    expect(msg.match(/123456/g)).toHaveLength(2);
  });
});

describe('availability, modes, statuses', () => {
  it('whatsappAvailableFor and the platform setting (default: no center)', () => {
    expect(DEFAULT_PLATFORM_SETTINGS.whatsapp).toEqual({ allCenters: false, tenantIds: [] });
    expect(whatsappAvailableFor({ allCenters: false, tenantIds: [3] }, 3)).toBe(true);
    expect(whatsappAvailableFor({ allCenters: false, tenantIds: [3] }, 4)).toBe(false);
    expect(whatsappAvailableFor({ allCenters: true, tenantIds: [] }, 4)).toBe(true);
    expect(parsePlatformSetting('whatsapp', { allCenters: false, tenantIds: [1, 1] })).toBeNull();
    expect(parsePlatformSetting('whatsapp', { allCenters: false, tenantIds: [1, 2] })).toEqual({ allCenters: false, tenantIds: [1, 2] });
  });

  it('waSendMode: link unless active and that kind is api', () => {
    const flags: WaBootFlags = { available: true, active: true, paused: false, chat: false, kinds: { ...waAllLink(), absence: 'api' } };
    expect(waSendMode(flags, 'absence')).toBe('api');
    expect(waSendMode(flags, 'due')).toBe('link');
    expect(waSendMode({ ...flags, active: false }, 'absence')).toBe('link');
    expect(waSendMode(undefined, 'absence')).toBe('link');
    expect(Object.keys(waAllLink()).sort()).toEqual([...WA_SEND_KINDS].sort());
  });

  it('the status only moves up the rank; failed beats all', () => {
    expect(waStatusMax('read', 'sent')).toBe('read');
    expect(waStatusMax('sent', 'delivered')).toBe('delivered');
    expect(waStatusMax('read', 'failed')).toBe('failed');
    expect(waStatusMax('accepted', 'pending')).toBe('accepted');
    const ranks = Object.values(WA_STATUS_RANK);
    expect(new Set(ranks).size).toBe(ranks.length);
  });

  it('every error has a status and both languages; the limits the plan fixed', () => {
    for (const [code, e] of Object.entries(WA_ERRORS)) {
      expect(e.status, code).toBeGreaterThanOrEqual(400);
      expect(e.message.ar.length, code).toBeGreaterThan(5);
      expect(e.message.en.length, code).toBeGreaterThan(5);
    }
    // wa_token_other_app: the named variant without names IS WA_ERRORS' text; names fill in, never an id
    expect(waTokenOtherAppMessage(null)).toEqual(WA_ERRORS.wa_token_other_app.message);
    expect(waTokenOtherAppMessage({ tokenApp: ' ', app: '' })).toEqual(WA_ERRORS.wa_token_other_app.message);
    expect(waTokenOtherAppMessage({ tokenApp: 'tadreb.live', app: 'mediafish' }).ar).toMatch(/^رمز الوصول صادر لتطبيق آخر \(tadreb\.live\) وليس لهذا التطبيق \(mediafish\)\. /);
    expect(WA_LIMITS).toMatchObject({ windowHours: 24, dailyCapDefault: 1000, pairSpacingSec: 6, recentlySentMin: 10, outboxLeaseSec: 180, outboxMaxAttempts: 3, chatRetentionMonths: 12 });
    expect(WA_LIMITS.autoDelayMin).toEqual({ absence: 15, results: 30, exams: 5 });
  });
});

describe('permissions', () => {
  it('three special permissions; admin gets all three, the front desk reads and replies, teachers nothing', () => {
    for (const p of ['whatsapp:manage', 'chat:read', 'chat:reply']) expect(SPECIAL_PERMS[p]?.ar, p).toBeTruthy();
    expect(role('admin')).toEqual(expect.arrayContaining(['whatsapp:manage', 'chat:read', 'chat:reply']));
    expect(role('secretary')).toEqual(expect.arrayContaining(['chat:read', 'chat:reply']));
    expect(role('secretary')).not.toContain('whatsapp:manage');
    for (const k of ['teacher', 'accountant', 'assistant', 'kiosk']) expect(role(k).filter((p) => p.startsWith('chat:') || p.startsWith('whatsapp:')), k).toEqual([]);
  });

  it('the helpers refuse a teacher-limited user whatever the roles grant; the owner has everything', () => {
    const owner = user([], [], true);
    const secretary = user(['secretary'], role('secretary'));
    const teacher = user(['teacher'], ['*']);
    expect([canManageWhatsApp(owner), canReadChat(owner), canReplyChat(owner)]).toEqual([true, true, true]);
    expect([canManageWhatsApp(secretary), canReadChat(secretary), canReplyChat(secretary)]).toEqual([false, true, true]);
    expect([canManageWhatsApp(teacher), canReadChat(teacher), canReplyChat(teacher)]).toEqual([false, false, false]);
    expect(canReplyChat(user(['x'], ['chat:reply']))).toBe(false); // replying needs reading
    expect(canReadChat(null)).toBe(false);
  });
});

describe('notice, validators, paths, events, media', () => {
  it('the processor notice v1: both languages, {{center}} inserted verbatim', () => {
    expect(WHATSAPP_PROCESSOR_NOTICE.version).toBe(1);
    expect(WHATSAPP_PROCESSOR_NOTICE.body.ar.length).toBe(WHATSAPP_PROCESSOR_NOTICE.body.en.length);
    const ar = renderWhatsappNotice(WHATSAPP_PROCESSOR_NOTICE, 'ar', '$& مركز').join('\n');
    expect(ar).toContain('$& مركز');
    expect(ar).not.toContain('{{center}}');
    expect(ar).toContain('12 شهرًا');
  });

  it('the settings write is strict; credentials are digit ids, a 32-hex secret', () => {
    expect(WaSettingsWriteSchema.safeParse({ phoneNumberId: '1234567890', appSecret: 'a'.repeat(32), dailyCap: 1000 }).success).toBe(true);
    expect(WaSettingsWriteSchema.safeParse({ phoneNumberId: 'abc' }).success).toBe(false);
    expect(WaSettingsWriteSchema.safeParse({ appSecret: 'xyz' }).success).toBe(false);
    expect(WaSettingsWriteSchema.safeParse({ graphUrl: 'https://evil' }).success).toBe(false);
    expect(WaTestSchema.safeParse({ enabled: true }).success).toBe(false);
  });

  it('the send body: the ref rules of /log, a client key; delivery ids', () => {
    const ok = { kind: 'absence', studentId: 3, ref: { sessionId: 9 }, clientKey: 'k'.repeat(20) };
    expect(ReminderSendSchema.safeParse(ok).success).toBe(true);
    expect(ReminderSendSchema.safeParse({ ...ok, ref: {} }).success).toBe(false);
    expect(ReminderSendSchema.safeParse({ ...ok, kind: 'exam' }).success).toBe(false);
    expect(ReminderSendSchema.safeParse({ ...ok, clientKey: 'short' }).success).toBe(false);
    expect(ReminderSendSchema.safeParse({ ...ok, message: 'نص من العميل' }).success).toBe(false); // never the client's text
    expect(ReminderDeliveryQuerySchema.parse({ logIds: '3,1,3' }).logIds).toEqual([3, 1]);
    expect(ReminderDeliveryQuerySchema.safeParse({ logIds: '' }).success).toBe(false);
  });

  it('the inbox bodies: text XOR template (never otp), a start needs a student, a patch needs a field', () => {
    const key = 'c'.repeat(16);
    expect(ChatSendSchema.safeParse({ text: 'السلام عليكم', clientKey: key }).success).toBe(true);
    expect(ChatSendSchema.safeParse({ template: 'contact', studentId: 1, clientKey: key }).success).toBe(true);
    expect(ChatSendSchema.safeParse({ text: 'x', template: 'contact', clientKey: key }).success).toBe(false);
    expect(ChatSendSchema.safeParse({ clientKey: key }).success).toBe(false);
    expect(ChatSendSchema.safeParse({ template: 'otp', clientKey: key }).success).toBe(false);
    expect(ChatStartSchema.safeParse({ phone: '01012345678', clientKey: key }).success).toBe(false);
    expect(ChatStartSchema.parse({ studentId: 1, phone: '01012345678', clientKey: key }).phone).toBe('+201012345678');
    expect(ChatPatchSchema.safeParse({}).success).toBe(false);
    expect(ChatPatchSchema.safeParse({ assignTo: null }).success).toBe(true);
  });

  it('the lazy paths stay out of the initial-bundle API object; only send / delivery are in it', () => {
    const all = JSON.stringify(API);
    for (const p of Object.values(WA_PATHS)) expect(all).not.toContain(p);
    expect(all).not.toContain('/api/chat/');
    expect(API.reminders.send).toBe('/api/reminders/send');
    expect(API.reminders.delivery).toBe('/api/reminders/delivery');
    expect(CHAT_PATHS.messages(4)).toBe('/api/chat/conversations/4/messages');
    expect(waHookUrl('https://ecms.tadreb.live/', 'k'.repeat(43))).toBe(`https://ecms.tadreb.live${WA_HOOK_PATH_PREFIX}${'k'.repeat(43)}`);
    expect(WA_HOOK_KEY_RE.test('A'.repeat(43))).toBe(true);
    expect(WA_HOOK_KEY_RE.test('A'.repeat(42))).toBe(false);
  });

  it('the stream events and the four notification kinds', () => {
    expect(NOTIF_STREAM_EVENTS).toEqual(expect.arrayContaining(['chat', 'wa_status']));
    for (const k of ['whatsapp.paused', 'whatsapp.template_rejected', 'whatsapp.cap_reached', 'whatsapp.quality_low'] as const) expect(NOTIF_KINDS[k].category).toBe('system');
  });

  it('mediaHref: only stored /files/ paths move to the CDN; no base = byte-identical', () => {
    const p = `${FILES_PATH_PREFIX}t3/ab/${'a'.repeat(64)}-640.webp`;
    expect(mediaHref(p, null)).toBe(p);
    expect(mediaHref(p, '')).toBe(p);
    expect(mediaHref(p, 'https://cdn.example.com/')).toBe(`https://cdn.example.com${p}`);
    expect(mediaHref('/api/public/center-logo', 'https://cdn.example.com')).toBe('/api/public/center-logo');
    expect(mediaHref('https://img.youtube.com/x.jpg', 'https://cdn.example.com')).toBe('https://img.youtube.com/x.jpg');
    expect(mediaHref('/files/../etc/passwd', 'https://cdn.example.com')).toBe('/files/../etc/passwd');
    expect(mediaHref(null, 'https://cdn.example.com')).toBeNull();
    expect(absoluteMediaUrl(p, null, 'https://alnour.ecms.tadreb.live')).toBe(`https://alnour.ecms.tadreb.live${p}`);
    expect(absoluteMediaUrl(p, 'https://cdn.example.com', 'https://alnour.ecms.tadreb.live')).toBe(`https://cdn.example.com${p}`);
    expect(absoluteMediaUrl('https://x.test/a.png', null, 'https://o')).toBe('https://x.test/a.png');
    expect(absoluteMediaUrl(null, null, 'https://o')).toBeNull();
  });
});
