/**
 * Staff users as shown beside their name (@ecms/shared people.ts UserRef: id, name, the photo's path) — for the screens
 * that hold user ids and want the names and avatars of all of them: ONE `= any($1)` query, never one per row. The joins
 * that already read a user's name (chat, announcements) read `avatar_path` in the same join instead; the engine's
 * many2one to a user carries it as `M2O.avatar` (registry/query/fields.ts m2oAvatarExpr).
 */
import type { UserRef } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../billing/sql.js';

/** The UserRef of each id that exists (archived users too: a name in the history stays a name), by id. */
export async function loadUserRefs(conn: TenantConn, ids: readonly (number | null | undefined)[]): Promise<Map<number, UserRef>> {
  const wanted = [...new Set(ids.filter((id): id is number => Number.isInteger(id) && id! > 0))];
  if (!wanted.length) return new Map();
  const list = await rows<UserRef>(conn, sql`select u.id, u.name, u.avatar_path as avatar from users u where u.id = any(${pgArray(wanted)}::int[])`);
  return new Map(list.map((u) => [Number(u.id), { id: Number(u.id), name: u.name, avatar: u.avatar ?? null }]));
}
