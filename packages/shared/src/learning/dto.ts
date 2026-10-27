/**
 * Every DTO of «التعلّم» P1 (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §4.2–§4.4, §4.7). The routes are in
 * learning/routes.ts (each comment there names its DTO); the uploads' and the media DTOs are in media.ts, the playback
 * DTOs (P2) in playback.ts, the worker's (P2) in worker-protocol.ts. Plain TS, types and constants only: any chunk.
 *
 * Conventions: dates 'YYYY-MM-DD', instants ISO strings, bilingual texts `L`, content documents `LrnDoc` (content.ts).
 * LEARNER DTOs (`Learn*`, `Attempt*`, `QuizIntro`) are WHITELISTS: they pass forbiddenPortalKeys() (no `teacherId`,
 * `students`, `notes`, `phone`, money keys…) and forbiddenLearnKeys(phase) (forbidden.ts) in every spec. So a learner DTO
 * names the teacher `teacherName`, the study-scope students `learners`, a lesson's notes `body`.
 */
import type { L, Lang } from '../i18n.js';
import type { LrnContentIssue, LrnDoc, LrnDocKind, LrnDocMedia } from './content.js';
import type { LrnEmbed, LrnEmbedAspect, LrnEmbedProvider } from './embed.js';
import type { LrnMediaDto, LrnMediaStatus } from './media.js';
import type { LrnPlayClient, LrnPlayEndReason, LrnProtection, LrnRendition, LrnSecurityEventKind } from './playback.js';
import type {
  AnyQuestionAnswer, AnyQuestionResponse, AnyQuestionType, AttemptStatus, QuestionScoring, QuestionStatus, QuizSettings, QuizStatus, ReviewMode,
} from './quiz.js';
import type { LearningJobKind, LearningJobStatus } from './worker-protocol.js';
import type { LimitKey, LimitSource, ResolvedLimit } from '../limits.js';

/* ================================================================== settings (lrn_settings, singleton) */

/** `lrn_settings.student_sign_in`: how students sign in themselves (D4). `off` = only guardians follow. */
export const LRN_STUDENT_SIGN_IN = ['off', 'phone', 'code', 'phone_code'] as const;
export type LrnStudentSignIn = (typeof LRN_STUDENT_SIGN_IN)[number];
/** The watermark's lines (P2; §6.5). Defaults: first_name, code, session, time — never the phone. */
export const LRN_WATERMARK_FIELDS = ['first_name', 'code', 'session', 'time', 'mobile_last4', 'full_name'] as const;
export type LrnWatermarkField = (typeof LRN_WATERMARK_FIELDS)[number];
export const LRN_STUDENT_STATUSES = ['active', 'suspended', 'graduated', 'withdrawn'] as const;
export type LrnStudentStatus = (typeof LRN_STUDENT_STATUSES)[number];

export interface LrnWatermarkSettings {
  fields: LrnWatermarkField[];
  /** 0.12–0.35 */
  opacity: number;
}

/** The editable settings (= the 0017 column defaults in DEFAULT_LRN_SETTINGS). */
export interface LrnSettingsValues {
  enabled: boolean;
  studentSignIn: LrnStudentSignIn;
  guardiansCanStudy: boolean;
  allowedStatuses: LrnStudentStatus[];
  /** 1–5 (P2) */
  deviceLimit: number;
  /** 1–2 (P2) */
  concurrentStreams: number;
  watermark: LrnWatermarkSettings;
  /** 0–365: video sources are deleted this many days after ready (P2) */
  keepSourceDays: number;
  /** iPhones without MSE play native HLS (P2) */
  nativeHls: boolean;
  /** linked quizzes write their scores into «الاختبارات» */
  resultsToExams: boolean;
  /** 50–100: a video / text lesson is completed at this share watched / read */
  completionPct: number;
  /**
   * Phase 9b (tenant 0019 `video_1080p`, default false — the owner's default «1080p off, 720p max»): «جودة 1080p» for
   * boards and handwriting (doubles the stored bytes and the transcode time). OPTIONAL in the type so P1 answers keep
   * their bytes until V1 reads the column; absent = false.
   */
  video1080p?: boolean;
}

export const DEFAULT_LRN_SETTINGS: Readonly<LrnSettingsValues> = {
  enabled: false, studentSignIn: 'phone_code', guardiansCanStudy: false, allowedStatuses: ['active'], deviceLimit: 2, concurrentStreams: 1,
  watermark: { fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18 }, keepSourceDays: 30, nativeHls: true, resultsToExams: true,
  completionPct: 90,
};

/** GET/PUT LEARNING_PATHS.settings (read: learning:teach · write: learning:manage) */
export interface LrnSettingsDto extends LrnSettingsValues {
  /** D3: what else must hold for learners to see «التعلّم» */
  availability: {
    /** the platform setting `learning` lists the center (always true here: the gate answers 404 otherwise) */
    platform: boolean;
    /** the platform setting `learning.video` lists the center (protected video, P2) */
    video: boolean;
    /** the portal is open (available + enabled + not billing_only) */
    portalOpen: boolean;
    /** the learning processor addendum: the current version and the one the owner accepted (null = never) */
    processorAddendum: { current: number; accepted: number | null; acceptedAt: string | null };
  };
  updatedAt: string;
}
/** PUT LEARNING_PATHS.settings: any subset; `enabled: true` needs the addendum accepted (409) and the portal open (409). */
export type LrnSettingsWrite = Partial<LrnSettingsValues>;
/** POST LEARNING_PATHS.acceptNotice (learning:manage + the center OWNER): LEARNING_PROCESSOR_NOTICE of this version. */
export interface LrnAcceptNoticeRequest {
  version: number;
}

/** One usage meter against its limit (§2.4 resolver: `source` = where the limit comes from). */
export interface LrnUsageMeter {
  used: number;
  /** storage only: bytes reserved by uploads in progress */
  reserved?: number;
  limit: number;
  source: LimitSource;
}
/** GET LEARNING_PATHS.usage (learning:teach): storage bytes, this Cairo month's estimated viewing bytes (P2), transcode minutes (P2). */
export interface LrnUsageDto {
  storage: LrnUsageMeter;
  bandwidth: LrnUsageMeter;
  transcodeMinutes: LrnUsageMeter;
  /** the processing queue of this center (P2): items ahead and the ETA of the last one */
  queue: { items: number; etaSec: number | null };
}

/* ================================================================== courses, units, lessons */

export const LRN_COURSE_STATUSES = ['draft', 'published', 'archived'] as const;
export type LrnCourseStatus = (typeof LRN_COURSE_STATUSES)[number];
/** `public` = also in the site's catalog (§9.3); `portal` = signed-in learners only; `hidden` = learners with access only */
export const LRN_VISIBILITIES = ['public', 'portal', 'hidden'] as const;
export type LrnVisibility = (typeof LRN_VISIBILITIES)[number];
/**
 * A new course's visibility (the create's default, the column's default): `portal` — listing a course on the center's
 * public site is an explicit choice, never a default (p9-int; «مقرر جديد» preselects it).
 */
export const LRN_DEFAULT_VISIBILITY: LrnVisibility = 'portal';
/**
 * The kinds the authoring API accepts — P1's five. Phase 9b (p9b-0): `embed` («فيديو من منصة أخرى»: any platform but
 * YouTube; embed.ts) is in the database (tenant 0019) and in `LrnLessonKind`, and the player-embeds group switches the
 * authoring schemas to LRN_ALL_LESSON_KINDS with the editor, the learner's facade and the site's preview in one merge.
 */
export const LRN_LESSON_KINDS = ['video', 'youtube', 'text', 'pdf', 'quiz'] as const;
/** Every kind the database accepts (tenant 0019's lrn_lessons_kind_chk). */
export const LRN_ALL_LESSON_KINDS = [...LRN_LESSON_KINDS, 'embed'] as const;
export type LrnLessonKind = (typeof LRN_ALL_LESSON_KINDS)[number];
/** Kinds a free preview may be (lrn_lessons_preview_chk since tenant 0019): never protected video or PDF. */
export const LRN_PREVIEW_LESSON_KINDS: readonly LrnLessonKind[] = ['youtube', 'embed', 'text'];
export const LRN_LESSON_STATUSES = ['draft', 'published'] as const;
export type LrnLessonStatus = (typeof LRN_LESSON_STATUSES)[number];
/** The site's slug rule (CENTER_SLUG_RE): lowercase ASCII words joined by `-`, ≤ 60. */
export const LRN_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const LRN_COURSE_LIMITS = { titleMax: 200, summaryMax: 300, slugMax: 60, unitsMax: 60, lessonsPerUnitMax: 200, priceTextMax: 120 } as const;
/** YouTube video ids (lrn_lessons_youtube_chk) */
export const LRN_YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * `lrn_units.release` / `lrn_lessons.release` (§3.4): now; from a date (Cairo); `drip` N days after the student first
 * opened the course (P2); `session` once the student's group held the session with that lesson number (P2).
 */
export type LrnRelease = { type: 'now' } | { type: 'date'; at: string } | { type: 'drip'; days: number } | { type: 'session'; lessonNo: number };

/** `lrn_courses.settings` */
export interface LrnCourseSettings {
  /** «إتمام الدروس بالترتيب» */
  sequential: boolean;
  /** null = lrn_settings.completion_pct */
  completionPct: number | null;
  /** «نص السعر»: free text shown on the public catalog only when set (never computed from fees) */
  priceText: L | null;
}
export const DEFAULT_LRN_COURSE_SETTINGS: Readonly<LrnCourseSettings> = { sequential: false, completionPct: null, priceText: null };

export interface LrnRef {
  id: number;
  name: string;
}

/** GET LEARNING_PATHS.courses ?status&teacherId&q (learning:teach; a teacher-limited user sees their own) */
export interface LrnCourseRow {
  id: number;
  slug: string;
  title: L;
  status: LrnCourseStatus;
  visibility: LrnVisibility;
  teacher: LrnRef | null;
  subject: LrnRef | null;
  grade: LrnRef | null;
  coverUrl: string | null;
  units: number;
  lessons: number;
  publishedLessons: number;
  /** ecms_course_learners count (today) */
  learners: number;
  updatedAt: string;
  publishedAt: string | null;
}

export interface LrnLessonRow {
  id: number;
  unitId: number;
  kind: LrnLessonKind;
  title: L;
  status: LrnLessonStatus;
  durationSec: number | null;
  freePreview: boolean;
  lessonNo: number | null;
  sort: number;
  /** video / pdf: the media's status (the outline's chips) */
  mediaStatus: LrnMediaStatus | null;
  /** Phase 9b: `embed` / `youtube` lessons: the platform (the outline's chip); absent before the player-embeds group */
  embedProvider?: LrnEmbedProvider | null;
}

export interface LrnUnitDto {
  id: number;
  courseId: number;
  title: L;
  sort: number;
  release: LrnRelease;
  lessons: LrnLessonRow[];
}

/** GET/PATCH LEARNING_PATHS.course(id) */
export interface LrnCourseDto extends Omit<LrnCourseRow, 'units'> {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  summary: L;
  description: LrnDoc | null;
  coverMediaId: number | null;
  settings: LrnCourseSettings;
  sort: number;
  rowVersion: number;
  units: LrnUnitDto[];
}
/** POST LEARNING_PATHS.courses. `teacherId` null = a center-wide course (learning:manage only); a teacher-limited user's own teacher always. */
export interface LrnCourseCreate {
  title: L;
  slug?: string;
  summary?: L;
  teacherId?: number | null;
  subjectId?: number | null;
  gradeId?: number | null;
  /** default LRN_DEFAULT_VISIBILITY (`portal`) */
  visibility?: LrnVisibility;
}
/** PATCH LEARNING_PATHS.course(id): any subset + the loaded rowVersion (409 learn_stale otherwise). */
export interface LrnCoursePatch extends Partial<Omit<LrnCourseCreate, 'title'>> {
  rowVersion: number;
  title?: L;
  description?: LrnDoc | null;
  coverMediaId?: number | null;
  settings?: Partial<LrnCourseSettings>;
  sort?: number;
}
/** PUT LEARNING_PATHS.courseOutline(id): the order of units and lessons and the moves, in one transaction. */
export interface LrnOutlineWrite {
  rowVersion: number;
  units: { id?: number; title: L; lessons: number[] }[];
}

/** POST LEARNING_PATHS.courseUnits(courseId) / PATCH LEARNING_PATHS.unit(id) */
export interface LrnUnitWrite {
  title?: L;
  release?: LrnRelease;
}

/** GET/PATCH LEARNING_PATHS.lesson(id) — kind-specific fields per §2.1 (the others null). */
export interface LrnLessonDto extends LrnLessonRow {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  courseId: number;
  /** text lesson: the body; other kinds: the notes («ملاحظات الدرس») */
  body: LrnDoc | null;
  mediaId: number | null;
  media: LrnMediaDto | null;
  youtubeId: string | null;
  /**
   * Phase 9b: the lesson's frame — an `embed` lesson's (never null once published), a `youtube` lesson's (its stored
   * `embed` with the start / title, else youtubeLrnEmbed(youtubeId)); null for the other kinds. Absent before the
   * player-embeds group fills it.
   */
  embed?: LrnEmbed | null;
  quizId: number | null;
  protection: LrnProtection;
  /** PDF: «السماح بالتنزيل» */
  allowDownload: boolean;
  /** P2: «عدد مرات المشاهدة» (1–50; null = unlimited) */
  maxViews: number | null;
  release: LrnRelease;
  rowVersion: number;
  updatedAt: string;
}
/**
 * Phase 9b: what staff paste for a `youtube` / `embed` lesson — a share link or an embed code (≤ 4000 characters). The
 * API runs parseLrnEmbed(input, {blockedHosts: ECMS_DOMAIN + the center's domains}) and stores ONLY its result: a
 * YouTube video → kind `youtube` (youtube_id + embed for the start / title), any other platform → kind `embed`; a
 * refusal is 422 learn_embed_invalid {reason: LrnEmbedError}. A kind that does not match the paste's provider is
 * corrected on create (`youtube` ⇄ `embed`) and refused on patch (422 learn_embed_invalid {reason:'unsupported'}).
 */
export interface LrnEmbedInput {
  input: string;
  title?: string | null;
  aspect?: LrnEmbedAspect | null;
}
/** POST LEARNING_PATHS.embedCheck (learning:teach; @ReadOnlySafe): the editor's server-side preview of a paste. */
export interface LrnEmbedCheckResponse {
  ok: boolean;
  embed: LrnEmbed | null;
  /** the kind the API would store: `youtube` for a YouTube video, else `embed` */
  kind: 'youtube' | 'embed' | null;
  reason: string | null;
}

/** POST LEARNING_PATHS.unitLessons(unitId) */
export interface LrnLessonCreate {
  kind: LrnLessonKind;
  title: L;
  mediaId?: number | null;
  youtubeId?: string | null;
  /** Phase 9b (`youtube` / `embed`): the paste; wins over youtubeId */
  embed?: LrnEmbedInput | null;
  quizId?: number | null;
}
/** PATCH LEARNING_PATHS.lesson(id) */
export interface LrnLessonPatch {
  rowVersion: number;
  title?: L;
  body?: LrnDoc | null;
  mediaId?: number | null;
  youtubeId?: string | null;
  /** Phase 9b (`youtube` / `embed`): a new paste (null clears an `embed` lesson's frame while it is a draft) */
  embed?: LrnEmbedInput | null;
  quizId?: number | null;
  durationSec?: number | null;
  freePreview?: boolean;
  protection?: LrnProtection;
  allowDownload?: boolean;
  maxViews?: number | null;
  release?: LrnRelease;
  lessonNo?: number | null;
}

/** The publish checks (§9.1): every failing one is listed in learn_publish_blocked's details. */
export const LRN_PUBLISH_CHECK_CODES = [
  'no_published_lesson', 'content_invalid', 'media_not_ready', 'quiz_not_published', 'public_needs_slug', 'public_needs_summary',
  /** Phase 9b: an `embed` lesson without a valid frame; a non-YouTube embed before the owner accepted processor addendum v2 */
  'embed_missing', 'embed_notice',
] as const;
export type LrnPublishCheckCode = (typeof LRN_PUBLISH_CHECK_CODES)[number];
export interface LrnPublishCheck {
  code: LrnPublishCheckCode;
  target: { kind: 'course' | 'lesson'; id: number };
}

/** POST LEARNING_PATHS.contentCheck: zod + limits + KaTeX parse + media resolution. */
export interface LrnContentCheckRequest {
  doc: unknown;
  kind: LrnDocKind;
}
export interface LrnContentCheckResponse {
  ok: boolean;
  issues: LrnContentIssue[];
}

/* ================================================================== access rules and grants (§3) */

export const LRN_ACCESS_KINDS = ['all_students', 'group', 'group_family', 'grade', 'paid_month', 'paid_full'] as const;
export type LrnAccessKind = (typeof LRN_ACCESS_KINDS)[number];
/** The money kinds: created / edited only by a user passing canSeeBalances (never a teacher). */
export const LRN_MONEY_ACCESS_KINDS: readonly LrnAccessKind[] = ['paid_month', 'paid_full'];
/** `scope` of the paid kinds: the student's group, the group's family (teacher, subject, grade), or the grade (± subject). */
export const LRN_ACCESS_SCOPES = ['group', 'family', 'grade'] as const;
export type LrnAccessScope = (typeof LRN_ACCESS_SCOPES)[number];
export const LRN_ACCESS_KIND_LABELS: Readonly<Record<LrnAccessKind | 'grant' | 'money' | 'allowed', L>> = {
  all_students: { ar: 'كل طلاب المركز', en: 'All the center’s students' },
  group: { ar: 'طلاب مجموعة', en: 'Students of a group' },
  group_family: { ar: 'كل مجموعات المدرس للمادة والصف', en: 'All the teacher’s groups of the subject and grade' },
  grade: { ar: 'الصف الدراسي', en: 'Grade' },
  paid_month: { ar: 'شهر مدفوع', en: 'Paid month' },
  paid_full: { ar: 'الدورة كاملة مدفوعة', en: 'Full course paid' },
  grant: { ar: 'إتاحة يدوية', en: 'Manual access' },
  /** a money rule as a teacher-limited user sees it (no group, month or scope) */
  money: { ar: 'قاعدة إتاحة مالية', en: 'Payment-based access rule' },
  /** a learner's source as a teacher-limited user sees it (never «شهر مدفوع») */
  allowed: { ar: 'مسموح', en: 'Allowed' },
};

/** One rule of a course (or of one of its units). */
export interface LrnAccessRuleDto {
  id: number;
  /** null = the whole course */
  unitId: number | null;
  kind: LrnAccessKind;
  scope: LrnAccessScope | null;
  groupId: number | null;
  teacherId: number | null;
  subjectId: number | null;
  gradeId: number | null;
  /** paid_month: the first day of the month 'YYYY-MM-01' */
  periodMonth: string | null;
  startsOn: string | null;
  endsOn: string | null;
  active: boolean;
  /** a money rule shown to a user without canSeeBalances: every column above but kind / unit / dates / active is null */
  masked: boolean;
}
export type LrnAccessRuleInput = Omit<LrnAccessRuleDto, 'id' | 'masked'> & { id?: number };
/** PUT LEARNING_PATHS.courseAccess(id): the full list (rows without id are created, missing ids deleted; masked rules are kept as they are). */
export interface LrnAccessRulesWrite {
  rules: LrnAccessRuleInput[];
}
/** GET/PUT LEARNING_PATHS.courseAccess(id) */
export interface LrnAccessRulesResponse {
  rules: LrnAccessRuleDto[];
  /** «عدد الطلاب المتاح لهم: {{n}}» (ecms_course_learners today) */
  matching: number;
}

/** Where a learner's access comes from (a teacher-limited user sees `paid_*` as `allowed`). */
export type LrnLearnerSource = LrnAccessKind | 'grant' | 'allowed';

/** GET LEARNING_PATHS.courseLearners(id) ?source&q&page (learning:teach) */
export interface LrnCourseLearnerRow {
  studentId: number;
  code: string;
  name: string;
  group: string | null;
  sources: LrnLearnerSource[];
  progressPct: number;
  lastActivityAt: string | null;
}
export interface LrnCourseLearnersResponse {
  rows: LrnCourseLearnerRow[];
  total: number;
  page: number;
}

/** GET LEARNING_PATHS.courseAnalytics(id) */
export interface LrnCourseAnalyticsDto {
  learners: number;
  lessons: { lessonId: number; title: L; kind: LrnLessonKind; started: number; completed: number; avgWatchPct: number | null }[];
  quizzes: { quizId: number; title: L; attempts: number; avgPct: number | null }[];
}

/** GET/POST LEARNING_PATHS.grants (learning:manage) — «إتاحة يدوية» */
export interface LrnGrantDto {
  id: number;
  student: { id: number; code: string; name: string };
  courseId: number;
  courseTitle: L;
  unitId: number | null;
  startsOn: string;
  endsOn: string | null;
  reason: string | null;
  grantedAt: string;
  grantedBy: string | null;
  revokedAt: string | null;
}
export interface LrnGrantCreate {
  studentId: number;
  courseId: number;
  unitId?: number | null;
  startsOn?: string;
  endsOn?: string | null;
  reason?: string | null;
}

/* ================================================================== the student page's «التعلّم» tab */

export type LrnCredentialState = 'none' | 'active' | 'disabled' | 'locked';

export interface LrnDeviceDto {
  id: number;
  kind: 'web' | 'app';
  label: string | null;
  firstSeen: string;
  lastSeen: string;
  released: boolean;
}

/** GET LEARNING_PATHS.student(id) (learning:teach: only the teacher's own courses) */
export interface LrnStudentTabDto {
  studentId: number;
  courses: { courseId: number; title: L; sources: LrnLearnerSource[]; progressPct: number; lastActivityAt: string | null }[];
  attempts: { attemptId: number; quizId: number; quizTitle: L; status: AttemptStatus; score: number | null; maxScore: number | null; submittedAt: string | null }[];
  /** learning:manage only (else []) */
  devices: LrnDeviceDto[];
  /** «بيانات الدخول إلى التعلّم» (learning:manage or portal:access) */
  credential: { state: LrnCredentialState; issuedAt: string | null; lastUsedAt: string | null } | null;
}
/** POST LEARNING_PATHS.studentCredential(id): issue or reset the PIN — the answer is the ONLY time the PIN is shown. */
export interface LrnCredentialIssued {
  code: string;
  pin: string;
  /** the slip's QR target: https://<host>/portal/login?code=<code> (the PIN is never in it) */
  loginUrl: string;
}

/** GET LEARNING_PATHS.securityEvents ?kind&studentId&before (learning:manage, P2) */
export interface LrnSecurityEventRow {
  id: number;
  kind: string;
  student: { id: number; code: string; name: string } | null;
  sessionId: string | null;
  wmCode: string | null;
  detail: Record<string, number | string | boolean>;
  at: string;
}

/* ================================================================== question bank and quizzes (§8) */

export interface LrnBankDto {
  id: number;
  title: L;
  teacher: LrnRef | null;
  subjectId: number | null;
  gradeId: number | null;
  /** other teachers of the center may draw from it */
  shared: boolean;
  archived: boolean;
  questionCount: number;
}
/** POST LEARNING_PATHS.banks / PATCH LEARNING_PATHS.bank(id) */
export interface LrnBankWrite {
  title?: L;
  teacherId?: number | null;
  subjectId?: number | null;
  gradeId?: number | null;
  shared?: boolean;
  archived?: boolean;
}

export interface LrnQuestionChoice {
  /** c1 … c10, stable across versions */
  id: string;
  doc: LrnDoc;
  /** keeps its place when choices are shuffled («كل ما سبق») */
  pinned: boolean;
}

/** GET LEARNING_PATHS.questions ?bankId&type&tags&difficulty&gradeId&subjectId&unit&status&q&before (60 a page) */
export interface LrnQuestionRow {
  id: number;
  bankId: number;
  type: AnyQuestionType;
  status: QuestionStatus;
  difficulty: number | null;
  tags: string[];
  unitLabel: string | null;
  lessonLabel: string | null;
  /** docPreview of the current stem */
  stemPreview: string;
  versionNo: number;
  /** quizzes (publications) using any version */
  usedBy: number;
  updatedAt: string;
}
export interface LrnQuestionListResponse {
  rows: LrnQuestionRow[];
  next: number | null;
}

/** P3 matching: one prompt of the left column (p1 … p10, stable across versions like choices). */
export interface LrnQuestionPrompt {
  id: string;
  doc: LrnDoc;
}

export interface LrnQuestionVersionDto {
  id: number;
  versionNo: number;
  stem: LrnDoc;
  choices: LrnQuestionChoice[];
  /** P3 matching (lrn_question_versions.prompts, tenant 0019); absent / null for every other type */
  prompts?: LrnQuestionPrompt[] | null;
  answer: AnyQuestionAnswer;
  explanation: LrnDoc | null;
  points: number;
  scoring: QuestionScoring;
  createdAt: string;
}

/** GET LEARNING_PATHS.question(id) */
export interface LrnQuestionDto {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  id: number;
  bankId: number;
  type: AnyQuestionType;
  status: QuestionStatus;
  gradeId: number | null;
  subjectId: number | null;
  unitLabel: string | null;
  lessonLabel: string | null;
  tags: string[];
  difficulty: number | null;
  current: LrnQuestionVersionDto;
  history: { id: number; versionNo: number; createdAt: string }[];
  usedBy: number;
}
/**
 * POST LEARNING_PATHS.questions (a question + its version 1) / PATCH LEARNING_PATHS.question(id) (ALWAYS a new version,
 * `version_no + 1`; `bankId` moves it). The answer warns about an active look-alike in the bank (`duplicateOf`).
 */
export interface LrnQuestionWrite {
  bankId: number;
  type: AnyQuestionType;
  gradeId?: number | null;
  subjectId?: number | null;
  unitLabel?: string | null;
  lessonLabel?: string | null;
  tags?: string[];
  difficulty?: number | null;
  stem: LrnDoc;
  choices: LrnQuestionChoice[];
  /** P3 matching only (2–10 prompts; each a `choice`-sized document) */
  prompts?: LrnQuestionPrompt[] | null;
  answer: AnyQuestionAnswer;
  explanation?: LrnDoc | null;
  points: number;
  scoring?: QuestionScoring;
}
export interface LrnQuestionSaveResponse {
  question: LrnQuestionDto;
  /** quizzes using an older version (the UI offers a regrade, P2) */
  usedBy: number;
  /** «يوجد سؤال مشابه»: an active question of the same bank with the same normalized stem and choices */
  duplicateOf: number | null;
}

/** POST LEARNING_PATHS.questionsImport (the import store's upload) → the preview; …/:jobId/commit → {created}. */
export interface LrnQuestionImportPreview {
  jobId: string;
  bankId: number;
  rows: { row: number; question: LrnQuestionWrite | null; issues: string[]; duplicateOf: number | null }[];
  valid: number;
  invalid: number;
}
export interface LrnQuestionImportResult {
  created: number;
  skipped: number;
}

/** A quiz pool: «اختر {{count}} أسئلة من …» (only `active` questions; frozen at publish). */
export interface LrnQuizPool {
  bankIds: number[];
  tags?: string[];
  difficulty?: number[];
  gradeId?: number | null;
  subjectId?: number | null;
  unitLabel?: string | null;
  count: number;
}
export type LrnQuizItemDto =
  | { kind: 'question'; questionId: number; points: number | null; type: AnyQuestionType; stemPreview: string; status: QuestionStatus }
  | { kind: 'pool'; pool: LrnQuizPool; points: number | null; candidates: number };
export type LrnQuizItemInput = { kind: 'question'; questionId: number; points?: number | null } | { kind: 'pool'; pool: LrnQuizPool; points?: number | null };

/** GET/PATCH LEARNING_PATHS.quiz(id) */
export interface LrnQuizDto {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  id: number;
  courseId: number | null;
  teacher: LrnRef | null;
  title: L;
  instructions: LrnDoc | null;
  status: QuizStatus;
  settings: QuizSettings;
  items: LrnQuizItemDto[];
  /** the live publication (null = never published) */
  publication: { id: number; versionNo: number; publishedAt: string; totalPoints: number } | null;
  /** «تسجيل الدرجة في الاختبارات» (lrn_exam_links) */
  examLinks: { examId: number; groupId: number; groupName: string; scaleTo: number | null }[];
  attempts: number;
  rowVersion: number;
}
export interface LrnQuizRow {
  id: number;
  title: L;
  status: QuizStatus;
  courseId: number | null;
  teacher: LrnRef | null;
  items: number;
  attempts: number;
  publishedAt: string | null;
}
/** POST LEARNING_PATHS.quizzes / PATCH LEARNING_PATHS.quiz(id) (rowVersion on PATCH) */
export interface LrnQuizWrite {
  rowVersion?: number;
  courseId?: number | null;
  teacherId?: number | null;
  title?: L;
  instructions?: LrnDoc | null;
  settings?: Partial<QuizSettings>;
  items?: LrnQuizItemInput[];
}
/** PUT LEARNING_PATHS.quizExams(id) (learning:teach + exam:create): creates or updates one exam per group (§8.9). */
export interface LrnQuizExamsWrite {
  groupIds: number[];
  /** the exam's max_score; null = the quiz total */
  scaleTo: number | null;
}

/** GET LEARNING_PATHS.quizAttempts(id) ?status&flagged (quiz:grade) */
export interface LrnAttemptRow {
  id: number;
  student: { id: number; code: string; name: string };
  attemptNo: number;
  status: AttemptStatus;
  score: number | null;
  maxScore: number | null;
  needsGrading: boolean;
  startedAt: string;
  submittedAt: string | null;
  durationSec: number | null;
  /** P2 anti-cheat flags: counts by kind (signals, never proof) */
  flags: Record<string, number>;
}
/** GET LEARNING_PATHS.attempt(id) (quiz:grade): the staff's full view, key included */
export interface LrnAttemptDetailDto extends LrnAttemptRow {
  quizId: number;
  items: {
    itemNo: number;
    qv: number;
    type: AnyQuestionType;
    stem: LrnDoc;
    choices: LrnQuestionChoice[];
    /** P3 matching */
    prompts?: LrnQuestionPrompt[] | null;
    answer: AnyQuestionAnswer;
    response: AnyQuestionResponse | null;
    correct: boolean | null;
    score: number;
    points: number;
    manualScore: number | null;
    feedback: string | null;
    /** P3: who graded this item and when (lrn_attempt_answers.graded_by / graded_at, tenant 0019) */
    gradedBy?: string | null;
    gradedAt?: string | null;
  }[];
}
/** POST LEARNING_PATHS.attemptAction(id, 'grade' | 'void' | 'reopen') */
export interface LrnAttemptGradeRequest {
  items: { itemNo: number; manualScore: number | null; feedback?: string | null }[];
}
export interface LrnAttemptVoidRequest {
  reason: string;
}

/** GET LEARNING_PATHS.quizPrint(id) ?form=A|B&key=1 (learning:teach): the SPA lays it out (/print/learning/quiz/:id). */
export interface LrnPrintQuizDto {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  center: { name: L; logoUrl: string | null };
  quiz: { id: number; title: L; instructions: LrnDoc | null; timeLimitSec: number | null; totalPoints: number };
  form: 'A' | 'B';
  /**
   * L-T: matching's `prompts` (the left column, numbered 1…, in the form's order; its choices are the lettered right
   * column); ordering's choices are the items to number; numeric / short_text / cloze / essay print answer space.
   */
  items: { no: number; type: AnyQuestionType; stem: LrnDoc; choices: { letter: string; doc: LrnDoc }[]; prompts?: { letter: string; doc: LrnDoc }[]; points: number }[];
  /** with key=1: the answer letters per item (P3 types: the key as short text — «1-ب، 2-أ», «9.8 ± 0.1», the accepted words) */
  answerKey: { no: number; letters: string[] }[] | null;
  /** P2 (Q2): with sheet=1, the bubble sheet's rows */
  sheet?: LrnBubbleSheetDto;
}

/* ================================================================== the learner (portal, /api/portal/**) */

/** One study-scope student (LearnMe.learners). */
export interface LearnLearner {
  id: number;
  code: string;
  name: string;
  grade: string | null;
}

/** GET LEARN_PATHS.me (@PortalApi, before the addendum too) */
export interface LearnMe {
  /** the students this identity may STUDY now (ctx().portal.learnerIds) */
  learners: LearnLearner[];
  /** the students it FOLLOWS (guardian summary tab) */
  followed: number;
  /** the learning privacy addendum: learner routes answer 403 learn_notice_required until accepted = required */
  notice: { required: number; accepted: number | null };
  /** the identity is a center-issued code (it may change its PIN) */
  codeIdentity: boolean;
}
/** POST LEARN_PATHS.notice (@PortalApi, before the addendum) → LearnMe; 409 learn_notice_outdated for an old version */
export interface LearnNoticeAcceptRequest {
  version: number;
}

export type LearnLessonState = 'locked' | 'open' | 'done';

/** A course card on «مقرراتي» (accessible) or below it (visible but locked: visibility ≠ hidden). */
export interface LearnCourseCard {
  id: number;
  title: L;
  summary: L;
  teacherName: L | null;
  /** the teacher's photo with the portal consent (people.ts; PortalSessionRef.teacherAvatar), else null = initials */
  teacherAvatar: string | null;
  coverUrl: string | null;
  lessons: number;
  durationSec: number;
  /** 0–100 */
  progressPct: number;
  access: 'open' | 'locked';
}
/** GET LEARN_PATHS.student(id).courses */
export interface LearnCoursesResponse {
  mine: LearnCourseCard[];
  locked: LearnCourseCard[];
  /** «تابع من حيث توقفت» */
  resume: { courseId: number; lessonId: number; title: L } | null;
  /** published quizzes open now or soon in the student's courses */
  upcomingQuizzes: { quizId: number; courseId: number | null; title: L; availableUntil: string | null }[];
}

export interface LearnLessonItem {
  id: number;
  kind: LrnLessonKind;
  title: L;
  durationSec: number | null;
  state: LearnLessonState;
  /** locked by date: the opening date (Cairo) */
  opensAt: string | null;
  /** why locked: 'date' | 'sequential' | 'session' | 'views' (P2); null when open */
  lock: 'date' | 'sequential' | 'session' | 'views' | null;
  freePreview: boolean;
}
/** GET LEARN_PATHS.student(id).course(courseId) */
export interface LearnCourseView {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  /** `teacherAvatar`: the teacher's photo with the portal consent, else null (LearnCourseCard.teacherAvatar) */
  course: { id: number; title: L; summary: L; description: LrnDoc | null; teacherName: L | null; teacherAvatar: string | null; coverUrl: string | null };
  units: { id: number; title: L; lessons: LearnLessonItem[] }[];
  progressPct: number;
  /** the next step button: the first open lesson not done */
  nextLessonId: number | null;
}
/** GET LEARN_PATHS.student(id).lesson(lessonId) */
export interface LearnLessonView {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  id: number;
  courseId: number;
  kind: LrnLessonKind;
  title: L;
  /** text lessons: the body; other kinds: the lesson's notes */
  body: LrnDoc | null;
  youtubeId: string | null;
  /**
   * Phase 9b: the frame of a `youtube` / `embed` lesson (the facade frames it on the press only: embed.ts); absent
   * before the player-embeds group fills it
   */
  embed?: LrnEmbed | null;
  /** PDF lessons: fetch the link with LEARN_PATHS.student(id).pdf(lessonId) */
  pdf: { download: boolean } | null;
  /** quiz lessons */
  quizId: number | null;
  /**
   * video lessons (P2). Phase 9b adds (optional, absent before V1): `maxViews` / `viewsUsed` («عدد مرات المشاهدة»: views
   * = watched seconds ÷ duration, counted per session) and `appOnly` (the web shows «متاح في تطبيق ECMS Pro فقط»).
   */
  video: { durationSec: number; protection: LrnProtection; posterUrl: string | null; maxViews?: number | null; viewsUsed?: number; appOnly?: boolean } | null;
  prevLessonId: number | null;
  nextLessonId: number | null;
  progress: { status: 'none' | 'started' | 'completed'; positionSec: number; completedAt: string | null };
}
/** POST LEARN_PATHS.student(id).progress(lessonId) (text / PDF / YouTube; coalesced, flushed every 30 s) */
export interface LearnProgressRequest {
  /** seconds (YouTube) or 0 */
  position: number;
  /** seconds watched as [from, to) ranges since the last report */
  watched: [number, number][];
  /** «تم» (text / PDF) or the YouTube end */
  completed?: boolean;
}

/** A previous attempt as the intro shows it (within the review mode: `score` absent while review = none). */
export interface LearnAttemptSummary {
  attemptId: number;
  attemptNo: number;
  status: AttemptStatus;
  submittedAt: string | null;
  score?: number;
  maxScore?: number;
  reviewable: boolean;
}
/** GET LEARN_PATHS.student(id).quiz(quizId) — forbiddenLearnKeys phase `result` */
export interface QuizIntro {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  quizId: number;
  title: L;
  instructions: LrnDoc | null;
  timeLimitSec: number | null;
  attemptsAllowed: number;
  attemptsUsed: number;
  availableFrom: string | null;
  availableUntil: string | null;
  questions: number;
  review: ReviewMode;
  onePerPage: boolean;
  allowBack: boolean;
  /** an attempt in progress (resume) */
  inProgress: number | null;
  previous: LearnAttemptSummary[];
  /** why «بدء الاختبار» is off: null = may start */
  blocked: 'not_open' | 'closed' | 'attempts_used' | null;
}

/**
 * One item as the taker sees it (never the key, the points, the version id). Choices in the attempt's own order, named
 * by place. P3 (optional, absent for the P1 types): matching's `prompts` (in the attempt's promptPerm order, named by
 * place p1…); a cloze's blanks are the stem's `blank` nodes; numeric asks for a unit only when the key requires one
 * (`unitRequired`: a free text box — the accepted units are never listed, that would give them away).
 */
export interface AttemptItemView {
  itemNo: number;
  type: AnyQuestionType;
  stem: LrnDoc;
  choices: { id: string; doc: LrnDoc }[];
  prompts?: { id: string; doc: LrnDoc }[];
  unitRequired?: boolean;
  response: AnyQuestionResponse | null;
}
/** POST LEARN_PATHS.student(id).attempts(quizId) (start or resume) / GET …attempt(attemptId) — phase `learn` */
export interface AttemptView {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  attemptId: number;
  quizId: number;
  status: AttemptStatus;
  /** the client counts down from serverNow − its own clock, never its clock alone */
  serverNow: string;
  deadlineAt: string | null;
  onePerPage: boolean;
  allowBack: boolean;
  /** one-per-page: the current item's number; else 0 */
  cursor: number;
  total: number;
  /** every item, or only the current one in one-per-page */
  items: AttemptItemView[];
  savedAt: string | null;
}
/** Anti-cheat counters the client sends with saves (P2; recorded as flags only). */
export interface AttemptEvents {
  hidden?: number;
  hiddenMs?: number;
  blur?: number;
  fullscreenExit?: number;
  copy?: number;
  paste?: number;
  contextMenu?: number;
  otherTab?: number;
}
/** PUT LEARN_PATHS.student(id).answers(attemptId) (batch autosave) → {savedAt}; accepted until deadline + graceSec */
export interface AttemptAnswersRequest {
  answers: { item: number; response: AnyQuestionResponse | null }[];
  events?: AttemptEvents;
}
export interface AttemptSaved {
  savedAt: string;
}
/** POST LEARN_PATHS.student(id).next(attemptId) (one-per-page without going back): save the current item, get the next */
export interface AttemptNextRequest {
  item: number;
  response: AnyQuestionResponse | null;
}
/** POST LEARN_PATHS.student(id).submit(attemptId) — phase `result` */
export interface AttemptResult {
  attemptId: number;
  status: AttemptStatus;
  submittedAt: string;
  review: ReviewMode;
  /** present when the review mode shows scores (not `none`) */
  score?: number;
  maxScore?: number;
  passed?: boolean;
  /** «بانتظار التصحيح» (P3 types) */
  pendingGrading: boolean;
}
/** GET LEARN_PATHS.student(id).review(attemptId) — phase `result` (answers_after_submit) or `review` (full, after close) */
export interface AttemptReview {
  /** the variants of every image in this DTO's documents (LrnDocMedia; lrnDocsMediaIds of them) */
  docMedia: LrnDocMedia;
  attemptId: number;
  review: ReviewMode;
  score?: number;
  maxScore?: number;
  items: {
    itemNo: number;
    type: AnyQuestionType;
    stem: LrnDoc;
    choices: { id: string; doc: LrnDoc }[];
    /** P3 matching */
    prompts?: { id: string; doc: LrnDoc }[];
    response: AnyQuestionResponse | null;
    /** answers_after_submit and full */
    correct?: boolean | null;
    /** P3: a graded essay's score and the grader's feedback (when the review mode shows scores) */
    manualScore?: number | null;
    feedback?: string | null;
    /** full_after_close only */
    answer?: AnyQuestionAnswer;
    explanation?: LrnDoc | null;
  }[];
}

/** GET LEARN_PATHS.student(id).summary — the FOLLOW scope (guardians): progress and results, no lesson content (phase `result`). */
export interface LearnSummary {
  studentId: number;
  courses: { courseId: number; title: L; progressPct: number; completedLessons: number; lessons: number; lastActivityAt: string | null }[];
  quizzes: { quizId: number; title: L; submittedAt: string; score?: number; maxScore?: number }[];
}

/* ================================================================== student sign-in by code (portal/auth) */

/** POST LEARN_SIGN_IN_PATHS.code (@PortalPublic; X-ECMS + Origin) → PortalAuthResponse + the refresh cookie */
export interface PortalCodeSignInRequest {
  code: string;
  pin: string;
  lang?: Lang;
}
/** POST LEARN_SIGN_IN_PATHS.pin (@PortalApi, a code identity): 204; 6–8 digits, not the code, not a run or a repeat */
export interface PortalPinChangeRequest {
  current: string;
  next: string;
}
/** PIN rules (L-A2): 6–8 digits; locks 10 failures per code per hour → 60 min; 30 per IP hash per hour. */
export const LRN_PIN_RULES = { minDigits: 6, maxDigits: 8, failuresPerCodeHour: 10, lockMinutes: 60, failuresPerIpHour: 30 } as const;

/* ================================================================== console (admin.ecms.tadreb.live) */

/** GET/PUT LEARNING_PLATFORM_PATHS.tenantLimits(id) (centers:manage; audited). null = inherit (the plan's, else the default). */
export interface TenantLimitsDto {
  values: Partial<Record<LimitKey, number | null>>;
  /** Phase 10: with storage packs in force, source `addon` with `base` and `addon` beside the value (ResolvedLimit) */
  effective: Record<LimitKey, ResolvedLimit>;
}
export interface TenantLimitsWrite {
  values: Partial<Record<LimitKey, number | null>>;
  /** the audit row's reason (≤ 200) */
  reason: string;
}

/* ================================================================== Phase 9b (p9b-0): P2 + P3 DTOs not defined at p9-0 */

/* ---- playback, staff side (V1) */

/** GET LEARNING_PATHS.playSessions ?studentId&wmCode&before (learning:manage): «ابحث برمز الجلسة الظاهر في الفيديو المسرّب». */
export interface LrnPlaySessionRow {
  id: string;
  student: { id: number; code: string; name: string } | null;
  /** a staff preview's member */
  staff: string | null;
  lesson: { id: number; title: L } | null;
  client: LrnPlayClient;
  device: { id: number; label: string | null } | null;
  /** the 6-character code the watermark showed */
  wmCode: string | null;
  startedAt: string;
  lastBeatAt: string | null;
  endedAt: string | null;
  endReason: LrnPlayEndReason | null;
  keyGroupsFetched: number;
  /** the estimated bytes (the bandwidth policy's figure) */
  bytes: number;
  flags: Record<string, number>;
  live: boolean;
}
export interface LrnPlaySessionsResponse {
  rows: LrnPlaySessionRow[];
  next: string | null;
}
/** GET LEARNING_PATHS.securityEvents ?kind&studentId&before (learning:manage) — the page of LrnSecurityEventRow. */
export interface LrnSecurityEventsResponse {
  rows: LrnSecurityEventRow[];
  next: number | null;
  /** counts by kind over the last 30 days (the page's filter chips) */
  counts: Partial<Record<LrnSecurityEventKind, number>>;
}

/* ---- quizzes P2 (Q2): regrade, item analysis, anti-cheat, Word import, exports */

/** POST LEARNING_PATHS.quizRegrade(id) (quiz:grade): a dry run (`apply: false`) lists the changes; apply writes them. */
export interface LrnRegradeRequest {
  questionId: number;
  /** the version to score against (its `versionNo`; default the question's current one) */
  toVersionNo?: number;
  /** only these attempts (default: every finalized attempt that drew this question) */
  attemptIds?: number[];
  apply: boolean;
}
export interface LrnRegradeResponse {
  applied: boolean;
  questionId: number;
  fromVersionNos: number[];
  toVersionNo: number;
  changes: { attemptId: number; student: { id: number; code: string; name: string }; before: number; after: number; examUpdated: boolean }[];
  unchanged: number;
}

/** The anti-cheat flags (§8.6; signals, never proof): `lrn_attempts.flags` keys and their labels («{{n}}» = the count). */
export const LRN_ATTEMPT_FLAG_KINDS = ['hidden', 'blur', 'fullscreen_exit', 'copy', 'paste', 'context_menu', 'other_tab', 'device_change', 'reconnects', 'fast_answers', 'same_pattern'] as const;
export type LrnAttemptFlagKind = (typeof LRN_ATTEMPT_FLAG_KINDS)[number];
export const LRN_ATTEMPT_FLAG_LABELS: Readonly<Record<LrnAttemptFlagKind, L>> = {
  hidden: { ar: 'خرج من صفحة الاختبار {{n}} مرة', en: 'Left the quiz page {{n}} times' },
  blur: { ar: 'انتقل إلى نافذة أخرى {{n}} مرة', en: 'Switched to another window {{n}} times' },
  fullscreen_exit: { ar: 'خرج من وضع ملء الشاشة {{n}} مرة', en: 'Left full screen {{n}} times' },
  copy: { ar: 'محاولات النسخ: {{n}}', en: 'Copy attempts: {{n}}' },
  paste: { ar: 'محاولات اللصق: {{n}}', en: 'Paste attempts: {{n}}' },
  context_menu: { ar: 'فتح القائمة المختصرة: {{n}}', en: 'Context menu opened: {{n}}' },
  other_tab: { ar: 'فتح المحاولة نفسها في تبويب آخر', en: 'Opened the same attempt in another tab' },
  device_change: { ar: 'تغيّر الجهاز أثناء المحاولة', en: 'The device changed during the attempt' },
  reconnects: { ar: 'إعادة الاتصال: {{n}}', en: 'Reconnections: {{n}}' },
  fast_answers: { ar: 'إجابات سريعة جدًا', en: 'Very fast answers' },
  same_pattern: { ar: 'نمط إجابات مطابق لمحاولة أخرى', en: 'Answer pattern identical to another attempt' },
};

/** GET LEARNING_PATHS.quizAnalysis(id) (quiz:grade): §8.7 over finalized attempts (cached in lrn_item_stats). */
export interface LrnItemAnalysisDto {
  quizId: number;
  /** finalized attempts counted */
  attempts: number;
  /** below QUIZ_LIMITS.analysisMinAttempts: «النتائج تقريبية لقلة عدد المحاولات» */
  approximate: boolean;
  /** KR-20 on the dichotomous items (null below 2 items or with no variance); < 0.6 «ثبات منخفض» */
  kr20: number | null;
  mean: number | null;
  sd: number | null;
  items: {
    qv: number;
    questionId: number;
    versionNo: number;
    type: AnyQuestionType;
    stemPreview: string;
    n: number;
    /** difficulty: the share of full-credit answers */
    p: number | null;
    /** discrimination: p(upper 27 %) − p(lower 27 %) */
    d: number | null;
    /** corrected point-biserial (the total without the item) */
    rpb: number | null;
    flags: ('too_hard' | 'too_easy' | 'low_discrimination' | 'negative_rpb' | 'distractor_unused' | 'distractor_upper')[];
    /** choice types: per choice (stored ids; `letter` by the authored order) */
    distractors: { choiceId: string; letter: string; isKey: boolean; upper: number; lower: number; all: number }[];
  }[];
  computedAt: string;
}

/**
 * POST LEARNING_PATHS.questionsBulk (learning:teach): the Word import (§8.8, parsed in the BROWSER: the file never
 * reaches the server; images go through POST LEARNING_PATHS.images first). `commit: false` = the review screen's
 * check (every row validated as a question write, duplicates flagged); `commit: true` = save the valid rows.
 */
export interface LrnQuestionBulkRequest {
  bankId: number;
  questions: LrnQuestionWrite[];
  commit: boolean;
}
export interface LrnQuestionBulkResponse {
  rows: { index: number; issues: string[]; duplicateOf: number | null }[];
  valid: number;
  invalid: number;
  /** commit: the questions created */
  created: number;
}

/* ---- the print page's bubble sheet (P2): GET LEARNING_PATHS.quizPrint(id)?sheet=1 adds this to LrnPrintQuizDto */
export interface LrnBubbleSheetDto {
  /** one row per item: its number and how many bubbles (choices; true_false 2) */
  rows: { no: number; bubbles: number }[];
  /** the letters of the bubbles in the request language */
  letters: string[];
}

/* ---- manual grading (P3, L-T): the queue of essays to grade */

/** GET LEARNING_PATHS.gradingQueue ?quizId (quiz:grade, scoped): attempts with needs_grading, oldest first. */
export interface LrnGradingQueueRow {
  attemptId: number;
  quizId: number;
  quizTitle: L;
  student: { id: number; code: string; name: string };
  submittedAt: string | null;
  /** items still without a manual score */
  pending: number;
}

/* ---- diagrams and molecules (P3, L-D) */

/** GET LEARNING_PATHS.diagrams ?q&before · GET LEARNING_PATHS.diagram(id) (learning:teach, own ones for a teacher). */
export interface LrnDiagramDto {
  id: number;
  title: string;
  ownerTeacher: LrnRef | null;
  /** the version a new doc node gets */
  currentVersion: number;
  versions: { versionNo: number; createdAt: string }[];
  /** the current version's spec (diagram.ts LrnDiagramSpec) and its rendered files */
  spec: unknown;
  svgPath: string;
  pngPath: string | null;
  /** documents referencing any version (informative; a used diagram is never deleted) */
  usedBy: number;
  updatedAt: string;
}
/**
 * POST LEARNING_PATHS.diagrams / PUT LEARNING_PATHS.diagram(id): ALWAYS a new immutable version (the server validates
 * the spec, renders the SVG through an escaping template, stores it content-addressed; `pngMediaId` = the browser's
 * raster copy, uploaded first through POST LEARNING_PATHS.images, for print and WhatsApp).
 */
export interface LrnDiagramWrite {
  title?: string;
  spec: unknown;
  pngMediaId?: number | null;
}
/** POST LEARNING_PATHS.molecules (learning:teach): a SMILES or a molfile → the SVG OpenChemLib rendered on the server. */
export interface LrnMoleculeRequest {
  smiles?: string;
  molfile?: string;
}
export interface LrnMoleculeDto {
  /** canonical SMILES (OpenChemLib's) */
  smiles: string;
  mediaId: number;
  svgPath: string;
}
/**
 * Why a structure is refused: 422 learn_molecule_invalid {reason} (Phase 9b security review #1). The limits are checked
 * on the text and on the structure parsed WITHOUT coordinates, before any drawing work: ≤ 250 atoms, ≤ 300 bonds, no
 * atom with more than 8 neighbours, ≤ 32 rings (C60 has 31); `too_complex` = OpenChemLib ran out of its time (2.5 s)
 * or memory drawing it. The dialog shows LRN_MOLECULE_REASON_LABELS[reason]. Beside it: 503 learn_molecule_busy (the
 * drawing queue is full) and 429 learn_molecule_limit (the center's structures for today).
 */
export const LRN_MOLECULE_REASONS = [
  'smiles_syntax', 'molfile_size', 'unreadable', 'empty', 'too_large', 'too_many_bonds', 'too_many_neighbours', 'too_many_rings', 'too_complex',
  'smiles_canonical', 'drawing',
] as const;
export type LrnMoleculeReason = (typeof LRN_MOLECULE_REASONS)[number];
/**
 * A center's structures per Cairo day (429 learn_molecule_limit past either): the drawings OpenChemLib makes, and of
 * them the ones that ran out of time. Counted in the API's memory (a restart starts the day again).
 */
export const LRN_MOLECULE_DAILY = { drawings: 300, timeouts: 10 } as const;
export const LRN_MOLECULE_REASON_LABELS: Readonly<Record<LrnMoleculeReason, L>> = {
  smiles_syntax: { ar: 'الصيغة تحتوي على رموز لا تُستخدم في نظام SMILES، أو أطول من المسموح به.', en: 'The formula has characters SMILES does not use, or it is too long.' },
  molfile_size: { ar: 'ملف الصيغة فارغ أو أكبر من المسموح به.', en: 'The molfile is empty or larger than allowed.' },
  unreadable: { ar: 'تعذّرت قراءة الصيغة. راجعها وحاول مرة أخرى.', en: 'The formula could not be read. Check it and try again.' },
  empty: { ar: 'لا تحتوي الصيغة على أي ذرة.', en: 'The formula has no atoms.' },
  too_large: { ar: 'الصيغة أكبر من المسموح به: 250 ذرة على الأكثر.', en: 'The structure is too large: 250 atoms at most.' },
  too_many_bonds: { ar: 'الصيغة أكبر من المسموح به: 300 رابطة على الأكثر.', en: 'The structure is too large: 300 bonds at most.' },
  too_many_neighbours: { ar: 'إحدى الذرات مرتبطة بأكثر من 8 ذرات، وهذا غير مسموح به.', en: 'One atom is bonded to more than 8 atoms, which is not allowed.' },
  too_many_rings: { ar: 'تحتوي الصيغة على حلقات أكثر من المسموح به: 32 حلقة على الأكثر.', en: 'The structure has too many rings: 32 at most.' },
  too_complex: { ar: 'الصيغة معقدة جدًا ولا يمكن رسمها. بسّطها وحاول مرة أخرى.', en: 'The structure is too complex to draw. Simplify it and try again.' },
  smiles_canonical: { ar: 'تعذّر حفظ الصيغة بعد قراءتها. راجعها وحاول مرة أخرى.', en: 'The formula could not be stored after reading it. Check it and try again.' },
  drawing: { ar: 'تعذّر رسم الصيغة. راجعها وحاول مرة أخرى.', en: 'The structure could not be drawn. Check it and try again.' },
};

/* ---- console P2 (C2): «معالجة الفيديو», «استهلاك التعلّم» */

/** The worker as the API last heard it (platform learning_workers, tenant-free). */
export interface LearningWorkerState {
  workerId: string;
  version: string;
  lastSeenAt: string;
  /** offline = no call for 3 × configEverySec */
  state: 'idle' | 'working' | 'paused' | 'offline';
  pauseReason: string | null;
  capacity: { freeDiskBytes: number; memAvailBytes: number; load1: number; ffmpeg: string } | null;
}
export interface LearningJobRow {
  id: number;
  tenant: { id: number; slug: string; name: string };
  mediaId: number;
  kind: LearningJobKind;
  status: LearningJobStatus;
  priority: number;
  attempt: number;
  stage: string | null;
  rendition: LrnRendition | null;
  progress: number | null;
  paused: boolean;
  pauseReason: string | null;
  srcBytes: number | null;
  durationMs: number | null;
  /** active encode seconds (pauses excluded) */
  activeSec: number;
  etaSec: number | null;
  lastError: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}
/** GET LEARNING_PLATFORM_PATHS.jobs ?status&tenantId (centers:read). */
export interface LearningJobsResponse {
  workers: LearningWorkerState[];
  current: LearningJobRow[];
  queue: LearningJobRow[];
  /** the last 50 finished (done / failed / cancelled) */
  finished: LearningJobRow[];
  /** source hours encoded per day over the last 7 days (active time) */
  throughput: { lectureHoursPerDay: number | null; days: number };
  /** the queue's wait for its last item; > 24 h → «قائمة المعالجة طويلة» */
  queueWaitSec: number | null;
  /** the API's own health as the worker's pause rule reads it */
  api: { p95Ms: number; rssBytes: number; memMaxBytes: number };
}
/** GET LEARNING_PLATFORM_PATHS.usage ?month=YYYY-MM (centers:read): per center, against its limits. */
export interface LearningUsageRow {
  tenant: { id: number; slug: string; name: string };
  storageBytes: number;
  storageLimit: number;
  egressBytes: number;
  bandwidthLimit: number;
  playSeconds: number;
  sessions: number;
  uploadedBytes: number;
  transcodeSeconds: number;
  transcodeLimitMinutes: number;
}
export interface LearningUsageResponse {
  month: string;
  rows: LearningUsageRow[];
  /** egress is ESTIMATED (§12.4): compare with the account's invoice monthly */
  estimated: true;
}
