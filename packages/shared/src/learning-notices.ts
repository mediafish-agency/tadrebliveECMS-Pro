/**
 * The two learning ADDENDA, versioned (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §10.1). Not a global v3 of the portal's
 * notices: an addendum is asked only where learning runs, so a center that never turns learning on asks nobody again.
 * The portal's notices (portal-notices.ts v1, v2) stay word for word, and v2 stays current.
 *
 * WORDING: L-P owns the texts (the shapes and the rule are p9-0's). v1 below is L-P's final wording (2026-10-21),
 * completed in place over step 0's draft BEFORE any release carried learning (nothing can have been accepted before
 * that); once a release carries it, a change is a new entry with `version + 1`, never an edit (the portal's rule), and
 * the version accepted stays here word for word. Arabic is Egyptian MSA. `{{center}}` = the center's name in the
 * reader's language; nothing else is interpolated (renderPortalNotice() renders these too). Each paragraph matches
 * docs/PORTAL.md §14 (the data, who sees it, sign-in, protected video, YouTube, the roles and the hosting, retention,
 * requests) and docs/LEARNING.md; the retention periods are docs/PRIVACY.md R40–R45 (the plan's R30–R35). A change of a
 * period, a recipient or a kind of data stated here needs a new version. **[legal]** both texts go to the lawyer with
 * the portal's notices (docs/PORTAL.md §13); a wording change after that review is version 2 (v2 below: the lawyer
 * approved it as written on 2026-10-22).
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

/*
 * Phase 9b (p9b-0, 2026-10-22): the owner allowed lessons from ANY video platform (learning/embed.ts), not YouTube
 * alone. v1 of both addenda names YouTube only, so each has a v2 below (the paragraph about YouTube becomes «منصات
 * فيديو خارجية يختارها المركز», loaded only on the press; every other paragraph is v1's, word for word). **v2 IS IN
 * FORCE** since the player-embeds merge (the same merge that lets staff add a non-YouTube lesson; its wording refined
 * there: the center's site address the platform receives, no other data sent by ECMS Pro). v1 stays below word for
 * word (accepted in production by the pilot). From the release that carries v2:
 *   - every identity re-accepts the privacy addendum at its next entry into «التعلّم» (the existing rule: the learner
 *     routes answer 403 learn_notice_required until the accepted version is the current one);
 *   - an enabled center stays enabled (the existing rule: the processor addendum's current version is asked when
 *     switching ON); the staff settings show «نسخة محدّثة» to the owner, and publishing a lesson from a platform OTHER
 *     than YouTube needs v2 accepted (409 learn_embed_notice_required; a YouTube lesson never does);
 *   - **[legal] — closed:** the owner's lawyer approved both v2 texts AS WRITTEN on 2026-10-22 (the privacy addendum's
 *     5th paragraph, the processor addendum's 4th and 5th: the third platforms as independent recipients chosen by the
 *     center). The texts are unchanged, so no new version.
 */

/**
 * v1 — L-P's final wording (2026-10-21). Shown to every portal identity (a guardian, a student by their own number or by
 * code) at its first entry into «التعلّم», after the portal's own notice. Protected video (P2) is described as the center's
 * option («إذا قدّم المركز…»): true before the center offers it, and true after, so P2 needs no new version.
 */
export const LEARNING_PRIVACY_NOTICE_V1: PortalNotice = {
  version: 1,
  title: { ar: 'إشعار خصوصية التعلّم', en: 'Learning privacy notice' },
  body: [
    {
      ar: 'يتيح قسم «التعلّم» في بوابة {{center}} دروس المقررات والاختبارات الإلكترونية. ولمتابعة الدراسة يحفظ تقدّم الطالب في كل درس (آخر موضع وصل إليه، والأجزاء التي شاهدها من الفيديو، وإتمام الدرس)، وإجاباته في الاختبارات الإلكترونية ودرجاته فيها ووقت كل محاولة.',
      en: 'The «Learning» area of {{center}}’s portal offers course lessons and online quizzes. To follow the student’s studies it keeps their progress in each lesson (where they stopped, the parts of a video they watched, and whether the lesson is complete), and their answers in online quizzes, their scores and the time of each attempt.',
    },
    {
      ar: 'يرى الطالب تقدّمه ونتائجه، ويطّلع ولي الأمر على تقدّم أبنائه ونتائجهم، ويطّلع مدرس المقرر على تقدّم طلاب مقرراته ونتائجهم، وكذلك إدارة المركز.',
      en: 'The student sees their own progress and results; guardians see their children’s progress and results; a course’s teacher sees the progress and results of the students of their own courses, and so does the center’s management.',
    },
    {
      ar: 'يمكن للطالب أن يدخل بنفسه، إذا أتاح المركز ذلك، برقم محموله المسجّل لدى المركز، أو بكود الطالب ورقم سري يسلّمه المركز إلى الطالب أو إلى ولي أمره. ولا يُحفظ الرقم السري إلا في صورة لا يمكن استرجاعه منها، ويتوقف الدخول بالكود مؤقتًا بعد محاولات خاطئة متكررة. لا تشارك الرقم السري مع أي شخص.',
      en: 'When the center allows it, a student may sign in themselves with their own mobile number registered at the center, or with their student code and a PIN that the center hands to the student or to their guardian. The PIN is stored only in a form it cannot be recovered from, and signing in with the code stops for a while after repeated wrong attempts. Do not share the PIN with anyone.',
    },
    {
      ar: 'وإذا قدّم المركز دروسًا بالفيديو المحمي، تُحفظ أيضًا سجلات جلسات المشاهدة (وقتها، والجهاز المستخدم، وصورة مشفّرة من عنوان الشبكة ونوع المتصفح لا يمكن استخراجهما منها)، وأجهزة المشاهدة، وسجلات الحماية مثل محاولة التشغيل على جهاز إضافي. وتظهر على الفيديو المحمي علامة مائية متحركة تحمل بيانات من حساب الطالب يحددها المركز، مثل اسمه الأول وكوده، للحد من تسريب المحتوى.',
      en: 'If the center offers protected video lessons, viewing sessions are also recorded (their time, the device used, and an encrypted form of the network address and browser type that they cannot be recovered from), as are the viewing devices and protection records such as an attempt to play on an extra device. Protected videos show a moving watermark with details from the student’s account that the center chooses, such as their first name and code, to deter leaks.',
    },
    {
      ar: 'تُعرض بعض الدروس من YouTube، وهي خدمة تابعة لشركة Google. ولا يُحمَّل مشغّل YouTube إلا عند الضغط على زر التشغيل، فتتلقى Google حينها ما تجمعه عادةً من المتصفح وفق سياستها.',
      en: 'Some lessons are shown from YouTube, a Google service. The YouTube player loads only when you press play; Google then receives what it normally collects from the browser, under its own policy.',
    },
    {
      ar: 'الجهة المسؤولة عن هذه البيانات: {{center}}. وتعالجها منصة ECMS Pro نيابةً عن المركز ووفق تعليماته فقط، ولا تستخدمها لأي غرض آخر. وتُحفظ ملفات الدروس لدى مزوّد تخزين سحابي وشبكة توزيع محتوى قد تكون خوادمهما خارج مصر.',
      en: 'The controller of this data is {{center}}. ECMS Pro processes it on the center’s behalf and only on its instructions, and uses it for no other purpose. Lesson files are stored with a cloud storage provider and a content delivery network whose servers may be outside Egypt.',
    },
    {
      ar: 'تُحذف سجلات جلسات المشاهدة بعد 90 يومًا، وسجلات الحماية بعد 180 يومًا، وبيانات جهاز المشاهدة بعد 30 يومًا من إلغائه أو بعد 12 شهرًا دون استخدام. ويُحذف تقدّم الطالب وإجاباته ونتائجه في «التعلّم» بعد 3 سنوات من آخر نشاط له فيه.',
      en: 'Viewing sessions are deleted after 90 days and protection records after 180 days; a viewing device’s data 30 days after it is removed, or after 12 months without use. A student’s progress, answers and results in «Learning» are deleted 3 years after their last activity there.',
    },
    {
      ar: 'للاطلاع على هذه البيانات أو تصحيحها أو حذفها، أو للاعتراض على معالجتها، تواصل مع إدارة المركز: {{center}}. وتساعد المنصة المركز في تنفيذ طلبك.',
      en: 'To see, correct or delete this data, or to object to its processing, contact the center: {{center}}. The platform helps the center carry out your request.',
    },
  ],
};

/**
 * v1 — L-P's final wording (2026-10-21). Accepted by the center's OWNER before «التعلّم» can be enabled (a DB check
 * refuses `enabled` without it). It summarizes the learning part of the data processing annex of the terms of service
 * (docs/PORTAL.md §14.8 **[legal]: the annex is to be drafted**), and states the honest protection limits
 * (docs/LEARNING.md §2, the plan's §6.7) so no owner turns learning on believing a recording is impossible.
 */
export const LEARNING_PROCESSOR_NOTICE_V1: PortalNotice = {
  version: 1,
  title: { ar: 'إشعار معالجة بيانات التعلّم', en: 'Learning data processing notice' },
  body: [
    {
      ar: 'بتفعيل «التعلّم» يكلّف المركز منصة ECMS Pro بمعالجة بيانات طلابه في التعلّم الإلكتروني نيابةً عنه ووفق تعليماته فقط: تقدّم الطلاب في الدروس، وإجاباتهم في الاختبارات الإلكترونية ونتائجها، ودخول الطلاب بأنفسهم برقم المحمول أو بكود الطالب ورقم سري، وعند استخدام الفيديو المحمي جلسات المشاهدة والأجهزة وسجلات الحماية والعلامة المائية. المركز هو المسؤول عن هذه البيانات، والمنصة معالِج لها نيابةً عنه. وتعليمات المركز هي إعدادات «التعلّم» التي يختارها: طريقة دخول الطلاب، وحالات الطلاب المسموح لهم بالدراسة، وقواعد إتاحة كل مقرر، وإرسال نتائج الاختبارات الإلكترونية إلى «الاختبارات».',
      en: 'By enabling «Learning», the center instructs ECMS Pro to process its students’ online-learning data on its behalf and only on its instructions: lesson progress, online quiz answers and results, students signing in themselves with their mobile number or with a student code and PIN, and, when protected video is used, viewing sessions, devices, protection records and the watermark. The center is the controller of this data; the platform processes it on the center’s behalf. The center’s instructions are the «Learning» settings it chooses: how students sign in, which student statuses may study, each course’s access rules, and whether online quiz results go to «Exams».',
    },
    {
      ar: 'يقرّ المركز بأن لديه أساسًا قانونيًا لمعالجة بيانات طلابه في التعلّم الإلكتروني ولعرض تقدّمهم ونتائجهم على أولياء أمورهم، وبأن الطالب الذي يقل عمره عن 18 عامًا لا يدخل بنفسه إلا بعلم ولي أمره، وبأن كود الطالب والرقم السري يُسلَّمان إلى الطالب أو إلى ولي أمره دون غيرهما.',
      en: 'The center confirms that it has a lawful basis to process its students’ online-learning data and to show their progress and results to their guardians, that a student under 18 signs in themselves only with their guardian’s knowledge, and that the student code and PIN are handed to the student or their guardian and to no one else.',
    },
    {
      ar: 'يطّلع المدرسون على طلاب مقرراتهم ونتائجهم فقط، ويطّلع على كل المقررات وطلابها ونتائجهم من يملك صلاحية «إدارة التعلّم»، وكذلك من يملك صلاحية «إعداد المقررات والاختبارات الإلكترونية» أو «تصحيح الاختبارات الإلكترونية» من غير المدرسين، ويرى ولي الأمر تقدّم أبنائه ونتائجهم.',
      en: 'Teachers see only the students of their own courses and their results; staff with the «Manage learning» permission, and staff who are not teachers with the «Author courses and online quizzes» or «Grade online quizzes» permission, see every course, its students and their results; guardians see their children’s progress and results.',
    },
    {
      ar: 'تُحفظ ملفات الدروس (ملفات PDF والصور، والفيديو المحمي عند استخدامه) لدى خدمة DigitalOcean Spaces وشبكة توزيع المحتوى التابعة لها، وقد تكون خوادمهما خارج مصر. وتُعرض دروس YouTube من YouTube (Google) عند ضغط المتعلم على زر التشغيل فقط.',
      en: 'Lesson files (PDFs and images, and protected video when used) are stored with DigitalOcean Spaces and its content delivery network, whose servers may be outside Egypt. YouTube lessons are shown from YouTube (Google) only when the learner presses play.',
    },
    {
      ar: 'لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، ويستطيع مستخدم متمكن تقنيًا تنزيل الفيديو المحمي بعد الدخول إلى حسابه. فالحماية تبطئ ذلك وتكشفه، وتجعل التسريب قابلًا للتتبع بالعلامة المائية ومشاركة الحساب غير عملية، لكنها لا تجعل النسخ مستحيلًا. ويمكن دائمًا حفظ ملف PDF بعد فتحه، ومشاركة درس YouTube برابطه.',
      en: 'Nothing fully prevents screen recording in a browser, a screen can always be filmed with another phone, and a technically skilled user can download a protected video once signed in. The protection slows this down and flags it, and makes a leak traceable through the watermark and account sharing impractical, but it does not make copying impossible. A PDF can always be saved once opened, and a YouTube lesson can be shared by its link.',
    },
    {
      ar: 'تُحذف بيانات «التعلّم» تلقائيًا: جلسات المشاهدة بعد 90 يومًا، وسجلات الحماية بعد 180 يومًا، وأجهزة المشاهدة بعد 30 يومًا من إلغائها أو بعد 12 شهرًا دون استخدام، وتقدّم الطالب وإجاباته ونتائجه بعد 3 سنوات من آخر نشاط له في «التعلّم»، وعدادات استخدام المركز بعد 400 يوم. وتبقى ملفات الدروس ما دام المركز يحتفظ بها، وتُحذف من التخزين بعد حذفها.',
      en: '«Learning» data is deleted automatically: viewing sessions after 90 days, protection records after 180 days, viewing devices 30 days after removal or after 12 months without use, a student’s progress, answers and results 3 years after their last activity in «Learning», and the center’s usage counters after 400 days. Lesson files stay as long as the center keeps them and are removed from storage once deleted.',
    },
    {
      ar: 'يمكن للمركز إيقاف «التعلّم» في أي وقت، وتعطيل الرقم السري لأي طالب، وتغيير قواعد إتاحة أي مقرر أو إلغاؤها. وتلتزم المنصة بالسرية وبتأمين البيانات، وبإخطار المركز دون تأخير عند أي خرق لها، وبتقديم المعلومات اللازمة لإثبات التزامها، وبحذف البيانات أو إعادتها إلى المركز عند انتهاء التعاقد وفق الشروط والأحكام.',
      en: 'The center can turn «Learning» off at any time, disable any student’s PIN, and change or remove any course’s access rules. The platform keeps the data confidential and secure, notifies the center without delay of any breach, provides the information needed to show it meets these terms, and deletes or returns the data when the contract ends, as the terms of service provide.',
    },
    {
      ar: 'تكمّل هذه البنود ملحق معالجة البيانات في الشروط والأحكام، وإشعار معالجة البيانات الخاص ببوابة الطلاب وأولياء الأمور.',
      en: 'These terms complete the data processing annex of the terms of service and the data processing notice of the student and guardian portal.',
    },
  ],
};

/**
 * v2 — Phase 9b (in force since the player-embeds merge): v1 with its YouTube paragraph (the 5th) replaced by any
 * platform the center chooses, what it receives after the press (the browser's usual data, cookies, the center's site
 * address) and that it receives nothing else from the portal.
 */
export const LEARNING_PRIVACY_NOTICE_V2: PortalNotice = {
  version: 2,
  title: LEARNING_PRIVACY_NOTICE_V1.title,
  body: LEARNING_PRIVACY_NOTICE_V1.body.map((p, i) => (i !== 4 ? p : {
    ar: 'قد تُعرض بعض الدروس من منصات فيديو خارجية يختارها المركز، مثل YouTube وVimeo وGoogle Drive وFacebook وغيرها. ولا يُحمَّل مشغّل المنصة إلا عند الضغط على زر التشغيل، ويظهر اسم المنصة وعنوانها قبل الضغط. وعندها تتلقى المنصة ما تجمعه عادةً من المتصفح، مثل عنوان الشبكة ونوع المتصفح وملفات تعريف الارتباط التي قد تحفظها، وعنوان موقع المركز الذي يُعرض منه الدرس، وفق سياستها هي، ولا تتلقى من البوابة أي بيانات أخرى عن الطالب.',
    en: 'Some lessons may be shown from outside video platforms that the center chooses, such as YouTube, Vimeo, Google Drive, Facebook and others. A platform’s player loads only when you press play, and the platform’s name and address are shown before you press. The platform then receives what it normally collects from the browser, such as the network address, the browser type and any cookies it may set, and the address of the center’s site the lesson is shown on, under its own policy; it receives no other data about the student from the portal.',
  })),
};

/**
 * v2 — Phase 9b (in force since the player-embeds merge): v1 with the platforms the center chooses in the hosting
 * paragraph (the 4th: shown from them on the press only; each under its own terms; what each receives) and in the
 * honest limits (the 5th: such a lesson can be shared by its link on that platform, which alone controls access).
 * Publishing a lesson from a platform other than YouTube needs it accepted (409 learn_embed_notice_required).
 */
export const LEARNING_PROCESSOR_NOTICE_V2: PortalNotice = {
  version: 2,
  title: LEARNING_PROCESSOR_NOTICE_V1.title,
  body: LEARNING_PROCESSOR_NOTICE_V1.body.map((p, i) => (i === 3 ? {
    ar: 'تُحفظ ملفات الدروس (ملفات PDF والصور، والفيديو المحمي عند استخدامه) لدى خدمة DigitalOcean Spaces وشبكة توزيع المحتوى التابعة لها، وقد تكون خوادمهما خارج مصر. وتُعرض الدروس التي يضيفها المركز من منصات فيديو خارجية، مثل YouTube وVimeo وGoogle Drive وFacebook، من تلك المنصات عند ضغط المتعلم على زر التشغيل فقط. ويختار المركز هذه المنصات، وتعمل كل منها وفق شروطها وسياسة الخصوصية الخاصة بها، وتتلقى عند الضغط ما تجمعه عادةً من متصفح المتعلم وعنوان موقع المركز، ولا ترسل إليها ECMS Pro أي بيانات أخرى عن الطالب.',
    en: 'Lesson files (PDFs and images, and protected video when used) are stored with DigitalOcean Spaces and its content delivery network, whose servers may be outside Egypt. Lessons the center adds from outside video platforms, such as YouTube, Vimeo, Google Drive and Facebook, are shown from those platforms only when the learner presses play. The center chooses these platforms; each works under its own terms and privacy policy and, on the press, receives what it normally collects from the learner’s browser and the center’s site address — ECMS Pro sends it no other data about the student.',
  } : i === 4 ? {
    ar: 'لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، ويستطيع مستخدم متمكن تقنيًا تنزيل الفيديو المحمي بعد الدخول إلى حسابه. فالحماية تبطئ ذلك وتكشفه، وتجعل التسريب قابلًا للتتبع بالعلامة المائية ومشاركة الحساب غير عملية، لكنها لا تجعل النسخ مستحيلًا. ويمكن دائمًا حفظ ملف PDF بعد فتحه، ومشاركة الدرس المعروض من منصة خارجية برابطه على تلك المنصة، إذ تتحكم تلك المنصة وحدها في الوصول إليه.',
    en: 'Nothing fully prevents screen recording in a browser, a screen can always be filmed with another phone, and a technically skilled user can download a protected video once signed in. The protection slows this down and flags it, and makes a leak traceable through the watermark and account sharing impractical, but it does not make copying impossible. A PDF can always be saved once opened, and a lesson shown from an outside platform can be shared by its link on that platform, which alone controls access to it.',
  } : p)),
};

/** The versions in force: v2 (Phase 9b, player-embeds — lessons from other platforms). */
export const LEARNING_PRIVACY_NOTICE: PortalNotice = LEARNING_PRIVACY_NOTICE_V2;
export const LEARNING_PROCESSOR_NOTICE: PortalNotice = LEARNING_PROCESSOR_NOTICE_V2;
/** The processor addendum version that names other platforms (publishing a non-YouTube embed lesson needs it accepted). */
export const LEARNING_PROCESSOR_NOTICE_EMBEDS_VERSION = 2 as const;
