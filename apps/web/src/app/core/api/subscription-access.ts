import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TuiNotificationService } from '@taiga-ui/core';
import type { L } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { I18nService } from '../i18n/i18n.service';

/** The 402 codes of the API's «اشتراك المركز» gate (SubscriptionAccessGuard; SAAS_ERROR_CODES). */
export const ACCESS_402_CODES = ['subscription_read_only', 'subscription_billing_only'] as const;
export type Access402Code = (typeof ACCESS_402_CODES)[number];

export const isAccess402 = (status: number, code: unknown): code is Access402Code =>
  status === 402 && (ACCESS_402_CODES as readonly unknown[]).includes(code);

/**
 * At most one read-only notice per this many ms: it explains the mode once; after that the shell's banner says it and
 * each refused action shows its own error (the API's message), so a notice per write would only repeat them.
 */
export const READ_ONLY_NOTICE_EVERY_MS = 10 * 60_000;
/** A boot reload already done this recently answers every 402 that follows (a burst costs one GET /api/boot). */
export const BOOT_RELOAD_FRESH_MS = 5_000;

const NOTICE_LABEL: L = { ar: 'اشتراك المركز للقراءة فقط', en: 'The center subscription is read-only' };
const NOTICE_TEXT: L = {
  ar: 'يمكنك عرض البيانات وتصديرها، ولا يمكن حفظ التعديلات حتى يُجدَّد اشتراك المركز.',
  en: 'You can view and export data; changes cannot be saved until the center subscription is renewed.',
};

/**
 * «اشتراك المركز» on the SPA side of the API gate (docs/SAAS-DESIGN.md §4.3). OWNER: B2. The HTTP interceptor
 * (api.interceptor.ts) hands it every 402 `subscription_*`; it never throws and never fires more than one boot reload
 * for a burst:
 *  - `subscription_read_only`: one warning notice (at most every 10 minutes); when the boot still said `full`, the
 *    boot is reloaded so `AppContext.access()` — and the shell's banner (W4's subscription-banner.ts reads it) — follow;
 *  - `subscription_billing_only`: the boot is reloaded and, once it says `billing_only`, the app goes to
 *    `/subscription`, which the router now matches to the minimal paywall shell (app.routes.ts `billingOnlyAccess`):
 *    the full Shell, its stream, badges and LMS calls are torn down. Inside the paywall it never navigates again.
 * The caller still gets its error (forms show the API's message, «اشتراك المركز للقراءة فقط الآن…»).
 * Hook for W4: `reloadBoot()` after a payment (then navigate), `paywallActive` is set by the paywall shell.
 */
@Injectable({ providedIn: 'root' })
export class SubscriptionAccess {
  private ctx = inject(AppContext);
  private router = inject(Router);
  private notify = inject(TuiNotificationService);
  private i18n = inject(I18nService);

  /** true while the paywall shell is on screen (core/layout/paywall-shell.ts) */
  readonly paywallActive = signal(false);
  /** the last 402 of the gate (code + time), for whoever wants to react (e.g. a banner) */
  readonly lastBlocked = signal<{ code: Access402Code; at: number } | null>(null);

  private lastNoticeAt = -Infinity;
  private reloadedAt = -Infinity;
  private reloading: Promise<void> | null = null;
  private moving = false;

  /** A 402 of the gate (the interceptor calls it, then rethrows the error to the caller). */
  blocked(code: Access402Code, now = Date.now()): void {
    this.lastBlocked.set({ code, at: now });
    if (code === 'subscription_read_only') {
      if (this.ctx.access() !== 'read_only') void this.reloadBoot(now);
      this.readOnlyNotice(now);
      return;
    }
    void this.toPaywall(now);
  }

  /** GET /api/boot again (single-flight; a reload of the last few seconds is reused). */
  reloadBoot(now = Date.now()): Promise<void> {
    if (this.reloading) return this.reloading;
    if (now - this.reloadedAt < BOOT_RELOAD_FRESH_MS) return Promise.resolve();
    this.reloading = this.ctx.load().finally(() => {
      this.reloadedAt = Date.now();
      this.reloading = null;
    });
    return this.reloading;
  }

  private readOnlyNotice(now: number): void {
    if (now - this.lastNoticeAt < READ_ONLY_NOTICE_EVERY_MS) return;
    this.lastNoticeAt = now;
    this.notify
      .open(this.i18n.l(NOTICE_TEXT), { label: this.i18n.l(NOTICE_LABEL), appearance: 'warning', icon: '@tui.lock', autoClose: 8000 } as never)
      .subscribe();
  }

  private async toPaywall(now: number): Promise<void> {
    if (this.paywallActive() || this.moving) return;
    await this.reloadBoot(now);
    if (this.ctx.access() !== 'billing_only' || this.paywallActive() || this.moving) return;
    this.moving = true;
    try {
      // the same URL too (the owner was on /subscription in the full shell): the router matches it again
      await this.router.navigateByUrl('/subscription', { onSameUrlNavigation: 'reload', replaceUrl: true });
    } finally {
      this.moving = false;
    }
  }
}
