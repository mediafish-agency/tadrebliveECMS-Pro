/**
 * The two learning ADDENDA, versioned (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §10.1). Not a global v3 of the portal's
 * notices: an addendum is asked only where learning runs, so a center that never turns learning on asks nobody again.
 * The portal's notices (portal-notices.ts v1, v2) stay word for word, and v2 stays current.
 *
 * WORDING: L-P owns the texts (the shapes and the rule are p9-0's). The v1 below is step 0's DRAFT: L-P completes it in
 * place BEFORE any release carries learning (nothing can have been accepted before that); once a release carries it,
 * a change is a new entry with `version + 1`, never an edit (the portal's rule). Arabic is Egyptian MSA. `{{center}}` =
 * the center's name in the reader's language; nothing else is interpolated (renderPortalNotice() renders these too).
 *
 *  - LEARNING_PRIVACY_NOTICE «إشعار خصوصية التعلّم»: every portal identity on its first entry into «التعلّم» (the
 *    learner area or the guardian's tab), and again after a new version; recorded in
 *    `portal_identities.learning_notice_version` + `learning_notice_at`; learner routes answer 403
 *    `learn_notice_required` until it is the current one (a code identity sees the portal notice, then this one).
 *  - LEARNING_PROCESSOR_NOTICE «إشعار معالجة بيانات التعلّم»: the center OWNER, before learning can be enabled;
 *    recorded in `lrn_settings.processor_notice_version` + `_accepted_at` + `_accepted_by`; a DB check refuses
 *    `enabled` without it.
 */
import type { PortalNotice } from './portal-notices.js';

/** v1 — DRAFT (L-P completes it before any release carries learning). */
export const LEARNING_PRIVACY_NOTICE: PortalNotice = {
  version: 1,
  title: { ar: 'إشعار خصوصية التعلّم', en: 'Learning privacy notice' },
  body: [
    {
      ar: 'يحفظ قسم «التعلّم» تقدّم الطالب في الدروس، وإجاباته في الاختبارات الإلكترونية ودرجاته فيها، وسجلًا بجلسات مشاهدة الفيديو والأجهزة المستخدمة فيها، لمتابعة التعلّم وحماية المحتوى.',
      en: 'The «Learning» area keeps the student’s progress in lessons, their answers and scores in online quizzes, and a record of video viewing sessions and the devices used, to follow learning and to protect the content.',
    },
    {
      ar: 'يمكن للطالب أن يدخل بنفسه برقم محموله أو بكود الطالب والرقم السري اللذين يسلّمهما المركز، ويطّلع ولي الأمر على تقدّم أبنائه ونتائجهم.',
      en: 'A student may sign in themselves with their own mobile number or with the student code and PIN the center hands over, and guardians see their children’s progress and results.',
    },
    {
      ar: 'تظهر على الفيديو المحمي علامة مائية تحمل اسم الطالب الأول وكوده، للحد من تسريب المحتوى. وتُحمَّل دروس YouTube من خدمة YouTube عند الضغط على التشغيل فقط.',
      en: 'Protected videos carry a watermark with the student’s first name and code, to deter leaks. YouTube lessons load from YouTube only when you press play.',
    },
    {
      ar: 'الجهة المسؤولة عن هذه البيانات: {{center}}، وتعالجها منصة ECMS Pro نيابةً عنه. وتُحذف جلسات المشاهدة بعد 90 يومًا، وسجلات الحماية بعد 180 يومًا.',
      en: 'The controller of this data is {{center}}; ECMS Pro processes it on the center’s behalf. Viewing sessions are deleted after 90 days and protection records after 180 days.',
    },
  ],
};

/** v1 — DRAFT (L-P completes it before any release carries learning). */
export const LEARNING_PROCESSOR_NOTICE: PortalNotice = {
  version: 1,
  title: { ar: 'إشعار معالجة بيانات التعلّم', en: 'Learning data processing notice' },
  body: [
    {
      ar: 'بتفعيل «التعلّم» يعالج ECMS Pro نيابةً عن {{center}} بيانات التقدّم في الدروس، وإجابات الاختبارات الإلكترونية ودرجاتها، وجلسات المشاهدة والأجهزة، وتُحفظ ملفات الدروس لدى خدمة تخزين سحابية وشبكة توزيع محتوى.',
      en: 'By enabling «Learning», ECMS Pro processes on behalf of {{center}} lesson progress, online quiz answers and scores, viewing sessions and devices; lesson files are stored with a cloud storage service and a content delivery network.',
    },
    {
      ar: 'يؤكد المركز أن الطالب الذي لم يبلغ 18 عامًا لا يدخل بنفسه إلا بعلم ولي أمره، وأن كود الطالب والرقم السري يُسلَّمان إلى الطالب أو ولي الأمر.',
      en: 'The center confirms that a student under 18 signs in only with the guardian’s knowledge, and that the student code and PIN are handed to the student or the guardian.',
    },
    {
      ar: 'لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر؛ وتكشف العلامة المائية صاحب الحساب. ويطّلع المدرسون على متعلمي مقرراتهم فقط.',
      en: 'Nothing fully prevents screen recording in a browser, and a screen can always be filmed with another phone; the watermark identifies the account. Teachers see only the learners of their own courses.',
    },
  ],
};
