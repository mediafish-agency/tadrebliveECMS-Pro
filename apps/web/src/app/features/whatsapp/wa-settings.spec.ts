/**
 * W1 (Phase 5) «واتساب للأعمال» settings: the write-only secrets (never prefilled, sent only when typed), the field
 * rules (the same as the API's zod schema), the processor notice and the ACTIVATION LOCK (notice + token + phone —
 * refused here without a request; the API's 409 reloads), the templates' rows and states, the setup steps, the test's
 * answer, and every action of the store (one at a time; the boot reloads when its flags may follow).
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subject } from 'rxjs';
import {
  WA_ERRORS, WA_LIMITS, WA_PATHS, WA_TEMPLATE_KINDS, WA_TEMPLATE_SET_VERSION, WaSettingsWriteSchema, WHATSAPP_PROCESSOR_NOTICE,
  type WaSettingsDto, type WaTemplateDto, type WaTemplatesResponse, type WaTestResult,
} from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { WaWebhookBlock } from './settings/wa-webhook-block';
import { WaSettingsApi } from './wa-settings-api';
import {
  APP_SECRET_RE, META_ID_RE, TOKEN_RE, canEnable, canTest, connState, enableNeeds, firstFailedCheck, noticeState, sendTemplatesApproved, settingsForm,
  settingsProblems, settingsWrite, setupSteps, templateRows, templateSummary, testFailure, testFailureText, testRequest, tierCount,
} from './wa-settings.model';
import { WaSettingsStore } from './wa-settings.store';

const TOKEN = 'EAAGm0PX4ZCpsBAKZB1234567890abcdefXYZ';
const SECRET = '0123456789abcdef0123456789abcdef';

function dto(patch: Partial<WaSettingsDto> = {}): WaSettingsDto {
  return {
    configured: false, enabled: false, active: false, phoneNumberId: null, wabaId: null, appId: null, hasToken: false, tokenHint: null, tokenExpiresAt: null,
    appSecretSet: false, displayPhone: null, verifiedName: null, quality: null, tier: null, registered: null,
    webhook: { url: null, verifyToken: null, verifiedAt: null, subscribedAt: null, lastEventAt: null },
    otpEnabled: false, autoAbsence: false, autoAbsenceDelayMin: 15, autoResults: false, autoResultsDelayMin: 30, autoExams: false, autoToStudents: false,
    chatEnabled: false, readReceipts: false, dailyCap: 1000, sentToday: 0,
    notice: { version: null, current: WHATSAPP_PROCESSOR_NOTICE.version, acceptedAt: null, acceptedBy: null }, canAcceptNotice: true,
    pausedReason: null, pausedAt: null, lastTest: null, ...patch,
  };
}
/** credentials saved (a test passed and they were sealed) */
const connected = (patch: Partial<WaSettingsDto> = {}) => dto({
  configured: true, phoneNumberId: '109876543210987', wabaId: '209876543210987', appId: '309876543210987', hasToken: true, tokenHint: 'f0aB',
  appSecretSet: true, displayPhone: '+20 100 123 4567', verifiedName: 'مركز النور', quality: 'GREEN', tier: 'TIER_1K', registered: true,
  webhook: { url: 'https://ecms.tadreb.live/api/public/wa/hook/k'.padEnd(80, 'x'), verifyToken: 'vt-123', verifiedAt: null, subscribedAt: null, lastEventAt: null },
  ...patch,
});
const accepted = (patch: Partial<WaSettingsDto> = {}) => connected({
  notice: { version: WHATSAPP_PROCESSOR_NOTICE.version, current: WHATSAPP_PROCESSOR_NOTICE.version, acceptedAt: '2026-10-15T08:00:00Z', acceptedBy: 'مالك المركز' }, ...patch,
});
const tpl = (kind: WaTemplateDto['kind'], status: WaTemplateDto['status'], patch: Partial<WaTemplateDto> = {}): WaTemplateDto => ({
  kind, language: 'ar', name: `ecms_${kind}_v1`, setVersion: 1, category: kind === 'otp' ? 'AUTHENTICATION' : 'UTILITY', status, reason: null,
  categoryChangedTo: null, metaId: '1', updatedAt: '2026-10-15T08:00:00Z', ...patch,
});

describe('the form: write-only secrets, only what changed', () => {
  it('the token and the App Secret are never prefilled, even when saved; the ids are', () => {
    const f = settingsForm(connected());
    expect(f.token).toBe('');
    expect(f.appSecret).toBe('');
    expect(f.phoneNumberId).toBe('109876543210987');
    expect(settingsWrite(f, connected())).toEqual({});
  });

  it('a secret is sent only when typed (trimmed); ids only when changed; flags and numbers as changed', () => {
    const s = connected();
    const f = settingsForm(s);
    expect(settingsWrite({ ...f, token: `  ${TOKEN} ` }, s)).toEqual({ token: TOKEN });
    expect(settingsWrite({ ...f, appSecret: SECRET }, s)).toEqual({ appSecret: SECRET });
    expect(settingsWrite({ ...f, wabaId: ' 209876543210000 ' }, s)).toEqual({ wabaId: '209876543210000' });
    expect(settingsWrite({ ...f, appId: '' }, s)).toEqual({}); // clearing is «إلغاء الربط», never a PUT
    expect(settingsWrite({ ...f, autoAbsence: true, autoAbsenceDelayMin: 20, dailyCap: 300, chatEnabled: true }, s))
      .toEqual({ autoAbsence: true, autoAbsenceDelayMin: 20, dailyCap: 300, chatEnabled: true });
    expect(settingsWrite({ ...f, dailyCap: null }, s)).toEqual({});
  });

  it('the field rules are the API\'s (WaSettingsWriteSchema accepts what passes here, refuses what fails)', () => {
    const cases: ['id' | 'token' | 'secret', string, boolean][] = [
      ['id', '109876543210987', true], ['id', '1234', false], ['id', '12a45', false], ['id', '1'.repeat(26), false],
      ['token', TOKEN, true], ['token', 'short', false], ['token', `${TOKEN} x`, false],
      ['secret', SECRET, true], ['secret', SECRET.toUpperCase(), true], ['secret', SECRET.slice(1), false], ['secret', `${SECRET.slice(1)}g`, false],
    ];
    for (const [k, v, ok] of cases) {
      const re = k === 'id' ? META_ID_RE : k === 'token' ? TOKEN_RE : APP_SECRET_RE;
      const field = k === 'id' ? 'phoneNumberId' : k === 'token' ? 'token' : 'appSecret';
      expect(re.test(v), `${k} ${v}`).toBe(ok);
      expect(WaSettingsWriteSchema.safeParse({ [field]: v }).success, `schema ${k} ${v}`).toBe(ok);
    }
  });

  it('problems: malformed ids / secrets, delays 0…240, the cap 0…100000 (whole numbers)', () => {
    const f = settingsForm(connected());
    expect(settingsProblems(f)).toEqual([]);
    expect(settingsProblems({ ...f, phoneNumberId: '12x', token: 'bad', appSecret: 'xyz' })).toEqual(['phoneNumberId', 'token', 'appSecret']);
    expect(settingsProblems({ ...f, autoAbsenceDelayMin: WA_LIMITS.autoDelayMaxMin + 1, autoResultsDelayMin: -1, dailyCap: 2.5 }))
      .toEqual(['autoAbsenceDelayMin', 'autoResultsDelayMin', 'dailyCap']);
    expect(settingsProblems({ ...f, dailyCap: null })).toEqual(['dailyCap']);
    expect(settingsProblems({ ...f, dailyCap: 0, autoAbsenceDelayMin: 0 })).toEqual([]);
  });

  it('the test sends what is typed and differs (the saved connection otherwise); it needs every credential somewhere', () => {
    const s = connected();
    const f = settingsForm(s);
    expect(testRequest(f, s)).toEqual({});
    expect(testRequest({ ...f, token: TOKEN, otpEnabled: true }, s)).toEqual({ token: TOKEN });
    expect(canTest(f, s)).toBe(true);
    const fresh = dto();
    const ff = settingsForm(fresh);
    expect(canTest(ff, fresh)).toBe(false);
    const typed = { ...ff, phoneNumberId: '109876543210987', wabaId: '209876543210987', appId: '309876543210987', token: TOKEN };
    expect(canTest(typed, fresh)).toBe(false); // no App Secret
    expect(canTest({ ...typed, appSecret: SECRET }, fresh)).toBe(true);
    expect(canTest({ ...typed, appSecret: 'nope' }, fresh)).toBe(false);
  });
});

describe('the processor notice and the activation lock', () => {
  it('none / accepted / outdated (a newer version) — only the current one opens the switch', () => {
    expect(noticeState(connected())).toBe('none');
    expect(noticeState(accepted())).toBe('accepted');
    expect(noticeState(accepted({ notice: { version: 1, current: 2, acceptedAt: null, acceptedBy: null } }))).toBe('outdated');
  });

  it('«تفعيل» waits for the notice AND a saved token AND a saved phone number id AND the number registered', () => {
    expect(enableNeeds(dto())).toEqual({ notice: false, token: false, phone: false, registered: false });
    expect(canEnable(connected())).toBe(false);
    expect(enableNeeds(accepted({ configured: false, hasToken: false, phoneNumberId: null }))).toEqual({ notice: true, token: false, phone: false, registered: false });
    expect(enableNeeds(accepted({ registered: false }))).toEqual({ notice: true, token: true, phone: true, registered: false });
    expect(canEnable(accepted({ registered: null }))).toBe(false);
    expect(canEnable(accepted({ hasToken: false }))).toBe(false);
    expect(canEnable(accepted({ phoneNumberId: null }))).toBe(false);
    expect(canEnable(accepted({ notice: { version: 1, current: 2, acceptedAt: null, acceptedBy: null } }))).toBe(false);
    expect(canEnable(accepted())).toBe(true);
  });

  it('the state badge: not connected / off / on / paused', () => {
    expect(connState(dto())).toBe('notConfigured');
    expect(connState(connected())).toBe('off');
    expect(connState(accepted({ enabled: true, active: true }))).toBe('on');
    expect(connState(accepted({ enabled: true, pausedReason: 'token_invalid' }))).toBe('paused');
  });
});

describe('the templates', () => {
  it('one row per kind and language of the set, in its order; a kind not submitted yet is «لم يُرسل بعد»', () => {
    const rows = templateRows(null);
    expect(rows.map((r) => `${r.kind}:${r.language}`)).toEqual([...WA_TEMPLATE_KINDS.filter((k) => k !== 'otp').map((k) => `${k}:ar`), 'otp:ar', 'otp:en']);
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(['missing']));
    expect(rows.find((r) => r.kind === 'absence')!.name).toBe(`ecms_absence_v${WA_TEMPLATE_SET_VERSION}`);
  });

  it('every Meta state, its reason, a category change (MARKETING flagged), the current set version first', () => {
    const res: WaTemplatesResponse = {
      setVersion: 1, templates: [
        tpl('absence', 'approved'), tpl('due', 'pending'), tpl('result', 'rejected', { reason: 'INVALID_FORMAT' }), tpl('result_student', 'paused', { reason: 'QUALITY' }),
        tpl('exam', 'approved', { categoryChangedTo: 'MARKETING' }), tpl('exam_student', 'disabled'), tpl('portal_link', 'draft'),
        tpl('contact', 'rejected', { setVersion: 0, name: 'ecms_contact_v0' }), tpl('contact', 'approved'),
        tpl('otp', 'approved'), tpl('otp', 'pending', { language: 'en' }),
      ],
    };
    const by = Object.fromEntries(templateRows(res).map((r) => [`${r.kind}:${r.language}`, r]));
    expect(by['absence:ar']!.status).toBe('approved');
    expect(by['due:ar']!.status).toBe('pending');
    expect(by['result:ar']).toMatchObject({ status: 'rejected', reason: 'INVALID_FORMAT' });
    expect(by['result_student:ar']!.status).toBe('paused');
    expect(by['exam:ar']).toMatchObject({ status: 'approved', marketing: true, categoryChangedTo: 'MARKETING' });
    expect(by['exam_student:ar']!.status).toBe('disabled');
    expect(by['portal_link:ar']!.status).toBe('draft');
    expect(by['contact:ar']).toMatchObject({ status: 'approved', name: 'ecms_contact_v1' });
    expect(by['otp:en']!.status).toBe('pending');
    expect(templateSummary(templateRows(res))).toEqual({ approved: 4, total: 10 });
    expect(sendTemplatesApproved(templateRows(res))).toBe(false);
    const all = { setVersion: 1, templates: (['absence', 'due', 'result', 'result_student', 'exam', 'exam_student', 'portal_link'] as const).map((k) => tpl(k, 'approved')) };
    expect(sendTemplatesApproved(templateRows(all))).toBe(true);
  });

  it('the setup steps follow the saved state', () => {
    expect(setupSteps(dto(), []).map((s) => s.done)).toEqual([false, false, false, false, false]);
    const rows = templateRows({ setVersion: 1, templates: (['absence', 'due', 'result', 'result_student', 'exam', 'exam_student', 'portal_link'] as const).map((k) => tpl(k, 'approved')) });
    const s = accepted({ enabled: true, active: true, webhook: { ...connected().webhook, verifiedAt: '2026-10-15T08:00:00Z' } });
    expect(setupSteps(s, rows).map((x) => `${x.key}:${x.done}`)).toEqual(['creds:true', 'webhook:true', 'templates:true', 'notice:true', 'enable:true']);
    expect(setupSteps({ ...s, pausedReason: 'account_locked' }, rows).find((x) => x.key === 'enable')!.done).toBe(false);
  });
});

describe('the test\'s answer', () => {
  it('Meta\'s messaging tier as a count', () => {
    expect(tierCount('TIER_1K')).toBe(1000);
    expect(tierCount('TIER_250')).toBe(250);
    expect(tierCount('TIER_100K')).toBe(100_000);
    expect(tierCount('TIER_UNLIMITED')).toBe('unlimited');
    expect(tierCount(null)).toBeNull();
    expect(tierCount('UNKNOWN')).toBeNull();
  });

  it('a 4xx refusal with the checks reads as a failed test; anything else is the toast\'s', () => {
    const r = testFailure({ status: 422, error: { statusCode: 422, code: 'wa_test_failed', details: { code: 'wa_scopes_missing', checks: { token: true, scopes: false } } } });
    expect(r).toMatchObject({ ok: false, code: 'wa_scopes_missing', checks: { token: true, scopes: false, appSecret: false, phone: false, waba: false } });
    expect(firstFailedCheck(r!)).toBe('scopes');
    const token = testFailure({ status: 422, error: { code: 'wa_token_invalid' } })!;
    expect(token).toMatchObject({ code: 'wa_token_invalid', checks: { token: false } });
    expect(firstFailedCheck(token)).toBe('token');
    // without the list: the code names the check, the ones before it passed
    const waba = testFailure({ status: 422, error: { code: 'wa_phone_not_in_waba' } })!;
    expect(waba.checks).toEqual({ token: true, scopes: true, appSecret: true, phone: true, waba: false });
    expect(firstFailedCheck(waba)).toBe('waba');
    // valid credentials of a number another center uses: every check passed, none marked failed
    const inUse = testFailure({ status: 409, error: { code: 'wa_phone_in_use' } })!;
    expect(Object.values(inUse.checks).every(Boolean)).toBe(true);
    expect(firstFailedCheck(inUse)).toBeNull();
    // a token of ANOTHER Meta app (production's case): the API's checks — «المفتاح السري للتطبيق» ✓, «رمز الوصول صالح» ✗ —
    // and the apps' names in the message (never an id)
    const otherApp = testFailure({ status: 422, error: { code: 'wa_token_other_app', details: {
      code: 'wa_token_other_app', checks: { token: false, scopes: false, appSecret: true, phone: false, waba: false }, tokenApp: 'tadreb.live', app: 'mediafish',
    } } })!;
    expect(otherApp).toMatchObject({ ok: false, code: 'wa_token_other_app', checks: { appSecret: true, token: false }, details: { tokenApp: 'tadreb.live', app: 'mediafish' } });
    expect(firstFailedCheck(otherApp)).toBe('token');
    expect(testFailureText(otherApp)!.ar).toBe('رمز الوصول صادر لتطبيق آخر (tadreb.live) وليس لهذا التطبيق (mediafish). أنشئ رمزًا جديدًا لمستخدم النظام من إعدادات الأعمال، واختر هذا التطبيق نفسه عند إنشائه.');
    expect(testFailureText(otherApp)!.en).toContain('another app (tadreb.live), not for this app (mediafish)');
    // without the names (Meta did not say them): WA_ERRORS' own text; the test endpoint's answer (details on the result) the same
    const unnamed = testFailure({ status: 422, error: { code: 'wa_token_other_app', details: { code: 'wa_token_other_app', tokenApp: null, app: null } } })!;
    expect(testFailureText(unnamed)).toEqual(WA_ERRORS.wa_token_other_app.message);
    expect(testFailureText({ code: 'wa_token_other_app', details: { tokenApp: null, app: 'mediafish' } })!.ar).toContain('وليس لهذا التطبيق (mediafish)');
    expect(testFailureText({ code: 'wa_app_secret_invalid' })).toEqual(WA_ERRORS.wa_app_secret_invalid.message);
    expect(testFailureText({ code: 'no_such_code' })).toBeNull();
    // R5 Q5: the Meta app of another center — the same (the test passed; WA_ERRORS.wa_app_in_use says why)
    const appInUse = testFailure({ status: 409, error: { code: 'wa_app_in_use' } })!;
    expect(appInUse).toMatchObject({ ok: false, code: 'wa_app_in_use' });
    expect(Object.values(appInUse.checks).every(Boolean)).toBe(true);
    expect(firstFailedCheck(appInUse)).toBeNull();
    // nothing checked (a bare wa_test_failed): no check is blamed
    expect(firstFailedCheck(testFailure({ status: 422, error: { code: 'wa_test_failed' } })!)).toBeNull();
    expect(firstFailedCheck({ ...r!, ok: false, code: 'wa_graph_unavailable', checks: { token: false, scopes: false, appSecret: false, phone: false, waba: false } })).toBeNull();
    expect(testFailure({ status: 503, error: { code: 'wa_graph_unavailable' } })).toBeNull();
    expect(testFailure({ status: 422, error: { code: 'validation' } })).toBeNull();
    expect(testFailure(null)).toBeNull();
  });
});

/* ================================================================ the store over a hand-answered HttpClient */

function harness() {
  const calls: { method: string; url: string; body?: unknown; res: Subject<unknown> }[] = [];
  const req = (method: string) => vi.fn((url: string, body?: unknown) => {
    const res = new Subject<unknown>();
    calls.push({ method, url, body, res });
    return res;
  });
  const http = { get: req('GET'), post: req('POST'), put: req('PUT'), delete: req('DELETE') };
  const app = { load: vi.fn(async () => undefined) };
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }, { provide: AppContext, useValue: app }, WaSettingsApi, WaSettingsStore] });
  const store = runInInjectionContext(injector, () => injector.get(WaSettingsStore));
  const answer = (i: number, body: unknown) => {
    calls[i]!.res.next(body);
    calls[i]!.res.complete();
  };
  const fail = (i: number, status: number, code: string, details?: Record<string, unknown>) => calls[i]!.res.error({ status, error: { statusCode: status, code, details } });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const line = () => calls.map((c) => `${c.method} ${c.url}`);
  /** load with these settings and templates */
  const loaded = async (s: WaSettingsDto, t: WaTemplatesResponse = { setVersion: 1, templates: [] }) => {
    const p = store.load();
    answer(0, s);
    answer(1, t);
    await p;
  };
  return { store, calls, answer, fail, app, tick, line, loaded };
}

const ok: WaTestResult = {
  ok: true, code: 'ok', checks: { token: true, scopes: true, appSecret: true, phone: true, waba: true }, scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
  tokenExpiresAt: null, phone: { displayPhone: '+20 100 123 4567', verifiedName: 'مركز النور', quality: 'GREEN', tier: 'TIER_1K', registered: false },
};

describe('WaSettingsStore: load and the activation gate', () => {
  it('loads the settings and the templates together; a templates failure leaves the section usable', async () => {
    const h = harness();
    const p = h.store.load();
    expect(h.line()).toEqual([`GET ${WA_PATHS.settings}`, `GET ${WA_PATHS.templates}`]);
    h.answer(0, connected());
    h.fail(1, 500, 'internal');
    await p;
    expect(h.store.settings()!.configured).toBe(true);
    expect(h.store.templatesFailed()).toBe(true);
    expect(h.store.loadFailed()).toBe(false);
  });

  it('«تفعيل» before the notice / without a token or phone never leaves the browser', async () => {
    const h = harness();
    await h.loaded(connected());
    expect(await h.store.save({ ...settingsForm(connected()), enabled: true })).toBe('notice_required');
    expect(h.calls).toHaveLength(2);

    const h2 = harness();
    const noPhone = accepted({ configured: false, hasToken: false, phoneNumberId: null });
    await h2.loaded(noPhone);
    expect(await h2.store.save({ ...settingsForm(noPhone), enabled: true })).toBe('not_configured');
    expect(h2.calls).toHaveLength(2);
    expect(h2.app.load).not.toHaveBeenCalled();

    const h3 = harness();
    const unregistered = accepted({ registered: false });
    await h3.loaded(unregistered);
    expect(await h3.store.save({ ...settingsForm(unregistered), enabled: true })).toBe('unregistered');
    expect(h3.calls).toHaveLength(2);
  });

  it('the API\'s 409 wa_phone_unregistered reloads and says so; a notice published meanwhile is shown on accept', async () => {
    const h = harness();
    await h.loaded(accepted());
    const saved = h.store.save({ ...settingsForm(accepted()), enabled: true });
    h.fail(2, 409, 'wa_phone_unregistered');
    await h.tick();
    expect(h.calls[3]).toMatchObject({ method: 'GET', url: WA_PATHS.settings });
    h.answer(3, accepted({ registered: false }));
    expect(await saved).toBe('unregistered');
    expect(h.store.needs().registered).toBe(false);

    const h2 = harness();
    await h2.loaded(connected());
    const acc = h2.store.acceptNotice();
    h2.fail(2, 409, 'wa_notice_outdated', { current: 2 });
    await h2.tick();
    expect(h2.calls[3]).toMatchObject({ method: 'GET', url: WA_PATHS.settings });
    h2.answer(3, connected({ notice: { version: null, current: 2, acceptedAt: null, acceptedBy: null } }));
    await expect(acc).rejects.toMatchObject({ status: 409 });
    expect(h2.store.settings()!.notice.current).toBe(2);
  });

  it('accept (the current version) → the lock opens → «تفعيل» is sent and the boot reloads', async () => {
    const h = harness();
    await h.loaded(connected());
    const acc = h.store.acceptNotice();
    expect(h.calls[2]).toMatchObject({ method: 'POST', url: WA_PATHS.acceptNotice, body: { version: WHATSAPP_PROCESSOR_NOTICE.version } });
    h.answer(2, accepted());
    await acc;
    expect(h.app.load).toHaveBeenCalledTimes(1); // the notice is part of the boot's flags
    expect(h.store.canEnable()).toBe(true);
    const saved = h.store.save({ ...settingsForm(accepted()), enabled: true });
    expect(h.calls[3]).toMatchObject({ method: 'PUT', url: WA_PATHS.settings, body: { enabled: true } });
    expect(h.store.isBusy('save')).toBe(true);
    h.answer(3, accepted({ enabled: true, active: true }));
    expect(await saved).toBe('saved');
    expect(h.app.load).toHaveBeenCalledTimes(2); // the send buttons follow at once
    expect(h.store.state()).toBe('on');
    expect(h.store.busy()).toBeNull();
  });

  it('the API\'s 409 wa_notice_required (a version published meanwhile) reloads and says so', async () => {
    const h = harness();
    await h.loaded(accepted());
    const saved = h.store.save({ ...settingsForm(accepted()), enabled: true });
    h.fail(2, 409, 'wa_notice_required');
    await h.tick();
    expect(h.calls[3]).toMatchObject({ method: 'GET', url: WA_PATHS.settings });
    h.answer(3, accepted({ notice: { version: 1, current: 2, acceptedAt: null, acceptedBy: null } }));
    expect(await saved).toBe('notice_required');
    expect(h.store.notice()).toBe('outdated');
  });

  it('an enabled connection can always be switched off; options alone keep the boot when its flags do not move', async () => {
    const h = harness();
    const on = accepted({ enabled: true, active: true });
    await h.loaded(on);
    const opts = h.store.save({ ...settingsForm(on), autoExams: true, dailyCap: 50 });
    expect(h.calls[2]!.body).toEqual({ autoExams: true, dailyCap: 50 });
    h.answer(2, { ...on, autoExams: true, dailyCap: 50 });
    expect(await opts).toBe('saved');
    expect(h.app.load).not.toHaveBeenCalled();
    const off = h.store.save({ ...settingsForm(h.store.settings()!), enabled: false });
    expect(h.calls[3]!.body).toEqual({ enabled: false });
    h.answer(3, { ...on, enabled: false, active: false });
    expect(await off).toBe('saved');
    expect(h.app.load).toHaveBeenCalledTimes(1);
  });
});

describe('WaSettingsStore: credentials are tested before they are sealed', () => {
  it('new secrets go in the PUT only when typed; a refused test is shown as the test\'s answer, nothing stored', async () => {
    const h = harness();
    await h.loaded(dto());
    const f = { ...settingsForm(dto()), phoneNumberId: '109876543210987', wabaId: '209876543210987', appId: '309876543210987', token: TOKEN, appSecret: SECRET };
    const saved = h.store.save(f);
    expect(h.calls[2]).toMatchObject({ method: 'PUT', body: { phoneNumberId: '109876543210987', wabaId: '209876543210987', appId: '309876543210987', token: TOKEN, appSecret: SECRET } });
    h.fail(2, 422, 'wa_test_failed', { code: 'wa_app_secret_invalid', checks: { token: true, scopes: true, appSecret: false } });
    expect(await saved).toBe('test_failed');
    expect(h.store.test()).toMatchObject({ typed: true, result: { ok: false, code: 'wa_app_secret_invalid' } });
    expect(h.store.settings()!.configured).toBe(false);

    const again = h.store.save(f);
    h.answer(3, connected());
    expect(await again).toBe('saved');
    expect(h.store.test()).toBeNull();
    expect(h.app.load).toHaveBeenCalledTimes(1); // configured: the boot's flags may follow
    // what comes back never holds a secret, and the next form is empty again
    expect(settingsForm(h.store.settings()!)).toMatchObject({ token: '', appSecret: '' });
  });

  it('a save of options with a server error is thrown (the toast says it), not mistaken for a test', async () => {
    const h = harness();
    await h.loaded(connected());
    const saved = h.store.save({ ...settingsForm(connected()), dailyCap: 10 });
    h.fail(2, 422, 'wa_token_invalid');
    await expect(saved).rejects.toMatchObject({ status: 422 });
    expect(h.store.test()).toBeNull();
  });

  it('«اختبار الاتصال» with typed details (nothing sealed, no reload) or with the saved ones (the saved state is read again)', async () => {
    const h = harness();
    await h.loaded(connected());
    const typed = h.store.runTest({ ...settingsForm(connected()), token: TOKEN });
    expect(h.calls[2]).toMatchObject({ method: 'POST', url: WA_PATHS.test, body: { token: TOKEN } });
    h.answer(2, ok);
    expect(await typed).toMatchObject({ typed: true, result: { ok: true } });
    expect(h.calls).toHaveLength(3);

    const saved = h.store.runTest(settingsForm(connected()));
    expect(h.calls[3]!.body).toEqual({});
    h.answer(3, ok);
    await h.tick();
    expect(h.calls[4]).toMatchObject({ method: 'GET', url: WA_PATHS.settings });
    h.answer(4, connected({ registered: false }));
    expect(await saved).toMatchObject({ typed: false });
    expect(h.store.needsRegistration()).toBe(true); // the saved number is not registered: «تسجيل الرقم»
  });

  it('a refused test (4xx with checks) is an answer; Meta unreachable is an error', async () => {
    const h = harness();
    await h.loaded(connected());
    const t = h.store.runTest({ ...settingsForm(connected()), token: TOKEN });
    h.fail(2, 422, 'wa_token_invalid', { checks: { token: false } });
    expect(await t).toMatchObject({ result: { ok: false, code: 'wa_token_invalid' } });
    const u = h.store.runTest({ ...settingsForm(connected()), token: TOKEN });
    h.fail(3, 503, 'wa_graph_unavailable');
    await expect(u).rejects.toMatchObject({ status: 503 });
  });

  it('«تسجيل الرقم» sends the PIN once and keeps nothing of it', async () => {
    const h = harness();
    await h.loaded(connected({ registered: false }));
    const r = h.store.register('123456');
    expect(h.calls[2]).toMatchObject({ method: 'POST', url: WA_PATHS.register, body: { pin: '123456' } });
    h.answer(2, connected({ registered: true }));
    await r;
    expect(h.store.needsRegistration()).toBe(false);
    expect(JSON.stringify(h.store.settings())).not.toContain('123456');
  });
});

describe('WaSettingsStore: receiving, templates, disconnect — one action at a time', () => {
  it('«ضبط الاستقبال تلقائيًا» then the saved state; «تغيير الرابط» takes the new URL', async () => {
    const h = harness();
    await h.loaded(connected());
    const w = h.store.setupWebhook();
    expect(h.calls[2]).toMatchObject({ method: 'POST', url: WA_PATHS.webhook });
    // a second action meanwhile does nothing
    expect(await h.store.rotateHook()).toBeNull();
    h.answer(2, { ok: true, code: 'ok', url: 'u', subscribedAt: '2026-10-15T08:00:00Z', verifiedAt: '2026-10-15T08:00:01Z' });
    await h.tick();
    h.answer(3, connected({ webhook: { ...connected().webhook, verifiedAt: '2026-10-15T08:00:01Z' } }));
    expect(await w).toMatchObject({ ok: true });
    expect(h.store.steps().find((s) => s.key === 'webhook')!.done).toBe(true);
    const r = h.store.rotateHook();
    h.answer(4, connected({ webhook: { ...connected().webhook, url: 'https://ecms.tadreb.live/api/public/wa/hook/new' } }));
    await r;
    expect(h.store.settings()!.webhook.url).toContain('/new');
  });

  it('submit / sync answer the templates; the boot reloads when the approved ones change', async () => {
    const h = harness();
    await h.loaded(connected());
    const s = h.store.submitTemplates();
    expect(h.calls[2]).toMatchObject({ method: 'POST', url: WA_PATHS.templatesSubmit });
    h.answer(2, { setVersion: 1, templates: [tpl('absence', 'pending')] });
    await s;
    expect(h.app.load).not.toHaveBeenCalled();
    const y = h.store.syncTemplates();
    expect(h.calls[3]).toMatchObject({ method: 'POST', url: WA_PATHS.templatesSync });
    h.answer(3, { setVersion: 1, templates: [tpl('absence', 'approved')] });
    await y;
    expect(h.store.summary().approved).toBe(1);
    expect(h.app.load).toHaveBeenCalledTimes(1); // «الغياب» now sends directly
  });

  it('«إلغاء الربط»: DELETE, the saved state and the templates again, the boot back to wa.me', async () => {
    const h = harness();
    await h.loaded(accepted({ enabled: true, active: true }));
    const d = h.store.disconnect();
    expect(h.calls[2]).toMatchObject({ method: 'DELETE', url: WA_PATHS.settings });
    h.answer(2, null);
    await h.tick();
    h.answer(3, dto());
    await h.tick();
    h.answer(4, { setVersion: 1, templates: [] });
    expect(await d).toBe(true);
    expect(h.store.state()).toBe('notConfigured');
    expect(h.app.load).toHaveBeenCalled();
  });
});

describe('the console\'s availability (platform_settings.whatsapp)', () => {
  it('asks before a change takes WhatsApp Business away from centers that had it', async () => {
    const { sameIds, waAvailabilityLosses } = await import('./console-whatsapp.model');
    expect(waAvailabilityLosses({ allCenters: false, tenantIds: [1] }, { allCenters: false, tenantIds: [1, 2] })).toBe('none');
    expect(waAvailabilityLosses({ allCenters: false, tenantIds: [1, 2] }, { allCenters: false, tenantIds: [2] })).toBe('some');
    expect(waAvailabilityLosses({ allCenters: true, tenantIds: [] }, { allCenters: false, tenantIds: [2] })).toBe('all');
    expect(waAvailabilityLosses({ allCenters: false, tenantIds: [1] }, { allCenters: true, tenantIds: [] })).toBe('none');
    expect(sameIds([2, 1], [1, 2])).toBe(true);
    expect(sameIds([1], [1, 2])).toBe(false);
  });
});

describe('«الاستقبال»: an app whose webhook goes to ANOTHER system (wa_app_webhook_in_use)', () => {
  /** The block over a real store and a hand-answered HttpClient; the confirm answers `yes`. */
  function block(yes: boolean) {
    const calls: { method: string; url: string; body?: unknown; res: Subject<unknown> }[] = [];
    const req = (method: string) => vi.fn((url: string, body?: unknown) => {
      const res = new Subject<unknown>();
      calls.push({ method, url, body, res });
      return res;
    });
    const http = { get: req('GET'), post: req('POST'), put: req('PUT'), delete: req('DELETE') };
    const confirm = { ask: vi.fn(async () => yes) };
    const toast = { success: vi.fn(), error: vi.fn() };
    const i18n = { t: (k: string, p?: Record<string, unknown>) => (p ? `${k} ${JSON.stringify(p)}` : k), l: (x: { ar: string }) => x.ar };
    const injector = Injector.create({
      providers: [{ provide: HttpClient, useValue: http }, { provide: AppContext, useValue: { load: vi.fn(async () => undefined) } }, WaSettingsApi, WaSettingsStore,
        { provide: ConfirmService, useValue: confirm }, { provide: Toast, useValue: toast }, { provide: I18nService, useValue: i18n }],
    });
    const store = injector.get(WaSettingsStore);
    const b = runInInjectionContext(injector, () => new WaWebhookBlock()) as unknown as {
      autoError(): string | null; foreignHost(): string | null; auto(): Promise<void>; replace(host: string): Promise<void>;
    };
    const answer = (i: number, body: unknown) => {
      calls[i]!.res.next(body);
      calls[i]!.res.complete();
    };
    return { store, b, calls, answer, confirm, toast, tick: () => new Promise((r) => setTimeout(r, 0)) };
  }
  const REFUSED = { ok: false, code: 'wa_app_webhook_in_use', details: { host: 'odoo.example.com' }, url: 'u', subscribedAt: null, verifiedAt: null };

  async function refusedFirst(yes: boolean) {
    const t = block(yes);
    const load = t.store.load();
    t.answer(0, connected());
    t.answer(1, { setVersion: 1, templates: [] });
    await load;
    const auto = t.b.auto();
    expect(t.calls[2]).toMatchObject({ method: 'POST', url: WA_PATHS.webhook, body: {} });
    t.answer(2, REFUSED);
    await t.tick();
    t.answer(3, connected());
    await auto;
    return t;
  }

  it('the refusal names the host (WA_ERRORS\' text, {host} filled) and offers «استبدال العنوان» — no other refusal does', async () => {
    const t = await refusedFirst(true);
    expect(t.b.autoError()).toBe(WA_ERRORS.wa_app_webhook_in_use.message.ar.replace('{host}', 'odoo.example.com'));
    expect(t.b.autoError()).toContain('odoo.example.com');
    expect(t.b.foreignHost()).toBe('odoo.example.com');
    expect(t.toast.success).not.toHaveBeenCalled();
    t.store.webhookResult.set({ ok: false, code: 'wa_graph_unavailable' });
    expect(t.b.foreignHost()).toBeNull();
  });

  it('«استبدال العنوان»: asked first, naming the host; confirmed → the setup again with replace: true, then done', async () => {
    const t = await refusedFirst(true);
    const r = t.b.replace('odoo.example.com');
    await t.tick();
    expect(t.confirm.ask).toHaveBeenCalledWith(expect.objectContaining({ message: 'whatsapp.webhook.replaceMessage {"host":"odoo.example.com"}', danger: true }));
    expect(t.calls[4]).toMatchObject({ method: 'POST', url: WA_PATHS.webhook, body: { replace: true } });
    t.answer(4, { ok: true, code: 'ok', url: 'u', subscribedAt: '2026-10-17T08:00:00Z', verifiedAt: '2026-10-17T08:00:01Z' });
    await t.tick();
    t.answer(5, connected({ webhook: { ...connected().webhook, verifiedAt: '2026-10-17T08:00:01Z' } }));
    await r;
    expect(t.toast.success).toHaveBeenCalledWith('whatsapp.webhook.replaced');
    expect(t.b.autoError()).toBeNull();
    expect(t.b.foreignHost()).toBeNull();
  });

  it('«استبدال العنوان» cancelled: nothing is sent', async () => {
    const t = await refusedFirst(false);
    await t.b.replace('odoo.example.com');
    expect(t.confirm.ask).toHaveBeenCalledTimes(1);
    expect(t.calls).toHaveLength(4);
    expect(t.b.foreignHost()).toBe('odoo.example.com');
  });
});
