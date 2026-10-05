import { Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { AttendanceSweepJob } from './attendance-sweep.job.js';
import { invalidateBadgeCache } from './badge-cache.js';
import './bus.js'; // registers the before-commit flusher with the core
import { notificationHub } from './hub.js';
import { AnnouncementsController, NotificationsController } from './notifications.controller.js';
import { NotificationsStreamController } from './stream.controller.js';
import { watchSignOuts } from './stream-auth.js';

/**
 * In-app notifications: the after-commit bus (bus.ts), recipients in SQL (audience.ts / deliver.ts), the live hub
 * (hub.ts) behind GET /api/notifications/stream, the REST endpoints, announcements, the «attendance not taken» sweep
 * and the daily pass (digests.ts, run by the monthly-billing job). On shutdown (destroy hooks run before the HTTP
 * server closes) every stream gets `bye shutdown` and ends, new streams are refused, and the server then drains the
 * ordinary requests in flight (core/http/drain.ts).
 */
@Module({
  imports: [AuthModule],
  controllers: [NotificationsController, AnnouncementsController, NotificationsStreamController],
  providers: [AttendanceSweepJob],
})
export class NotificationsModule implements OnModuleInit, OnModuleDestroy {
  private readonly unsubscribe: (() => void)[] = [];

  onModuleInit(): void {
    const hub = notificationHub();
    hub.resume();
    this.unsubscribe.push(watchSignOuts(hub), hub.onBadges(invalidateBadgeCache));
  }

  onModuleDestroy(): void {
    for (const u of this.unsubscribe.splice(0)) u();
    notificationHub().closeAll('shutdown');
  }
}
