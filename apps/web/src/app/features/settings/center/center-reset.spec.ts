/// <reference types="node" />
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
/**
 * The owner's «إعادة تهيئة بيانات المركز» (center-reset.ts, center-reset.store.ts, reset.dialog.ts, reset.section.ts;
 * /reset-progress; center-wipe.ts): the tab is asked for once and shows only on a 200 with `enabled` (403 owner_only /
 * center_reset_off, an older API: hidden); the dialog's steps open in order — both checkboxes, then the slug typed exactly,
 * then six digits; every CENTER_RESET_ERRORS code sends the owner where it should (a wrong code clears the boxes, a slug
 * that no longer matches goes back to it, the refusals that end the reset leave only «إغلاق»); after the 202 the tab is
 * marked, /reset-progress opens, THEN the session is forgotten (never a server call); the progress page reads the boot
 * (done → sign-in, reset failed → slower). Every text exists in Arabic and English and none says «Odoo».
 */
import { readFileSync } from 'node:fs';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { API, CENTER_RESET_ERRORS, type CenterResetInfo, type Lang } from '@ecms/shared';
import { isResettingCode, markOwnReset, ownResetPending, resettingCodeOf, resettingRetryMs } from '../../../core/context/center-resetting';
import { progressDelayMs, progressOf } from '../../auth/reset-progress';
import { RESET_COUNT_KEYS, leaveForProgress, resetFailureAction, stepReady, type ResetDraft } from './center-reset';
import { CenterResetStore } from './center-reset.store';

const WEB = new URL('../../../../../', import.meta.url); // apps/web/
const json = (path: string) => JSON.parse(readFileSync(new URL(path, WEB), 'utf8')) as Record<string, unknown>;
const FILES: Record<string, Record<Lang, Record<string, unknown>>> = {
  settings: { ar: json('public/i18n/settings/ar.json'), en: json('public/i18n/settings/en.json') },
  root: { ar: json('public/i18n/ar.json'), en: json('public/i18n/en.json') },
};
const lookup = (scope: 'settings' | 'root', lang: Lang, key: string): unknown =>
  key.replace(/^settings\./, '').split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], FILES[scope]![lang]);

const INFO: CenterResetInfo = {
  enabled: true, counts: { students: 3, groups: 1, staff: 1, payments: 2, lessons: 0, videos: 0 }, sitePublished: true, whatsappConnected: false,
  slug: 'nour', maskedPhone: '+2010****0001', otpAvailable: true,
};

const draft = (o: Partial<ResetDraft> = {}): ResetDraft => ({ ackExport: true, ackFinal: true, slug: 'nour', code: '123456', ...o });

describe('the dialog’s steps', () => {
  it('step 1 needs both checkboxes', () => {
    expect(stepReady('warn', draft(), 'nour')).toBe(true);
    expect(stepReady('warn', draft({ ackExport: false }), 'nour')).toBe(false);
    expect(stepReady('warn', draft({ ackFinal: false }), 'nour')).toBe(false);
  });

  it('step 2 needs the slug typed exactly (and step 1); step 3 six digits (Arabic-Indic too)', () => {
    expect(stepReady('slug', draft({ slug: ' nour ' }), 'nour')).toBe(true);
    for (const bad of ['Nour', 'nou', '', 'nour-x']) expect(stepReady('slug', draft({ slug: bad }), 'nour'), bad).toBe(false);
    expect(stepReady('slug', draft({ ackFinal: false }), 'nour')).toBe(false);
    expect(stepReady('slug', draft({ slug: '' }), '')).toBe(false);
    expect(stepReady('code', draft(), 'nour')).toBe(true);
    expect(stepReady('code', draft({ code: '١٢٣٤٥٦' }), 'nour')).toBe(true);
    expect(stepReady('code', draft({ code: '12345' }), 'nour')).toBe(false);
    expect(stepReady('code', draft({ slug: 'other' }), 'nour')).toBe(false);
  });

  it('every error of the endpoints sends the owner where it should', () => {
    const want: Record<keyof typeof CENTER_RESET_ERRORS, ReturnType<typeof resetFailureAction>> = {
      reset_confirm_mismatch: { step: 'slug', clearCode: true, fatal: false },
      reset_code_invalid: { step: 'code', clearCode: true, fatal: false },
      reset_code_locked: { step: 'code', clearCode: true, fatal: false },
      owner_only: { step: null, clearCode: false, fatal: true },
      center_reset_off: { step: null, clearCode: false, fatal: true },
      wipe_in_progress: { step: null, clearCode: false, fatal: true },
      tenant_bad_state: { step: null, clearCode: false, fatal: true },
      otp_unavailable: { step: null, clearCode: false, fatal: false },
      reset_too_soon: { step: null, clearCode: false, fatal: false },
      reset_rate_limited: { step: null, clearCode: false, fatal: false },
    };
    for (const code of Object.keys(CENTER_RESET_ERRORS) as (keyof typeof CENTER_RESET_ERRORS)[]) expect(resetFailureAction(code), code).toEqual(want[code]);
    expect(resetFailureAction(null)).toEqual({ step: null, clearCode: false, fatal: false });
    expect(resetFailureAction('validation')).toEqual({ step: null, clearCode: false, fatal: false });
  });

  it('the counts listed are the info’s', () => {
    expect([...RESET_COUNT_KEYS]).toEqual(Object.keys(INFO.counts));
  });
});

describe('after the 202 and while the center resets', () => {
  it('marks the tab, opens /reset-progress, THEN forgets the session (no server call)', async () => {
    const calls: string[] = [];
    await leaveForProgress({
      mark: () => calls.push('mark'),
      navigate: async (url) => { calls.push(`navigate ${url}`); },
      signOut: () => calls.push('signOut'),
    });
    expect(calls).toEqual(['mark', 'navigate /reset-progress', 'signOut']);
  });

  it('the gate’s codes: resetting asks again every 5 s, a failure every minute; only a 503 counts', () => {
    expect(isResettingCode('tenant_resetting')).toBe(true);
    expect(isResettingCode('tenant_reset_failed')).toBe(true);
    expect(isResettingCode('tenant_upgrading')).toBe(false);
    expect(resettingRetryMs('tenant_resetting')).toBe(5_000);
    expect(resettingRetryMs('tenant_reset_failed')).toBe(60_000);
    expect(resettingCodeOf({ status: 503, error: { code: 'tenant_resetting' } })).toBe('tenant_resetting');
    expect(resettingCodeOf({ status: 503, error: { code: 'tenant_upgrading' } })).toBeNull();
    expect(resettingCodeOf({ status: 409, error: { code: 'tenant_resetting' } })).toBeNull();
    expect(resettingCodeOf(null)).toBeNull();
    markOwnReset();
    expect(ownResetPending()).toBe(true);
    markOwnReset(false);
    expect(ownResetPending()).toBe(false);
  });

  it('/reset-progress: the boot answers → done; reset failed → failed (slower); anything else → keep waiting', () => {
    expect(progressOf(null)).toBe('done');
    expect(progressOf('tenant_resetting')).toBe('waiting');
    expect(progressOf('network')).toBe('waiting');
    expect(progressOf('tenant_reset_failed')).toBe('failed');
    expect(progressDelayMs('waiting')).toBe(3_000);
    expect(progressDelayMs('failed')).toBe(60_000);
  });
});

describe('the tab', () => {
  const store = (get: () => unknown) => {
    const http = { get: vi.fn(get) };
    const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }] });
    return { http, s: runInInjectionContext(injector, () => new CenterResetStore()) };
  };
  const settle = () => new Promise((r) => setTimeout(r));

  it('is asked for once, after the reactive read; shows on a 200 with enabled', async () => {
    const { http, s } = store(() => of(INFO));
    s.ensure();
    s.ensure();
    expect(http.get).not.toHaveBeenCalled(); // never inside the computed that called it
    await settle();
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith(API.centerReset.info);
    expect(s.enabled()).toBe(true);
  });

  it('is hidden while the platform keeps it off, for anyone but the owner, and on an older API', async () => {
    for (const answer of [() => of({ ...INFO, enabled: false }), () => throwError(() => ({ status: 403, error: { code: 'center_reset_off' } })),
      () => throwError(() => ({ status: 403, error: { code: 'owner_only' } })), () => throwError(() => ({ status: 404 }))]) {
      const { s } = store(answer);
      s.ensure();
      await settle();
      expect(s.enabled()).toBe(false);
    }
  });
});

describe('the texts', () => {
  const SETTINGS = [
    'center.sections.reset', 'center.hints.reset',
    ...['title', 'hint', 'lead', 'goesTitle', 'staysTitle', 'stays', 'export', 'exportLink', 'open', 'unavailable'].map((k) => `center.reset.${k}`),
    ...['students', 'groups', 'staff', 'attendance', 'fees', 'marks', 'learning', 'website', 'whatsapp'].map((k) => `center.reset.goes.${k}`),
    ...RESET_COUNT_KEYS.map((k) => `center.reset.counts.${k}`),
    ...['title', 'warnLead', 'site', 'whatsapp', 'ackExport', 'ackFinal', 'next', 'slugLead', 'codeTo', 'send', 'codeSent', 'code', 'codeHint', 'resendIn', 'resend',
      'last', 'attemptsLeft', 'confirm'].map((k) => `center.reset.dialog.${k}`),
  ];
  const ROOT = [
    'auth.boot.tenant_resetting.title', 'auth.boot.tenant_resetting.message', 'auth.boot.tenant_resetting.waiting', 'auth.boot.tenant_reset_failed.title',
    'auth.boot.tenant_reset_failed.message', 'auth.resetProgress.title', 'auth.resetProgress.message', 'auth.resetProgress.auto', 'auth.resetProgress.failedTitle',
    'auth.centerResetDone',
  ];

  it('every text exists in Arabic and English, none says «Odoo»; the confirmation is a question', () => {
    for (const lang of ['ar', 'en'] as const) {
      for (const [scope, keys] of [['settings', SETTINGS], ['root', ROOT]] as const) {
        for (const key of keys) {
          const v = lookup(scope, lang, key);
          expect(typeof v === 'string' && v.length > 1, `${lang} ${key}`).toBe(true);
          expect(String(v), `${lang} ${key}`).not.toMatch(/odoo/i);
        }
      }
    }
    expect(lookup('settings', 'ar', 'center.reset.dialog.title')).toMatch(/^هل .*؟$/);
    expect(lookup('root', 'ar', 'auth.centerResetDone')).toBe('تمت إعادة تهيئة بيانات المركز. سجّل الدخول بكلمة المرور نفسها.');
  });
});
