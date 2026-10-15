/**
 * W7 (Phase 4) «بوابة الطلاب وأولياء الأمور» in center settings: the form over PortalSettingsDto, what a save sends, and
 * the GATE — the portal is never switched on before the CURRENT processor notice is accepted (refused in the store
 * without a request; the API's 409 reloads); a change of the switch reloads the boot so the student tab follows.
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subject } from 'rxjs';
import { API, DEFAULT_PORTAL_SETTINGS, PORTAL_LIMITS, PORTAL_PROCESSOR_NOTICE, type PortalSettingsDto } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { canEnable, effectiveOtpCap, noOwnNumbers, noticeState, settingsForm, settingsProblems, settingsWrite } from './portal-settings.model';
import { PortalAdminApi } from './portal-admin-api';
import { PortalSettingsStore } from './portal-settings.store';

function dto(patch: Partial<PortalSettingsDto> = {}): PortalSettingsDto {
  return {
    available: true, ...structuredClone(DEFAULT_PORTAL_SETTINGS), allowedStatuses: ['active'], platformOtpCap: 50, otpAvailable: true,
    processorNotice: { current: PORTAL_PROCESSOR_NOTICE.version, acceptedVersion: null, acceptedAt: null, acceptedBy: null },
    privacyNoticeVersion: 1, portalUrl: 'https://demo.ecms.tadreb.live/portal', updatedAt: null, ...patch,
  } as PortalSettingsDto;
}
const accepted = (patch: Partial<PortalSettingsDto> = {}) =>
  dto({ processorNotice: { current: 1, acceptedVersion: 1, acceptedAt: '2026-10-12T08:00:00Z', acceptedBy: 'مالك المركز' }, ...patch });

describe('the settings form', () => {
  it('reads the DTO (statuses in the shared order, every section) and sends only what changed', () => {
    const s = dto({ allowedStatuses: ['graduated', 'active'] });
    const f = settingsForm(s);
    expect(f.allowedStatuses).toEqual(['active', 'graduated']);
    expect(settingsWrite(f, s)).toEqual({});
    expect(settingsWrite({ ...f, showMoney: true, dailyOtpCap: 20 }, s)).toEqual({ showMoney: true, dailyOtpCap: 20 });
    expect(settingsWrite({ ...f, allowedStatuses: ['suspended', 'active'] }, s)).toEqual({ allowedStatuses: ['active', 'suspended'] });
    expect(settingsWrite({ ...f, sections: { ...f.sections, lms: false } }, s)).toEqual({ sections: { ...f.sections, lms: false } });
    // students' own numbers are off by default (0014): switching them on is a change
    expect(settingsWrite({ ...f, enabled: true, allowStudents: true, smsFallback: true }, s)).toEqual({ enabled: true, allowStudents: true, smsFallback: true });
  });

  it('dues and receipts are off by default; at least one status; the cap 0…5000', () => {
    const f = settingsForm(dto());
    expect(f.showMoney).toBe(false);
    expect(settingsProblems(f)).toEqual([]);
    expect(settingsProblems({ ...f, allowedStatuses: [] })).toEqual(['statuses']);
    expect(settingsProblems({ ...f, dailyOtpCap: PORTAL_LIMITS.dailyOtpCapMax + 1 })).toEqual(['cap']);
    expect(settingsProblems({ ...f, dailyOtpCap: null })).toEqual(['cap']);
    expect(settingsProblems({ ...f, dailyOtpCap: 2.5 })).toEqual(['cap']);
    expect(settingsProblems({ ...f, dailyOtpCap: 0 })).toEqual([]);
  });

  it('the effective daily cap is the smaller of the center\'s and the platform\'s; nobody\'s own number is warned', () => {
    expect(effectiveOtpCap({ dailyOtpCap: 200 }, { platformOtpCap: 50 })).toBe(50);
    expect(effectiveOtpCap({ dailyOtpCap: 10 }, { platformOtpCap: 50 })).toBe(10);
    expect(noOwnNumbers({ allowGuardians: false, allowStudents: false })).toBe(true);
    expect(noOwnNumbers({ allowGuardians: true, allowStudents: false })).toBe(false);
  });

  it('the processor notice: none / accepted / outdated (a newer version) — only «accepted» opens the switch', () => {
    expect(noticeState(dto())).toBe('none');
    expect(canEnable(dto())).toBe(false);
    expect(noticeState(accepted())).toBe('accepted');
    expect(canEnable(accepted())).toBe(true);
    const outdated = dto({ processorNotice: { current: 2, acceptedVersion: 1, acceptedAt: '2026-10-12T08:00:00Z', acceptedBy: null } });
    expect(noticeState(outdated)).toBe('outdated');
    expect(canEnable(outdated)).toBe(false);
  });
});

/** The store over a hand-answered HttpClient: every call waits for `answer(i)`; AppContext.load is a spy. */
function harness() {
  const calls: { method: string; url: string; body?: unknown; res: Subject<unknown> }[] = [];
  const req = (method: string) => vi.fn((url: string, body?: unknown) => {
    const res = new Subject<unknown>();
    calls.push({ method, url, body, res });
    return res;
  });
  const http = { get: req('GET'), post: req('POST'), put: req('PUT'), delete: req('DELETE') };
  const app = { load: vi.fn(async () => undefined) };
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }, { provide: AppContext, useValue: app }, PortalAdminApi, PortalSettingsStore] });
  const store = runInInjectionContext(injector, () => injector.get(PortalSettingsStore));
  const answer = (i: number, body: unknown) => {
    calls[i]!.res.next(body);
    calls[i]!.res.complete();
  };
  const fail = (i: number, status: number, code: string) => calls[i]!.res.error({ status, error: { code } });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return { store, calls, answer, fail, app, tick };
}

describe('PortalSettingsStore: the notice gate before the switch', () => {
  it('«تفعيل البوابة» before the notice is accepted never leaves the browser', async () => {
    const h = harness();
    const loaded = h.store.load();
    h.answer(0, dto());
    await loaded;
    expect(h.store.canEnable()).toBe(false);
    const out = await h.store.save({ ...settingsForm(dto()), enabled: true });
    expect(out).toBe('notice_required');
    expect(h.calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${API.portalAdmin.settings}`]);
    expect(h.app.load).not.toHaveBeenCalled();
  });

  it('accept (the current version) → the switch opens → the save sends enabled and reloads the boot', async () => {
    const h = harness();
    const loaded = h.store.load();
    h.answer(0, dto());
    await loaded;
    const acc = h.store.acceptNotice();
    expect(h.calls[1]).toMatchObject({ method: 'POST', url: API.portalAdmin.acceptNotice, body: { version: PORTAL_PROCESSOR_NOTICE.version } });
    h.answer(1, accepted());
    await acc;
    expect(h.store.notice()).toBe('accepted');
    expect(h.store.canEnable()).toBe(true);

    const saved = h.store.save({ ...settingsForm(accepted()), enabled: true });
    expect(h.calls[2]).toMatchObject({ method: 'PUT', url: API.portalAdmin.settings, body: { enabled: true } });
    expect(h.store.saving()).toBe(true);
    h.answer(2, accepted({ enabled: true }));
    expect(await saved).toBe('saved');
    expect(h.app.load).toHaveBeenCalledTimes(1); // the boot's portal flags: the student page's tab follows
    expect(h.store.settings()!.enabled).toBe(true);
    expect(h.store.saving()).toBe(false);
  });

  it('the API\'s 409 portal_processor_notice_required (a version published meanwhile) reloads and says so', async () => {
    const h = harness();
    const loaded = h.store.load();
    h.answer(0, accepted());
    await loaded;
    const saved = h.store.save({ ...settingsForm(accepted()), enabled: true });
    h.fail(1, 409, 'portal_processor_notice_required');
    await h.tick();
    expect(h.calls[2]).toMatchObject({ method: 'GET', url: API.portalAdmin.settings });
    h.answer(2, dto({ processorNotice: { current: 2, acceptedVersion: 1, acceptedAt: null, acceptedBy: null } }));
    expect(await saved).toBe('notice_required');
    expect(h.store.notice()).toBe('outdated');
    expect(h.app.load).not.toHaveBeenCalled();
  });

  it('an enabled portal can always be switched off (even with an outdated notice); other changes keep the boot', async () => {
    const h = harness();
    const on = dto({ enabled: true, processorNotice: { current: 2, acceptedVersion: 1, acceptedAt: null, acceptedBy: null } });
    const loaded = h.store.load();
    h.answer(0, on);
    await loaded;
    const off = h.store.save({ ...settingsForm(on), enabled: false });
    expect(h.calls[1]).toMatchObject({ method: 'PUT', body: { enabled: false } });
    h.answer(1, { ...on, enabled: false });
    expect(await off).toBe('saved');
    expect(h.app.load).toHaveBeenCalledTimes(1);

    const money = h.store.save({ ...settingsForm({ ...on, enabled: false }), showMoney: true });
    expect(h.calls[2]).toMatchObject({ method: 'PUT', body: { showMoney: true } });
    h.answer(2, { ...on, enabled: false, showMoney: true });
    expect(await money).toBe('saved');
    expect(h.app.load).toHaveBeenCalledTimes(1);
  });

  it('nothing changed → no request; an invalid form → no request; other errors are the caller\'s', async () => {
    const h = harness();
    const loaded = h.store.load();
    h.answer(0, accepted());
    await loaded;
    expect(await h.store.save(settingsForm(accepted()))).toBe('unchanged');
    expect(await h.store.save({ ...settingsForm(accepted()), allowedStatuses: [] })).toBe('invalid');
    expect(h.calls).toHaveLength(1);
    const p = h.store.save({ ...settingsForm(accepted()), smsFallback: true });
    h.fail(1, 403, 'forbidden');
    await expect(p).rejects.toMatchObject({ status: 403 });
    expect(h.store.saving()).toBe(false);
  });

  it('the owner-only acceptance: a 403 portal_owner_only reaches the caller and keeps the notice unaccepted', async () => {
    const h = harness();
    const loaded = h.store.load();
    h.answer(0, dto());
    await loaded;
    const acc = h.store.acceptNotice();
    h.fail(1, 403, 'portal_owner_only');
    await expect(acc).rejects.toMatchObject({ error: { code: 'portal_owner_only' } });
    expect(h.store.notice()).toBe('none');
    expect(h.store.accepting()).toBe(false);
  });

  it('«تسجيل الخروج من جميع الأجهزة» is one DELETE of every center session', async () => {
    const h = harness();
    const p = h.store.endAll();
    expect(h.calls[0]).toMatchObject({ method: 'DELETE', url: API.portalAdmin.sessions });
    h.answer(0, null);
    await p;
    expect(h.store.endingAll()).toBe(false);
  });
});
