import { Module, type OnModuleInit } from '@nestjs/common';
import { BillingController } from './billing.controller.js';
import { registerBillingHooks } from './billing.hooks.js';

/**
 * OWNER: A4. Plans → installments, payments (collect with FIFO allocation / void), account, receipts.
 * Pure rules live in billing.logic.ts; money movements in ledger.ts.
 */
@Module({ controllers: [BillingController] })
export class BillingModule implements OnModuleInit {
  onModuleInit(): void {
    registerBillingHooks();
  }
}
