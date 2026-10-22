import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { HttpErrorResponse, HttpRequest, HttpResponse, type HttpEvent } from '@angular/common/http';
import { Router } from '@angular/router';
import { TuiNotificationService } from '@taiga-ui/core';
import { Observable, firstValueFrom, of, throwError } from 'rxjs';
import type { AccessMode } from '@ecms/shared';
import { AuthService } from '../auth/auth.service';
import { AppContext } from '../context/app-context';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { apiInterceptor } from './api.interceptor';
import { BOOT_RELOAD_FRESH_MS, READ_ONLY_NOTICE_EVERY_MS, SubscriptionAccess, isAccess402 } from './subscription-access';

/**
 * «اشتراك المركز» on the SPA side (docs/SAAS-DESIGN.md §4.3): what a 402 of the API gate does — one notice for
 * read_only (never a crash, never a burst), a boot reload + the paywall for billing_only (once per burst, never
 * from inside the paywall) — and the interceptor's hand-over (the caller still gets its error).
 */
function harness(start: AccessMode = 'full', serverSays: AccessMode = start) {
  const access = signal<AccessMode>(start);
  const server = { access: serverSays };
  let pending: (() => void) | null = null;
  const ctx = {
    access,
    isPlatform: () => false,
    load: vi.fn(() => new Promise<void>((resolve) => {
      pending = () => {
        access.set(server.access);
        resolve();
      };
    })),
  };
  const router = { navigateByUrl: vi.fn(async () => true), url: '/m/student' };
  const opened: { text: string; options: unknown }[] = [];
  const notify = { open: vi.fn((text: string, options: unknown) => { opened.push({ text, options }); return of(undefined); }) };
  const injector = Injector.create({
    providers: [
      { provide: AppContext, useValue: ctx },
      { provide: Router, useValue: router },
      { provide: TuiNotificationService, useValue: notify },
      { provide: I18nService, useValue: { l: (x: { ar: string }) => x.ar, lang: () => 'ar' } },
    ],
  });
  const svc = runInInjectionContext(injector, () => new SubscriptionAccess());
  const settle = async () => {
    await Promise.resolve();
    pending?.();
    pending = null;
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return { svc, ctx, router, notify, opened, server, settle };
}

describe('isAccess402', () => {
  it('only the gate\'s two codes on a 402', () => {
    expect(isAccess402(402, 'subscription_read_only')).toBe(true);
    expect(isAccess402(402, 'subscription_billing_only')).toBe(true);
    expect(isAccess402(402, 'payment_required')).toBe(false);
    expect(isAccess402(403, 'subscription_read_only')).toBe(false);
    expect(isAccess402(402, undefined)).toBe(false);
  });
});

describe('SubscriptionAccess', () => {
  it('read_only: one warning notice per 10 minutes, never a navigation; the boot is reloaded when it still said full', async () => {
    const h = harness('full', 'read_only');
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) h.svc.blocked('subscription_read_only', t0 + i);
    await h.settle();
    expect(h.notify.open).toHaveBeenCalledTimes(1);
    expect(h.opened[0]!.text).toContain('لا يمكن حفظ التعديلات');
    expect(h.opened[0]!.options).toMatchObject({ appearance: 'warning', label: 'اشتراك المركز للقراءة فقط' });
    expect(h.ctx.load).toHaveBeenCalledTimes(1); // one boot reload for the burst
    expect(h.ctx.access()).toBe('read_only'); // → the shell's banner follows AppContext.access()
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();

    h.svc.blocked('subscription_read_only', t0 + READ_ONLY_NOTICE_EVERY_MS + 10);
    await h.settle();
    expect(h.notify.open).toHaveBeenCalledTimes(2);
    expect(h.ctx.load).toHaveBeenCalledTimes(1); // the boot already says read_only
    expect(h.svc.lastBlocked()?.code).toBe('subscription_read_only');
  });

  it('billing_only: a burst of 402s → one boot reload, one navigation to /subscription (the paywall), no notice', async () => {
    const h = harness('full', 'billing_only');
    const t0 = Date.now();
    for (let i = 0; i < 10; i++) h.svc.blocked('subscription_billing_only', t0 + i);
    await h.settle();
    expect(h.ctx.load).toHaveBeenCalledTimes(1);
    expect(h.router.navigateByUrl).toHaveBeenCalledTimes(1);
    expect(h.router.navigateByUrl).toHaveBeenCalledWith('/subscription', { onSameUrlNavigation: 'reload', replaceUrl: true });
    expect(h.notify.open).not.toHaveBeenCalled();
  });

  it('billing_only inside the paywall: nothing (no reload, no navigation loop)', async () => {
    const h = harness('billing_only');
    h.svc.paywallActive.set(true);
    h.svc.blocked('subscription_billing_only');
    await h.settle();
    expect(h.ctx.load).not.toHaveBeenCalled();
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('billing_only while the boot still says otherwise (a stale 402): no navigation', async () => {
    const h = harness('full', 'full');
    h.svc.blocked('subscription_billing_only');
    await h.settle();
    expect(h.ctx.load).toHaveBeenCalledTimes(1);
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('reloadBoot is single-flight and reuses a reload of the last few seconds', async () => {
    const h = harness('full');
    const a = h.svc.reloadBoot(10_000);
    const b = h.svc.reloadBoot(10_001);
    expect(a).toBe(b);
    await h.settle();
    await a;
    await h.svc.reloadBoot(Date.now() + 10);
    expect(h.ctx.load).toHaveBeenCalledTimes(1);
    const c = h.svc.reloadBoot(Date.now() + BOOT_RELOAD_FRESH_MS + 10);
    await h.settle();
    await c;
    expect(h.ctx.load).toHaveBeenCalledTimes(2);
  });
});

describe('apiInterceptor: the gate\'s 402', () => {
  function run(answers: ((req: HttpRequest<unknown>) => Observable<HttpEvent<unknown>>)[], withAccess = true) {
    const blocked = vi.fn();
    const auth = { accessToken: () => 'tok', refreshOnce: vi.fn(() => of('fresh')), expire: vi.fn() };
    const injector = Injector.create({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: I18nService, useValue: { lang: () => 'ar' } },
        ...(withAccess ? [{ provide: SubscriptionAccess, useValue: { blocked } }] : []),
      ],
    });
    const next = (req: HttpRequest<unknown>) => answers.shift()!(req);
    const res = firstValueFrom(runInInjectionContext(injector, () => apiInterceptor(new HttpRequest('POST', '/api/m/student', {}), next)));
    return { res, blocked, auth };
  }
  /** the hand-over loads SubscriptionAccess first (a lazy chunk in the app): wait for it */
  const handedOver = async () => {
    await import('./subscription-access');
    await new Promise((r) => setTimeout(r, 0));
  };
  const gate402 = (code: string) => (req: HttpRequest<unknown>) =>
    throwError(() => new HttpErrorResponse({ status: 402, url: req.url, error: { statusCode: 402, code, message: { ar: 'x', en: 'x' } } }));

  it('hands subscription_read_only / subscription_billing_only to SubscriptionAccess and still fails the caller', async () => {
    for (const code of ['subscription_read_only', 'subscription_billing_only']) {
      const h = run([gate402(code)]);
      const e = (await h.res.then(() => null, (x: unknown) => x)) as HttpErrorResponse;
      expect(e.status).toBe(402);
      await handedOver();
      expect(h.blocked).toHaveBeenCalledWith(code);
      expect(h.auth.refreshOnce).not.toHaveBeenCalled();
    }
  });

  it('another 402 code is just the caller\'s error; a 402 after a refresh is handed over too', async () => {
    const other = run([gate402('something_else')]);
    expect(((await other.res.then(() => null, (x: unknown) => x)) as HttpErrorResponse).status).toBe(402);
    await handedOver();
    expect(other.blocked).not.toHaveBeenCalled();

    const after = run([(req) => throwError(() => new HttpErrorResponse({ status: 401, url: req.url })), gate402('subscription_read_only')]);
    expect(((await after.res.then(() => null, (x: unknown) => x)) as HttpErrorResponse).status).toBe(402);
    await handedOver();
    expect(after.blocked).toHaveBeenCalledWith('subscription_read_only');
    expect(after.auth.expire).not.toHaveBeenCalled();
  });

  it('never crashes without the service (e.g. outside the app) and leaves successes alone', async () => {
    const h = run([gate402('subscription_read_only')], false);
    expect(((await h.res.then(() => null, (x: unknown) => x)) as HttpErrorResponse).status).toBe(402);
    await handedOver();
    const ok = run([() => of(new HttpResponse({ status: 200, body: { ok: true } }))]);
    await expect(ok.res).resolves.toMatchObject({ status: 200 });
    await handedOver();
    expect(ok.blocked).not.toHaveBeenCalled();
  });

  it('the interceptor does not import SubscriptionAccess itself (a lazy chunk: the initial bundle does not carry it)', () => {
    const src = readFileSync(fileURLToPath(new URL('./api.interceptor.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/^import[^;]*from '\.\/subscription-access'/m);
    expect(src).toContain("import('./subscription-access')");
  });
});
