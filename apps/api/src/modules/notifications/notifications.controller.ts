/**
 * The current user's notifications (center hosts; any signed-in user; own receipts only) and the menu badges,
 * plus the center's announcements (`announcement:send`).
 */
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { z } from 'zod';
import type { AnnouncementRow, NavBadges, NotificationPage, NotificationPoll, NotificationReadResponse } from '@ecms/shared';
import { AllowReadOnly, Can } from '../../auth/decorators.js';
import { apiError } from '../../core/http/errors.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { createAnnouncement, listAnnouncements } from './announcements.js';
import { notificationHub } from './hub.js';
import { AnnouncementSchema, IdParamSchema, ListQuerySchema, PollQuerySchema, ReadAllSchema } from './notifications.schemas.js';
import { listNotifications, markAllRead, markRead, navBadges, pollNotifications, removeNotification } from './notifications.service.js';

const notFound = () => apiError(404, 'notification_not_found', { ar: 'هذا الإشعار غير موجود', en: 'Notification not found' });

@Controller('api/notifications')
export class NotificationsController {
  /** GET /api/notifications?before=&limit=&unread=1&category= — newest first, cursor paging. */
  @Get()
  list(@Query(new ZodPipe(ListQuerySchema)) q: z.infer<typeof ListQuerySchema>): Promise<NotificationPage> {
    return listNotifications(tdb(), currentUser().id, q);
  }

  /** GET /api/notifications/poll?after= — the fallback while the stream is down. */
  @Get('poll')
  @SkipThrottle() // every 60 s per tab while the stream is down: cheap, never counted against the office's IP
  poll(@Query(new ZodPipe(PollQuerySchema)) q: z.infer<typeof PollQuerySchema>): Promise<NotificationPoll> {
    return pollNotifications(tdb(), currentUser().id, q.after ?? 0);
  }

  /** GET /api/notifications/badges — menu counts the user may see (cached 30 s per center and scope). */
  @Get('badges')
  @SkipThrottle() // refetched after each `badges` hint (cached 30 s, single-flight)
  badges(): Promise<NavBadges> {
    return navBadges(tdb(), currentTenant().id, currentUser());
  }

  /** POST /api/notifications/:id/read — the user's own inbox: open in read_only («اشتراك المركز», §4.3), like read-all and delete */
  @Post(':id/read')
  @HttpCode(200)
  @AllowReadOnly()
  async read(@Param('id', new ZodPipe(IdParamSchema)) id: number): Promise<NotificationReadResponse> {
    const user = currentUser();
    const r = await markRead(tdb(), user.id, id);
    if (!r) throw notFound();
    notificationHub().read(currentTenant().id, user.id, { ids: [id] });
    return r;
  }

  /** POST /api/notifications/read-all `{ category? }` — the user's other tabs get a `read` event. */
  @Post('read-all')
  @HttpCode(200)
  @AllowReadOnly()
  async readAll(@Body(new ZodPipe(ReadAllSchema)) body: z.infer<typeof ReadAllSchema>): Promise<NotificationReadResponse> {
    const user = currentUser();
    const category = body?.category;
    const r = await markAllRead(tdb(), user.id, category);
    if (r.changed) notificationHub().read(currentTenant().id, user.id, category ? { category } : { all: true });
    return { unread: r.unread };
  }

  /** DELETE /api/notifications/:id — removes it from the user's list (204, also when it was already gone). */
  @Delete(':id')
  @HttpCode(204)
  @AllowReadOnly()
  async remove(@Param('id', new ZodPipe(IdParamSchema)) id: number): Promise<void> {
    const user = currentUser();
    const r = await removeNotification(tdb(), user.id, id);
    if (r?.wasUnread) notificationHub().read(currentTenant().id, user.id, { ids: [id] });
  }
}

@Controller('api/announcements')
export class AnnouncementsController {
  /** GET /api/announcements — history with recipient / read counts. */
  @Get()
  @Can('announcement:send')
  list(): Promise<AnnouncementRow[]> {
    return listAnnouncements(tdb());
  }

  /** POST /api/announcements — to every user or to some roles; at most 10 per hour per center. */
  @Post()
  @Can('announcement:send')
  create(@Body(new ZodPipe(AnnouncementSchema)) body: z.infer<typeof AnnouncementSchema>): Promise<AnnouncementRow> {
    const user = currentUser();
    const tenantId = currentTenant().id;
    return runInTx((tx) => createAnnouncement(tx, tenantId, user.id, body));
  }
}
