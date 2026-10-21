/**
 * The progress buffer's life (L-A4; docs/PHASE9-LMS-PLAN.md §12.2): the periodic flush starts with the module (never
 * under tests: the specs flush by hand) and the buffer is DRAINED at shutdown — in onModuleDestroy, which Nest runs
 * before any onApplicationShutdown (DbLifecycle closes the pools there), so the last ≤ 30 s of progress are written.
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { progressBuffer } from './progress-buffer.js';

/** The flush timer runs outside tests only (vitest sets VITEST; NODE_ENV=test). */
export const progressFlushEnabled = (): boolean => !process.env['VITEST'] && process.env['NODE_ENV'] !== 'test';

@Injectable()
export class LearningProgressDrain implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('LearningProgress');

  onModuleInit(): void {
    if (progressFlushEnabled()) progressBuffer.start();
  }

  async onModuleDestroy(): Promise<void> {
    const n = progressBuffer.size();
    try {
      await progressBuffer.drain();
    } catch (e) {
      this.log.warn(`progress drain: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (n) this.log.log(`progress drained (${n} pending)`);
  }
}
