import { Module, type OnModuleInit } from '@nestjs/common';
import { cairoToday } from '@ecms/shared';
import { registerDailyCenterHook } from '../modules/billing/monthly-billing.job.js';
import { AccountingController } from './accounting.controller.js';
import { accountingDaily, AccountingSweepJob } from './jobs.js';
import './queue.js';

/**
 * «الحسابات» (docs/ACCOUNTING.md): the chart, the journal, shifts and cash documents, reports; the posting outbox's
 * flusher (registered by queue.ts on import), its sweep, and the daily pass (accrual + reconciliation) on the monthly
 * billing's per-center hook.
 */
@Module({ controllers: [AccountingController], providers: [AccountingSweepJob] })
export class AccountingModule implements OnModuleInit {
  onModuleInit(): void {
    registerDailyCenterHook(async (db, _t, asOf) => {
      await accountingDaily(db, asOf || cairoToday());
    });
  }
}
