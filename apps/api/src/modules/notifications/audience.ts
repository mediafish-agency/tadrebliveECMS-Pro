/**
 * Who receives a notification: ONE SQL query over users (alias u), never a per-user loop.
 *
 * An audience matches users by permissions (expanded like hasPerm: `*`, the permission, or `model:*`; owners always
 * match), by ids, by linked teacher, by role key, or everyone; several matchers are OR-ed. Then the hard rules,
 * enforced here and nowhere else:
 *  - active users only;
 *  - the actor is left out (unless `excludeActor: false`);
 *  - money never reaches a teacher-limited user (isTeacherLimited: not owner and has the role `teacher`);
 *  - attendance and groups reach a teacher-limited user only when their teacher is the group's or the session's teacher
 *    of the event's `scope` (or one of the scope's extra `teacherIds`, e.g. the teacher a session was taken from);
 *  - a category the user muted (user_settings.notification_prefs.muted) is skipped; account and announcements always
 *    arrive.
 */
import { sql, type SQL } from 'drizzle-orm';
import { isMutableCategory, type NotifCategory } from '@ecms/shared';
import { pgArray } from '../billing/sql.js';

export interface AudienceScope {
  /** the group the event is about: its teacher is in scope */
  groupId?: number | null;
  /** the session the event is about: its (substitute) teacher and its group's teacher are in scope */
  sessionId?: number | null;
  /** more teachers in scope (e.g. the session's previous teacher) */
  teacherIds?: readonly (number | null | undefined)[];
}

export interface Audience {
  /** holders of any of these permissions (and owners) */
  perms?: readonly string[];
  userIds?: readonly (number | null | undefined)[];
  /** users linked to these teachers (users.teacher_id) */
  teacherIds?: readonly (number | null | undefined)[];
  /** users with any of these role keys */
  roles?: readonly string[];
  /** every active user */
  all?: boolean;
  scope?: AudienceScope;
  /** default true: the user who caused the event is not told about it */
  excludeActor?: boolean;
  /** never a teacher-limited user, whatever the category (e.g. LMS events: canSyncLms refuses them) */
  excludeTeacherLimited?: boolean;
  /** AND: among the matched users, only these (tests on a shared database) */
  onlyUserIds?: readonly number[];
}

/** Teacher-limited (perms.ts isTeacherLimited) in SQL: not owner and holds the role `teacher`. */
export const TEACHER_LIMITED_SQL = sql`(not u.is_owner and exists (
  select 1 from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = u.id and r.key = 'teacher'))`;

/** Every permission string that grants `p` (hasPerm): '*', p itself and `model:*`. */
export function expandPerms(perms: readonly string[]): string[] {
  const out = new Set<string>(['*']);
  for (const p of perms) {
    out.add(p);
    out.add(`${p.split(':')[0]}:*`);
  }
  return [...out];
}

const ids = (list: readonly (number | null | undefined)[] | undefined): number[] =>
  [...new Set((list ?? []).filter((x): x is number => typeof x === 'number' && Number.isInteger(x) && x > 0))];

/** OR of the audience's matchers; null when it matches nobody. */
function matchers(a: Audience): SQL | null {
  const parts: SQL[] = [];
  if (a.all) parts.push(sql`true`);
  if (a.perms?.length) {
    parts.push(sql`(u.is_owner or exists (
      select 1 from user_roles ur join roles r on r.id = ur.role_id
      where ur.user_id = u.id and r.permissions && ${pgArray(expandPerms(a.perms))}::text[]))`);
  }
  const userIds = ids(a.userIds);
  if (userIds.length) parts.push(sql`u.id = any(${pgArray(userIds)}::int[])`);
  const teacherIds = ids(a.teacherIds);
  if (teacherIds.length) parts.push(sql`u.teacher_id = any(${pgArray(teacherIds)}::int[])`);
  if (a.roles?.length) {
    parts.push(sql`exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
      where ur.user_id = u.id and r.key = any(${pgArray([...new Set(a.roles)])}::text[]))`);
  }
  if (!parts.length) return null;
  return sql`(${sql.join(parts, sql` or `)})`;
}

/** The teachers in the event's scope (group's teacher, session's teacher and its group's teacher, extra ids). */
function scopeTeachers(s: AudienceScope | undefined): SQL {
  const groupId = s?.groupId ?? null;
  const sessionId = s?.sessionId ?? null;
  const extra = ids(s?.teacherIds);
  return sql`(
    select g.teacher_id from groups g where g.id = ${groupId}::int
    union all select x.teacher_id from class_sessions x where x.id = ${sessionId}::int
    union all select gx.teacher_id from class_sessions x join groups gx on gx.id = x.group_id where x.id = ${sessionId}::int
    union all select unnest(${pgArray(extra)}::int[]))`;
}

/**
 * `select u.id from users u where …` for one event, or null when the audience matches nobody.
 * `actorId` is left out unless `excludeActor === false`.
 */
export function recipientsSql(a: Audience, category: NotifCategory, actorId: number | null): SQL | null {
  const match = matchers(a);
  if (!match) return null;
  const where: SQL[] = [sql`u.active`, match];
  if (a.excludeActor !== false && actorId != null) where.push(sql`u.id <> ${actorId}::int`);
  if (category === 'money' || a.excludeTeacherLimited) where.push(sql`not ${TEACHER_LIMITED_SQL}`);
  if (a.onlyUserIds) where.push(sql`u.id = any(${pgArray(ids(a.onlyUserIds))}::int[])`);
  if (category === 'attendance' || category === 'groups') {
    where.push(sql`(not ${TEACHER_LIMITED_SQL} or u.teacher_id in ${scopeTeachers(a.scope)})`);
  }
  if (isMutableCategory(category)) {
    where.push(sql`not exists (select 1 from user_settings us
      where us.user_id = u.id and us.notification_prefs -> 'muted' @> jsonb_build_array(${category}::text))`);
  }
  return sql`select u.id from users u where ${sql.join(where, sql` and `)}`;
}
