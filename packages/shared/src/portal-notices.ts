/**
 * The portal's two legal texts, versioned (docs/SAAS-DESIGN.md §7 «Privacy»; PDPL 151/2020). CMS-free on purpose: the
 * text a guardian or a center accepted is the text of that version in this file, forever. WORDING: P1 (privacy) owns
 * the texts (P in Phase 5); changing one = a new entry with `version + 1` (never an edit of an accepted version: every
 * published version stays here, word for word: `PORTAL_*_NOTICE_V1`) — the shapes and the rule are p4-0's. Arabic is
 * Egyptian MSA (docs/ARABIC-STYLE.md). `{{center}}` = the center's name in the reader's language; nothing else is
 * interpolated. In force: v2 of both (Phase 5: codes may come from the center's own WhatsApp Business number).
 *
 *  - PORTAL_PRIVACY_NOTICE «إشعار الخصوصية»: shown at a phone's FIRST portal login (and again after a new version);
 *    the identity records the version it accepted (`portal_identities.accepted_notice_version` + `accepted_at`); data
 *    calls answer 403 `portal_notice_required` until it is the current one.
 *  - PORTAL_PROCESSOR_NOTICE «إشعار معالجة البيانات»: the center (its OWNER) accepts it before the portal can be switched
 *    on (`portal_settings.processor_notice_version` + `_accepted_at` + `_accepted_by`; a DB check refuses `enabled`
 *    without it). It summarizes the data processing annex of the terms of service (docs/PRIVACY.md §1 **[legal]**).
 */
import type { L } from './i18n.js';

export interface PortalNotice {
  version: number;
  title: L;
  /** paragraphs, in order */
  body: L[];
}

/**
 * v1 — wording finalized by P1 on 2026-10-15, BEFORE any release carried the portal (nothing was ever accepted, so v1
 * was completed in place). PUBLISHED: accepted in production (the demo pilot's guardians) — kept here word for word,
 * never edited; the version in force is PORTAL_PRIVACY_NOTICE below. Each paragraph matches docs/PORTAL.md (§2 the data,
 * §3 who sees it, §1 the roles and §8 the hosting, §6 sign-in and the messaging service, §9 retention, §10 requests). A
 * change of a retention period or of a recipient there needs a new version.
 */
export const PORTAL_PRIVACY_NOTICE_V1: PortalNotice = {
  version: 1,
  title: { ar: 'إشعار الخصوصية', en: 'Privacy notice' },
  body: [
    {
      ar: 'تعرض هذه البوابة بيانات الطالب المسجّلة لدى المركز: الحضور والغياب، ودرجات التسميع والواجب، ونتائج الاختبارات المنشورة، ومواعيد الحصص، وحالة اشتراك المنصة التعليمية. ولا تظهر المستحقات والإيصالات إلا إذا أتاحها المركز.',
      en: 'This portal shows the student data recorded at the center: attendance, recitation and homework marks, published exam results, the session schedule and the learning platform subscription status. Dues and receipts appear only when the center makes them available.',
    },
    {
      ar: 'يدخل إلى بيانات الطالب أصحاب أرقام المحمول التي يربطها المركز به فقط: رقم محمول ولي الأمر، وأي رقم محمول إضافي يسجّله المركز، ورقم محمول الطالب إذا أتاح المركز ذلك. ويمكن لولي الأمر أن يطلب من المركز منع أي رقم من الوصول إلى بيانات الطالب.',
      en: 'Only the mobile numbers the center links to the student can open the student’s data: the guardian’s number, any additional number the center records, and the student’s own number when the center allows it. A guardian can ask the center to stop any number from seeing the student’s data.',
    },
    {
      ar: 'الجهة المسؤولة عن هذه البيانات: {{center}}. وتعالجها منصة ECMS Pro نيابةً عن المركز ووفق تعليماته فقط، طبقًا لقانون حماية البيانات الشخصية رقم 151 لسنة 2020، ولا تستخدمها لأي غرض آخر. وتُحفظ البيانات لدى مزوّد استضافة سحابية قد تكون خوادمه خارج مصر.',
      en: 'The controller of this data is {{center}}. ECMS Pro processes it on the center’s behalf and only on its instructions, under the Personal Data Protection Law No. 151 of 2020, and uses it for no other purpose. The data is stored with a cloud hosting provider whose servers may be outside Egypt.',
    },
    {
      ar: 'تدخل إلى البوابة برقم المحمول المسجّل لدى المركز، أو برابط دخول يرسله إليك المركز. ويصلك رمز التحقق عبر واتساب، أو برسالة نصية إذا أتاح المركز ذلك. ولإرسال الرمز يصل رقم المحمول والرمز فقط إلى خدمة إرسال الرسائل التي تستخدمها المنصة، دون أي بيانات عن الطالب. ولا يظهر رقم المحمول كاملًا في البوابة.',
      en: 'You sign in with the mobile number registered at the center, or with a login link the center sends you. The verification code reaches you by WhatsApp, or by SMS when the center allows it. To send it, only the mobile number and the code go to the messaging service the platform uses, with no data about the student. Your full number is never shown in the portal.',
    },
    {
      ar: 'يُحفظ سجل بالصفحات التي اطّلع عليها كل حساب، دون رقم المحمول، لمدة 180 يومًا لحماية الحساب، ثم يُحذف تلقائيًا. وتُحذف بيانات كل جهاز بعد أسبوع من انتهاء الدخول منه، ويُحذف حساب البوابة إذا لم يُستخدم لمدة 12 شهرًا.',
      en: 'A record of the pages each account viewed, without mobile numbers, is kept for 180 days to protect the account, then deleted automatically. A device’s sign-in data is deleted a week after that sign-in ends, and a portal account unused for 12 months is deleted.',
    },
    {
      ar: 'لا تشارك رمز التحقق أو رابط الدخول مع أي شخص. ويمكنك تسجيل الخروج من الأجهزة الأخرى من صفحة «الأجهزة».',
      en: 'Do not share your verification code or login link with anyone. You can sign out of your other devices on the «Devices» page.',
    },
    {
      ar: 'للاطلاع على البيانات أو تصحيحها أو حذفها، أو للاعتراض على عرضها، تواصل مع إدارة المركز: {{center}}. وتساعد المنصة المركز في تنفيذ طلبك.',
      en: 'To see, correct or delete this data, or to object to it being shown, contact the center: {{center}}. The platform helps the center carry out your request.',
    },
  ],
};

/**
 * v1 — wording finalized by P1 on 2026-10-15, before any release. PUBLISHED: accepted in production (the demo pilot's
 * owner) — kept here word for word, never edited; the version in force is PORTAL_PROCESSOR_NOTICE below. It summarizes
 * the data processing annex for the portal (docs/PORTAL.md §11 «The processor notice»).
 */
export const PORTAL_PROCESSOR_NOTICE_V1: PortalNotice = {
  version: 1,
  title: { ar: 'إشعار معالجة البيانات: بوابة الطلاب وأولياء الأمور', en: 'Data processing notice: the student and guardian portal' },
  body: [
    {
      ar: 'بتفعيل البوابة يكلّف المركز منصة ECMS Pro بمعالجة بيانات طلابه وأولياء أمورهم لعرضها عليهم في البوابة. المركز هو المسؤول عن هذه البيانات، والمنصة معالِج لها نيابةً عنه ووفق تعليماته فقط. وتعليمات المركز هي إعدادات البوابة التي يختارها: الأقسام المعروضة، ومن يحق له الدخول، وإظهار المستحقات والإيصالات. ولا تظهر المستحقات والإيصالات إلا إذا اختار المركز ذلك.',
      en: 'By switching the portal on, the center instructs ECMS Pro to process its students’ and guardians’ data in order to show it to them in the portal. The center is the controller of this data; the platform processes it on the center’s behalf and only on its instructions, which are the portal settings it chooses: the sections shown, who may sign in, and whether dues and receipts are shown. Dues and receipts stay hidden unless the center chooses to show them.',
    },
    {
      ar: 'يقرّ المركز بأن لديه أساسًا قانونيًا لعرض بيانات الطلاب على أولياء أمورهم وعلى الطلاب أنفسهم، وبأن أرقام المحمول المسجّلة لديه صحيحة وتخص أصحابها، وبأن دخول الطالب الذي يقل عمره عن 18 عامًا برقم محموله يكون بعلم ولي أمره.',
      en: 'The center confirms that it has a lawful basis to show students’ data to their guardians and to the students themselves, that the mobile numbers it records are correct and belong to their holders, and that a student under 18 signs in with their own number only with their guardian’s knowledge.',
    },
    {
      ar: 'يتولى المركز الرد على طلبات أولياء الأمور والطلاب بشأن بياناتهم، مثل الاطلاع والتصحيح والحذف والاعتراض، مستخدمًا أدوات البوابة: تصحيح الرقم في ملف الطالب، ومنع الوصول، وتسجيل الخروج من جميع الأجهزة. وتساعده المنصة فيما لا تغطيه هذه الأدوات.',
      en: 'The center answers guardians’ and students’ requests about their data, such as access, correction, deletion and objection, with the portal’s tools: correcting the number on the student’s record, stopping a number’s access, and signing a number out of every device. The platform helps with anything those tools do not cover.',
    },
    {
      ar: 'تُرسَل أرقام المحمول ورموز التحقق فقط إلى خدمة إرسال الرسائل الخاصة بالمنصة (واتساب، والرسائل النصية إذا فعّلها المركز) لإرسال الرموز، ولا يُخزَّن الرمز. وتُستضاف المنصة لدى مزوّد خدمات سحابية قد تكون خوادمه خارج مصر، وتُحفظ النسخ الاحتياطية مشفّرة.',
      en: 'Only mobile numbers and verification codes are passed to the platform’s messaging service (WhatsApp, and SMS when the center enables it) to deliver the codes; the code itself is never stored. The platform is hosted by a cloud provider whose servers may be outside Egypt, and backups are encrypted.',
    },
    {
      ar: 'تُحذف بيانات البوابة تلقائيًا: سجل الاطلاع بعد 180 يومًا، ومحاولات الدخول بعد يومين، وروابط الدخول بعد 7 أيام من استخدامها أو انتهائها، وبيانات الأجهزة بعد 7 أيام من انتهاء الدخول منها، وحسابات البوابة بعد 12 شهرًا دون استخدام. أما الأرقام الإضافية وقرارات منع الوصول فهي سجلات المركز، وتبقى حتى يحذفها.',
      en: 'Portal data is deleted automatically: the access record after 180 days, sign-in attempts after two days, login links 7 days after they were used or expired, device data 7 days after the sign-in ended, and portal accounts after 12 months without use. Additional numbers and access stops are the center’s own records and stay until the center removes them.',
    },
    {
      ar: 'تلتزم المنصة بالسرية وبتأمين البيانات، وبإخطار المركز دون تأخير عند أي خرق لها، وبتقديم المعلومات اللازمة لإثبات التزامها، وبحذف بيانات البوابة أو إعادتها إلى المركز عند انتهاء التعاقد وفق الشروط والأحكام.',
      en: 'The platform keeps the data confidential and secure, notifies the center without delay of any breach, provides the information needed to show it meets these terms, and deletes or returns the portal data when the contract ends, as the terms of service provide.',
    },
    {
      ar: 'يمكن للمركز إيقاف البوابة في أي وقت، ومنع أي رقم من الوصول إلى بيانات طالب معيّن، وتسجيل خروج أي رقم من جميع الأجهزة.',
      en: 'The center can switch the portal off at any time, stop any number from seeing a given student’s data, and sign any number out of every device.',
    },
    {
      ar: 'تكمّل هذه البنود ملحق معالجة البيانات في الشروط والأحكام.',
      en: 'These terms complete the data processing annex of the terms of service.',
    },
  ],
};

/**
 * v2 — Phase 5 (P, 2026-10-15): ONLY the code-delivery paragraph (the 4th) changes: a center that connected its own
 * WhatsApp Business number and turned codes on sends them from that number (its own Meta account), else — and whenever
 * that send is refused — the platform's messaging service does, as in v1. Every other paragraph is v1's, word for word.
 * A recipient changed, so it is a new version, and the portal ASKS AGAIN: a guardian who accepted v1 sees this text at
 * the next visit and no student data is answered (403 portal_notice_required) until it is accepted (docs/PORTAL.md §11).
 */
export const PORTAL_PRIVACY_NOTICE: PortalNotice = {
  version: 2,
  title: PORTAL_PRIVACY_NOTICE_V1.title,
  body: [
    PORTAL_PRIVACY_NOTICE_V1.body[0]!,
    PORTAL_PRIVACY_NOTICE_V1.body[1]!,
    PORTAL_PRIVACY_NOTICE_V1.body[2]!,
    {
      ar: 'تدخل إلى البوابة برقم المحمول المسجّل لدى المركز، أو برابط دخول يرسله إليك المركز. ويصلك رمز التحقق عبر واتساب من رقم المركز أو من خدمة الرسائل التي تستخدمها المنصة، أو برسالة نصية إذا أتاح المركز ذلك. ولإرسال الرمز لا يصل إلى خدمة الرسائل إلا رقم المحمول والرمز، دون أي بيانات عن الطالب. ولا يظهر رقم المحمول كاملًا في البوابة.',
      en: 'You sign in with the mobile number registered at the center, or with a login link the center sends you. The verification code reaches you by WhatsApp, from the center’s own number or from the messaging service the platform uses, or by SMS when the center allows it. To send it, only the mobile number and the code go to the messaging service, with no data about the student. Your full number is never shown in the portal.',
    },
    PORTAL_PRIVACY_NOTICE_V1.body[4]!,
    PORTAL_PRIVACY_NOTICE_V1.body[5]!,
    PORTAL_PRIVACY_NOTICE_V1.body[6]!,
  ],
};

/**
 * v2 — Phase 5 (P, 2026-10-15): ONLY the 4th paragraph (sub-processors and code delivery) changes, for the same reason
 * as the privacy notice v2. Not a new sub-processor of the platform (Meta serves the center under the center's own
 * contract, which the owner accepts separately in WHATSAPP_PROCESSOR_NOTICE), so a portal already on keeps running under
 * v1; the settings section shows v2 for the owner to accept, and switching the portal on again needs v2.
 */
export const PORTAL_PROCESSOR_NOTICE: PortalNotice = {
  version: 2,
  title: PORTAL_PROCESSOR_NOTICE_V1.title,
  body: [
    PORTAL_PROCESSOR_NOTICE_V1.body[0]!,
    PORTAL_PROCESSOR_NOTICE_V1.body[1]!,
    PORTAL_PROCESSOR_NOTICE_V1.body[2]!,
    {
      ar: 'لإرسال رموز التحقق لا يُرسَل إلا رقم المحمول والرمز: عبر واتساب من رقم المركز إذا ربطه المركز على واتساب للأعمال وفعّل إرسال الرموز منه، وفي غير ذلك أو عند تعذّر الإرسال من رقم المركز عبر خدمة إرسال الرسائل التي تستخدمها المنصة (واتساب، والرسائل النصية إذا فعّلها المركز). ولا يُخزَّن الرمز. وتُستضاف المنصة لدى مزوّد خدمات سحابية قد تكون خوادمه خارج مصر، وتُحفظ النسخ الاحتياطية مشفّرة.',
      en: 'To deliver verification codes only the mobile number and the code are sent: by WhatsApp from the center’s own number when the center has connected it through WhatsApp Business and turned on sending codes from it; otherwise, and whenever sending from the center’s number fails, through the messaging service the platform uses (WhatsApp, and SMS when the center enables it). The code itself is never stored. The platform is hosted by a cloud provider whose servers may be outside Egypt, and backups are encrypted.',
    },
    PORTAL_PROCESSOR_NOTICE_V1.body[4]!,
    PORTAL_PROCESSOR_NOTICE_V1.body[5]!,
    PORTAL_PROCESSOR_NOTICE_V1.body[6]!,
    PORTAL_PROCESSOR_NOTICE_V1.body[7]!,
  ],
};

/** Where the full terms live (the platform host's legal page; the SPA builds the absolute URL with platformUrl()). */
export const PORTAL_TERMS_PATH = '/legal/terms';

/**
 * A notice's paragraphs in one language with `{{center}}` filled (no other placeholder exists). The name goes in
 * VERBATIM (a function replacement: a replacement string would read `$&`, `$'`… in a center's name as patterns).
 */
export function renderPortalNotice(notice: PortalNotice, lang: 'ar' | 'en', centerName: string): string[] {
  return notice.body.map((p) => (p[lang] || p.ar).replaceAll('{{center}}', () => centerName));
}
