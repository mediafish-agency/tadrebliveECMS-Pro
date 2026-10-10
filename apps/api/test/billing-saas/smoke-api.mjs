#!/usr/bin/env node
/**
 * The ECMS API for the real-Odoo smoke test while B3's lifecycle is not merged: the built app (dist/) exactly as
 * main.ts boots it (`rawBody: true`, configureApp, PORT / BIND), plus a STUB SubscriptionPaymentSink (B3's seam,
 * commerce/billing/contracts.ts) that records the paid facts and sets the subscription active with
 * `current_period_end = greatest(…, periodEnd)`. Once B3 is merged, run `node dist/main.js` instead.
 *
 *   npm run build:shared && npm run build:api
 *   node --env-file=<env file> apps/api/test/billing-saas/smoke-api.mjs
 */
import 'reflect-metadata';
import { Global, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import '../../dist/db/pg.js';
import { AppModule } from '../../dist/app.module.js';
import { SUBSCRIPTION_PAYMENT_SINK } from '../../dist/commerce/billing/contracts.js';
import { env } from '../../dist/config/env.js';
import { configureApp } from '../../dist/core/http/app-setup.js';

const log = new Logger('StubSink');

const sink = {
  async onInvoicePaid(f, tx) {
    log.log(`onInvoicePaid invoice ${f.invoiceId} (${f.kind}, ${f.environment}) ${f.periodStart} → ${f.periodEnd} ${f.amountTotal}`);
    await tx.execute(sql`update subscriptions set state = 'active', price_id = ${f.priceId}, period = ${f.period},
      current_period_start = coalesce(current_period_start, ${f.periodStart}::date),
      current_period_end = greatest(coalesce(current_period_end, ${f.periodEnd}::date), ${f.periodEnd}::date), version = version + 1, updated_at = now()
      where id = ${f.subscriptionId}`);
    await tx.execute(sql`insert into subscription_events (subscription_id, tenant_id, kind, from_state, to_state, actor, reason, details)
      select id, tenant_id, 'paid', state, 'active', 'odoo', 'stub sink (B3 not merged)', ${JSON.stringify({ invoiceId: f.invoiceId, periodEnd: f.periodEnd })}::jsonb
        from subscriptions where id = ${f.subscriptionId}`);
  },
  async onInvoiceVoided(f) {
    log.log(`onInvoiceVoided invoice ${f.invoiceId} (${f.reason})`);
  },
};

class StubSinkModule {}
Global()(StubSinkModule);
Module({ providers: [{ provide: SUBSCRIPTION_PAYMENT_SINK, useValue: sink }], exports: [SUBSCRIPTION_PAYMENT_SINK] })(StubSinkModule);
class SmokeRoot {}
Module({ imports: [StubSinkModule, AppModule] })(SmokeRoot);

const e = env();
const app = await NestFactory.create(SmokeRoot, { rawBody: true, bufferLogs: true });
configureApp(app);
await app.listen(e.PORT, e.BIND);
new Logger('process').log(`ECMS API (stub sink) listening on ${e.BIND}:${e.PORT}, ODOO_ENV=${e.ODOO_ENV}`);
