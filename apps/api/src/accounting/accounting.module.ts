import { Module, type OnModuleInit } from '@nestjs/common';
import { cairoToday } from '@ecms/shared';
import { registerDailyCenterHook } from '../modules/billing/monthly-billing.job.js';
import { AccountingController } from './accounting.controller.js';
import { AccountingBackfillJob, accountingDaily, AccountingSweepJob } from './jobs.js';
import './queue.js';

/**
 * «الحسابات» (docs/ACCOUNTING.md): the chart, the journal, shifts and cash documents, reports; the posting outbox's
 * flusher (registered by queue.ts on import), its sweep, the daily pass (accrual + reconciliation) on the monthly
 * billing's per-center hook, and the night backfill (a job of its own).
 */
@Module({ controllers: [AccountingController], providers: [AccountingSweepJob, AccountingBackfillJob] })
export class AccountingModule implements OnModuleInit {
  onModuleInit(): void {
    registerDailyCenterHook(async (db, _t, asOf) => {
      await accountingDaily(db, asOf || cairoToday());
    });
  }
}
