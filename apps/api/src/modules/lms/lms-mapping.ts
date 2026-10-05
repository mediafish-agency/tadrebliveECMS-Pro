/**
 * «ربط الدورات بالصفوف»: (grade, month[, subject]) → LMS course (+ group) of the current (environment, instance).
 *
 * GET: the grid (academic months, active grades with the subjects of their active groups, the scope's mappings with
 * how many rows already reached the LMS on each, and the «بانتظار الربط» counts of `no_mapping` rows).
 * PUT {set, clear}: validated against the catalog (422 lms_invalid_course / lms_group_required), names snapshotted,
 * and — in the same transaction — every (student, month) pair a changed cell can affect is queued for reconcile.
 * Rows that already reached the LMS never move (reconcile keeps sticky rows on their slot): they are counted in
 * `activeUnchanged`.
 */
import { sql } from 'drizzle-orm';
import {
  academicMonths, lmsSlotKey,
  type LmsCatalogCourse, type LmsCellCount, type LmsCourseMeta, type LmsMapping, type LmsMappingGrade, type LmsMappingKey,
  type LmsMappingsResponse, type LmsMappingsUpdateResult,
} from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import { runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { audit } from '../billing/ledger.js';
import { loadCenter, pgArray, rows, toIso } from '../billing/sql.js';
import { afterCommit } from '../notifications/bus.js';
import { catalogCourses } from './lms-catalog.js';
import { lmsError } from './lms-errors.js';
import { loadSettings, scopeOf } from './lms-settings.js';
import type { LmsMappingsUpdateBody } from './lms.schemas.js';
import { lmsWake } from './lms-wake.js';

/** SQL: the row reached the LMS (it keeps its slot and course; shared LMS_STICKY_STATUSES). Alias r. */
export const STICKY_SQL = sql`(r.subscription_id is not null or r.in_doubt or r.status in ('active', 'suspended', 'conflict', 'removing'))`;

type SetEntry = LmsMappingsUpdateBody['set'][number] & { groupId: number | null };

interface MappingRow {
  id: number;
  gradeId: number;
  subjectId: number | null;
  periodMonth: string;
  courseId: number | null;
  groupId: number | null;
  courseName: string | null;
  groupName: string | null;
  courseMeta: LmsCourseMeta | null;
  updatedAt: Date | string;
  activeCount: number;
}

/** GET API.lms.mappings. */
export async function getMappings(conn: TenantConn): Promise<LmsMappingsResponse> {
  const row = await loadSettings(conn);
  const scope = scopeOf(row);
  const center = await loadCenter(conn);
  const months = academicMonths(center.academicYearStart, center.academicYearEnd);
  const from = months[0]!;
  const to = months[months.length - 1]!;

  const gradeRows = await rows<{ id: number; nameAr: string; nameEn: string | null }>(conn, sql`
    select id, name_ar as "nameAr", name_en as "nameEn" from grades where active order by sequence, id`);
  const subjectRows = await rows<{ gradeId: number; id: number; nameAr: string; nameEn: string | null }>(conn, sql`
    select distinct g.grade_id as "gradeId", s.id, s.name_ar as "nameAr", s.name_en as "nameEn"
    from groups g join subjects s on s.id = g.subject_id
    where g.active and g.state = 'active'
    order by 1, 3`);
  const grades: LmsMappingGrade[] = gradeRows.map((g) => ({
    ...g, subjects: subjectRows.filter((s) => s.gradeId === g.id).map(({ id, nameAr, nameEn }) => ({ id, nameAr, nameEn })),
  }));

  const list = await rows<MappingRow>(conn, sql`
    select m.id, m.grade_id as "gradeId", m.subject_id as "subjectId", m.period_month as "periodMonth",
      m.lms_course_id as "courseId", m.lms_group_id as "groupId", m.course_name as "courseName", m.group_name as "groupName",
      m.course_meta as "courseMeta", m.updated_at as "updatedAt",
      (select count(*)::int from lms_subscriptions r
        where r.environment = m.environment and r.instance_id = m.instance_id and r.period_month = m.period_month
          and r.grade_id = m.grade_id and r.slot_key in (
            case when m.subject_id is null then 'g' || m.grade_id else 'g' || m.grade_id || 's' || m.subject_id end,
            case when m.subject_id is null then 'none:g' || m.grade_id else 'none:g' || m.grade_id || 's' || m.subject_id end)
          and r.status <> 'removed' and ${STICKY_SQL}) as "activeCount"
    from lms_course_map m
    where m.environment = ${scope.environment} and m.instance_id = ${scope.instanceId}
      and m.period_month between ${from}::date and ${to}::date
    order by m.grade_id, m.period_month, m.subject_id nulls first`);
  const mappings: LmsMapping[] = list.map((m) => ({ ...m, updatedAt: toIso(m.updatedAt)! }));

  const waiting = await rows<LmsCellCount>(conn, sql`
    select r.grade_id as "gradeId", r.subject_id as "subjectId", r.period_month as "periodMonth", count(*)::int as count
    from lms_subscriptions r
    where r.environment = ${scope.environment} and r.instance_id = ${scope.instanceId} and r.status = 'no_mapping'
      and r.period_month between ${from}::date and ${to}::date and r.grade_id is not null
    group by 1, 2, 3 order by 1, 3, 2`);

  return { environment: scope.environment, instanceId: scope.instanceId, months, grades, mappings, waiting };
}

const cellKey = (k: LmsMappingKey): string => `${k.gradeId}|${k.subjectId ?? 0}|${k.periodMonth}`;

function snapshot(c: LmsCatalogCourse, groupId: number | null): { courseName: string; groupName: string | null; meta: LmsCourseMeta } {
  return {
    courseName: c.displayName || c.name,
    groupName: groupId == null ? null : (c.groups.find((g) => g.id === groupId)?.name ?? null),
    meta: {
      shortName: c.shortName, categoryId: c.categoryId, categoryName: c.categoryName ?? null, startDate: c.startDate, endDate: c.endDate,
      hasGroups: c.groups.length > 0,
    },
  };
}

/** PUT API.lms.mappings. */
export async function putMappings(tenant: TenantRecord, body: LmsMappingsUpdateBody, actor: { userId: number | null; ip: string | null }): Promise<LmsMappingsUpdateResult> {
  const conn = tdb();
  const row = await loadSettings(conn);
  const scope = scopeOf(row);

  // one entry per cell: a later entry wins; `set` wins over `clear`
  const sets = new Map<string, SetEntry>(body.set.map((s) => [cellKey(s), { ...s, groupId: s.groupId ?? null }]));
  const clears = new Map(body.clear.filter((c) => !sets.has(cellKey(c))).map((c) => [cellKey(c), c]));
  if (!sets.size && !clears.size) return { saved: 0, cleared: 0, requeued: 0, activeUnchanged: 0 };

  // grades and subjects exist
  const all = [...sets.values(), ...clears.values()];
  const gradeIds = [...new Set(all.map((x) => x.gradeId))];
  const subjectIds = [...new Set(all.map((x) => x.subjectId).filter((x): x is number => x != null))];
  const known = await rows<{ kind: string; id: number }>(conn, sql`
    select 'g' as kind, id from grades where id = any(${pgArray(gradeIds)}::int[])
    union all select 's', id from subjects where id = any(${pgArray(subjectIds)}::int[])`);
  const missingGrades = gradeIds.filter((id) => !known.some((k) => k.kind === 'g' && k.id === id));
  const missingSubjects = subjectIds.filter((id) => !known.some((k) => k.kind === 's' && k.id === id));
  if (missingGrades.length || missingSubjects.length) {
    throw apiError(422, 'invalid_reference', { ar: 'الصف الدراسي أو المادة غير موجودة', en: 'Unknown grade or subject' }, { gradeIds: missingGrades, subjectIds: missingSubjects });
  }

  // courses and groups against the catalog
  const courseIds = [...new Set([...sets.values()].map((s) => s.courseId).filter((x): x is number => x != null))];
  const catalog = courseIds.length ? await catalogCourses(tenant, conn, courseIds) : new Map<number, LmsCatalogCourse>();
  const values: { s: SetEntry; name: string | null; group: string | null; meta: LmsCourseMeta | null }[] = [];
  for (const s of sets.values()) {
    if (s.courseId == null) {
      values.push({ s: { ...s, groupId: null }, name: null, group: null, meta: null });
      continue;
    }
    const c = catalog.get(s.courseId);
    if (!c) throw lmsError('lms_invalid_course', { courseId: s.courseId });
    if (c.groups.length ? !c.groups.some((g) => g.id === s.groupId) : s.groupId != null) {
      throw lmsError('lms_group_required', { courseId: s.courseId, groupId: s.groupId, groups: c.groups.map((g) => g.id) });
    }
    const snap = snapshot(c, s.groupId);
    values.push({ s, name: snap.courseName, group: snap.groupName, meta: snap.meta });
  }

  const result = await runInTx(async (tx) => {
    const keyCols = (list: LmsMappingKey[]) => ({
      g: pgArray(list.map((x) => x.gradeId)), s: pgArray(list.map((x) => x.subjectId ?? 0)), m: pgArray(list.map((x) => x.periodMonth)),
    });
    const touched = [...sets.values(), ...clears.values()];
    const k = keyCols(touched);
    // what the cells held before (locked: two editors of one cell serialize)
    const before = await rows<{ gradeId: number; subjectId: number; periodMonth: string; courseId: number | null; groupId: number | null }>(tx, sql`
      select m.grade_id as "gradeId", coalesce(m.subject_id, 0) as "subjectId", m.period_month as "periodMonth",
        m.lms_course_id as "courseId", m.lms_group_id as "groupId"
      from lms_course_map m join unnest(${k.g}::int[], ${k.s}::int[], ${k.m}::date[]) as c(g, s, mo)
        on m.grade_id = c.g and coalesce(m.subject_id, 0) = c.s and m.period_month = c.mo
      where m.environment = ${scope.environment} and m.instance_id = ${scope.instanceId}
      for update of m`);
    const prev = new Map(before.map((b) => [`${b.gradeId}|${b.subjectId}|${b.periodMonth}`, b]));

    let cleared = 0;
    if (clears.size) {
      const c = keyCols([...clears.values()]);
      const r = await tx.execute(sql`
        delete from lms_course_map m using unnest(${c.g}::int[], ${c.s}::int[], ${c.m}::date[]) as x(g, s, mo)
        where m.grade_id = x.g and coalesce(m.subject_id, 0) = x.s and m.period_month = x.mo
          and m.environment = ${scope.environment} and m.instance_id = ${scope.instanceId}`);
      cleared = r.rowCount ?? 0;
    }
    if (values.length) {
      const v = values.map(({ s, name, group, meta }) => sql`(${s.gradeId}::int, ${s.periodMonth}::date, ${s.subjectId}::int, ${scope.environment}, ${scope.instanceId}::int,
        ${s.courseId}::int, ${s.groupId}::int, ${name}, ${group}, ${meta ? JSON.stringify(meta) : null}::jsonb, ${actor.userId}::int, ${actor.userId}::int)`);
      await tx.execute(sql`
        insert into lms_course_map (grade_id, period_month, subject_id, environment, instance_id, lms_course_id, lms_group_id,
          course_name, group_name, course_meta, created_by, updated_by)
        values ${sql.join(v, sql`, `)}
        on conflict (grade_id, period_month, environment, instance_id, coalesce(subject_id, 0)) do update set
          lms_course_id = excluded.lms_course_id, lms_group_id = excluded.lms_group_id, course_name = excluded.course_name,
          group_name = excluded.group_name, course_meta = excluded.course_meta, updated_at = now(), updated_by = excluded.updated_by`);
    }

    // the cells whose target changed (new, different course / group, or cleared)
    const changed: LmsMappingKey[] = [];
    for (const s of sets.values()) {
      const p = prev.get(cellKey(s));
      if (!p || p.courseId !== s.courseId || p.groupId !== s.groupId) changed.push(s);
    }
    for (const c of clears.values()) if (prev.has(cellKey(c))) changed.push(c);

    let requeued = 0;
    let activeUnchanged = 0;
    if (changed.length) {
      const c = keyCols(changed);
      // every pair a changed cell can affect: settled months of the cell's grade (and subject), and existing rows
      const q = await tx.execute(sql`
        insert into lms_queue (student_id, period_month, due_at)
        select student_id, period_month, now() from (
          select i.student_id, i.period_month
          from installments i
          left join groups g on g.id = i.group_id
          join students st on st.id = i.student_id
          join unnest(${c.g}::int[], ${c.s}::int[], ${c.m}::date[]) as x(g, s, mo)
            on i.period_month = x.mo and coalesce(g.grade_id, st.grade_id) = x.g and (x.s = 0 or g.subject_id = x.s)
          where i.kind = 'monthly' and i.state in ('open', 'paid') and i.residual <= 0
          union
          select r.student_id, r.period_month from lms_subscriptions r
          join unnest(${c.g}::int[], ${c.s}::int[], ${c.m}::date[]) as x(g, s, mo)
            on r.period_month = x.mo and r.grade_id = x.g and (x.s = 0 or r.subject_id = x.s)
          where r.environment = ${scope.environment} and r.instance_id = ${scope.instanceId}
        ) y
        order by student_id, period_month
        on conflict (student_id, period_month) do update set due_at = excluded.due_at`);
      requeued = q.rowCount ?? 0;
      const slots = changed.flatMap((x) => [
        { m: x.periodMonth, slot: lmsSlotKey(x.gradeId, x.subjectId) }, { m: x.periodMonth, slot: lmsSlotKey(x.gradeId, x.subjectId, 'none') },
      ]);
      const a = await rows<{ n: number }>(tx, sql`
        select count(*)::int as n from lms_subscriptions r
        join unnest(${pgArray(slots.map((x) => x.m))}::date[], ${pgArray(slots.map((x) => x.slot))}::text[]) as x(mo, slot)
          on r.period_month = x.mo and r.slot_key = x.slot
        where r.environment = ${scope.environment} and r.instance_id = ${scope.instanceId} and r.status <> 'removed' and ${STICKY_SQL}`);
      activeUnchanged = a[0]?.n ?? 0;
    }

    await audit(tx, {
      userId: actor.userId, model: 'lms-mapping', recordId: 0, action: 'update', ip: actor.ip,
      changes: {
        environment: scope.environment, instanceId: scope.instanceId,
        set: values.map(({ s }) => [s.gradeId, s.subjectId, s.periodMonth, s.courseId, s.groupId]),
        clear: [...clears.values()].map((x) => [x.gradeId, x.subjectId, x.periodMonth]),
      },
    });
    return { saved: values.length, cleared, requeued, activeUnchanged };
  });
  if (result.requeued) afterCommit(() => lmsWake(tenant));
  return result;
}
