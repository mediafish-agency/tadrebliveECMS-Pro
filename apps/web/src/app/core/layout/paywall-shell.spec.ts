import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { DOCUMENT, Injector, runInInjectionContext, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { AccessMode } from '@ecms/shared';
import { AuthService } from '../auth/auth.service';
import { SubscriptionAccess } from '../api/subscription-access';
import { AppContext } from '../context/app-context';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ThemeService } from '../theme/theme.service';
import { PAYWALL_MEMBER, PaywallShell } from './paywall-shell';

/**
 * The minimal paywall shell (docs/SAAS-DESIGN.md §4.3): the owner gets the subscription page, anyone else the MSA
 * message; it marks itself active (no 402 navigation loop) and, when the tab comes back, reads the boot again and
 * leaves for `/` once the center is no longer locked.
 */
function harness(isOwner: boolean, access: AccessMode = 'billing_only') {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const acc = signal<AccessMode>(access);
  const server = { access };
  const sub = { paywallActive: signal(false), reloadBoot: vi.fn(async () => acc.set(server.access)) };
  const router = { navigateByUrl: vi.fn(async () => true) };
  const injector = Injector.create({
    providers: [
      { provide: DOCUMENT, useValue: doc },
      { provide: AppContext, useValue: { access: acc, isPlatform: () => false, logoUrl: () => null, displayName: () => ({ ar: 'مركز', en: 'Center' }) } },
      { provide: AuthService, useValue: { user: signal({ id: 1, isOwner }), logout: vi.fn(async () => undefined) } },
      { provide: SubscriptionAccess, useValue: sub },
      { provide: Router, useValue: router },
      { provide: I18nService, useValue: { lang: () => 'ar', toggle: vi.fn() } },
      { provide: ThemeService, useValue: {} },
    ],
  });
  const shell = runInInjectionContext(injector, () => new PaywallShell());
  // the injection context's DestroyRef is the injector itself
  const destroy = () => (injector as unknown as { destroy(): void }).destroy();
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return { shell, doc, sub, router, server, destroy, flush };
}

describe('PaywallShell', () => {
  it('the owner gets the outlet (the subscription page), anyone else the message', () => {
    expect((harness(true).shell as unknown as { isOwner: () => boolean }).isOwner()).toBe(true);
    expect((harness(false).shell as unknown as { isOwner: () => boolean }).isOwner()).toBe(false);
    expect(`${PAYWALL_MEMBER.title.ar} ${PAYWALL_MEMBER.message.ar}`).toBe('انتهى اشتراك المركز. تواصل مع مالك المركز.');
  });

  it('marks the paywall active while it is on screen (the 402 handler then never navigates)', () => {
    const h = harness(true);
    expect(h.sub.paywallActive()).toBe(true);
    h.destroy();
    expect(h.sub.paywallActive()).toBe(false);
  });

  it('back on the tab: the boot again; still locked → stays; paid meanwhile → back to the normal app', async () => {
    const h = harness(false);
    h.doc.dispatchEvent(new Event('visibilitychange'));
    await h.flush();
    expect(h.sub.reloadBoot).toHaveBeenCalledTimes(1);
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();

    h.server.access = 'full';
    h.doc.dispatchEvent(new Event('visibilitychange'));
    await h.flush();
    expect(h.router.navigateByUrl).toHaveBeenCalledWith('/', { replaceUrl: true });

    // a hidden tab does nothing; after destroy the listener is gone
    h.doc.visibilityState = 'hidden';
    h.doc.dispatchEvent(new Event('visibilitychange'));
    h.destroy();
    h.doc.visibilityState = 'visible';
    h.doc.dispatchEvent(new Event('visibilitychange'));
    await h.flush();
    expect(h.sub.reloadBoot).toHaveBeenCalledTimes(2);
  });
});
