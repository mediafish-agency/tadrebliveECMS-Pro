/**
 * The processor notice of WhatsApp Business «إشعار معالجة بيانات واتساب للأعمال» (Phase 5): the center OWNER accepts it
 * (POST WA_PATHS.acceptNotice) before WhatsApp can be enabled (`wa_settings` CHECK enabled → notice). Versioned and
 * CMS-free, Arabic in Egyptian MSA + English; `{{center}}` only (renderWhatsappNotice inserts it verbatim).
 *
 * v1 is the step-0 DRAFT: P (privacy) owns the WORDING and finalizes it before the release — a change after a center
 * accepted a version is a NEW entry (version + 1), never an edit of an accepted one; an older acceptance then reads as
 * not accepted (`wa_notice_outdated` / the settings ask again) and the connection stays enabled only while the owner
 * accepts the new one (P decides the transition in docs/WHATSAPP.md).
 */
import type { L, Lang } from './i18n.js';

export interface WhatsappNotice {
  version: number;
  title: L;
  /** paragraphs */
  body: { ar: readonly string[]; en: readonly string[] };
}

export const WHATSAPP_PROCESSOR_NOTICE: WhatsappNotice = {
  version: 1,
  title: { ar: 'إشعار معالجة بيانات واتساب للأعمال', en: 'WhatsApp Business data processing notice' },
  body: {
    ar: [
      'يربط {{center}} رقمه الخاص على واتساب للأعمال بنظام ECMS Pro من خلال حسابه لدى Meta، ويظل {{center}} مسؤولًا عن تعاقده مع Meta وعن الالتزام بسياساتها.',
      'يرسل النظام من هذا الرقم رسائل الغياب والمستحقات والدرجات والنتائج وروابط الدخول إلى البوابة، ورموز التحقق عند تفعيلها، وتمر هذه الرسائل عبر خوادم Meta.',
      'يحفظ النظام المحادثات مع الطلاب وأولياء الأمور والملفات المرسلة فيها لمدة 12 شهرًا من آخر رسالة، ثم تُحذف تلقائيًا. تُحفظ الملفات في مساحة تخزين خاصة لا يصل إليها إلا مستخدمو المركز المصرح لهم.',
      'لا يطّلع المدرسون على المحادثات، ويقتصر عرضها والرد فيها على المالك ومدير المركز والسكرتير ومن يمنحهم المركز هذه الصلاحية.',
      'يلتزم {{center}} بالحصول على موافقة أولياء الأمور والطلاب على تلقي الرسائل، وباحترام طلبات إيقاف الرسائل، وبمراعاة أحكام بيانات القُصّر.',
    ],
    en: [
      '{{center}} connects its own WhatsApp Business number to ECMS Pro through its own Meta account, and remains responsible for its agreement with Meta and for following Meta’s policies.',
      'The system sends absence, dues, marks and results messages, portal sign-in links and, when enabled, verification codes from this number; these messages pass through Meta’s servers.',
      'The system keeps conversations with students and guardians, and the files exchanged in them, for 12 months after the last message, then deletes them automatically. Files are kept in private storage that only the center’s authorized users can reach.',
      'Teachers never see the conversations; only the owner, the administrator, the secretary and those the center grants this permission can read and reply.',
      '{{center}} is responsible for obtaining the consent of guardians and students to receive messages, for honouring requests to stop messages, and for the rules on minors’ data.',
    ],
  },
};

/** The notice's paragraphs in `lang` with the center's name inserted verbatim (one pass: a name holding `{{center}}` or `$&` stays as it is). */
export function renderWhatsappNotice(notice: WhatsappNotice, lang: Lang, center: string): string[] {
  return notice.body[lang].map((p) => p.replace(/\{\{center\}\}/g, () => center));
}
