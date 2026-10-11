/**
 * The portal's two legal texts, versioned (docs/SAAS-DESIGN.md §7 «Privacy»; PDPL 151/2020). CMS-free on purpose: the
 * text a guardian or a center accepted is the text of that version in this file, forever. WORDING: P1 (privacy) owns
 * the texts; changing one = a new entry with `version + 1` (never an edit of an accepted version) — the shapes and the
 * rule are p4-0's. Arabic is Egyptian MSA (docs/ARABIC-STYLE.md). `{{center}}` = the center's name in the reader's
 * language; nothing else is interpolated.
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

export const PORTAL_PRIVACY_NOTICE: PortalNotice = {
  version: 1,
  title: { ar: 'إشعار الخصوصية', en: 'Privacy notice' },
  body: [
    {
      ar: 'تعرض هذه البوابة بيانات الطالب التي يسجّلها {{center}}: الحضور والغياب، ودرجات التسميع والواجب، ونتائج الاختبارات المنشورة، ومواعيد المجموعات، وحالة الاشتراك في المنصة التعليمية، والمستحقات والإيصالات إذا أتاحها المركز.',
      en: 'This portal shows the student data that {{center}} records: attendance, recitation and homework marks, published exam results, group schedules, the learning platform subscription status, and dues and receipts when the center makes them available.',
    },
    {
      ar: '{{center}} هو المسؤول عن هذه البيانات، وتعالجها منصة ECMS Pro نيابةً عنه ووفق تعليماته فقط، طبقًا لقانون حماية البيانات الشخصية رقم 151 لسنة 2020.',
      en: '{{center}} is the controller of this data. ECMS Pro processes it on the center’s behalf and only on its instructions, under the Personal Data Protection Law No. 151 of 2020.',
    },
    {
      ar: 'يتم الدخول برقم المحمول المسجّل لدى المركز، ويُرسَل رمز التحقق عبر واتساب، أو برسالة نصية إذا أتاحها المركز. لا يظهر رقم المحمول كاملًا في البوابة.',
      en: 'You sign in with the mobile number registered at the center; the verification code is sent by WhatsApp, or by SMS when the center allows it. Your full number is never shown in the portal.',
    },
    {
      ar: 'يُحتفظ بسجل لعمليات الاطلاع على البيانات، دون أرقام المحمول، لمدة 180 يومًا لحماية الحساب، ثم يُحذف تلقائيًا.',
      en: 'A record of who viewed which data, without mobile numbers, is kept for 180 days to protect the account, then deleted automatically.',
    },
    {
      ar: 'لا تشارك رمز التحقق أو رابط الدخول مع أي شخص. يمكنك تسجيل الخروج من الأجهزة الأخرى من صفحة «الأجهزة».',
      en: 'Do not share your verification code or login link with anyone. You can sign out of your other devices on the «Devices» page.',
    },
    {
      ar: 'لتصحيح البيانات أو الاعتراض على عرضها أو طلب حذفها، تواصل مع إدارة {{center}}.',
      en: 'To correct this data, object to it being shown, or ask for it to be deleted, contact {{center}}.',
    },
  ],
};

export const PORTAL_PROCESSOR_NOTICE: PortalNotice = {
  version: 1,
  title: { ar: 'إشعار معالجة البيانات: بوابة الطلاب وأولياء الأمور', en: 'Data processing notice: the student and guardian portal' },
  body: [
    {
      ar: 'بتفعيل البوابة يكلّف المركز منصة ECMS Pro بمعالجة بيانات طلابه وأولياء أمورهم لعرضها عليهم في البوابة. المركز هو المسؤول عن هذه البيانات، والمنصة معالِج لها نيابةً عنه ووفق تعليماته فقط.',
      en: 'By enabling the portal, the center instructs ECMS Pro to process its students’ and guardians’ data to show it to them in the portal. The center is the controller of this data; the platform processes it on the center’s behalf and only on its instructions.',
    },
    {
      ar: 'يقرّ المركز بأن لديه أساسًا قانونيًا لعرض بيانات الطلاب على أولياء أمورهم وعلى الطلاب أنفسهم، وبأن أرقام المحمول المسجّلة لديه صحيحة وتخص أصحابها، وبأن دخول الطلاب القُصّر يكون بعلم أولياء أمورهم.',
      en: 'The center confirms that it has a lawful basis to show students’ data to their guardians and to the students themselves, that the mobile numbers it records are correct and belong to their holders, and that minors sign in with their guardians’ knowledge.',
    },
    {
      ar: 'تُرسَل أرقام المحمول إلى خدمة إرسال الرسائل الخاصة بالمنصة (واتساب، والرسائل النصية إذا فعّلها المركز) لإرسال رموز التحقق فقط، ولا يُخزَّن الرمز.',
      en: 'Mobile numbers are passed to the platform’s messaging service (WhatsApp, and SMS when the center enables it) only to deliver verification codes; the code itself is never stored.',
    },
    {
      ar: 'تلتزم المنصة بالسرية وبتأمين البيانات، وبإخطار المركز دون تأخير عند أي خرق لها، وبمساعدته في الرد على طلبات أصحاب البيانات، وبحذف بيانات البوابة عند انتهاء التعاقد.',
      en: 'The platform keeps the data confidential and secure, notifies the center without delay of any breach, helps it answer data subjects’ requests, and deletes the portal data when the contract ends.',
    },
    {
      ar: 'يمكن للمركز إيقاف البوابة في أي وقت، ومنع أي رقم من الوصول إلى بيانات طالب معيّن.',
      en: 'The center can switch the portal off at any time, and stop any number from seeing a given student’s data.',
    },
    {
      ar: 'تكمّل هذه البنود ملحق معالجة البيانات في الشروط والأحكام.',
      en: 'These terms complete the data processing annex of the terms of service.',
    },
  ],
};

/** Where the full terms live (the platform host's legal page; the SPA builds the absolute URL with platformUrl()). */
export const PORTAL_TERMS_PATH = '/legal/terms';

/** A notice's paragraphs in one language with `{{center}}` filled (no other placeholder exists). */
export function renderPortalNotice(notice: PortalNotice, lang: 'ar' | 'en', centerName: string): string[] {
  return notice.body.map((p) => (p[lang] || p.ar).replaceAll('{{center}}', centerName));
}
