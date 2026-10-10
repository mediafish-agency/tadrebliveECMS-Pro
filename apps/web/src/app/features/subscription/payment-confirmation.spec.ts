import { describe, expect, it, vi } from 'vitest';
import type { CenterSubscriptionView, SaasInvoiceDto, SaasInvoiceRefreshResponse } from '@ecms/shared';
import { CONFIRM_DELAYS_MS, PaymentConfirmation, confirmOutcome } from './payment-confirmation';

const REF = '0b5c2e1a-3c1d-4f5e-9a7b-1c2d3e4f5a6b';
const inv = (patch: Partial<SaasInvoiceDto> = {}) => ({ ref: REF, state: 'open', pendingReference: null, payable: true, ...patch }) as SaasInvoiceDto;
const answer = (patch: Partial<SaasInvoiceDto> = {}): SaasInvoiceRefreshResponse => ({ invoice: inv(patch), subscription: { state: 'active' } as CenterSubscriptionView });
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

/** A confirmation over hand-run timers: `step()` runs the next scheduled pull and lets its answer land. */
function harness(answers: (() => Promise<SaasInvoiceRefreshResponse>)[]) {
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const refresh = vi.fn(async (ref: string) => {
    expect(ref).toBe(REF);
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    return next();
  });
  const settled = vi.fn();
  const c = new PaymentConfirmation(REF, {
    refresh,
    later: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return () => (t.cancelled = true);
    },
  }, settled);
  const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  const step = async () => {
    const t = timers.find((x) => !x.cancelled && !(x as { ran?: boolean }).ran);
    if (!t) throw new Error('nothing scheduled');
    (t as { ran?: boolean }).ran = true;
    t.fn();
    await flush();
  };
  return { c, refresh, settled, timers, flush, step };
}

describe('confirmOutcome: what an invoice answer means on the return page', () => {
  it('paid, a deferred method (reference / wallet / 3DS), void, still waiting', () => {
    expect(confirmOutcome(inv({ state: 'paid' }))).toBe('paid');
    expect(confirmOutcome(inv({ pendingReference: { method: 'pay_at_fawry', reference: '987654321', expiresAt: null } }))).toBe('reference');
    expect(confirmOutcome(inv({ pendingReference: { method: 'wallet', reference: null, expiresAt: null } }))).toBe('reference');
    for (const state of ['cancelled', 'credited', 'failed'] as const) expect(confirmOutcome(inv({ state })), state).toBe('void');
    expect(confirmOutcome(inv())).toBe('pending');
    expect(confirmOutcome(inv({ state: 'pending' }))).toBe('pending');
  });
});

describe('PaymentConfirmation: «جارٍ تأكيد الدفع…» pulls until Odoo\'s answer settles it', () => {
  it('paid at the first pull: settles at once, nothing scheduled', async () => {
    const h = harness([async () => answer({ state: 'paid' })]);
    h.c.start();
    expect(h.c.phase()).toBe('checking');
    await h.flush();
    expect(h.c.phase()).toBe('paid');
    expect(h.settled).toHaveBeenCalledWith('paid', expect.objectContaining({ invoice: expect.objectContaining({ state: 'paid' }) }));
    expect(h.timers).toHaveLength(0);
    expect(h.c.last()?.invoice.state).toBe('paid');
  });

  it('still open: asks again after the schedule\'s pauses, then paid', async () => {
    const h = harness([async () => answer(), async () => answer(), async () => answer({ state: 'paid' })]);
    h.c.start();
    await h.flush();
    expect(h.c.phase()).toBe('waiting');
    expect(h.timers.map((t) => t.ms)).toEqual([CONFIRM_DELAYS_MS[0]]);
    await h.step();
    expect(h.timers.map((t) => t.ms)).toEqual([CONFIRM_DELAYS_MS[0], CONFIRM_DELAYS_MS[1]]);
    await h.step();
    expect(h.c.phase()).toBe('paid');
    expect(h.refresh).toHaveBeenCalledTimes(3);
    expect(h.settled).toHaveBeenCalledTimes(1);
  });

  it('a Pay-at-Fawry reference or a voided invoice settles without polling further', async () => {
    const ref = harness([async () => answer({ pendingReference: { method: 'pay_at_fawry', reference: '987654321', expiresAt: '2026-10-12T10:00:00Z' } })]);
    ref.c.start();
    await ref.flush();
    expect(ref.c.phase()).toBe('reference');
    expect(ref.settled).toHaveBeenCalledWith('reference', expect.anything());
    const gone = harness([async () => answer({ state: 'cancelled' })]);
    gone.c.start();
    await gone.flush();
    expect(gone.c.phase()).toBe('void');
  });

  it('network errors and 503 billing_unavailable count as attempts; the schedule goes on', async () => {
    const h = harness([async () => Promise.reject(httpError(0)), async () => Promise.reject(httpError(503)), async () => answer({ state: 'paid' })]);
    h.c.start();
    await h.flush();
    expect(h.c.phase()).toBe('waiting');
    await h.step();
    expect(h.c.phase()).toBe('waiting');
    expect(h.c.attempts()).toBe(2);
    await h.step();
    expect(h.c.phase()).toBe('paid');
  });

  it('404: not this center\'s invoice; 403: refused — both stop at once', async () => {
    const nf = harness([async () => Promise.reject(httpError(404))]);
    nf.c.start();
    await nf.flush();
    expect(nf.c.phase()).toBe('notFound');
    expect(nf.timers).toHaveLength(0);
    const no = harness([async () => Promise.reject(httpError(403))]);
    no.c.start();
    await no.flush();
    expect(no.c.phase()).toBe('failed');
    expect(no.settled).not.toHaveBeenCalled();
  });

  it('gives up after the whole schedule (≈ 2 minutes); «تحديث حالة الدفع» starts a new round', async () => {
    const pulls = CONFIRM_DELAYS_MS.length + 1;
    const h = harness([...Array.from({ length: pulls }, () => async () => answer()), async () => answer({ state: 'paid' })]);
    h.c.start();
    await h.flush();
    for (let i = 0; i < CONFIRM_DELAYS_MS.length; i++) await h.step();
    expect(h.c.phase()).toBe('timeout');
    expect(h.refresh).toHaveBeenCalledTimes(pulls);
    expect(CONFIRM_DELAYS_MS.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(120_000);
    h.c.retry();
    expect(h.c.phase()).toBe('checking');
    await h.flush();
    expect(h.c.phase()).toBe('paid');
  });

  it('stop() (the page left): the pending pull is cancelled and a late answer changes nothing', async () => {
    let release!: (r: SaasInvoiceRefreshResponse) => void;
    const h = harness([() => new Promise((r) => (release = r))]);
    h.c.start();
    h.c.stop();
    release(answer({ state: 'paid' }));
    await h.flush();
    expect(h.c.phase()).toBe('checking');
    expect(h.settled).not.toHaveBeenCalled();
    expect(h.timers).toHaveLength(0);
  });
});
