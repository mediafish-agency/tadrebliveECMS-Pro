/**
 * «إتاحة يدوية» — manual grants (L-A1; docs/PHASE9-LMS-PLAN.md §3.1, §4.2): one student, one course (or one unit of it),
 * inside its dates, until revoked. learning:manage only (canManageLearning: never a teacher-limited user). A grant opens
 * a PUBLISHED course (ecms_course_access); it may be given on a draft ahead of its publication.
 *   list    ?studentId&courseId — newest first, revoked ones included (`revokedAt`), at most 200;
 *   create  the student and the course must exist (the unit one of the course's), the dates ordered, the reason ≤ 200
 *           (422 `validation` otherwise); audited `lrn-grant` create;
 *   revoke  DELETE: `revoked_at` / `revoked_by` set once (a second revoke changes nothing); audited; a missing grant 404.
 */
import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { cairoToday, type LrnGrantDto, type L } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { maybeCtx, runInTx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { one, rows } from '../../modules/billing/sql.js';
import { assertManage, iso, lrnAudit, lrnViewer, nameIn, ymd } from '../settings/common.js';
import type { z } from 'zod';
import type { LrnGrantCreateSchema } from '../settings/schemas.js';

const invalid = (path: string, code: string) => new UnprocessableEntityException({ code: 'validation', issues: [{ path, code }] });

interface GrantRow {
  id: number; studentId: number; code: string; nameAr: string; nameEn: string | null; courseId: number; courseTitle: L; unitId: number | null;
  startsOn: string; endsOn: string | null; reason: string | null; grantedAt: Date | string; grantedBy: string | null; revokedAt: Date | string | null;
}

const SELECT = sql`
  select g.id, g.student_id as "studentId", s.code, s.name_ar as "nameAr", s.name_en as "nameEn", g.course_id as "courseId", c.title as "courseTitle",
    g.unit_id as "unitId", g.starts_on as "startsOn", g.ends_on as "endsOn", g.reason, g.granted_at as "grantedAt", u.name as "grantedBy",
    g.revoked_at as "revokedAt"
  from lrn_grants g join students s on s.id = g.student_id join lrn_courses c on c.id = g.course_id left join users u on u.id = g.granted_by`;

function grantDto(r: GrantRow): LrnGrantDto {
  return {
    id: r.id, student: { id: r.studentId, code: r.code, name: nameIn(r.nameAr, r.nameEn, maybeCtx()?.lang ?? 'ar') }, courseId: r.courseId,
    courseTitle: r.courseTitle, unitId: r.unitId, startsOn: ymd(r.startsOn) ?? '', endsOn: ymd(r.endsOn), reason: r.reason,
    grantedAt: iso(r.grantedAt) ?? '', grantedBy: r.grantedBy, revokedAt: iso(r.revokedAt),
  };
}

export async function listGrants(conn: TenantConn, q: { studentId?: number | undefined; courseId?: number | undefined }): Promise<LrnGrantDto[]> {
  assertManage();
  const list = await rows<GrantRow>(conn, sql`${SELECT}
    where (${q.studentId ?? null}::int is null or g.student_id = ${q.studentId ?? null}::int)
      and (${q.courseId ?? null}::int is null or g.course_id = ${q.courseId ?? null}::int)
    order by g.granted_at desc, g.id desc limit 200`);
  return list.map(grantDto);
}

export async function createGrant(b: z.infer<typeof LrnGrantCreateSchema>): Promise<LrnGrantDto> {
  const v = lrnViewer();
  assertManage(v);
  const startsOn = b.startsOn ?? cairoToday();
  const endsOn = b.endsOn ?? null;
  if (endsOn && endsOn < startsOn) throw invalid('endsOn', 'before_start');
  return runInTx(async (tx) => {
    const student = await one<{ id: number }>(tx, sql`select id from students where id = ${b.studentId} for key share`);
    if (!student) throw invalid('studentId', 'not_found');
    const course = await one<{ id: number }>(tx, sql`select id from lrn_courses where id = ${b.courseId} for key share`);
    if (!course) throw invalid('courseId', 'not_found');
    if (b.unitId != null && !(await one(tx, sql`select 1 from lrn_units where id = ${b.unitId} and course_id = ${b.courseId}`))) throw invalid('unitId', 'not_found');
    const created = await one<{ id: number }>(tx, sql`
      insert into lrn_grants (student_id, course_id, unit_id, starts_on, ends_on, reason, granted_by)
      values (${b.studentId}, ${b.courseId}, ${b.unitId ?? null}, ${startsOn}::date, ${endsOn}::date, ${b.reason || null}, ${v.userId})
      returning id`);
    await lrnAudit(tx, 'lrn-grant', created!.id, 'create', {
      studentId: [null, b.studentId], courseId: [null, b.courseId], unitId: [null, b.unitId ?? null], startsOn: [null, startsOn], endsOn: [null, endsOn],
    });
    return grantDto((await one<GrantRow>(tx, sql`${SELECT} where g.id = ${created!.id}`))!);
  });
}

export async function revokeGrant(id: number): Promise<void> {
  const v = lrnViewer();
  assertManage(v);
  await runInTx(async (tx) => {
    const g = await one<{ id: number; revokedAt: Date | null }>(tx, sql`select id, revoked_at as "revokedAt" from lrn_grants where id = ${id} for update`);
    if (!g) throw new NotFoundException({ code: 'not_found' });
    if (g.revokedAt) return;
    await tx.execute(sql`update lrn_grants set revoked_at = now(), revoked_by = ${v.userId} where id = ${id}`);
    await lrnAudit(tx, 'lrn-grant', id, 'update', { revokedAt: [null, 'now'] });
  });
}
