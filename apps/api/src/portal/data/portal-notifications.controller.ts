/**
 * The portal's notifications — the app's «الإشعارات» (P8-A3; docs/PHASE8-APPS-PLAN.md §2.9; PORTAL_APP_PATHS), @PortalApi
 * (a portal session, the privacy notice accepted; a `p:` or `m:p:` token):
 *   GET  /api/portal/notifications?before=&limit=   PortalNotificationPage: the identity's rows about the students it
 *                                                   FOLLOWS NOW (ctx().portal.studentIds — the access rule of this very
 *                                                   request: a row about a student no longer followed is never shown),
 *                                                   newest first, only the kinds whose section the center shows
 *                                                   (portalPushKindsShown: money only with `showMoney`; P8-Q), ≤ MOBILE_LIMITS.portalNotificationsPage a page; `unread`
 *                                                   counts the same scope; `nextBefore` the next page's cursor (null: the end)
 *   POST /api/portal/notifications/:id/read         204 (idempotent; another identity's row, or one out of scope: nothing)
 *   POST /api/portal/notifications/read-all         204: every unread row in scope
 * Rows are written by the push producers (modules/push/portal-events.ts), ids and dates only; 90 days (push-retention.ts);
 * the identity's erase deletes them (portal_identities → CASCADE).
 */
import { Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { MOBILE_LIMITS, portalPushKindsShown, type PortalNotificationItem, type PortalNotificationPage, type PortalPushKind } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { PortalApi } from '../../auth/decorators.js';
import { tdb } from '../../core/tenancy/tenant-context.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { currentPortal, type PortalPrincipal } from '../contracts.js';

/** The kinds the center's portal shows now (a hidden section's or money's rows are never listed, counted or marked; P8-Q). */
const shownKinds = (me: PortalPrincipal) => pgArray(portalPushKindsShown(me.settings));

const pageSize = (v: string | undefined): number => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? Math.min(n, MOBILE_LIMITS.portalNotificationsPage) : MOBILE_LIMITS.portalNotificationsPage;
};
const cursor = (v: string | undefined): number | null => {
  const n = Number(v);
  return v !== undefined && /^\d{1,18}$/.test(v) && Number.isSafeInteger(n) && n > 0 ? n : null;
};
const iso = (v: Date | string | null): string | null => (v == null ? null : new Date(v).toISOString());

@PortalApi()
@Controller('api/portal/notifications')
export class PortalNotificationsController {
  @Get()
  async list(@Query('before') before: string | undefined, @Query('limit') limit: string | undefined): Promise<PortalNotificationPage> {
    const me = currentPortal();
    const scope = pgArray(me.studentIds);
    const size = pageSize(limit);
    const until = cursor(before);
    const db = tdb();
    const list = await rows<{ id: number; kind: PortalPushKind; studentId: number; params: PortalNotificationItem['params']; createdAt: Date | string; readAt: Date | string | null }>(db, sql`
      select id, kind, student_id as "studentId", params, created_at as "createdAt", read_at as "readAt" from portal_notifications
      where identity_id = ${me.identityId}::int and student_id = any(${scope}::int[]) and kind = any(${shownKinds(me)}::text[]) ${until ? sql`and id < ${until}` : sql``}
      order by id desc limit ${size + 1}`);
    const unread = await one<{ n: number }>(db, sql`select count(*)::int as n from portal_notifications
      where identity_id = ${me.identityId}::int and student_id = any(${scope}::int[]) and kind = any(${shownKinds(me)}::text[]) and read_at is null`);
    const items = list.slice(0, size).map((r): PortalNotificationItem => ({
      id: Number(r.id), kind: r.kind, studentId: r.studentId, params: r.params ?? {}, createdAt: iso(r.createdAt)!, readAt: iso(r.readAt),
    }));
    return { items, unread: unread?.n ?? 0, nextBefore: list.length > size ? items[items.length - 1]!.id : null };
  }

  @Post('read-all')
  @HttpCode(204)
  async readAll(): Promise<void> {
    const me = currentPortal();
    await tdb().execute(sql`update portal_notifications set read_at = now()
      where identity_id = ${me.identityId}::int and student_id = any(${pgArray(me.studentIds)}::int[]) and kind = any(${shownKinds(me)}::text[])
        and read_at is null`);
  }

  @Post(':id/read')
  @HttpCode(204)
  async read(@Param('id', ParseIntPipe) id: number): Promise<void> {
    const me = currentPortal();
    await tdb().execute(sql`update portal_notifications set read_at = now()
      where id = ${id} and identity_id = ${me.identityId}::int and student_id = any(${pgArray(me.studentIds)}::int[]) and read_at is null`);
  }
}
