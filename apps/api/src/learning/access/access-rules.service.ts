/**
 * A course's access rules «إتاحة المقرر» (L-A1; docs/PHASE9-LMS-PLAN.md §3.1, §4.2):
 *   GET   the rules (a money rule `paid_month` / `paid_full` MASKED for a user without canSeeBalances: kind, unit, dates and
 *         `active` only — the UI shows «قاعدة إتاحة مالية») + `matching` = how many students it opens today
 *         (ecms_course_learners; for a DRAFT course, as if it were published: computed inside a savepoint that is rolled
 *         back, so the number is the one the course will have once published; an archived course: 0);
 *   PUT   the full list (rows without id created, missing ids deleted, the others updated) in ONE transaction with the
 *         course row locked, one audit row `lrn-access` (counts and kinds only). Money rules: only a user passing
 *         canManageLearning AND canSeeBalances creates, edits or deletes them (never a teacher); for anyone else they are
 *         KEPT AS THEY ARE (an input naming one is ignored, a missing one is not deleted) and an input of a paid kind is
 *         403 learn_money_rule_forbidden. A center-wide course is learning:manage's (403 learn_manage_only); another
 *         teacher's course 404 learn_item_not_found. A teacher-limited user's `group` / `group_family` rules name their
 *         own groups / teacher only.
 * Every rule is checked like the DB checks it (lrn_access_rules_*_chk) and its references exist (422 `validation` with
 * the path): the kind's columns (the others are cleared), `scope` ⟺ a paid kind, `period_month` = a first of a month,
 * the dates ordered, the unit one of the course's.
 */
import { UnprocessableEntityException } from '@nestjs/common';
import { LRN_MONEY_ACCESS_KINDS, cairoToday, type LrnAccessKind, type LrnAccessRuleDto, type LrnAccessRulesResponse, type LrnAccessScope } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { learnError } from '../learning-http.js';
import { lrnAudit, lrnViewer, staffCourse, ymd, type LrnViewer, type StaffCourse } from '../settings/common.js';
import type { LrnAccessRuleInputParsed } from '../settings/schemas.js';

export interface RuleRow {
  id: number;
  unitId: number | null;
  kind: LrnAccessKind;
  scope: LrnAccessScope | null;
  groupId: number | null;
  teacherId: number | null;
  subjectId: number | null;
  gradeId: number | null;
  periodMonth: string | null;
  startsOn: string | null;
  endsOn: string | null;
  active: boolean;
}

type RuleValues = Omit<RuleRow, 'id'>;

export const isMoneyKind = (k: LrnAccessKind): boolean => LRN_MONEY_ACCESS_KINDS.includes(k);

const invalid = (path: string, code: string) => new UnprocessableEntityException({ code: 'validation', issues: [{ path, code }] });

export async function loadRules(conn: TenantConn, courseId: number): Promise<RuleRow[]> {
  const list = await rows<RuleRow>(conn, sql`
    select id, unit_id as "unitId", kind, scope, group_id as "groupId", teacher_id as "teacherId", subject_id as "subjectId",
      grade_id as "gradeId", period_month as "periodMonth", starts_on as "startsOn", ends_on as "endsOn", active
    from lrn_access_rules where course_id = ${courseId} order by id`);
  return list.map((r) => ({ ...r, periodMonth: ymd(r.periodMonth), startsOn: ymd(r.startsOn), endsOn: ymd(r.endsOn) }));
}

/** The DTO of a rule as `money` (canSeeBalances) allows. */
export function ruleDto(r: RuleRow, money: boolean): LrnAccessRuleDto {
  if (isMoneyKind(r.kind) && !money) {
    return {
      id: r.id, unitId: r.unitId, kind: r.kind, scope: null, groupId: null, teacherId: null, subjectId: null, gradeId: null, periodMonth: null,
      startsOn: r.startsOn, endsOn: r.endsOn, active: r.active, masked: true,
    };
  }
  return { ...r, masked: false };
}

/**
 * How many students the course's rules and grants open today. A draft is counted as if published (inside a savepoint
 * rolled back at once: the function reads published courses only); an archived course opens nobody.
 */
export async function matchingCount(course: Pick<StaffCourse, 'id' | 'status'>, conn?: TenantConn): Promise<number> {
  const today = cairoToday();
  const count = async (c: TenantConn) =>
    Number((await one<{ n: number }>(c, sql`select count(distinct student_id)::int as n from ecms_course_learners(${course.id}::int, ${today}::date)`))?.n ?? 0);
  if (course.status === 'archived') return 0;
  if (course.status === 'published') return count(conn ?? tdb());
  const probe = async (tx: TenantConn) => {
    await tx.execute(sql`savepoint lrn_matching`);
    try {
      await tx.execute(sql`update lrn_courses set status = 'published' where id = ${course.id}`);
      return await count(tx);
    } finally {
      await tx.execute(sql`rollback to savepoint lrn_matching`);
    }
  };
  return conn ? probe(conn) : runInTx(probe);
}

/** Normalize and check one input like the DB checks (the kind's columns only; the others cleared). */
function normalize(i: LrnAccessRuleInputParsed, path: string): RuleValues {
  const v: RuleValues = {
    unitId: i.unitId, kind: i.kind, scope: null, groupId: null, teacherId: null, subjectId: null, gradeId: null, periodMonth: null,
    startsOn: i.startsOn, endsOn: i.endsOn, active: i.active,
  };
  const need = (key: 'groupId' | 'teacherId' | 'subjectId' | 'gradeId') => {
    const x = i[key];
    if (x === null || x === undefined) throw invalid(`${path}.${key}`, 'required');
    v[key] = x;
  };
  const columns = (scope: 'group' | 'family' | 'grade') => {
    if (scope === 'group') need('groupId');
    else if (scope === 'family') { need('teacherId'); need('subjectId'); need('gradeId'); }
    else { need('gradeId'); v.subjectId = i.subjectId ?? null; }
  };
  switch (i.kind) {
    case 'all_students':
      break;
    case 'group':
      columns('group');
      break;
    case 'group_family':
      columns('family');
      break;
    case 'grade':
      columns('grade');
      break;
    case 'paid_month':
    case 'paid_full':
      if (!i.scope) throw invalid(`${path}.scope`, 'required');
      v.scope = i.scope;
      columns(i.scope);
      if (i.kind === 'paid_month') {
        if (!i.periodMonth) throw invalid(`${path}.periodMonth`, 'required');
        if (!i.periodMonth.endsWith('-01')) throw invalid(`${path}.periodMonth`, 'first_of_month');
        v.periodMonth = i.periodMonth;
      }
      break;
  }
  if (i.kind !== 'paid_month' && i.kind !== 'paid_full' && i.scope) throw invalid(`${path}.scope`, 'not_allowed');
  if (v.startsOn && v.endsOn && v.endsOn < v.startsOn) throw invalid(`${path}.endsOn`, 'before_start');
  return v;
}

/** The references of the rules exist (and, for a teacher-limited user, its own groups / teacher only). */
async function checkReferences(conn: TenantConn, courseId: number, list: { v: RuleValues; path: string }[], viewer: LrnViewer): Promise<void> {
  const ids = (k: keyof RuleValues) => [...new Set(list.map((x) => x.v[k]).filter((x): x is number => typeof x === 'number'))];
  // one after the other: `conn` is the write's transaction (one client)
  const units = await rows<{ id: number }>(conn, sql`select id from lrn_units where course_id = ${courseId} and id = any(${pgArray(ids('unitId'))}::int[])`);
  const groups = await rows<{ id: number; teacherId: number }>(conn, sql`select id, teacher_id as "teacherId" from groups where id = any(${pgArray(ids('groupId'))}::int[])`);
  const teachers = await rows<{ id: number }>(conn, sql`select id from teachers where id = any(${pgArray(ids('teacherId'))}::int[])`);
  const subjects = await rows<{ id: number }>(conn, sql`select id from subjects where id = any(${pgArray(ids('subjectId'))}::int[])`);
  const grades = await rows<{ id: number }>(conn, sql`select id from grades where id = any(${pgArray(ids('gradeId'))}::int[])`);
  const has = (set: { id: number }[], x: number | null) => x === null || set.some((r) => r.id === x);
  for (const { v, path } of list) {
    if (!has(units, v.unitId)) throw invalid(`${path}.unitId`, 'not_found');
    if (!has(groups, v.groupId)) throw invalid(`${path}.groupId`, 'not_found');
    if (!has(teachers, v.teacherId)) throw invalid(`${path}.teacherId`, 'not_found');
    if (!has(subjects, v.subjectId)) throw invalid(`${path}.subjectId`, 'not_found');
    if (!has(grades, v.gradeId)) throw invalid(`${path}.gradeId`, 'not_found');
    if (viewer.teacherId !== null) {
      // a teacher opens their course to their own students' groups only
      if (v.groupId !== null && groups.find((g) => g.id === v.groupId)?.teacherId !== viewer.teacherId) throw invalid(`${path}.groupId`, 'not_own_group');
      if (v.kind === 'group_family' && v.teacherId !== viewer.teacherId) throw invalid(`${path}.teacherId`, 'not_own_teacher');
    }
  }
}

const sameRule = (a: RuleValues, b: RuleValues): boolean =>
  (Object.keys(a) as (keyof RuleValues)[]).every((k) => (a[k] ?? null) === (b[k] ?? null));

/** GET LEARNING_PATHS.courseAccess(id) */
export async function getAccessRules(conn: TenantConn, courseId: number): Promise<LrnAccessRulesResponse> {
  const v = lrnViewer();
  const course = await staffCourse(conn, courseId, { viewer: v });
  const list = await loadRules(conn, course.id);
  return { rules: list.map((r) => ruleDto(r, v.money)), matching: await matchingCount(course) };
}

/** PUT LEARNING_PATHS.courseAccess(id) */
export async function putAccessRules(courseId: number, inputs: LrnAccessRuleInputParsed[]): Promise<LrnAccessRulesResponse> {
  const v = lrnViewer();
  const moneyWrite = v.manage && v.money;
  return runInTx(async (tx) => {
    const course = await staffCourse(tx, courseId, { write: true, lock: true, viewer: v });
    const existing = await loadRules(tx, course.id);
    const byId = new Map(existing.map((r) => [r.id, r]));
    const kept = new Set<number>();
    const updates: { id: number; v: RuleValues }[] = [];
    const inserts: RuleValues[] = [];
    const checked: { v: RuleValues; path: string }[] = [];
    inputs.forEach((i, n) => {
      const path = `rules.${n}`;
      const before = i.id !== undefined ? byId.get(i.id) : undefined;
      if (i.id !== undefined && !before) throw invalid(`${path}.id`, 'not_found');
      if (i.id !== undefined && kept.has(i.id)) throw invalid(`${path}.id`, 'duplicate');
      if (before && isMoneyKind(before.kind) && !moneyWrite) {
        // a money rule the user may not edit: kept exactly as it is
        kept.add(before.id);
        return;
      }
      if (isMoneyKind(i.kind) && !moneyWrite) throw learnError('learn_money_rule_forbidden');
      const values = normalize(i, path);
      checked.push({ v: values, path });
      if (before) {
        kept.add(before.id);
        if (!sameRule(values, before)) updates.push({ id: before.id, v: values });
      } else {
        inserts.push(values);
      }
    });
    const deletes = existing.filter((r) => !kept.has(r.id) && (moneyWrite || !isMoneyKind(r.kind)));
    // a non-money user never removes a money rule: a missing one is kept
    await checkReferences(tx, course.id, checked, v);
    const cols = (x: RuleValues) => sql`${x.unitId}, ${x.kind}, ${x.scope}, ${x.groupId}, ${x.teacherId}, ${x.subjectId}, ${x.gradeId},
      ${x.periodMonth}::date, ${x.startsOn}::date, ${x.endsOn}::date, ${x.active}`;
    if (deletes.length) await tx.execute(sql`delete from lrn_access_rules where course_id = ${course.id} and id = any(${pgArray(deletes.map((d) => d.id))}::int[])`);
    for (const u of updates) {
      await tx.execute(sql`
        update lrn_access_rules set (unit_id, kind, scope, group_id, teacher_id, subject_id, grade_id, period_month, starts_on, ends_on, active)
          = (${cols(u.v)}), updated_at = now(), updated_by = ${v.userId}
        where id = ${u.id} and course_id = ${course.id}`);
    }
    for (const x of inserts) {
      await tx.execute(sql`
        insert into lrn_access_rules (course_id, unit_id, kind, scope, group_id, teacher_id, subject_id, grade_id, period_month, starts_on, ends_on, active, created_by, updated_by)
        values (${course.id}, ${cols(x)}, ${v.userId}, ${v.userId})`);
    }
    if (deletes.length || updates.length || inserts.length) {
      const kinds = (l: { kind: LrnAccessKind }[]) => [...new Set(l.map((x) => x.kind))].sort();
      await lrnAudit(tx, 'lrn-access', course.id, 'update', {
        created: [null, inserts.length], updated: [null, updates.length], deleted: [deletes.length, null],
        kinds: [kinds(existing), kinds([...existing.filter((r) => !deletes.includes(r)), ...inserts])],
      });
    }
    const list = await loadRules(tx, course.id);
    return { rules: list.map((r) => ruleDto(r, v.money)), matching: await matchingCount(course, tx) };
  });
}

/** 403 learn_money_rule_forbidden unless the user may see money (a `paid_*` source filter). */
export function assertMoneySource(source: string | undefined, v: LrnViewer): void {
  if ((source === 'paid_month' || source === 'paid_full') && !v.money) throw learnError('learn_money_rule_forbidden');
}
