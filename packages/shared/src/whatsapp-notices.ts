/**
 * The processor notice of WhatsApp Business «إشعار معالجة بيانات واتساب للأعمال» (Phase 5): the center OWNER accepts it
 * (POST WA_PATHS.acceptNotice) before WhatsApp can be enabled (`wa_settings` CHECK enabled → notice). Versioned and
 * CMS-free, Arabic in Egyptian MSA + English, paragraph for paragraph; `{{center}}` only (renderWhatsappNotice inserts it
 * verbatim). It summarizes docs/WHATSAPP.md (§1 the roles and Meta, §2 what is sent and stored, §4 who reads, §5 the
 * center's duties — consent, opt-out, minors —, §6 retention, §7 security, §8 requests) for the data processing annex.
 *
 * v1 — wording finalized by P (privacy) on 2026-10-15, before any center accepted it (WhatsApp had not been released),
 * so the step-0 draft was completed in place. Every later change is a NEW entry (version + 1), never an edit of this
 * one; the text an owner accepted is that version here, forever. How a new version reaches a center already connected
 * (docs/WHATSAPP.md §9): a change that only clarifies is shown in the settings for the owner to accept while the
 * connection keeps running; a MATERIAL change (a new recipient, a longer period, a new kind of data) needs the owner's
 * acceptance before the connection goes on — wa-state.ts then compares the accepted version with the minimum the new
 * entry sets (a lead change at that time; today any accepted version keeps WhatsApp active).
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
      'بربط رقمه على واتساب للأعمال يكلّف {{center}} منصة ECMS Pro بإرسال رسائله واستقبال الردود عليها من خلال حسابه الخاص لدى Meta. والمركز هو المسؤول عن هذه الرسائل وعن البيانات التي تحملها، والمنصة معالِج لها نيابةً عنه ووفق تعليماته فقط، وهي الإعدادات التي يختارها في قسم «واتساب للأعمال».',
      'يتعاقد المركز مع Meta مباشرةً على خدمة واتساب للأعمال، ويظل مسؤولًا عن هذا التعاقد وعن الالتزام بسياسات Meta، ومنها سياسة المراسلة وقواعد قوالب الرسائل. وتقدّم Meta الخدمة للمركز بموجب تعاقده معها، ولا تُعد معالِجًا فرعيًا تتعاقد معه المنصة. وتمر الرسائل وملفاتها عبر خوادم Meta، وقد تكون خارج مصر، وتخضع لشروط Meta ومدد الحفظ لديها.',
      'يرسل النظام من رقم المركز ما يرسله مستخدمو المركز: رسائل الغياب والمستحقات والدرجات ونتائج الاختبارات، وروابط الدخول إلى البوابة، والردود في محادثات واتساب. ويرسل أيضًا الرسائل التلقائية التي يفعّلها المركز، ورموز التحقق للدخول إلى البوابة إذا فعّل المركز إرسالها من رقمه؛ وإذا تعذّر إرسال الرمز من رقم المركز وصل من خدمة الرسائل التي تستخدمها المنصة.',
      'يحفظ النظام المحادثات في قاعدة بيانات المركز: رقم المحمول والاسم الذي يظهر به صاحبه على واتساب، ونص الرسائل، وحالة الإرسال والتسليم والقراءة، ومن أُسندت إليه المحادثة. وتُحفظ الملفات المرسلة والمستقبلة في مساحة تخزين خاصة لدى مزوّد الاستضافة السحابية للمنصة، وقد تكون خوادمه خارج مصر؛ ولا تُتاح هذه الملفات للعامة، ولا يصل إليها إلا مستخدمو المركز المصرح لهم من داخل النظام. ولا يُحفظ رابط الدخول إلى البوابة كاملًا في نص الرسالة.',
      'تُحذف كل محادثة تلقائيًا مع رسائلها وملفاتها بعد 12 شهرًا من آخر رسالة فيها. وتُحذف سجلات قائمة الإرسال بعد 30 يومًا، والإشعارات الواردة من Meta بعد 7 أيام، وسجلات إرسال رموز التحقق بعد 7 أيام (ولا يُحفظ فيها الرمز ولا رقم المحمول). أما الأرقام التي طلبت إيقاف الرسائل وإعدادات الربط فهي سجلات المركز، وتبقى حتى يحذفها. وتُحفظ النسخ الاحتياطية مشفّرة، وتخرج منها البيانات المحذوفة خلال 12 شهرًا على الأكثر.',
      'يقتصر عرض المحادثات والرد فيها على مالك المركز ومدير المركز والسكرتير ومن يمنحهم المركز هذه الصلاحية، ولا يطّلع عليها المدرسون. ولا يطّلع فريق المنصة على المحادثات إلا بطلب مكتوب من المركز لتقديم الدعم الفني، أو إذا أوجب القانون ذلك.',
      'يلتزم المركز بألا يراسل من رقمه إلا أولياء الأمور والطلاب الذين وافقوا على تلقي رسائله، وبأن تكون أرقام المحمول المسجّلة لديه صحيحة، وباحترام طلب أي رقم إيقاف الرسائل: فلا يرسل النظام رسائل التذكير ولا الرسائل التلقائية إلى رقم كتب «إيقاف» أو STOP، أو اختار له المركز «إيقاف الرسائل لهذا الرقم». ويراعي المركز أن أغلب الطلاب دون 18 عامًا، فتُرسل الرسائل التلقائية إلى أولياء الأمور فقط ما لم يختر المركز غير ذلك، ولا يراسل الطالب على رقمه إلا بعلم ولي أمره.',
      'يتولى المركز الرد على طلبات أصحاب الأرقام بشأن بياناتهم، مستخدمًا أدوات النظام: «حذف المحادثة» يحذف المحادثة ورسائلها وملفاتها فورًا، و«إيقاف الرسائل لهذا الرقم» يوقف الرسائل إليه. وتساعده المنصة فيما لا تغطيه هذه الأدوات.',
      'تحفظ المنصة رمز الوصول والمفتاح السري للتطبيق مشفّرين، ولا تعرضهما لأي مستخدم بعد الحفظ، ولا تستخدم رقم المركز إلا لرسائله. وتلتزم بالسرية وبتأمين البيانات، وبإخطار المركز دون تأخير عند أي خرق لها، وبحذف بيانات واتساب أو إعادتها إلى المركز عند انتهاء التعاقد وفق الشروط والأحكام.',
      'يمكن للمركز في أي وقت إيقاف واتساب للأعمال أو إلغاء الربط، فتُرسل الرسائل عبر واتساب كما كانت قبل الربط، وتبقى المحادثات المحفوظة حتى تُحذف أو تنقضي مدة حفظها. ويمكنه أيضًا إلغاء رمز الوصول من حسابه لدى Meta. وتكمّل هذه البنود ملحق معالجة البيانات في الشروط والأحكام.',
    ],
    en: [
      'By connecting its WhatsApp Business number, {{center}} instructs ECMS Pro to send its messages and receive the replies through the center’s own Meta account. The center is the controller of these messages and of the data they carry; the platform processes them on the center’s behalf and only on its instructions, which are the settings it chooses in the “WhatsApp Business” section.',
      'The center contracts with Meta directly for WhatsApp Business and remains responsible for that agreement and for following Meta’s policies, including its messaging policy and its rules for message templates. Meta serves the center under that agreement; it is not a sub-processor engaged by the platform. Messages and their files pass through Meta’s servers, which may be outside Egypt, under Meta’s own terms and retention periods.',
      'From the center’s number the system sends what the center’s users send: absence, dues, marks and exam results messages, portal login links, and replies in WhatsApp chats. It also sends the automatic messages the center turns on and, when the center turns it on, the portal verification codes; a code that cannot be sent from the center’s number is sent through the messaging service the platform uses.',
      'The system keeps the conversations in the center’s database: the mobile number and the name its holder uses on WhatsApp, the text of the messages, their sent, delivered and read statuses, and who the conversation is assigned to. Files sent and received are kept in private storage at the platform’s cloud hosting provider, whose servers may be outside Egypt; they are never public, and only the center’s authorized users can open them, through the system. A portal login link is never kept whole in a message’s stored text.',
      'Each conversation is deleted automatically, with its messages and files, 12 months after its last message. Sending-queue records are deleted after 30 days, notifications received from Meta after 7 days, and the records of sent verification codes after 7 days (they hold neither the code nor the mobile number). Numbers that asked to stop messages and the connection settings are the center’s own records and stay until the center removes them. Backups are encrypted, and deleted data leaves them within 12 months at most.',
      'Only the center’s owner, its administrator, the secretary and those the center grants this permission can read and reply to the conversations; teachers never see them. The platform’s team looks at conversations only at the center’s written request, for technical support, or when the law requires it.',
      'The center undertakes to message from its number only guardians and students who agreed to receive its messages, to keep the mobile numbers it records correct, and to honour any number’s request to stop messages: the system sends no reminders or automatic messages to a number that wrote «إيقاف» or STOP, or for which the center chose “Stop messages to this number”. The center keeps in mind that most students are under 18: automatic messages go to guardians only unless the center chooses otherwise, and a student is messaged on their own number only with their guardian’s knowledge.',
      'The center answers number holders’ requests about their data with the system’s tools: “Delete conversation” deletes a conversation with its messages and files at once, and “Stop messages to this number” stops messages to it. The platform helps with anything those tools do not cover.',
      'The platform keeps the access token and the app secret encrypted, never shows them to any user once saved, and uses the center’s number only for the center’s messages. It keeps the data confidential and secure, notifies the center without delay of any breach, and deletes or returns the WhatsApp data when the contract ends, as the terms of service provide.',
      'The center can switch WhatsApp Business off or disconnect it at any time: messages then go through WhatsApp as they did before the connection, and the stored conversations stay until they are deleted or their period ends. It can also revoke the access token in its Meta account. These terms complete the data processing annex of the terms of service.',
    ],
  },
};

/** The notice's paragraphs in `lang` with the center's name inserted verbatim (one pass: a name holding `{{center}}` or `$&` stays as it is). */
export function renderWhatsappNotice(notice: WhatsappNotice, lang: Lang, center: string): string[] {
  return notice.body[lang].map((p) => p.replace(/\{\{center\}\}/g, () => center));
}
