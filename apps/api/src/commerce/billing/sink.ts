/**
 * Reaching B3's SubscriptionPaymentSink (commerce/billing/contracts.ts) lazily, like B3 reaches the issuer:
 * `ModuleRef.get(SUBSCRIPTION_PAYMENT_SINK, { strict: false })` at the moment a state is applied — so the billing module
 * boots whatever the merge order of the work packages, and a missing sink can never let a payment through unapplied:
 * applying a PAID invoice without the sink throws (the transaction rolls back, the pull is retried and a critical
 * alert is raised); a VOIDED one is only reported (onInvoiceVoided never moves a state by itself).
 */
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { SUBSCRIPTION_PAYMENT_SINK, type SubscriptionPaymentSink } from './contracts.js';

export class SinkMissingError extends Error {
  constructor() {
    super('SubscriptionPaymentSink is not registered: a paid invoice cannot be applied');
    this.name = 'SinkMissingError';
  }
}

@Injectable()
export class SinkResolver {
  private readonly log = new Logger('Billing');
  private cached: SubscriptionPaymentSink | null = null;

  constructor(private readonly moduleRef: ModuleRef) {}

  /** The sink, or null when no module provides it. */
  find(): SubscriptionPaymentSink | null {
    if (this.cached) return this.cached;
    try {
      this.cached = this.moduleRef.get<SubscriptionPaymentSink>(SUBSCRIPTION_PAYMENT_SINK, { strict: false });
    } catch {
      return null;
    }
    return this.cached;
  }

  /** The sink for a paid invoice (throws SinkMissingError without one). */
  require(): SubscriptionPaymentSink {
    const s = this.find();
    if (!s) throw new SinkMissingError();
    return s;
  }

  /** The sink for a voided invoice (null is logged: nothing to tell). */
  optional(): SubscriptionPaymentSink | null {
    const s = this.find();
    if (!s) this.log.warn('SubscriptionPaymentSink is not registered: onInvoiceVoided skipped');
    return s;
  }
}
