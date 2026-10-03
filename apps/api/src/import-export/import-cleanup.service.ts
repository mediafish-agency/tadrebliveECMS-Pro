import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ImportStore } from './store/import-store.js';

const SWEEP_EVERY_MS = 15 * 60 * 1000;

/** Removes staged import jobs older than their 2 h TTL (in-process interval, no cron needed). */
@Injectable()
export class ImportCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('ImportCleanup');
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly store: ImportStore) {}

  onModuleInit(): void {
    void this.sweep();
    this.timer = setInterval(() => void this.sweep(), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async sweep(): Promise<void> {
    try {
      const removed = await this.store.sweep();
      if (removed) this.log.log(`removed ${removed} expired import job(s)`);
    } catch (e) {
      this.log.warn(`import cleanup failed: ${(e as Error).message}`);
    }
  }
}
