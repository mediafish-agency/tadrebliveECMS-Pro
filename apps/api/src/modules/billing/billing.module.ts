import { Module, type OnModuleInit } from '@nestjs/common';
import { BillingController } from './billing.controller.js';
import { registerBillingHooks } from './billing.hooks.js';
import { MonthlyBillingJob } from './monthly-billing.job.js';
import { PublicReceiptController } from './public-receipt.controller.js';
import { RefundsController } from './refunds.controller.js';

/**
 * OWNER: A4. Plans → installments, payments (collect with FIFO allocation / void), refunds (refunds.ts), account,
 * receipts (staff, and the public one behind a receipt's QR).
 * Pure rules live in billing.logic.ts; money movements in ledger.ts. MonthlyBillingJob bills each month as it starts.
 */
@Module({ controllers: [BillingController, PublicReceiptController, RefundsController], providers: [MonthlyBillingJob] })
export class BillingModule implements OnModuleInit {
  onModuleInit(): void {
    registerBillingHooks();
  }
}
