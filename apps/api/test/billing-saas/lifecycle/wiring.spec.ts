/**
 * The B1 ↔ B3 seams resolve in the real module graph (no override, no database: the providers are only constructed).
 * Both sides find each other lazily (commerce/billing/contracts.ts): B1's SinkResolver must reach B3's
 * LifecyclePaymentSink under SUBSCRIPTION_PAYMENT_SINK — a missing sink would refuse every payment — and B3's
 * InvoiceIssuerRef must reach B1's SaasInvoiceIssuer under SAAS_INVOICE_ISSUER — a missing issuer would silently
 * issue no renewal and void nothing at the lock. Without SaasBillingModule (a commerce-only app) the issuer is null.
 */
import '../../core/test-env.js';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ODOO_ENV ??= 'test';

const { Test } = await import('@nestjs/testing');
const { AppModule } = await import('../../../src/app.module.js');
const { CommerceModule } = await import('../../../src/commerce/commerce.module.js');
const { SinkResolver } = await import('../../../src/commerce/billing/sink.js');
const { SaasInvoiceIssuerService } = await import('../../../src/commerce/billing/issuer.js');
const { LifecyclePaymentSink } = await import('../../../src/commerce/lifecycle/payment-sink.js');
const { InvoiceIssuerRef } = await import('../../../src/commerce/lifecycle/subscription-billing.js');
const { TenancyModule } = await import('../../../src/core/tenancy/tenancy.module.js');
const { PlatformModule } = await import('../../../src/platform/platform.module.js');

describe('B1 ↔ B3 seams (module graph)', () => {
  it('the app: B1 finds B3\'s payment sink, B3 finds B1\'s invoice issuer', async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    try {
      expect(m.get(SinkResolver, { strict: false }).find()).toBeInstanceOf(LifecyclePaymentSink);
      expect(m.get(InvoiceIssuerRef, { strict: false }).get()).toBeInstanceOf(SaasInvoiceIssuerService);
    } finally {
      await m.close();
    }
  }, 60_000);

  it('without the billing module the issuer is absent (renewals and voids are skipped, never thrown)', async () => {
    const m = await Test.createTestingModule({ imports: [TenancyModule, PlatformModule, CommerceModule] }).compile();
    try {
      expect(m.get(InvoiceIssuerRef, { strict: false }).get()).toBeNull();
    } finally {
      await m.close();
    }
  }, 60_000);
});
