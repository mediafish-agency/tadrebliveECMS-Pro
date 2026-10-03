import { signal } from '@angular/core';
import type { Observable } from 'rxjs';

export interface CollectHandlers<R> {
  /** the payment failed (the same idempotency key is kept, so a retry can never charge twice) */
  error(e: unknown): void;
  /** the payment went through after the dialog was already gone (e.g. closed by navigation) */
  late?(r: R): void;
}

/**
 * Submission state of the receive-payment dialog, kept free of Angular DI so it can be unit-tested.
 *
 * - one payment in flight at a time (double clicks / Enter + click send one request);
 * - the idempotency key survives failed attempts and changes only for the next collection;
 * - the dialog cannot be closed while a payment is in flight;
 * - closing returns the last payment recorded by this dialog, even after «collect from another student» was used,
 *   so the opener always refreshes when money was taken.
 */
export class CollectSubmission<R> {
  private readonly inFlight = signal(false);
  private readonly shown = signal<R | null>(null);
  readonly pending = this.inFlight.asReadonly();
  readonly result = this.shown.asReadonly();

  private lastPaid: R | null = null;
  private key: string;
  private detached = false;

  constructor(private readonly newKey: () => string) {
    this.key = newKey();
  }

  get idempotencyKey(): string {
    return this.key;
  }

  /** Send the payment once. Returns false when refused (already sending, or the success screen is shown). */
  submit(send: (idempotencyKey: string) => Observable<R>, on: CollectHandlers<R>): boolean {
    if (this.inFlight() || this.shown()) return false;
    this.inFlight.set(true);
    send(this.key).subscribe({
      next: (r) => {
        this.lastPaid = r;
        this.inFlight.set(false);
        this.shown.set(r);
        if (this.detached) on.late?.(r);
      },
      error: (e) => {
        this.inFlight.set(false);
        on.error(e);
      },
    });
    return true;
  }

  /** Esc, the backdrop and Cancel are ignored while a payment is being sent. */
  canClose(): boolean {
    return !this.inFlight();
  }

  /** What the dialog closes with: the payment on screen, else the last one this dialog recorded. */
  closeValue(): R | undefined {
    return this.shown() ?? this.lastPaid ?? undefined;
  }

  /** «Collect from another student»: clear the success screen and use a new idempotency key. */
  next(): boolean {
    if (this.inFlight()) return false;
    this.shown.set(null);
    this.key = this.newKey();
    return true;
  }

  /** The dialog was destroyed; a payment still in flight reports through `late`. */
  detach(): void {
    this.detached = true;
  }
}
