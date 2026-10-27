/**
 * The teacher's photo in the student / guardian portal (`teacherAvatar` of PortalSessionRef, PortalScheduleGroup,
 * LearnCourseCard and LearnCourseView; docs/PORTAL.md «teacherAvatar»; @ecms/shared people.ts): the «الصورة الشخصية» of
 * the ACTIVE staff user linked to the teacher (users.teacher_id), only while that user has a photo AND the portal consent
 * (given by the teacher, or attested by an admin «بموافقة المدرس»); more than one such account → the latest consent wins.
 * Anything else is null and the portal shows the teacher's initials. Its 256 px path only — nothing else of the account
 * (no id, no login, no phone). Never on the public results link /s/<token> (PublicResultsData has no photo).
 *
 * Accepted residual exposure (docs/PRIVACY.md): the files are public-read under unguessable names; revoking the consent
 * stops new views, changing or removing the photo kills the URL (the CDN may keep it up to a day).
 */
import { sql, type SQL } from 'drizzle-orm';

/** A scalar subquery: the consented photo path of the teacher `teacherId` (an SQL expression of the outer query), or null. */
export function teacherAvatarSql(teacherId: SQL): SQL {
  return sql`(select u.avatar_path from users u
    where u.teacher_id = ${teacherId} and u.active and u.avatar_path is not null and u.avatar_portal_consent_at is not null
    order by u.avatar_portal_consent_at desc, u.id desc limit 1)`;
}
