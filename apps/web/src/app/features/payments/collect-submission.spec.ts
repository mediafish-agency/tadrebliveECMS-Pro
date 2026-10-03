import { describe, expect, it, vi } from 'vitest';
import { Subject } from 'rxjs';
import { CollectSubmission } from './collect-submission';

type Paid = { paymentId: number; receiptNo: string };

function setup() {
  let n = 0;
  const sub = new CollectSubmission<Paid>(() => `key-${++n}`);
  const requests: { key: string; res: Subject<Paid> }[] = [];
  const send = (key: string) => {
    const res = new Subject<Paid>();
    requests.push({ key, res });
    return res;
  };
  const answer = (i: number, r: Paid) => {
    requests[i]!.res.next(r);
    requests[i]!.res.complete();
  };
  const fail = (i: number, e: unknown = { status: 0 }) => requests[i]!.res.error(e);
  return { sub, send, requests, answer, fail };
}

describe('CollectSubmission — receive-payment dialog (#27)', () => {
  it('cannot be closed while the payment is in flight; closing after success returns the payment', () => {
    const { sub, send, answer } = setup();
    sub.submit(send, { error: vi.fn() });
    expect(sub.pending()).toBe(true);
    expect(sub.canClose()).toBe(false); // Cancel / Esc / backdrop are ignored now

    answer(0, { paymentId: 7, receiptNo: 'R-7' });
    expect(sub.pending()).toBe(false);
    expect(sub.canClose()).toBe(true);
    expect(sub.closeValue()).toEqual({ paymentId: 7, receiptNo: 'R-7' }); // the caller refreshes
  });

  it('a double submit sends one request', () => {
    const { sub, send, requests, answer } = setup();
    expect(sub.submit(send, { error: vi.fn() })).toBe(true);
    expect(sub.submit(send, { error: vi.fn() })).toBe(false); // second click / Enter while sending
    expect(requests).toHaveLength(1);
    answer(0, { paymentId: 1, receiptNo: 'R-1' });
    expect(sub.submit(send, { error: vi.fn() })).toBe(false); // the success screen is shown: no resubmit
    expect(requests).toHaveLength(1);
  });

  it('a retry after a failure reuses the idempotency key; the next student gets a new one', () => {
    const { sub, send, requests, fail, answer } = setup();
    const error = vi.fn();
    sub.submit(send, { error });
    fail(0, { status: 0 }); // the connection dropped: the server may or may not have recorded it
    expect(error).toHaveBeenCalledTimes(1);
    expect(sub.closeValue()).toBeUndefined();

    sub.submit(send, { error });
    expect(requests[1]!.key).toBe(requests[0]!.key); // server dedupes → never charged twice
    answer(1, { paymentId: 2, receiptNo: 'R-2' });

    expect(sub.next()).toBe(true);
    sub.submit(send, { error });
    expect(requests[2]!.key).not.toBe(requests[0]!.key);
  });

  it('closing after «another student» still reports the payment already taken', () => {
    const { sub, send, answer } = setup();
    sub.submit(send, { error: vi.fn() });
    answer(0, { paymentId: 3, receiptNo: 'R-3' });
    sub.next(); // collect from another student, then Cancel without paying
    expect(sub.result()).toBeNull();
    expect(sub.closeValue()).toEqual({ paymentId: 3, receiptNo: 'R-3' });
  });

  it('«another student» is refused while a payment is in flight (the key must not change mid-request)', () => {
    const { sub, send } = setup();
    sub.submit(send, { error: vi.fn() });
    const key = sub.idempotencyKey;
    expect(sub.next()).toBe(false);
    expect(sub.idempotencyKey).toBe(key);
  });

  it('a payment that completes after the dialog was destroyed is reported through `late`', () => {
    const { sub, send, answer } = setup();
    const late = vi.fn();
    sub.submit(send, { error: vi.fn(), late });
    sub.detach(); // dialog closed by navigation while sending
    answer(0, { paymentId: 9, receiptNo: 'R-9' });
    expect(late).toHaveBeenCalledWith({ paymentId: 9, receiptNo: 'R-9' });
  });

  it('no late notice while the dialog is still open (the success screen shows it)', () => {
    const { sub, send, answer } = setup();
    const late = vi.fn();
    sub.submit(send, { error: vi.fn(), late });
    answer(0, { paymentId: 4, receiptNo: 'R-4' });
    expect(late).not.toHaveBeenCalled();
  });
});
