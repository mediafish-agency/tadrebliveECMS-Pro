import { signal } from '@angular/core';
import type { SaasInvoiceDto, SaasInvoiceRefreshResponse } from '@ecms/shared';

/**
 * The return page «جارٍ تأكيد الدفع…» (`/subscription?inv=<ref>`, the `return_url` Odoo sends the payer back to;
 * docs/ODOO-ECMS-API.md §12): ask the API to pull the invoice now (POST API.saas.subscriptionBilling.refresh — a
 * live `get_invoice` at most once per 10 s per invoice, the stored state in between) and again on a short schedule
 * until Odoo's answer settles it. The callback usually lands first; the pulls are the fallback (B1 also pulls a clicked
 * invoice every 60 s for 2 h, so a payment confirmed after the page gave up still activates the subscription).
 *
 * Phases:
 *  - checking   the first answer is on its way
 *  - waiting    the invoice is still open: asked again after the next delay (CONFIRM_DELAYS_MS)
 *  - paid       paid (or in payment): the caller reloads the boot and the page
 *  - reference  the payer chose a deferred method (Pay-at-Fawry reference, wallet, 3DS): the page shows it, no polling
 *  - void       the invoice was cancelled / credited / failed meanwhile
 *  - timeout    still not confirmed after the schedule: «تحديث حالة الدفع» by hand
 *  - notFound   not an invoice of this center (404)
 *  - failed     refused for good (403 owner_only…)
 * Network errors and 503 billing_unavailable count as an attempt and the schedule goes on.
 */
export type ConfirmPhase = 'checking' | 'waiting' | 'paid' | 'reference' | 'void' | 'timeout' | 'notFound' | 'failed';

/**
 * After this many answers without a result the page says the confirmation is taking long and offers «الدفع الآن» again
 * (a payer whose card was declined comes back to the same return URL), while it keeps asking (≈ 15 s).
 */
export const CONFIRM_PATIENCE = 5;

/** The pauses between the pulls after the first one (≈ 2 minutes in all; ≤ 15 requests, well under the route's 30/min). */
export const CONFIRM_DELAYS_MS: readonly number[] = [2_000, 3_000, 5_000, 5_000, 10_000, 10_000, 15_000, 15_000, 20_000, 30_000];

export type ConfirmOutcome = 'paid' | 'reference' | 'void' | 'pending';

/** What an invoice answer means for the return page. */
export function confirmOutcome(inv: Pick<SaasInvoiceDto, 'state' | 'pendingReference'>): ConfirmOutcome {
  if (inv.state === 'paid') return 'paid';
  if (inv.state === 'cancelled' || inv.state === 'credited' || inv.state === 'failed') return 'void';
  if (inv.state === 'open' && inv.pendingReference) return 'reference';
  return 'pending';
}

export interface ConfirmDeps {
  refresh(ref: string): Promise<SaasInvoiceRefreshResponse>;
  /** runs `fn` after `ms`; returns the cancel function */
  later(fn: () => void, ms: number): () => void;
}

export class PaymentConfirmation {
  readonly phase = signal<ConfirmPhase>('checking');
  /** the last answer (the invoice and the subscription as the API has them) */
  readonly last = signal<SaasInvoiceRefreshResponse | null>(null);
  /** answers and errors so far */
  readonly attempts = signal(0);
  private cancelTimer: (() => void) | null = null;
  private stopped = false;
  private inflight = false;

  constructor(
    readonly ref: string,
    private readonly deps: ConfirmDeps,
    /** called once with the answer that settled it (paid, reference or void) */
    private readonly onSettled: (phase: 'paid' | 'reference' | 'void', r: SaasInvoiceRefreshResponse) => void = () => undefined,
    private readonly delays: readonly number[] = CONFIRM_DELAYS_MS,
  ) {}

  /** The first pull now. */
  start(): void {
    this.stopped = false;
    this.attempts.set(0);
    this.phase.set('checking');
    void this.tick();
  }

  /** «تحديث حالة الدفع» after a timeout: one more round of the whole schedule. */
  retry(): void {
    if (this.inflight) return;
    this.clear();
    this.start();
  }

  /** The page is leaving (or the answer came by another way): no more pulls. */
  stop(): void {
    this.stopped = true;
    this.clear();
  }

  private clear(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.inflight) return;
    this.inflight = true;
    let settled = false;
    try {
      const r = await this.deps.refresh(this.ref);
      if (this.stopped) return;
      this.last.set(r);
      const outcome = confirmOutcome(r.invoice);
      if (outcome !== 'pending') {
        settled = true;
        this.phase.set(outcome);
        this.stop();
        this.onSettled(outcome, r);
        return;
      }
    } catch (e) {
      if (this.stopped) return;
      const status = (e as { status?: number } | null)?.status;
      if (status === 404) return this.end('notFound');
      if (status === 401 || status === 403) return this.end('failed');
      // the network, 503 billing_unavailable, 429…: one more attempt later
    } finally {
      this.inflight = false;
      if (!settled && !this.stopped) this.attempts.update((n) => n + 1);
    }
    this.next();
  }

  private next(): void {
    if (this.stopped) return;
    const n = this.attempts();
    if (n > this.delays.length) {
      this.end('timeout');
      return;
    }
    this.phase.set('waiting');
    this.cancelTimer = this.deps.later(() => {
      this.cancelTimer = null;
      void this.tick();
    }, this.delays[n - 1] ?? this.delays[this.delays.length - 1]!);
  }

  private end(phase: ConfirmPhase): void {
    this.phase.set(phase);
    this.stop();
  }
}
