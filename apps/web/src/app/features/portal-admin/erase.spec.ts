/**
 * «حذف بيانات البوابة لهذا الرقم» on the student page's «البوابة» panel (the portal erase action):
 *  - who is offered it: portal:manage only — the panel's `canManage` («مدير المركز», the owner); the front desk sees the
 *    panel without it, a teacher never sees the panel (portal-access.spec.ts);
 *  - what the dialog starts from (the extra-number option only for an extra number; «منع الوصول أيضًا» already ticked
 *    for a number the center had disabled), the required reason, the body it sends (never a hidden removal of extra
 *    numbers), the counts it shows after;
 *  - the store's flow: POST PORTAL_ERASE_PATH, one action at a time, the panel and its sessions read again;
 *  - the dialog itself (its class, in an injection context): refuses without a reason, sends once, shows the counts,
 *    keeps the form on a refusal.
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { POLYMORPHEUS_CONTEXT } from '@taiga-ui/polymorpheus';
import { Subject } from 'rxjs';
import { API, PORTAL_ERASE_PATH, PORTAL_LIMITS, type PortalEraseResult, type PortalLinkedPhone, type PortalStudentAccessDto } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { PortalEraseDialog, type EraseDialogData } from './erase.dialog';
import { PortalAdminApi } from './portal-admin-api';
import { ERASE_COUNT_KEYS, eraseDefaults, eraseReason, eraseRequest, eraseSummary, phoneRows } from './student-portal.model';
import { StudentPortalStore } from './student-portal.store';

const HERE = dirname(fileURLToPath(import.meta.url));
const GUARDIAN = '+201012345678';
const MOTHER = '+201551234567';
const REASON = 'طلب ولي الأمر';

const phone = (patch: Partial<PortalLinkedPhone> & Pick<PortalLinkedPhone, 'phone' | 'via'>): PortalLinkedPhone => ({
  contactId: null, relation: null, block: null, eligible: true, identity: null, ...patch,
});
const access = (canManage: boolean): PortalStudentAccessDto => ({
  studentId: 7, enabled: true, otpAvailable: true, canManage, phones: [
    phone({ phone: GUARDIAN, via: 'guardian', identity: { id: 31, status: 'active', lastLoginAt: null, sessions: 1 } }),
    phone({ phone: MOTHER, via: 'contact', contactId: 5, identity: { id: 40, status: 'disabled', lastLoginAt: null, sessions: 0 } }),
    phone({ phone: '+201112223334', via: 'student', eligible: false, block: { id: 9, reason: null, at: '2026-10-10T09:00:00Z' } }),
  ],
});
const RESULT: PortalEraseResult = {
  identities: 1, devices: 2, sessions: 5, accessLog: 40, loginLinks: 1, attempts: 3, codes: 2, contacts: 0, blocks: 0, linkedStudents: 2,
};

describe('who is offered «حذف بيانات البوابة لهذا الرقم»', () => {
  it('portal:manage only: every number of the panel for «مدير المركز» / the owner, none for the front desk', () => {
    expect(phoneRows(access(true), null).map((r) => r.canErase)).toEqual([true, true, true]);
    expect(phoneRows(access(false), null).map((r) => r.canErase)).toEqual([false, false, false]);
  });

  it('the panel draws the item inside the number\'s menu only for such a row, with its own test id', () => {
    const panel = readFileSync(join(HERE, 'student-portal-panel.ts'), 'utf8');
    expect(panel).toMatch(/@if \(r\.canBlock \|\| r\.canRemove \|\| r\.canErase\)/);
    expect(panel).toMatch(/@if \(r\.canErase\) \{\s*<button tuiOption[^>]*\(click\)="erase\(r\)"[^>]*TID\.portalAdmin\.erase\(r\.index\)/);
    expect(panel).toContain("'portalAdmin.erase.menu'");
  });
});

describe('the dialog\'s rules', () => {
  it('defaults: the extra-number option only for an extra number; «منع الوصول أيضًا» ticked for a number the center had disabled', () => {
    const [g, m, s] = phoneRows(access(true), null);
    expect(eraseDefaults(g!)).toEqual({ contactsOption: false, block: false });
    expect(eraseDefaults(m!)).toEqual({ contactsOption: true, block: true });
    expect(eraseDefaults(s!)).toEqual({ contactsOption: false, block: false });
  });

  it('the reason is required: trimmed, at least PORTAL_LIMITS.eraseReasonMin, at most reasonMax', () => {
    expect(eraseReason('   ')).toBeNull();
    expect(eraseReason(' ab ')).toBeNull();
    expect(eraseReason(`  ${REASON}  `)).toBe(REASON);
    expect(eraseReason('x'.repeat(PORTAL_LIMITS.eraseReasonMin))).not.toBeNull();
    expect(eraseReason('x'.repeat(PORTAL_LIMITS.reasonMax + 1))).toBeNull();
  });

  it('the body: the reason trimmed, the block as ticked, the extra numbers only when offered AND ticked', () => {
    expect(eraseRequest(GUARDIAN, ` ${REASON} `, { block: true, contactsOption: false, contacts: true })).toEqual({ phone: GUARDIAN, reason: REASON, block: true, contacts: false });
    expect(eraseRequest(MOTHER, REASON, { block: false, contactsOption: true, contacts: true })).toEqual({ phone: MOTHER, reason: REASON, block: false, contacts: true });
    expect(eraseRequest(MOTHER, REASON, { block: false, contactsOption: true, contacts: false })).toMatchObject({ contacts: false });
  });

  it('the counts shown after: the six kinds of portal data always, the extra numbers and blocks when there are some', () => {
    const s = eraseSummary(RESULT);
    expect(s.counts.map((c) => c.key)).toEqual(['identities', 'devices', 'loginLinks', 'accessLog', 'attempts', 'codes']);
    expect(s.counts.find((c) => c.key === 'accessLog')!.n).toBe(40);
    expect([s.nothing, s.linkedStudents]).toEqual([false, 2]);
    const withMore = eraseSummary({ ...RESULT, contacts: 1, blocks: 3, linkedStudents: 0 });
    expect(withMore.counts.map((c) => c.key)).toEqual([...ERASE_COUNT_KEYS]);
    const zero = Object.fromEntries(Object.keys(RESULT).map((k) => [k, 0])) as unknown as PortalEraseResult;
    expect(eraseSummary(zero)).toMatchObject({ nothing: true, linkedStudents: 0 });
    expect(eraseSummary({ ...zero, blocks: 2 }).nothing).toBe(true); // a block is not erased data
  });
});

/** The store over a hand-answered HttpClient (as student-portal.spec.ts). */
function harness() {
  const calls: { method: string; url: string; body?: unknown; res: Subject<unknown>; done?: boolean }[] = [];
  const req = (method: string) => vi.fn((url: string, a?: unknown) => {
    const res = new Subject<unknown>();
    calls.push({ method, url, body: method === 'POST' || method === 'PUT' ? a : undefined, res });
    return res;
  });
  const http = { get: req('GET'), post: req('POST'), put: req('PUT'), delete: req('DELETE') };
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }, PortalAdminApi, StudentPortalStore] });
  const store = runInInjectionContext(injector, () => injector.get(StudentPortalStore));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const settle = async (by: (c: { method: string; url: string }) => unknown) => {
    for (let n = 0; n < 20; n++) {
      await tick();
      const open = calls.filter((c) => !c.done);
      if (!open.length) return;
      for (const c of open) {
        c.done = true;
        const v = by(c);
        if (v instanceof Error) c.res.error(v);
        else {
          c.res.next(v);
          c.res.complete();
        }
      }
    }
  };
  return { store, calls, tick, settle, injector };
}
const serve = (over: Record<string, unknown> = {}) => (c: { method: string; url: string }) =>
  c.url in over ? over[c.url] : c.url === API.portalAdmin.student(7) ? access(true) : c.url === API.portalAdmin.settings ? { allowGuardians: true, allowStudents: false }
    : c.url === API.portalAdmin.sessions ? [] : c.url === PORTAL_ERASE_PATH ? RESULT : null;

async function loaded() {
  const h = harness();
  const p = h.store.load(7);
  await h.settle(serve());
  await p;
  return h;
}

describe('StudentPortalStore.erase', () => {
  it('POST PORTAL_ERASE_PATH with the body, one action at a time, then the panel and its sessions are read again; the counts reach the caller', async () => {
    const h = await loaded();
    const body = eraseRequest(GUARDIAN, REASON, { block: true, contactsOption: false, contacts: true });
    const run = h.store.erase(body);
    await h.tick();
    expect(h.calls[3]).toMatchObject({ method: 'POST', url: PORTAL_ERASE_PATH, body: { phone: GUARDIAN, reason: REASON, block: true, contacts: false } });
    expect(h.store.busy()).toBe(`erase:${GUARDIAN}`);
    expect(await h.store.block(GUARDIAN, null)).toBeUndefined();
    await h.settle(serve());
    expect(await run).toEqual(RESULT);
    expect(h.calls.slice(4).map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${API.portalAdmin.student(7)}`, `GET ${API.portalAdmin.sessions}`]);
    expect(h.store.busy()).toBeNull();
  });

  it('a refusal (e.g. 403 for the front desk) reaches the caller and frees the panel; nothing is re-read', async () => {
    const h = await loaded();
    const outcome = h.store.erase(eraseRequest(GUARDIAN, REASON, { block: false, contactsOption: false, contacts: false })).then(() => null, (e: unknown) => e);
    await h.settle(serve({ [PORTAL_ERASE_PATH]: Object.assign(new Error('forbidden'), { status: 403 }) }));
    expect(await outcome).toMatchObject({ status: 403 });
    expect(h.calls).toHaveLength(4);
    expect(h.store.busy()).toBeNull();
  });
});

describe('PortalEraseDialog', () => {
  function open(data: Partial<EraseDialogData> = {}, erase = vi.fn(async () => RESULT as PortalEraseResult | undefined)) {
    const ctx = { data: { store: { erase }, phone: MOTHER, masked: '015****4567', contactsOption: true, block: false, ...data }, completeWith: vi.fn(), $implicit: { complete: vi.fn() }, ecmsBusy: undefined };
    const toast = { error: vi.fn(), success: vi.fn() };
    const injector = Injector.create({ providers: [{ provide: POLYMORPHEUS_CONTEXT, useValue: ctx }, { provide: Toast, useValue: toast }] });
    const dialog = runInInjectionContext(injector, () => new PortalEraseDialog());
    return { dialog, erase, toast, ctx };
  }

  it('starts from the defaults it was given: «منع الوصول أيضًا» as passed, the extra numbers ticked', () => {
    expect(open({ block: true }).dialog.form.getRawValue()).toEqual({ reason: '', block: true, contacts: true });
    expect(open().dialog.form.getRawValue()).toEqual({ reason: '', block: false, contacts: true });
  });

  it('without a reason nothing is sent and the field shows its error', async () => {
    const { dialog, erase } = open();
    await dialog.submit();
    dialog.form.controls.reason.setValue(' ab ');
    await dialog.submit();
    expect(erase).not.toHaveBeenCalled();
    expect(dialog.form.controls.reason.touched).toBe(true);
    expect(dialog.result()).toBeNull();
  });

  it('with a reason: one erase with the body of the rules, then the counts; a second submit sends nothing', async () => {
    const { dialog, erase, ctx } = open();
    dialog.form.setValue({ reason: `  ${REASON} `, block: true, contacts: false });
    await dialog.submit();
    expect(erase).toHaveBeenCalledTimes(1);
    expect(erase).toHaveBeenCalledWith({ phone: MOTHER, reason: REASON, block: true, contacts: false });
    expect(dialog.result()).toEqual(RESULT);
    expect(dialog.summary()!.linkedStudents).toBe(2);
    expect(dialog.busy()).toBe(false);
    await dialog.submit();
    expect(erase).toHaveBeenCalledTimes(1);
    expect(ctx.completeWith).not.toHaveBeenCalled(); // closes only on «إغلاق»
  });

  it('a number that is not an extra number never sends `contacts: true`', async () => {
    const { dialog, erase } = open({ phone: GUARDIAN, contactsOption: false });
    dialog.form.controls.reason.setValue(REASON);
    await dialog.submit();
    expect(erase).toHaveBeenCalledWith({ phone: GUARDIAN, reason: REASON, block: false, contacts: false });
  });

  it('a refusal is shown (toast) and the form stays for another try', async () => {
    const failing = vi.fn(async (): Promise<PortalEraseResult | undefined> => {
      throw Object.assign(new Error('read only'), { status: 402 });
    });
    const { dialog, toast } = open({}, failing);
    dialog.form.controls.reason.setValue(REASON);
    await dialog.submit();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(dialog.result()).toBeNull();
    expect(dialog.busy()).toBe(false);
  });
});
