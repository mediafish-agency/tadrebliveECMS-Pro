/**
 * The error table of «التعلّم» (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §4.9): `ApiError.code` → HTTP status + the
 * bilingual message (Egyptian MSA, docs/ARABIC-STYLE.md). The API throws them with
 * `tableError(LEARNING_ERRORS, code, details?)` (core/http/errors.ts); `details` carry ids and numbers only, never a
 * phone, a key or a path. A WP that needs a new code asks the lead (this file is step 0's). The portal's own codes
 * (`portal_disabled`, `portal_student_not_found`, …) stay in PORTAL_ERRORS; the worker's in WORKER_ERRORS
 * (worker-protocol.ts, P2).
 */
import type { L } from '../i18n.js';

export const LEARNING_ERRORS = {
  /* ---- availability and notices */
  /** the platform has not made learning available to the center, or (learner routes) the center has not switched it on */
  learn_disabled: { status: 404, message: { ar: 'التعلّم غير مفعّل لهذا المركز.', en: 'Learning is not enabled for this center.' } },
  /** learner routes before the learning privacy addendum is accepted (LEARNING_PRIVACY_NOTICE) */
  learn_notice_required: { status: 403, message: { ar: 'اطّلع على إشعار خصوصية التعلّم ووافق عليه للمتابعة.', en: 'Please read and accept the learning privacy notice to continue.' } },
  /** accepting an addendum version that is not the current one; details {current} */
  learn_notice_outdated: { status: 409, message: { ar: 'تم تحديث إشعار خصوصية التعلّم. اطّلع على النسخة الحالية ثم وافق عليها.', en: 'The learning privacy notice was updated. Please read the current version and accept it.' } },
  /** staff: enabling learning before the owner accepted the learning processor addendum */
  learn_processor_notice_required: { status: 409, message: { ar: 'يجب أن يقبل مالك المركز إشعار معالجة بيانات التعلّم قبل التفعيل.', en: 'The center owner must accept the learning data processing notice before enabling learning.' } },
  /** staff: only the center owner accepts the processor addendum */
  learn_owner_only: { status: 403, message: { ar: 'هذا الإجراء متاح لمالك المركز فقط.', en: 'Only the center owner can do this.' } },
  /** staff: enabling learning while the center's portal is closed (D3) */
  learn_portal_closed: { status: 409, message: { ar: 'فعّل بوابة الطلاب وأولياء الأمور أولًا، ثم فعّل التعلّم.', en: 'Enable the student and guardian portal first, then enable learning.' } },

  /* ---- content and access (learner side) */
  learn_not_found: { status: 404, message: { ar: 'هذا المحتوى غير متاح.', en: 'This content is not available.' } },
  learn_no_access: { status: 403, message: { ar: 'هذا المقرر غير متاح لك. استفسر من المركز عن طريقة الاشتراك.', en: 'This course is not available to you. Ask the center how to subscribe.' } },
  /** details {opensAt?: ISO date} or {after: lessonId} (the sequential rule) */
  learn_lesson_locked: { status: 423, message: { ar: 'هذا الدرس غير متاح بعد.', en: 'This lesson is not available yet.' } },
  /** P2: max_views reached */
  learn_views_used: { status: 423, message: { ar: 'استنفدت عدد مرات المشاهدة المسموح بها لهذا الدرس.', en: 'You have used all the views allowed for this lesson.' } },

  /* ---- playback (P2) */
  /** details {devices: [{label, lastSeen}]} */
  learn_device_limit: { status: 409, message: { ar: 'وصلت إلى الحد الأقصى للأجهزة. اطلب من المركز إعادة ضبط الأجهزة.', en: 'You have reached the device limit. Ask the center to reset your devices.' } },
  learn_play_taken_over: { status: 409, message: { ar: 'توقّف التشغيل لأن الحساب نفسه بدأ المشاهدة على جهاز آخر.', en: 'Playback stopped because the same account started watching on another device.' } },
  learn_play_expired: { status: 410, message: { ar: 'انتهت جلسة المشاهدة. أعد تشغيل الفيديو.', en: 'The viewing session has ended. Play the video again.' } },
  learn_play_revoked: { status: 410, message: { ar: 'أوقف المركز جلسة المشاهدة.', en: 'The center stopped this viewing session.' } },
  learn_app_only: { status: 409, message: { ar: 'هذا الدرس متاح في تطبيق ECMS Pro فقط.', en: 'This lesson is available in the ECMS Pro app only.' } },
  learn_bandwidth_exceeded: { status: 429, message: { ar: 'تجاوز المركز حد المشاهدة لهذا الشهر.', en: 'The center has reached its viewing limit for this month.' } },
  learn_key_budget: { status: 429, message: { ar: 'تجاوزت حد المشاهدة اليومي. حاول مرة أخرى غدًا.', en: 'You have reached the daily viewing limit. Please try again tomorrow.' } },
  learn_media_not_ready: { status: 409, message: { ar: 'الفيديو قيد المعالجة ولم يصبح جاهزًا بعد.', en: 'The video is still being processed.' } },

  /* ---- files and uploads (staff) */
  /**
   * details {used, reserved, limit} (bytes; `used` counts a video's renditions, never its original upload — lrnCountedBytes)
   * and, from Phase 10, {upsell: 'addon' | 'upgrade' | 'contact', owner} (LearnQuotaExceededDetails, saas-plans.ts): what
   * the page offers and whether the requester is the center owner
   */
  learn_quota_exceeded: { status: 409, message: { ar: 'امتلأت مساحة التخزين المتاحة للمركز.', en: 'The center’s storage space is full.' } },
  /** details {limit} (bytes) */
  learn_upload_too_large: { status: 413, message: { ar: 'حجم الملف أكبر من الحد المسموح به.', en: 'The file is larger than allowed.' } },
  learn_uploads_busy: { status: 429, message: { ar: 'توجد عمليات رفع أخرى جارية. انتظر حتى تكتمل ثم حاول مرة أخرى.', en: 'Other uploads are in progress. Wait for them to finish, then try again.' } },
  learn_upload_rate: { status: 429, message: { ar: 'تم بدء عدد كبير من عمليات الرفع. حاول مرة أخرى بعد قليل.', en: 'Too many uploads were started. Please try again shortly.' } },
  learn_upload_incomplete: { status: 422, message: { ar: 'اكتمل جزء من الرفع؛ تابع الرفع.', en: 'Part of the upload is missing; resume the upload.' } },
  learn_file_invalid: { status: 422, message: { ar: 'الملف غير صالح أو من نوع غير مدعوم.', en: 'The file is not valid or its type is not supported.' } },
  /** the center is not listed in the platform setting `learning.video` */
  learn_video_off: { status: 409, message: { ar: 'الفيديو المحمي غير متاح لهذا المركز.', en: 'Protected video is not available for this center.' } },
  /** DELETE a unit that still has lessons; details {lessons: n} */
  learn_unit_not_empty: { status: 409, message: { ar: 'لا يمكن حذف وحدة بها دروس. انقل الدروس أو احذفها أولًا.', en: 'A unit that has lessons cannot be deleted. Move or delete its lessons first.' } },
  /** details {lessons: n} */
  learn_media_in_use: { status: 409, message: { ar: 'هذا الملف مستخدم في درس، ولا يمكن حذفه.', en: 'This file is used in a lesson and cannot be deleted.' } },
  /** P2: the monthly transcode minutes are used up */
  learn_transcode_budget: { status: 409, message: { ar: 'تجاوز المركز حد معالجة الفيديو لهذا الشهر.', en: 'The center has reached its video processing limit for this month.' } },

  /* ---- authoring (staff) */
  /** details {issues: LrnContentIssue[]} */
  learn_content_invalid: { status: 422, message: { ar: 'يحتوي المحتوى على عنصر غير صالح.', en: 'The content has an invalid element.' } },
  /** details {path, message} (KaTeX's message, escaped by every renderer) */
  learn_latex_invalid: { status: 422, message: { ar: 'تعذّرت قراءة المعادلة.', en: 'The equation could not be read.' } },
  /** row_version mismatch: details {current} */
  learn_stale: { status: 409, message: { ar: 'عدّل مستخدم آخر هذا العنصر. أعد التحميل ثم حاول مرة أخرى.', en: 'Someone else changed this item. Reload and try again.' } },
  /** details {checks: LrnPublishCheck[]} */
  learn_publish_blocked: { status: 422, message: { ar: 'لا يمكن النشر قبل استكمال المتطلبات.', en: 'This cannot be published until its requirements are met.' } },
  learn_slug_taken: { status: 409, message: { ar: 'هذا الرابط مستخدم لمقرر آخر.', en: 'This link is already used by another course.' } },
  /** a teacher-limited user (or a user without canSeeBalances) on a `paid_*` rule */
  learn_money_rule_forbidden: { status: 403, message: { ar: 'قواعد الإتاحة المالية متاحة للإدارة فقط.', en: 'Payment-based access rules are for the center’s management only.' } },
  /** another teacher's course / bank / quiz (the same answer as a missing one) */
  learn_item_not_found: { status: 404, message: { ar: 'العنصر غير موجود.', en: 'Item not found.' } },
  /** a center-wide course (no teacher) or another teacher's item needs learning:manage */
  learn_manage_only: { status: 403, message: { ar: 'هذا الإجراء متاح لمدير التعلّم فقط.', en: 'Only a learning manager can do this.' } },

  /* ---- question bank and quizzes */
  /** details {poolIndex, candidates, count} */
  learn_pool_too_small: { status: 422, message: { ar: 'عدد الأسئلة المتاحة في المجموعة أقل من العدد المطلوب.', en: 'The pool has fewer questions than required.' } },
  learn_attempts_used: { status: 409, message: { ar: 'استنفدت عدد المحاولات المسموح بها.', en: 'You have used all the allowed attempts.' } },
  learn_quiz_closed: { status: 409, message: { ar: 'انتهت فترة هذا الاختبار.', en: 'This quiz has closed.' } },
  /** details {opensAt} */
  learn_quiz_not_open: { status: 409, message: { ar: 'لم يبدأ هذا الاختبار بعد.', en: 'This quiz has not opened yet.' } },
  /** saves after deadline + grace, or on a submitted attempt */
  learn_attempt_closed: { status: 409, message: { ar: 'انتهى وقت هذه المحاولة، وتم حفظ ما أجبت عنه.', en: 'This attempt has ended; your saved answers were kept.' } },
  /** linking a quiz to «الاختبارات» without exam:create, or a group outside the teacher's scope */
  learn_exam_link_forbidden: { status: 403, message: { ar: 'لا تملك صلاحية تسجيل الدرجات في الاختبارات لهذه المجموعة.', en: 'You may not record scores in exams for this group.' } },
  /** the Excel import's file or rows (details {rows: [{row, issues}]}) */
  learn_import_invalid: { status: 422, message: { ar: 'يحتوي الملف على صفوف غير صالحة.', en: 'The file has invalid rows.' } },

  /* ---- student sign-in by code (portal) */
  learn_code_invalid: { status: 401, message: { ar: 'كود الطالب أو الرقم السري غير صحيح.', en: 'The student code or PIN is incorrect.' } },
  learn_code_locked: { status: 429, message: { ar: 'تم إيقاف الدخول مؤقتًا بعد محاولات كثيرة. حاول بعد ساعة.', en: 'Sign-in is paused after too many attempts. Try again in an hour.' } },
  /** student_sign_in does not include `code` */
  learn_code_off: { status: 404, message: { ar: 'الدخول بكود الطالب غير متاح في هذا المركز.', en: 'Signing in with a student code is not available at this center.' } },
  /** POST me/pin: 6–8 digits, not the code, not a run (123456) or a repeat (111111) */
  learn_pin_weak: { status: 422, message: { ar: 'الرقم السري ضعيف. اختر من 6 إلى 8 أرقام غير متتالية وغير مكررة.', en: 'The PIN is too weak. Choose 6 to 8 digits that are not in sequence or repeated.' } },
  learn_pin_invalid: { status: 422, message: { ar: 'الرقم السري الحالي غير صحيح.', en: 'The current PIN is incorrect.' } },

  /* ---- Phase 9b (p9b-0): other platforms' videos, P2, P3 */
  /** a paste that is not an allowed embed; details {reason: LrnEmbedError} (LRN_EMBED_ERROR_LABELS has the sentence) */
  learn_embed_invalid: { status: 422, message: { ar: 'تعذّر استخدام هذا الرابط لعرض الفيديو.', en: 'This link cannot be used to show the video.' } },
  /** security review #13: the center's own domains (never framed) could not be read — a paste is refused until they can */
  learn_embed_unavailable: { status: 503, message: { ar: 'تعذّر التحقق من رابط الفيديو الآن. حاول مرة أخرى بعد قليل.', en: 'The video link cannot be checked right now. Try again in a moment.' } },
  /** publishing a lesson from another platform (not YouTube) before the owner accepted the processor addendum v2 */
  learn_embed_notice_required: { status: 409, message: { ar: 'يجب أن يقبل مالك المركز النسخة المحدّثة من إشعار معالجة بيانات التعلّم قبل نشر فيديو من منصة أخرى.', en: 'The center owner must accept the updated learning data processing notice before a video from another platform can be published.' } },
  /**
   * P2 (Phase 9b security review #3): more than LEARNING_PLAYBACK.throttles.startsPerWindow play starts of one student
   * (a staff preview: one member) in startsWindowSec; the player shows this sentence with «إعادة المحاولة»
   */
  learn_play_starts: { status: 429, message: { ar: 'تكرر بدء تشغيل الفيديو كثيرًا خلال وقت قصير. انتظر بضع دقائق ثم حاول مرة أخرى.', en: 'The video was started too many times in a short while. Wait a few minutes, then try again.' } },
  /** P2: staff stopped this viewing session («إيقاف الجلسة») — the player's message is learn_play_revoked */
  learn_session_ended: { status: 409, message: { ar: 'انتهت جلسة المشاهدة هذه بالفعل.', en: 'This viewing session has already ended.' } },
  /** P2 regrade: the version is not one of the question's, or the question is not in the quiz; details {questionId} */
  learn_regrade_invalid: { status: 422, message: { ar: 'تعذّرت إعادة التصحيح: السؤال أو نسخته غير مستخدمة في هذا الاختبار.', en: 'The regrade is not possible: the question or its version is not used in this quiz.' } },
  /** P3 grading: a manual score below 0 or above the item's points; details {itemNo, points} */
  learn_grade_invalid: { status: 422, message: { ar: 'الدرجة أكبر من درجة السؤال أو أقل من صفر.', en: 'The score is above the question’s points or below zero.' } },
  /** P3 diagrams: the drawing's data is not valid; details {issues} */
  learn_diagram_invalid: { status: 422, message: { ar: 'يحتوي الرسم على عنصر غير صالح.', en: 'The drawing has an invalid element.' } },
  /** P3 molecules: the structure could not be read; details {reason: LrnMoleculeReason} (LRN_MOLECULE_REASON_LABELS has the sentence) */
  learn_molecule_invalid: { status: 422, message: { ar: 'تعذّرت قراءة الصيغة البنائية.', en: 'The structure could not be read.' } },
  /** P3 molecules (security review #1): the drawing queue is full, or no drawing worker could start */
  learn_molecule_busy: { status: 503, message: { ar: 'خدمة رسم الصيغ البنائية مشغولة الآن. حاول مرة أخرى بعد قليل.', en: 'Drawing structures is busy right now. Try again in a moment.' } },
  /** P3 molecules (security review #1): the center drew its structures for today (LRN_MOLECULE_DAILY); details {limit} */
  learn_molecule_limit: { status: 429, message: { ar: 'بلغ المركز الحد اليومي لرسم الصيغ البنائية. حاول مرة أخرى غدًا.', en: 'The center reached today’s limit for drawing structures. Try again tomorrow.' } },

  /* ---- limits (console) */
  /** an unknown key or a value that is not a positive integer */
  learn_limit_invalid: { status: 422, message: { ar: 'قيمة الحد غير صالحة.', en: 'The limit value is not valid.' } },
} as const satisfies Record<string, { status: number; message: L }>;

export type LearningErrorCode = keyof typeof LEARNING_ERRORS;
export const LEARNING_ERROR_CODES = Object.keys(LEARNING_ERRORS) as LearningErrorCode[];

/**
 * The lesson-lock messages the learner sees (learn_lesson_locked's details decide which): `{{date}}` is the opening
 * date in the request language.
 */
export const LEARN_LOCK_MESSAGES = {
  date: { ar: 'يُتاح هذا الدرس في {{date}}', en: 'This lesson opens on {{date}}' },
  sequential: { ar: 'أكمل الدرس السابق أولًا', en: 'Complete the previous lesson first' },
  session: { ar: 'يُتاح هذا الدرس بعد الحصة رقم {{n}}', en: 'This lesson opens after session {{n}}' },
} as const satisfies Record<string, L>;
