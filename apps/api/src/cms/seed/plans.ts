/**
 * The plans' texts on /pricing (docs/design/copy/pricing.md mirrors this file).
 *
 * Phase 10 (platform migration 0018_plans_addons; docs/PHASE10-PLANS-PLAN.md): two plans.
 *  - «الباقة الأساسية» / "Basic plan" — the `standard` plan of migration 0002, renamed by 0018 only while its name is still
 *    0002's «الباقة الاحترافية»; its tagline replaced only while it is 0002's or the Phase 6 seed's; its features are the
 *    list below (seed.ts fills them only while the row's are still `[]`: production's row was filled on 2026-10-10).
 *  - «باقة التعلّم» / "Learning plan" — the `learning` plan INSERTED by 0018 with these texts (the migration's literals
 *    equal LEARNING_PLAN_* below: test/platform/migration-0018.int.spec.ts pins it). Its feature lines use only the
 *    claims allowed (docs/LEARNING.md §3): protected video is offered to every learning center since 2026-10-23
 *    (`learning.video` = «جميع مراكز التعلّم»; the owner approved the P2 copy as written on 2026-10-22), so the list
 *    carries LEARNING_PLAN_VIDEO_FEATURE — two approved P2 lines of docs/design/copy/learning/claims.md, verbatim.
 *  - the add-on «مساحة تعلّم إضافية 5 جيجابايت» (STORAGE_PACK_*), inserted by 0018 too.
 * An admin's edits in /admin/plans are never overwritten: the seed and the migration only fill what is still the
 * shipped value. Prices are never seeded by the CMS seed; 0018 inserts the Learning plan's and the pack's (1,640 / 16,400
 * and 150 / 1,500 EGP, VAT included) only while they have none — the Basic plan's prices stay the admin's.
 */
import {
  DEFAULT_LIFECYCLE, DEFAULT_LRN_SETTINGS, SAAS_BASIC_PLAN, SAAS_LEARNING_PLAN, SAAS_LEARNING_PLAN_STORAGE_BYTES, SAAS_STORAGE_ADDON, SAAS_STORAGE_PACK_BYTES,
  SAAS_VAT_RATE, saasStoragePackName, type L, type SaasPlanFeature,
} from '@ecms/shared';
import { l } from './kit.js';

export const SEED_PLAN_CODE = 'standard';

/** The tagline migration 0002 wrote (drizzle/platform/0002_sales_cms.sql): replaced only while it is still this one. */
export const PLAN_TAGLINE_0002: L = l('كل ما يحتاجه مركزك في نظام واحد', 'Everything your center needs in one system');

/** The tagline the Phase 6 seed wrote (production's row since 2026-10-10): migration 0018 replaces it too. */
export const PLAN_TAGLINE_P6: L = l('كل مزايا ECMS Pro لمركزك', 'Every ECMS Pro feature for your center');

/** «الباقة الأساسية»: the name 0018 gives the `standard` plan (while it is 0002's «الباقة الاحترافية»). */
export const BASIC_PLAN_NAME: L = l('الباقة الأساسية', 'Basic plan');
/** 0002's name of the `standard` plan (the 0018 rename's guard). */
export const PLAN_NAME_0002: L = l('الباقة الاحترافية', 'Professional plan');

/** The Basic plan's tagline (0018; also what the seed would write on a fresh row). */
export const SEED_PLAN_TAGLINE: L = l('كل ما يحتاجه مركزك لإدارة الطلاب والحضور والتحصيل والتواصل', 'Everything your center needs to run students, attendance, payments and messages');

/** «تشمل الباقة» of the Basic plan (≤ 12, registry/json-widgets.ts checkPlanFeatures). No «التعلّم» line. */
export const SEED_PLAN_FEATURES: SaasPlanFeature[] = [
  { icon: 'clipboard-check', text: l('الحضور والحضور الذاتي وبطاقات الطلاب', 'Attendance, self check-in and student cards') },
  { icon: 'scan-line', text: l('شاشة الاستقبال والإيصالات الحرارية', 'The reception screen and thermal receipts') },
  // 2026-10-29: «الكتب والمذكرات» (every center; cms-sync never writes plans: production's row is the owner's, /admin/plans)
  { icon: 'book', text: l('الكتب والمذكرات: المخزون والبيع والنسخ المجانية', 'Books and handouts: stock, sales and free copies') },
  { icon: 'banknote', text: l('المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds') },
  // 2026-10-29: «الحسابات» (every center; production's row is the owner's to change in /admin/plans)
  { icon: 'calculator', text: l('الحسابات: قيود تلقائية ووردية الصندوق وقائمة الدخل', 'Accounting: automatic entries, cash shifts and the income statement') },
  { icon: 'graduation-cap', text: l('الدرجات والاختبارات ورابط النتائج', 'Marks, exams and the results link') },
  { icon: 'message-circle', text: l('رسائل واتساب والإشعارات', 'WhatsApp messages and notifications') },
  { icon: 'messages-square', text: l('واتساب للأعمال من رقم مركزك ومحادثات واتساب', 'WhatsApp Business from your own number, and WhatsApp chats') },
  { icon: 'globe', text: l('موقع المركز وبوابة الطلاب وأولياء الأمور', 'The center website and the student and guardian portal') },
  { icon: 'users', text: l('كل المستخدمين والأدوار التي يحتاجها مركزك', 'All the users and roles your center needs') },
];

/* ------------------------------------------------------------------ «باقة التعلّم» (migration 0018's row) */

export const LEARNING_PLAN_CODE = 'learning';
export const LEARNING_PLAN_NAME: L = l('باقة التعلّم', 'Learning plan');
export const LEARNING_PLAN_TAGLINE: L = l('كل ما في الباقة الأساسية، ومعها التعلّم الإلكتروني لطلاب مركزك', 'Everything in the Basic plan, plus online learning for your students');
/**
 * The protected-video line (P2, docs/design/copy/learning/claims.md: «فيديوهات مشفّرة لا تعمل خارج حساب الطالب» and
 * «علامة مائية متحركة تكشف من سرّب الفيديو», each verbatim; ≤ 120 characters per language, PLAN_FEATURES_LIMITS). In the
 * Learning plan's features since protected video is offered (2026-10-23); take it out in /admin/plans if it ever stops.
 */
export const LEARNING_PLAN_VIDEO_FEATURE: SaasPlanFeature = {
  icon: 'shield-check',
  text: l('فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو', 'Encrypted videos that do not play outside the student’s account; a moving watermark that reveals who leaked the video'),
};

export const LEARNING_PLAN_FEATURES: SaasPlanFeature[] = [
  { icon: 'layers', text: l('كل ما في الباقة الأساسية', 'Everything in the Basic plan') },
  { icon: 'book-open', text: l('مقررات ودروس واختبارات إلكترونية في بوابة المركز', 'Online courses, lessons and quizzes in the center’s portal') },
  { icon: 'calculator', text: l('دروس نصية بمعادلات رياضية ورموز كيميائية', 'Text lessons with math equations and chemistry notation') },
  { icon: 'video', text: l('ملفات PDF، ودروس فيديو من YouTube وVimeo وGoogle Drive وFacebook ومنصات أخرى', 'PDF files, and video lessons from YouTube, Vimeo, Google Drive, Facebook and other platforms') },
  LEARNING_PLAN_VIDEO_FEATURE,
  { icon: 'check-check', text: l('اختبارات بتصحيح تلقائي', 'Auto-graded quizzes') },
  { icon: 'key-round', text: l('يدخل الطالب برقم محموله أو بكوده ورقمه السري', 'Students sign in with their own mobile number or their code and PIN') },
  { icon: 'database', text: l('5 جيجابايت لملفات التعلّم، ويمكن زيادتها بمساحة إضافية', '5 GB for learning files, with extra storage when you need it') },
];

/* ------------------------------------------------------------------ the storage pack (migration 0018's row) */

export const STORAGE_PACK_CODE = 'learning_storage_5gb';
export const STORAGE_PACK_NAME: L = l('مساحة تعلّم إضافية 5 جيجابايت', 'Extra learning storage 5 GB');
export const STORAGE_PACK_DESCRIPTION: L = l(
  'تضيف 5 جيجابايت إلى مساحة ملفات التعلّم في باقة التعلّم، وتتجدد مع اشتراك المركز.',
  'Adds 5 GB to the learning files storage of the Learning plan, renewed with the center’s subscription.',
);

/* ------------------------------------------------------------------ the numbers the «التعلّم» copy states (P10 site) */

/** «5 جيجابايت» / “5 GB” of a byte count, in GiB to one decimal (as saas-plans.ts names the pack: saasStoragePackName). */
export const gbText = (bytes: number): L => {
  const gb = Math.round((bytes / 1024 ** 3) * 10) / 10;
  return l(`${gb} جيجابايت`, `${gb} GB`);
};

/**
 * The numbers the site's «التعلّم» copy states, taken from the shared data (never typed in the copy): the Learning
 * plan's included learning storage and the pack's size and name (saas-plans.ts, = migration 0018's limits), how long a
 * video's original is kept for reprocessing by default (the learning settings' keepSourceDays), the trial's length
 * (DEFAULT_LIFECYCLE) and the VAT rate.
 */
export const LEARNING_COPY_FACTS = {
  storage: gbText(SAAS_LEARNING_PLAN_STORAGE_BYTES),
  packSize: gbText(SAAS_STORAGE_PACK_BYTES),
  packName: saasStoragePackName(SAAS_STORAGE_PACK_BYTES),
  sourceKeptDays: DEFAULT_LRN_SETTINGS.keepSourceDays,
  trialDays: DEFAULT_LIFECYCLE.trialDays,
  vatPct: Math.round(SAAS_VAT_RATE * 100),
} as const;

/**
 * The prices of the owner's Phase 10 decisions (2026-10-23; packages/shared/src/saas-plans.ts' header), VAT included,
 * EGP: «الباقة الأساسية» (its prices in production's /admin/plans, unchanged by Phase 10: docs/CONTRACTS.md «Phase 10 —
 * integration», production note 1), «باقة التعلّم» and the storage pack — what migration 0018 inserts
 * (test/cms-seed/learning-copy.spec.ts pins them to its SQL). The live prices are the plans' rows (an admin may change them in /admin/plans): /pricing and every page read
 * those and write no price; only the dated announcement post (content/blog.ts, «باقة التعلّم») states these.
 */
export const PHASE10_LAUNCH_PRICES: Readonly<Record<typeof SAAS_BASIC_PLAN | typeof SAAS_LEARNING_PLAN | typeof SAAS_STORAGE_ADDON, { month: number; year: number }>> = {
  [SAAS_BASIC_PLAN]: { month: 1140, year: 11400 },
  [SAAS_LEARNING_PLAN]: { month: 1640, year: 16400 },
  [SAAS_STORAGE_ADDON]: { month: 150, year: 1500 },
};
