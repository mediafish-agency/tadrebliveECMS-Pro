/**
 * «التعلّم»'s API seams between work packages (p9-0, the lead's file; docs/CONTRACTS.md «Phase 9 — step 0»). Work
 * packages implement behind these names and never change them; a consumer injects the token from the provider's module
 * (each WP's module file exists from step 0 and is imported by LearningModule):
 *
 *   LIMITS_RESOLVER   L-A1 (core/limits/limits.module.ts LimitsModule exports it) → L-A3 (quota reservation), L-C1
 *                     (the console's «الحدود»), L-V1 (P2), site media (cms/center/media.service.ts quotaLimits(), A1's
 *                     hunk). resolveLimit = tenants.limits[k] ?? activePlan.limits[k] ?? LIMIT_DEFAULTS[k] (@ecms/shared
 *                     limits.ts resolveLimitValue); `bump(tenantId)` after a write drops the tenant record cache.
 *   COURSE_ACCESS     L-A1 (learning/settings/learning-settings.module.ts LearningSettingsModule exports it) → L-A4 (every
 *                     learner read), L-Q1 (attempt start), L-V1 (P2: play start). LIVE: one ecms_course_access call per
 *                     request at most (memoized inside the request), NEVER cached across requests.
 *   STORAGE_QUOTA     L-A3 (learning/media/**, LearningAuthoringModule exports it) → L-V1 (P2: transcode completion).
 *   LEARNING_STORE    L-A3 (core/storage/learn-store.ts) → L-A4 (PDF links), L-V1 (P2). The learning bucket (LEARN_S3_*)
 *                     or, with MEDIA_STORAGE=local, the disk + an HMAC'd local presign route.
 * Every method runs in the request's tenant context (tdb()) unless it takes a connection.
 */
import type { LimitKey, LimitSource, LrnLearnerSource } from '@ecms/shared';
import type { TenantConn } from '../db/types.js';

/* ---- limits (L-A1) */
export interface LimitsResolver {
  /** the effective value and its source for one center (reads tenants.limits + the active plan's limits; cached with the tenant record) */
  resolve(tenantId: number, key: LimitKey): Promise<{ value: number; source: LimitSource }>;
  all(tenantId: number): Promise<Record<LimitKey, { value: number; source: LimitSource }>>;
  /** after a console write: the next resolve reads the new values */
  bump(tenantId: number): void;
}
export const LIMITS_RESOLVER = Symbol('LIMITS_RESOLVER');

/* ---- live course access (L-A1) */

/** What one student may study now (ecms_course_access): per course, the whole course or some units, and why. */
export interface StudentCourseAccess {
  courseId: number;
  /** a rule or grant on the whole course */
  whole: boolean;
  /** units opened by unit-level rules / grants (when `whole` is false) */
  unitIds: number[];
  sources: LrnLearnerSource[];
}
export interface CourseAccess {
  /** ecms_course_access(student, on): every course the student may study (published courses only) */
  forStudent(conn: TenantConn, studentId: number, on?: string): Promise<StudentCourseAccess[]>;
  /** may this student study this lesson's unit now? (the course rule check of §3.4's first gate) */
  canStudyUnit(conn: TenantConn, studentId: number, courseId: number, unitId: number, on?: string): Promise<boolean>;
  /** ecms_course_learners(course, on): the course's learners with their sources (staff lists, analytics) */
  learners(conn: TenantConn, courseId: number, on?: string): Promise<{ studentId: number; unitIds: number[] | 'all'; sources: LrnLearnerSource[] }[]>;
}
export const COURSE_ACCESS = Symbol('COURSE_ACCESS');

/* ---- storage quota (L-A3) */
export interface StorageQuota {
  /** reserve `bytes` against learningStorageBytes under the center's advisory lock; false = over the limit (409 learn_quota_exceeded) */
  reserve(conn: TenantConn, mediaId: number, bytes: number): Promise<{ ok: boolean; used: number; reserved: number; limit: number }>;
  /** move the reservation to stored bytes (completion) — or release it (abandoned / aborted) */
  settle(conn: TenantConn, mediaId: number, storedBytes: number): Promise<void>;
  release(conn: TenantConn, mediaId: number): Promise<void>;
}
export const STORAGE_QUOTA = Symbol('STORAGE_QUOTA');

/* ---- the learning bucket (L-A3) */
export interface LearningStore {
  /** a short-lived GET (PDF links: 300 s; the worker's source: 3 h, P2) with an optional Content-Disposition */
  presignGet(key: string, ttlSec: number, opts?: { disposition?: string; contentType?: string }): Promise<string>;
  presignPut(key: string, ttlSec: number, opts: { contentType: string; bytes?: number; acl?: 'private' | 'public-read'; cacheControl?: string }): Promise<{ url: string; headers: Record<string, string> }>;
  head(key: string): Promise<{ bytes: number; etag: string | null; contentType: string | null } | null>;
  delete(key: string): Promise<void>;
}
export const LEARNING_STORE = Symbol('LEARNING_STORE');
