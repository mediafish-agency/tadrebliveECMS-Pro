/**
 * Announcements («الإعلانات»): plain-text title + body from the owner / an admin (`announcement:send`) to every user
 * or to some roles of the center, at most ANNOUNCEMENTS_PER_HOUR per center. Stored as a notification of kind
 * `announcement` (title / body columns, the audience in `ref`), kept in the history even when nobody received it.
 */
import { sql } from 'drizzle-orm';
import { type AnnouncementAudience, type AnnouncementRequest, type AnnouncementRow, type L } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows, toIso } from '../billing/sql.js';
import { loadUserRefs } from '../users/user-ref.js';
import { recipientsSql } from './audience.js';
import { afterCommit, publish } from './bus.js';
import { toItem } from './deliver.js';

export const ANNOUNCEMENTS_PER_HOUR = 10;

const MSG = {
  rate: { ar: 'تم الوصول إلى الحد الأقصى للإعلانات في الساعة (10 إعلانات). حاول مرة أخرى لاحقًا.', en: 'Too many announcements this hour (10 at most), try again later' },
  roles: { ar: 'أحد الأدوار المختارة غير موجود', en: 'Unknown role' },
  empty: { ar: 'يجب إدخال عنوان الإعلان ونصه', en: 'The announcement needs a title and a text' },
} satisfies Record<string, L>;

// C0 controls (except tab / newline) and DEL never reach anyone's screen
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** One line of plain text: newlines become spaces, runs of spaces collapse. */
export const cleanTitle = (s: string): string => s.replace(/\r\n?|\n/g, ' ').replace(CONTROL, '').replace(/[ \t]+/g, ' ').trim();
/** Plain text with line breaks (at most one empty line in a row). */
export const cleanBody = (s: string): string =>
  s.replace(/\r\n?/g, '\n').replace(CONTROL, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

interface AnnRow {
  id: number;
  title: string;
  body: string;
  audience: AnnouncementAudience | null;
  createdAt: Date | string;
  actorName: string | null;
  actorAvatar: string | null;
  recipients: number;
  read: number;
}

const toRow = (r: AnnRow): AnnouncementRow => ({
  id: Number(r.id), title: r.title, body: r.body, audience: r.audience ?? { all: true }, createdAt: toIso(r.createdAt)!,
  actorName: r.actorName, actorAvatar: r.actorAvatar ?? null, recipients: r.recipients, read: r.read,
});

/** POST: inside the caller's transaction (runInTx). Serialized per center so the hourly limit holds. */
export async function createAnnouncement(tx: TenantConn, tenantId: number, actorId: number, req: AnnouncementRequest): Promise<AnnouncementRow> {
  const title = cleanTitle(req.title);
  const body = cleanBody(req.body);
  if (!title || !body) throw apiError(422, 'announcement_empty', MSG.empty);
  const audience: AnnouncementAudience = 'roles' in req.audience ? { roles: [...new Set(req.audience.roles)] } : { all: true };
  if ('roles' in audience) {
    const found = await rows<{ key: string }>(tx, sql`select key from roles where key = any(${pgArray(audience.roles)}::text[])`);
    if (found.length !== audience.roles.length) throw apiError(422, 'invalid_roles', MSG.roles);
  }
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ecms:announcements'))`);
  const recent = await one<{ n: number }>(tx, sql`
    select count(*)::int as n from notifications where kind = 'announcement' and created_at > now() - interval '1 hour'`);
  if ((recent?.n ?? 0) >= ANNOUNCEMENTS_PER_HOUR) throw apiError(429, 'announcement_rate_limited', MSG.rate, { perHour: ANNOUNCEMENTS_PER_HOUR });

  const n = await one<Parameters<typeof toItem>[0]>(tx, sql`
    insert into notifications (kind, category, severity, params, title, body, link, ref, actor_id)
    values ('announcement', 'announcement', 'info', '{}'::jsonb, ${title}, ${body}, '/notifications',
      ${JSON.stringify({ audience })}::jsonb, ${actorId})
    returning id, kind, category, severity, params, title, body, link, created_at as "createdAt"`);
  const recipients = recipientsSql('roles' in audience ? { roles: audience.roles } : { all: true }, 'announcement', actorId);
  const got = recipients
    ? await rows<{ userId: number }>(tx, sql`
        insert into notification_receipts (user_id, notification_id, category)
        select u.id, ${n!.id}::int8, 'announcement' from (${recipients}) u
        returning user_id as "userId"`)
    : [];
  const item = toItem(n!);
  const deliveries = got.map((g) => ({ userId: g.userId, item }));
  afterCommit(() => publish(tenantId, deliveries));
  const actor = (await loadUserRefs(tx, [actorId])).get(actorId);
  return {
    id: item.id, title, body, audience, createdAt: item.createdAt, actorName: actor?.name ?? null, actorAvatar: actor?.avatar ?? null, recipients: got.length, read: 0,
  };
}

/** GET: the center's announcements, newest first, with how many received and read each. */
export async function listAnnouncements(conn: TenantConn, limit = 100): Promise<AnnouncementRow[]> {
  const list = await rows<AnnRow>(conn, sql`
    select n.id, n.title, n.body, n.ref -> 'audience' as audience, n.created_at as "createdAt", u.name as "actorName", u.avatar_path as "actorAvatar",
      (select count(*)::int from notification_receipts r where r.notification_id = n.id) as recipients,
      (select count(*)::int from notification_receipts r where r.notification_id = n.id and r.read_at is not null) as read
    from notifications n left join users u on u.id = n.actor_id
    where n.kind = 'announcement'
    order by n.id desc
    limit ${Math.min(Math.max(limit, 1), 200)}`);
  return list.map(toRow);
}
