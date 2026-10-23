/**
 * «المزايا»: the overview (`/features`) and one page per feature (`/features/<slug>`), with the copy of
 * docs/design/copy/features.md (which mirrors this file). Every claim is in the shipped product (Phase 6 checked each
 * one against the code and docs/{WHATSAPP,PORTAL,BILLING}.md, docs/CONTRACTS.md «Phase 6 — WP-B»); only the desktop app
 * is marked «قريبًا» (downloads paused) and never sold as available. The features of Phases 3–5 (WhatsApp Business, the
 * WhatsApp chats, the center website, the portal) carry the «جديد» eyebrow on their page and the badge on the overview.
 * Phase 10: `features/learning` — the built-in «التعلّم» of Phases 9 / 9b that «باقة التعلّم» sells (its claims: the
 * Learning plan's features, docs/design/copy/learning/claims.md, help 21 / 23, /pricing's FAQ; its numbers from the
 * shared data, plans.ts LEARNING_COPY_FACTS); `features/lms` stays the tadreb.live connection.
 *
 * A feature page: `hero` (`mockup` with the feature's mock screen, `centered` when it has none), `feature-rows`
 * (`stacked`, four to six blocks), `faq` (two to four questions, FAQPage JSON-LD), `cta-band`. A «قريبًا» page: `hero`
 * with the «قريبًا» eyebrow and «أخبرني عند الإصدار» (the contact form), what to use until then, `cta-band`.
 */
import type { L, MockScreen, SiteLink, SiteMediaRef, SiteSection } from '@ecms/shared';
import { BOOK_DEMO, NEW_BADGE, NO_SHOT, START_TRIAL, ctaBand, l, link, noText, pageHero, qa, section, seo } from '../kit.js';
import { withMedia } from '../media/resolve.js';
import type { SeedMedia } from '../media/types.js';
import { LEARNING_COPY_FACTS } from '../plans.js';
import type { SeedPage } from '../types.js';
import { FEATURE_SHOTS, type FeatureShots } from './feature-shots.js';

type Pair = [string, string];

interface FeatureCopy {
  /** the page slug after `features/` and the section-id prefix */
  slug: string;
  key: string;
  title: Pair;
  lead: Pair;
  mock: MockScreen | null;
  /** the blocks (four to six): [titleAr, textAr, titleEn, textEn, its link (optional)] */
  rows: [string, string, string, string, SiteLink?][];
  /** two to four questions: [qAr, aAr, qEn, aEn] */
  faq: [string, string, string, string][];
  /** a Phase 3–5 feature: the hero's «جديد» eyebrow */
  isNew?: boolean;
  /** «جرّب {{feature}} في مركزك» / “Try {{feature}} at your center” */
  tryName: Pair;
  seo: [string, string, string, string];
  order: number;
}

const FEATURES: FeatureCopy[] = [
  {
    slug: 'attendance', key: 'attendance', order: 1, mock: 'attendance',
    title: ['الحضور والحضور الذاتي', 'Attendance and self check-in'],
    lead: ['سجّل حضور المجموعة كلها في أقل من دقيقة من كشف الحصة، أو دع الطلاب يسجّلون حضورهم بأنفسهم بمسح بطاقاتهم عند الباب.',
      'Take the whole group’s attendance from the session register in under a minute, or let students check themselves in by scanning their cards at the door.'],
    rows: [
      ['كشف لكل حصة', 'أربع حالات: حاضر، متأخر، بعذر، غائب. اختر الطالب واضغط 1 أو 2 أو 3 أو 4، وتنقّل بالأسهم، أو امسح بطاقته فيُسجَّل حاضرًا. «الكل حاضر» و«الباقون غائبون» تُنهيان الكشف بضغطة، والتعديلات تُحفظ تلقائيًا.',
        'A register for every session', 'Four statuses: present, late, excused, absent. Pick a student and press 1, 2, 3 or 4, move with the arrow keys, or scan their card to mark them present. “All present” and “Rest absent” finish the register in one tap, and changes save automatically.'],
      ['الحضور الذاتي عند الباب', 'جهاز الحضور الذاتي يعرض «امسح بطاقتك»، فيمسح الطالب بطاقته ويُسجَّل حضوره في حصته الحالية. يبدأ التسجيل قبل الحصة بالمدة التي تحددها (30 دقيقة افتراضيًا)، ويُحتسب الطالب متأخرًا بعد عدد الدقائق الذي تختاره. ولا يعرض الجهاز أي مبالغ أو درجات؛ وإن لم تكن للطالب حصة ظهرت له رسالة «راجع الاستقبال».',
        'Self check-in at the door', 'The self check-in device shows “Scan your card”; the student scans it and is checked in to their current session. Check-in opens before the session by the time you set (30 minutes by default), and students count as late after the number of minutes you choose. The device never shows amounts or marks; a student with no session now is told to see the front desk.'],
      ['طالب من مجموعة أخرى', 'إن حضر طالب حصة غير حصة مجموعته، أضفه إلى الكشف بحضور مجاني. ينبّهك النظام قبل الإضافة إن كانت لديه حصة في الموعد نفسه، أو كان في صف أو مادة أخرى. وإن كان للحصتين رقم الدرس نفسه، في مجموعتين للمدرس نفسه والمادة نفسها والصف نفسه، لا يُحتسب غائبًا في مجموعته.',
        'A student from another group', 'When a student attends another group’s session, add them to that register as a free make-up. Before adding them, the system warns you about a clash with their own session, or a different grade or subject. When both sessions carry the same lesson number, in groups with the same teacher, subject and grade, the student is not counted absent in their own group.'],
      ['بطاقة الطالب', 'اطبع بطاقات بشعار المركز واسم الطالب وكوده وصفه، مع رمز QR ورمز شريطي، على ورق A4 (10 بطاقات) أو على طابعة بطاقات PVC.',
        'Student cards', 'Print cards with your logo and the student’s name, code and grade, plus a QR code and a barcode, on A4 paper (10 cards a sheet) or on a PVC card printer.'],
    ],
    faq: [
      ['هل أحتاج إلى قارئ رموز؟', 'لا. يمكنك كتابة الكود أو اختيار الحالة بالضغط، والقارئ يجعل المسح أسرع.',
        'Do I need a scanner?', 'No. You can type the code or tap the status; a scanner just makes it faster.'],
      ['ماذا لو سجّل جهازان الحضور في الوقت نفسه؟', 'يحفظ النظام كل تعديل على حدة، ولا يكتب كشف قديم فوق حضور سُجِّل عند الباب.',
        'What if two devices take attendance at the same time?', 'Every change is saved on its own, and an old register never overwrites a check-in made at the door.'],
      ['هل يعمل الكشف على الهاتف؟', 'نعم. يعمل النظام في المتصفح على الكمبيوتر والهاتف، والكشف نفسه بحالاته الأربع وخانة الكود على الهاتف.',
        'Does the register work on a phone?', 'Yes. The system runs in the browser on a computer or a phone, and the same register, with its four statuses and the code box, works on a phone.'],
    ],
    tryName: ['الحضور والحضور الذاتي', 'attendance and self check-in'],
    seo: ['برنامج حضور وغياب الطلاب بالبطاقة', 'كشف حضور وغياب لكل حصة بأربع حالات واختصارات لوحة المفاتيح، وجهاز حضور ذاتي عند الباب يمسح عليه الطالب بطاقته.',
      'Student attendance with card scans', 'A register for every session with four statuses and keyboard shortcuts, and a self check-in device where students scan their own card.'],
  },
  {
    slug: 'reception', key: 'reception', order: 2, mock: 'pos',
    title: ['شاشة الاستقبال والإيصالات', 'Reception screen and receipts'],
    lead: ['شاشة واحدة لموظف الاستقبال: يمسح بطاقة الطالب، فيرى حصصه ومستحقاته، ويحصّل ويطبع الإيصال ويسجّل الحضور والدرجات دون أن يغادرها.',
      'One screen for the front desk: scan a student’s card to see their sessions and dues, then collect, print the receipt and record attendance and marks without leaving it.'],
    rows: [
      ['ابحث بأي طريقة', 'امسح البطاقة، أو اكتب الكود أو الاسم أو رقم المحمول أو الرقم القومي. تعمل الشاشة حتى لو كانت لغة لوحة المفاتيح عربية.',
        'Find a student any way', 'Scan the card, or type the code, name, mobile number or national ID. It works even when the keyboard is set to Arabic.'],
      ['حصّل في ثوانٍ', 'لوحة أرقام كبيرة، ومبالغ سريعة («المستحق» و«إجمالي المفتوح»)، وطرق الدفع التي يقبلها مركزك مثل النقد وفودافون كاش وإنستاباي. ترى قبل التحصيل «الباقي بعد الدفع»، وتذهب أي زيادة إلى رصيد الطالب.',
        'Collect in seconds', 'A large keypad, quick amounts (“Due” and “Total open”) and the payment methods your center accepts, such as cash, Vodafone Cash and InstaPay. Before you collect you see what remains after the payment, and any extra goes to the student’s credit.'],
      ['إيصال حراري يُطبع فورًا', 'على طابعة 80 مم أو 58 مم أو على ورق A5، دون نافذة الطباعة عند تجهيز المتصفح بوضع الطباعة الصامتة. كل إيصال مرقّم، ويحمل رمز QR يفتح نسخة الإيصال على هاتف الطالب أو ولي الأمر.',
        'A thermal receipt, printed at once', 'On an 80 mm or 58 mm printer or on A5 paper, with no print dialog once the browser is set up for silent printing. Every receipt is numbered and carries a QR code that opens a copy on the student’s or parent’s phone.'],
      ['ملخص اليوم', 'يرى كل موظف ما حصّله اليوم بطرق الدفع، ويطبعه عند الإغلاق.',
        'Today’s summary', 'Each staff member sees what they collected today by payment method, and prints it at closing.'],
      ['أعمال الاستقبال الأخرى', 'من البطاقة نفسها: تسجيل الحضور في حصة اليوم، ودرجة التسميع والواجب، ودرجات الاختبارات.',
        'More at the front desk', 'From the same card: check the student in to today’s session, enter recitation and homework marks, and record exam scores.'],
    ],
    faq: [
      ['ماذا لو انقطع الاتصال أثناء التحصيل؟', 'تحتفظ الشاشة بالعملية حتى تتأكد من تسجيلها، فلا تُسجَّل الدفعة مرتين.',
        'What if the connection drops while collecting?', 'The screen keeps the payment until it confirms it was recorded, so it is never recorded twice.'],
      ['هل يمكن إعادة طباعة إيصال؟', 'نعم، من الشاشة نفسها أو من صفحة الطالب.', 'Can I reprint a receipt?', 'Yes, from the reception screen or the student’s page.'],
      ['هل أحتاج إلى طابعة حرارية؟', 'لا. يُطبع الإيصال على ورق A5 بطابعة عادية أيضًا، والطابعة الحرارية 80 مم أو 58 مم أسرع عند الاستقبال.',
        'Do I need a thermal printer?', 'No. Receipts also print on A5 paper on an office printer; an 80 mm or 58 mm thermal printer is faster at the front desk.'],
    ],
    tryName: ['شاشة الاستقبال', 'the reception screen'],
    seo: ['شاشة الاستقبال والإيصال الحراري', 'امسح بطاقة الطالب، وحصّل بلوحة الأرقام، واطبع إيصالًا حراريًا مرقّمًا برمز QR، وراجع ملخص اليوم عند الإغلاق.',
      'Reception screen and thermal receipts', 'Scan a student’s card, collect on the keypad, print a numbered thermal receipt with a QR code, and check today’s summary at closing.'],
  },
  {
    slug: 'payments', key: 'payments', order: 3, mock: 'student-account',
    title: ['المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds'],
    lead: ['خطة دفع لكل اشتراك، وشهور تُضاف وحدها، ورصيد ومتأخرات محسوبة لكل طالب في كل لحظة.',
      'A payment plan per enrollment, months added on their own, and every student’s credit and overdue amounts always up to date.'],
    rows: [
      ['خطط تناسب مركزك', 'اشتراك شهري، أو بالحصة، أو الدورة كاملة، أو تقسيط على دفعات، مع رسوم التسجيل والخصم ويوم الاستحقاق.',
        'Plans that fit your center', 'Monthly, per session, full course or installments, with a registration fee, discounts and a due day.'],
      ['الشهور تُضاف تلقائيًا', 'يُضاف مستحق كل شهر في بدايته، ولا تُحسب شهور مستقبلية قبل موعدها. وما يدفعه الطالب زيادةً يبقى رصيدًا يُخصم تلقائيًا من الشهور القادمة.',
        'Months are added automatically', 'Each month’s fee is added at its start, and future months are never charged early. Anything a student overpays stays as credit and is applied to the coming months automatically.'],
      ['المتأخرات أمامك', 'يُعد القسط متأخرًا بعد أيام السماح التي تحددها، ويظهر الطلاب المتأخرون على الصفحة الرئيسية وفي قائمة المستحقات.',
        'Overdue amounts in view', 'An installment becomes overdue after the grace days you set, and overdue students show on the home page and the dues list.'],
      ['استرداد بإيصال خاص', 'استرد من رصيد الطالب أو من بنود مدفوعة تختارها، مع مبلغ مستقطع اختياري يحتفظ به المركز، وإيصال استرداد مرقّم. ويمكنك سحب الطالب من جميع المجموعات في الخطوة نفسها. تُمنح صلاحية الاسترداد للمالك ومدير المركز والمحاسب.',
        'Refunds with their own voucher', 'Refund from the student’s credit or from paid items you pick, with an optional deduction the center keeps and a numbered refund voucher. You can withdraw the student from all their groups in the same step. Refunds are allowed for the owner, the administrator and the accountant.'],
    ],
    faq: [
      ['هل يمكن إلغاء دفعة سُجِّلت بالخطأ؟', 'نعم، بإلغاء الدفعة، ويبقى أثرها في السجل.', 'Can I cancel a payment recorded by mistake?', 'Yes, by voiding it; the record keeps a trace.'],
      ['هل تُسترد رسوم التسجيل؟', 'لا؛ رسوم التسجيل لا تُسترد.', 'Are registration fees refundable?', 'No, registration fees are not refunded.'],
    ],
    tryName: ['المدفوعات والأقساط', 'payments and installments'],
    seo: ['المدفوعات والأقساط والاسترداد', 'خطط دفع شهرية وبالحصة وبالأقساط، وشهور تُضاف تلقائيًا، ورصيد ومتأخرات محسوبة لكل طالب، واسترداد بإيصال خاص.',
      'Payments, installments and refunds', 'Monthly, per-session and installment plans, months added automatically, credit and overdue amounts per student, and refunds with a voucher.'],
  },
  {
    slug: 'marks', key: 'marks', order: 4, mock: 'results',
    title: ['الدرجات ونتائج واتساب', 'Marks and WhatsApp results'],
    lead: ['التسميع والواجب في كشف الحضور، والاختبارات بنتائج تنشرها متى أردت، ورابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب.',
      'Recitation and homework on the attendance register, exams with results you publish when you choose, and a private results link for every student that reaches the parent on WhatsApp.'],
    rows: [
      ['التسميع والواجب في الكشف', 'خانتان لكل طالب في كشف الحصة، بدرجة عظمى تحددها (10 افتراضيًا)، وتقدير تلقائي: ممتاز، جيد جدًا، جيد، مقبول، ضعيف.',
        'Recitation and homework on the register', 'Two boxes per student on the session register, with a maximum you set (10 by default) and an automatic rating: excellent, very good, good, pass, weak.'],
      ['اختبارات لكل مجموعة', 'أنشئ الاختبار مرة واحدة لكل مجموعات المدرس في المادة نفسها والصف نفسه، وارصد الدرجات في كشفه. لا يرى الطلاب وأولياء الأمور النتائج حتى تنشرها.',
        'Exams per group', 'Create an exam once for all of a teacher’s groups of the same subject and grade, and enter the scores on its sheet. Students and parents see nothing until you publish the results.'],
      ['رابط نتائج لكل طالب', 'صفحة خاصة تعرض الحضور والتسميع والواجب والاختبارات لكل مادة ومدرس، تفتح دون تسجيل دخول، ويمكنك إنشاء رابط جديد يوقف الرابط القديم فورًا.',
        'A results link for every student', 'A private page with attendance, recitation, homework and exams for each subject and teacher. It opens without signing in, and a new link stops the old one at once.'],
      ['إرسال الدرجات عبر واتساب', 'بعد الحصة أو بعد نشر النتائج، رسالة جاهزة إلى ولي الأمر وأخرى إلى الطالب، و«إرسال للتالي» يمرّ على الجميع بضغطة لكل رسالة. ومع واتساب للأعمال تُرسل من رقم المركز مباشرة، أو تلقائيًا عند حفظ الدرجات ونشر النتائج. ويرسل المدرس رسائل مجموعاته بنفسه.',
        'Marks on WhatsApp', 'After a session or once results are published, a ready message to the parent and another to the student, and “Send the next one” walks through everyone one tap at a time. With WhatsApp Business they go straight from the center’s number, or automatically when marks are saved and results published. Teachers send their own groups’ messages.'],
    ],
    faq: [
      ['هل يمكن إيقاف التسميع أو الواجب؟', 'نعم، من إعدادات المركز «الدرجات».', 'Can recitation or homework be turned off?', 'Yes, in the center settings under “Marks”.'],
      ['هل يرصد المساعد درجات الاختبارات؟', 'نعم، فرصد درجات الاختبارات من صلاحيات دور المساعد، ويمكنك تعديلها من «الأدوار والصلاحيات».', 'Can an assistant enter exam scores?', 'Yes. Entering exam scores is part of the assistant role, and you can change that under “Roles and permissions”.'],
    ],
    tryName: ['الدرجات ونتائج واتساب', 'marks and WhatsApp results'],
    seo: ['الدرجات ونتائج الطلاب عبر واتساب', 'التسميع والواجب في كشف الحضور، واختبارات تُنشر نتائجها، ورابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب.',
      'Marks and WhatsApp results', 'Recitation and homework on the register, exams with published results, and a private results link for every student, sent to parents on WhatsApp.'],
  },
  {
    slug: 'reminders', key: 'reminders', order: 5, mock: 'whatsapp',
    title: ['رسائل التذكير والإشعارات', 'Reminders and notifications'],
    lead: ['رسائل واتساب جاهزة لأولياء الأمور بالغياب والمستحقات، تُرسل بضغطة من رقم مركزك إن ربطته على واتساب للأعمال، وإشعارات لفريقك بما يحدث في المركز.',
      'Ready WhatsApp messages to parents about absences and dues, sent in one tap from your center’s number once you connect WhatsApp Business, and notifications for your team about what happens at the center.'],
    rows: [
      ['رسائل الغياب والمستحقات', 'صفحة «رسائل واتساب» تعرض الغائبين في كل يوم والطلاب المستحق عليهم، ومع كل صف رسالة رسمية جاهزة. و«إرسال إلى التالي» يمرّ على الجميع: بضغطة من رقم المركز إن ربطته، وإلا تفتح كل ضغطة محادثة ولي أمر واحد في واتساب.',
        'Absence and dues messages', 'The “WhatsApp reminders” page lists each day’s absences and the students who owe money, each with a formal message ready. “Send the next one” walks through everyone: one tap from the center’s number once it is connected, or one parent’s chat opened in WhatsApp per tap.'],
      ['من رقم المركز، بحالة كل رسالة', 'مع واتساب للأعمال تُرسل الرسالة من رقم المركز دون فتح واتساب، وتظهر حالتها: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. ويمكن أن تُرسل رسائل الغياب تلقائيًا عند حفظ كشف الحضور.',
        'From the center’s number, with every message’s status', 'With WhatsApp Business the message leaves from the center’s number without opening WhatsApp, and its status shows: sent, then delivered, then read. Absence messages can also go out automatically when the attendance sheet is saved.'],
      ['نصوص تعدّلها بنفسك', 'ستة قوالب: الغياب، والمستحقات، ودرجات الحصة لولي الأمر وللطالب، ونتيجة الاختبار لولي الأمر وللطالب، بمتغيرات مثل اسم الطالب والمجموعة والمبلغ.',
        'Text you edit yourself', 'Six templates: absence, dues, session marks to the parent and to the student, and exam results to the parent and to the student, with fields such as the student’s name, the group and the amount.'],
      ['سجل لكل رسالة', 'يُسجَّل كل ما أُرسل ومَن أرسله ومتى، ويتخطى «إرسال إلى التالي» مَن وصلته رسالته، فلا يُرسل التذكير نفسه مرتين دون قصد.',
        'A log of every message', 'Every message sent is logged with who sent it and when, and “Send the next one” skips anyone already messaged, so no reminder goes twice by mistake.'],
      ['إشعارات فورية', 'جرس الإشعارات يعرض كل تحصيل وأحداث المجموعات لحظة وقوعها، وملخص الغياب بعد كل حصة، وملخصًا يوميًا بالمتأخرات، مع تنبيهات سطح المكتب إن أردت، وإعلانات يرسلها المركز إلى فريقه.',
        'Live notifications', 'The bell shows every payment and group event as it happens, an absence summary after each session and a daily overdue summary, with optional desktop alerts, plus announcements the center sends to its team.'],
    ],
    faq: [
      ['هل تُرسل الرسائل تلقائيًا؟', 'إن أردت. بعد ربط رقم مركزك على واتساب للأعمال يمكنك تفعيل الإرسال التلقائي لرسائل الغياب والدرجات ونتائج الاختبارات. ودون ربط، تُرسل كل رسالة بضغطة من واتساب الموظف.',
        'Are messages sent automatically?', 'If you want. Once your center’s WhatsApp Business number is connected, you can turn on automatic absence, marks and exam-result messages. Without it, each message goes out in one tap from the staff member’s WhatsApp.'],
      ['هل يرسل المدرس رسائل المستحقات؟', 'لا؛ يرسل المدرس رسائل الغياب والدرجات لمجموعاته فقط.',
        'Do teachers send dues reminders?', 'No. Teachers send absence and marks messages for their own groups only.'],
    ],
    tryName: ['رسائل التذكير والإشعارات', 'reminders and notifications'],
    seo: ['رسائل تذكير واتساب بالغياب والمستحقات', 'رسائل واتساب جاهزة لأولياء الأمور بالغياب والمستحقات تعدّل نصوصها بنفسك، تُرسل من رقم مركزك إن ربطته، وإشعارات فورية لفريق المركز.',
      'WhatsApp reminders for absences and dues', 'Ready WhatsApp messages to parents about absences and dues, with text you edit, sent from your own number once connected, and live team notifications.'],
  },
  {
    slug: 'whatsapp-business', key: 'wabusiness', order: 6, mock: 'wa-status', isNew: true,
    title: ['واتساب للأعمال من رقم مركزك', 'WhatsApp Business from your center’s number'],
    lead: ['اربط رقم مركزك على واتساب للأعمال، فتُرسل رسائل الغياب والمستحقات والدرجات ونتائج الاختبارات بضغطة من رقم المركز، بحالة التسليم والقراءة، وتصل ردود أولياء الأمور إلى «محادثات واتساب».',
      'Connect your center’s WhatsApp Business number: absence, dues, marks and exam-result messages go out in one tap from the center’s number, with delivered and read ticks, and parents’ replies reach “WhatsApp chats”.'],
    rows: [
      ['ضغطة واحدة من رقم المركز', 'تُرسل الرسالة من رقم المركز مباشرة، دون أن يُفتح واتساب على جهاز الموظف. يجهّز النظام نصها من بيانات الطالب، فلا يكتب الموظف شيئًا، ولا تذهب إلا إلى أرقام الطالب المسجّلة.',
        'One tap, from the center’s number', 'The message leaves straight from the center’s number, without opening WhatsApp on the staff member’s device. The system builds its text from the student’s data, so staff type nothing, and it goes only to the student’s registered numbers.'],
      ['تعرف مَن قرأ الرسالة', 'تظهر بجوار كل رسالة حالتها: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. وإن تعذّر الإرسال تظهر «تعذّر الإرسال» ومعها «إعادة الإرسال».',
        'Know who read it', 'Every message shows its status: sent, then delivered, then read. When sending fails, “Not sent” shows with “Resend”.'],
      ['إرسال تلقائي إن أردت', 'رسائل الغياب عند حفظ كشف الحضور، ورسائل الدرجات عند حفظها، ونتائج الاختبارات عند نشرها، بعد مدة انتظار تختارها بالدقائق. يتحقق النظام قبل كل رسالة من أنها ما زالت صحيحة ولم تُرسل يدويًا، وتذهب إلى أولياء الأمور فقط ما لم تختر الطلاب أيضًا.',
        'Automatic sends, if you want', 'Absence messages when the attendance sheet is saved, marks messages when marks are saved and exam results when an exam is published, after a delay in minutes you choose. Before each message the system checks it is still right and was not sent by hand, and it goes to guardians only unless you add students.'],
      ['رموز البوابة من رقمك', 'يمكن أن تصل رموز الدخول إلى بوابة الطلاب وأولياء الأمور من رقم المركز نفسه، وإن تعذّر ذلك تصل من الرقم المركزي.',
        'Portal codes from your number', 'Sign-in codes for the student and guardian portal can come from the center’s own number; if that fails, they come from the central number.'],
      ['رقمك وحسابك أنت', 'يربط المركز رقمه من خلال حسابه الخاص لدى Meta، وتحاسبه Meta على رسائل القوالب حسب أسعارها. لا يضيف ECMS Pro أي رسوم على الرسائل، ويُحفظ رمز الوصول والمفتاح السري مشفّرين ولا يُعرضان بعد الحفظ.',
        'Your number, your account', 'The center connects its number through its own Meta account, and Meta charges it for template messages at its own prices. ECMS Pro adds no fee for messages, and the access token and the app secret are stored encrypted and never shown after saving.'],
      ['احترام طلبات الإيقاف', 'إذا أرسل ولي الأمر «إيقاف»، تتوقف الرسائل إلى رقمه. وتحدد أنت الحد اليومي للرسائل المباشرة، ويقبل مالك المركز إشعار معالجة البيانات قبل التفعيل.',
        'Stop requests honoured', 'When a parent sends “إيقاف” (stop), messages to their number stop. You set the daily limit of direct messages, and the center owner accepts the data processing notice before it is turned on.'],
    ],
    faq: [
      ['هل أحتاج إلى رقم جديد؟', 'تحتاج إلى رقم لا يعمل حاليًا على تطبيق واتساب أو واتساب للأعمال في الهاتف. يمكنك استخدام رقمك الحالي بعد حذف حسابه من التطبيق، أو استخدام رقم جديد.',
        'Do I need a new number?', 'You need a number that is not currently on the WhatsApp or WhatsApp Business phone app. You can use your current number after deleting its account from the app, or use a new one.'],
      ['من يدفع تكلفة الرسائل؟', 'تحاسب Meta مركزك مباشرةً على رسائل القوالب حسب أسعارها، من وسيلة الدفع في حساب واتساب للأعمال الخاص بمركزك. ولا يضيف ECMS Pro أي رسوم على الرسائل.',
        'Who pays for the messages?', 'Meta charges your center directly for template messages at its own prices, through the payment method on your center’s WhatsApp Business account. ECMS Pro adds no fee for messages.'],
      ['ماذا لو لم أربط رقمي؟', 'يعمل كل شيء كما هو: تفتح الضغطة محادثة واتساب من جهاز الموظف والرسالة مكتوبة، ويُسجَّل كل ما أُرسل.',
        'What if I do not connect my number?', 'Everything works as it does today: the tap opens a WhatsApp chat on the staff member’s device with the message written, and every message is logged.'],
      ['كيف أبدأ؟', 'من «إعدادات المركز» ← «واتساب للأعمال»: اربط تطبيق Meta الخاص بمركزك ورقمه، ثم «اختبار الاتصال» و«حفظ»، ثم «ضبط الاستقبال تلقائيًا» و«إرسال القوالب للمراجعة»، ويقبل مالك المركز إشعار معالجة البيانات، ثم «تفعيل». الخطوات كاملة في [دليل الربط خطوة بخطوة](/help/messages/whatsapp-business)، وإن احتجت مساعدة في الربط، فريقنا معك عبر [واتساب](https://wa.me/201125353363).',
        'How do I start?', 'In “Center settings” → “WhatsApp Business”: connect your center’s own Meta app and number, press “Test connection” and “Save”, then “Set up receiving automatically” and “Submit templates for review”; the center owner accepts the data processing notice, then “Enable”. Every step is in the [step-by-step guide](/help/messages/whatsapp-business), and if you need help connecting, our team is with you on [WhatsApp](https://wa.me/201125353363).'],
    ],
    tryName: ['واتساب للأعمال', 'WhatsApp Business'],
    seo: ['رسائل واتساب لأولياء الأمور من رقم مركزك', 'أرسل رسائل الغياب والدرجات والمستحقات لأولياء الأمور من رقم مركزك على واتساب للأعمال، بحالة التسليم والقراءة، أو تلقائيًا بعد حفظ الكشف.',
      'WhatsApp messages to parents from your number', 'Send absence, marks and dues messages to parents from your center’s WhatsApp Business number, with delivered and read ticks, or automatically.'],
  },
  {
    slug: 'whatsapp-chat', key: 'wachat', order: 7, mock: 'chat', isNew: true,
    title: ['محادثات واتساب', 'WhatsApp chats'],
    lead: ['ردود أولياء الأمور والطلاب على رقم مركزك تصل إلى صندوق واحد داخل النظام، فيرد فريقك برقم المركز، دون هواتف شخصية.',
      'Replies from parents and students to your center’s number reach one inbox inside the system, and your team answers with the center’s number, with no personal phones.'],
    rows: [
      ['كل الردود في مكان واحد', 'تظهر المحادثات الجديدة فور وصولها، ومعها عدد غير المقروءة في القائمة. اختر من التصفية: الكل، وغير المقروءة، والمسندة إليّ، وغير المسندة، والمغلقة، وابحث باسم الطالب أو رقم المحمول.',
        'Every reply in one place', 'New conversations show as soon as they arrive, with the unread count in the menu. Filter by all, unread, assigned to me, unassigned or closed, and search by student name or mobile number.'],
      ['تعرف مَن يكتب', 'يعرض النظام مع كل محادثة الطالب المرتبط بالرقم حسب أرقام الطلاب المسجّلة، ويفتح ملفه بضغطة.',
        'Know who is writing', 'Every conversation shows the student linked to the number, matched with the students’ registered numbers, and opens their record in one tap.'],
      ['فريق يعمل معًا', 'أسند المحادثة إلى زميل، وأغلقها بعد إنهائها، وأعد فتحها عند الحاجة. تظهر المحادثات افتراضيًا لمالك المركز ومدير المركز والسكرتير، ولا تظهر للمدرسين أبدًا.',
        'A team working together', 'Assign a conversation to a colleague, close it once it is done and reopen it when needed. By default, chats show to the center’s owner, its administrator and the secretary — never to teachers.'],
      ['صور ومستندات ورسائل صوتية', 'تصل الصور والمستندات والرسائل الصوتية والفيديو والموقع، وترسل صورة أو مستندًا مع تعليق. تُحفظ الملفات في مساحة خاصة لا يصل إليها إلا مستخدمو المركز المصرّح لهم.',
        'Photos, documents and voice messages', 'Photos, documents, voice messages, videos and locations arrive, and you can send a photo or a document with a caption. Files are kept in private storage that only the center’s authorized users can reach.'],
      ['نافذة الرد والقوالب', 'تبقى نافذة الرد مفتوحة 24 ساعة بعد آخر رسالة من ولي الأمر، وبعدها تتابع المحادثة بقالب اعتمدته Meta. وتبدأ محادثة جديدة مع أي طالب بقالب «بدء محادثة».',
        'The reply window and templates', 'The reply window stays open for 24 hours after the parent’s last message; after that, the conversation continues with a template Meta approved. You start a new conversation with any student with the “Start a conversation” template.'],
      ['إيقاف الرسائل وحذف المحادثة', 'كلمة «إيقاف» من ولي الأمر توقف الرسائل إلى رقمه، ويمكن لفريقك إيقافها أيضًا. وتُحذف المحادثة بضغطة، أو تلقائيًا بعد 12 شهرًا من آخر رسالة.',
        'Stopping messages, deleting a chat', 'The word “إيقاف” (stop) from a parent stops messages to their number, and your team can stop them too. A conversation is deleted in one tap, or automatically 12 months after its last message.'],
    ],
    faq: [
      ['هل تحتاج المحادثات إلى واتساب للأعمال؟', 'نعم. تعمل بعد ربط رقم مركزك على واتساب للأعمال وتفعيل المحادثات من إعداداته.',
        'Do the chats need WhatsApp Business?', 'Yes. They work once your center’s WhatsApp Business number is connected and conversations are turned on in its settings.'],
      ['هل يرى المدرس المحادثات؟', 'لا. تظهر افتراضيًا لمالك المركز ومدير المركز والسكرتير، ولا تظهر لأي مدرس مهما كانت صلاحياته.',
        'Can teachers see the chats?', 'No. By default they show to the center’s owner, its administrator and the secretary, and never to a teacher, whatever their permissions.'],
      ['هل تُدفع رسوم إضافية؟', 'لا، المحادثات مشمولة في الباقة. وتحاسب Meta مركزك على رسائل القوالب حسب أسعارها.',
        'Is there an extra fee?', 'No, the chats are included in the plan. Meta charges your center for template messages at its own prices.'],
    ],
    tryName: ['محادثات واتساب', 'WhatsApp chats'],
    seo: ['محادثات واتساب للمراكز التعليمية', 'ردود أولياء الأمور على رقم مركزك في صندوق واحد: إسناد للفريق، والطالب المرتبط بكل رقم، ونافذة الرد والقوالب، ولا تظهر للمدرسين.',
      'WhatsApp chats for education centers', 'Parents’ replies to your center’s number in one inbox: assignment, the student linked to each number, the reply window and templates. Never for teachers.'],
  },
  {
    slug: 'center-website', key: 'centerwebsite', order: 8, mock: 'center-site', isNew: true,
    title: ['موقع المركز', 'Center website'],
    lead: ['موقع عام لمركزك تنشئه من بيانات النظام وتحرره بنفسك: المجموعات ومواعيدها، والمدرسون، ونموذج يصل إليك طلبَ التحاق. بأربعة تصاميم جاهزة، على رابط مركزك أو نطاقك الخاص.',
      'A public site for your center that you build from the system’s data and edit yourself: courses and their schedules, teachers, and a form that reaches you as an inquiry. Four ready designs, on your center’s address or your own domain.'],
    rows: [
      ['موقع مبدئي من بياناتك', 'عند إنشاء مركزك تُنشأ مسودات صفحات موقعه من اسمه وشعاره وعنوانه وأرقامه، وتعرض أقسام المجموعات والمدرسين ما تنشره منها. لا يُنشر شيء قبل مراجعتك.',
        'A starter site from your data', 'When your center is created, its site’s pages are drafted from its name, logo, address and phones, and the courses and teachers sections show what you publish of them. Nothing is published before you review it.'],
      ['أربعة تصاميم تناسب مركزك', 'إشارة، وأكاديمي، ونضارة، وهادئ. عدّل الألوان والخط وشكل الزوايا، ويتحقق النظام من أن النصوص تبقى واضحة ومقروءة.',
        'Four designs to suit your center', 'Signal, Academic, Fresh and Minimal. Adjust the colors, font and corners, and the system checks that text stays clear and readable.'],
      ['صفحات تحررها بنفسك', 'الرئيسية، والمجموعات الدراسية، والمدرسون، والمواعيد، وعن المركز، وتواصل معنا، والتسجيل، ومعرض الصور، والنتائج والإنجازات، والأخبار، وصفحات إضافية. بالعربية، ومعها نسخة إنجليزية إن أردت.',
        'Pages you edit yourself', 'Home, Courses, Teachers, Schedule, About, Contact, Register, Gallery, Results, News and more pages of your own. In Arabic, with an English version if you want one.'],
      ['مواعيد تتحدث وحدها', 'المجموعات المنشورة تأخذ مواعيدها ومدرسها وصفها من النظام، وتتحدث تلقائيًا. وتختار إظهار الرسوم، وحالة الأماكن: متاح، أو أماكن محدودة، أو مكتمل، دون أعداد.',
        'Schedules that update themselves', 'Published groups take their schedule, teacher and grade from the system and update automatically. You choose whether to show fees, and the seat status — places available, limited places or full — without numbers.'],
      ['طلبات الالتحاق تصل إليك', 'كل طلب من نموذج الموقع يصل إلى «طلبات الالتحاق» بحالته، فتتواصل مع صاحبه عبر واتساب، وتسجّله بضغطة «تسجيل طالب جديد بهذه البيانات».',
        'Inquiries reach you', 'Every request from the site’s form reaches “Inquiries” with its status: you contact the sender on WhatsApp and register them with “Register a new student with these details”.'],
      ['خصوصية الطلاب', 'لا تظهر أسماء الطلاب ولا القاعات ولا الأعداد. ولا تُنشر صورة طالب قبل تأكيد موافقة ولي الأمر، ولا صورة مدرس دون موافقته. ولا تُحمَّل الخريطة إلا عند الضغط عليها.',
        'Students’ privacy', 'Students’ names, rooms and numbers never show. A student’s photo is never published before the guardian’s consent is confirmed, nor a teacher’s photo without their consent. The map loads only when clicked.'],
    ],
    faq: [
      ['هل يعمل الموقع على نطاقي الخاص؟', 'نعم. أضف نطاقك وتحقق منه من «إعدادات المركز» ← «النطاق»، ثم اجعله النطاق الأساسي للموقع. ويبقى رابط المركز يعمل دائمًا.',
        'Can the site run on my own domain?', 'Yes. Add and verify your domain under “Center settings” → “Domain”, then make it the website’s main domain. The center address keeps working.'],
      ['كيف يدخل فريقي إلى النظام بعد نشر الموقع؟', 'من /admin على رابط مركزك، وتبقى شاشة الاستقبال والحضور الذاتي والإيصالات على روابطها.',
        'How does my team sign in once the site is live?', 'At /admin on your center’s address; the reception screen, self check-in and receipts keep their addresses.'],
      ['هل للموقع رسوم إضافية؟', 'لا، الموقع مشمول في الباقة.', 'Is there an extra fee for the website?', 'No, the website is included in the plan.'],
    ],
    tryName: ['موقع المركز', 'the center website'],
    seo: ['موقع إلكتروني لمركزك التعليمي', 'أنشئ موقعًا لمركزك من بيانات النظام: المجموعات ومواعيدها والمدرسون ونموذج تسجيل، بأربعة تصاميم وبالعربية والإنجليزية، على رابطك أو نطاقك.',
      'A website for your education center', 'Build a site for your center from the system’s data: courses and schedules, teachers and a sign-up form, in four designs, in Arabic and English.'],
  },
  {
    slug: 'portal', key: 'portal', order: 9, mock: 'portal', isNew: true,
    title: ['بوابة الطلاب وأولياء الأمور', 'Student and guardian portal'],
    lead: ['يدخل ولي الأمر برقم محموله ورمز تحقق يصله عبر واتساب، فيتابع حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم في مكان واحد. يفعّلها المركز ويختار ما يظهر فيها.',
      'Parents sign in with their mobile number and a verification code sent on WhatsApp to follow their children’s attendance, marks, results and schedule in one place. The center turns it on and chooses what it shows.'],
    rows: [
      ['كل ما يسأل عنه ولي الأمر', 'نسبة الحضور والحصة القادمة، ثم الحضور، والتسميع والواجب، والاختبارات والنتائج بعد نشرها، والمواعيد، واشتراك المنصة التعليمية. والمستحقات والإيصالات فقط إذا فعّلها المركز.',
        'Everything parents ask about', 'The attendance rate and the next session, then attendance, recitation and homework, exams and results once published, the schedule and the learning-platform enrollment. Dues and receipts only if the center turns them on.'],
      ['دخول بلا كلمة مرور', 'رقم المحمول المسجّل لدى المركز ورمز تحقق عبر واتساب، أو برسالة نصية إذا أتاحها المركز. ومن صفحة الطالب يرسل المركز رابط دخول صالحًا 24 ساعة ولمرة واحدة، مع رمز QR يمكن طباعته.',
        'Signing in without a password', 'The mobile number the center has on record and a verification code on WhatsApp, or by SMS if the center allows it. From the student page, the center sends a login link valid for 24 hours and one use, with a QR code that can be printed.'],
      ['كل رقم يرى طلابه فقط', 'يرى ولي الأمر أبناءه المرتبطين برقمه فقط، ولا تظهر أرقام المحمول ولا الرقم القومي ولا العنوان. وإذا صحّح المركز رقمًا، يفقد الرقم القديم الوصول فورًا.',
        'Every number sees its own students', 'Parents see only the children linked to their number, and mobile numbers, national IDs and addresses never show. When the center corrects a number, the old one loses access at once.'],
      ['المركز يقرر', 'اختر من يدخل (أولياء الأمور، والطلاب الأكبر سنًا إن أردت)، والأقسام التي تظهر، وحالات الطلاب المسموح بها. أضف رقمًا لولي أمر آخر، أو امنع رقمًا من عرض بيانات طالب، أو أوقف البوابة في أي وقت.',
        'The center decides', 'Choose who signs in (guardians, and older students if you wish), which sections show and which student statuses are allowed. Add a number for another guardian, block a number from a student’s data, or switch the portal off at any time.'],
      ['على هاتف ولي الأمر', 'تفتح على رابط مركزك، ويضيفها ولي الأمر إلى الشاشة الرئيسية كأي تطبيق، ويظهر رابطها في رأس موقع المركز إن أردت.',
        'On the parent’s phone', 'It opens on your center’s address, parents add it to their home screen like any app, and its link can show in your center website’s header.'],
    ],
    faq: [
      ['هل يستطيع ولي الأمر تعديل أي بيانات؟', 'لا. البوابة للاطلاع فقط: يوافق على إشعار الخصوصية ويدير أجهزته، ولا يغيّر أي بيانات.',
        'Can parents change any data?', 'No. The portal is read-only: they accept the privacy notice and manage their devices, and change no data.'],
      ['ماذا لو لم يصل رمز التحقق؟', 'يصل الرمز فقط إلى رقم مسجّل لطالب في المركز. تأكد من الرقم في بيانات الطالب، أو أرسل رابط الدخول من تبويب «البوابة» في صفحة الطالب.',
        'What if the code does not arrive?', 'A code reaches only a number on a student’s record at the center. Check the number on the student’s record, or send a login link from the “Portal” tab of the student page.'],
      ['هل للبوابة رسوم إضافية؟', 'لا، البوابة مشمولة في الباقة.', 'Is there an extra fee for the portal?', 'No, the portal is included in the plan.'],
    ],
    tryName: ['بوابة الطلاب وأولياء الأمور', 'the student and guardian portal'],
    seo: ['بوابة أولياء الأمور لمتابعة الطلاب', 'يتابع ولي الأمر حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم من هاتفه، بدخول برقم المحمول ورمز عبر واتساب، ويرى طلابه فقط.',
      'Guardian portal to follow each student', 'Parents follow their children’s attendance, marks, results and schedule from their phone, signing in with a mobile number and a WhatsApp code.'],
  },
  // Phase 10: the built-in «التعلّم» that «باقة التعلّم» sells (Phase 9 / 9b). Every sentence is approved copy: the Learning
  // plan's features and the P1 / 9b / P2 lines of docs/design/copy/learning/claims.md (verbatim for protection), help
  // articles 21 and 23, /pricing's FAQ; the numbers are LEARNING_COPY_FACTS (plans.ts). No mock screen shows it yet: `null`.
  // `order` 15: after the desktop app's 14, so no other page's order moves.
  {
    slug: 'learning', key: 'learning', order: 15, mock: null, isNew: true,
    title: ['التعلّم الإلكتروني لطلاب مركزك', 'Online learning for your students'],
    lead: ['مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز على الهاتف أو الكمبيوتر، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب. «التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية.',
      'Online courses, lessons and quizzes your students study in the center’s portal on a phone or a computer, with encrypted videos that do not play outside the student’s account. “Learning” is included in the Learning plan and in the free trial.'],
    rows: [
      ['مقررات بوحداتها ودروسها', 'المقرر وحدات، وكل وحدة دروس: دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية، وملفات PDF، ودروس فيديو من YouTube وVimeo وGoogle Drive وFacebook ومنصات أخرى، واختبارات إلكترونية. ولا يُحمَّل مشغّل المنصة إلا عند الضغط على زر التشغيل.',
        'Courses with their units and lessons', 'A course is made of units, and each unit of lessons: text lessons with math, physics and chemistry formulas, PDF files, video lessons from YouTube, Vimeo, Google Drive, Facebook and other platforms, and online quizzes. A platform’s player loads only when the learner presses play.'],
      ['اختبارات إلكترونية بتصحيح تلقائي', 'اكتب أسئلتك في بنك الأسئلة بأنواع منها «اختيار من متعدد (إجابة واحدة)» و«صواب أو خطأ» و«إجابة رقمية» و«سؤال مقالي»، ثم أنشئ الاختبار من أسئلة تختارها أو تُسحب عشوائيًا من البنك، وحدد مدته ومواعيده. يُصحَّح الاختبار تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس، ويمكن ربطه باختبار في «الاختبارات» فتنتقل درجاته إليه.',
        'Online quizzes, graded automatically', 'Write your questions in the question bank, in types such as “Multiple choice (one answer)”, “True or false”, “Numeric answer” and “Essay”, then build a quiz from questions you pick or that are drawn at random from the bank, and set its duration and dates. The quiz is graded automatically, except essays, which the teacher grades, and it can be linked to an exam in “Exams” so that its marks go there.'],
      ['دروس الفيديو المحمي', 'ارفع فيديو الدرس بنفسك، فيُعالَج على خوادم المنصة ويشاهده طلابك في بوابة المركز بمشغّل محمي: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو.',
        'Protected video lessons', 'Upload a lesson video yourself: it is processed on the platform’s servers, and your students watch it in your center’s portal in a protected player, with encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video.'],
      ['يدخل الطالب بنفسه، ويتابع ولي الأمر', 'يدخل الطالب برقم محموله المسجّل لدى المركز، أو بكود الطالب ورقم سري يسلّمه له المركز، ويدرس من البوابة على الهاتف أو الكمبيوتر. ويتابع ولي الأمر تقدّم أبنائه ونتائجهم.',
        'Students sign in themselves; guardians follow', 'A student signs in with their own mobile number registered at the center, or with their student code and a PIN the center gives them, and studies in the portal on a phone or a computer. Guardians follow their children’s progress and results.'],
      ['أنت تحدد من يدرس كل مقرر', 'تتيح المقرر لكل طلاب المركز، أو لطلاب مجموعة، أو لصف دراسي، أو لمن دفع الشهر أو الدورة كاملة، أو لطالب بعينه. وتتحدث الإتاحة من بيانات المركز نفسها: إذا انتقل الطالب إلى مجموعة أخرى، أو دفع الشهر، أو أُلغيت دفعته، تغيّر ما يراه في الحال.',
        'You choose who studies each course', 'Open a course to all the center’s students, a group’s students, a grade, those who paid the month or the full course, or one student. Access follows the center’s own data: when a student moves to another group, pays the month or has a payment cancelled, what they see changes at once.'],
      [`${LEARNING_COPY_FACTS.storage.ar} لملفات التعلّم`,
        `تشمل «باقة التعلّم» ${LEARNING_COPY_FACTS.storage.ar} للملفات التي ترفعها إلى «التعلّم»: ملفات PDF والصور والرسوم في الدروس، والفيديوهات بعد تحويلها بكل جوداتها. ولا يُحسب الملف الأصلي للفيديو الذي يُحفظ ${LEARNING_COPY_FACTS.sourceKeptDays} يومًا لإعادة المعالجة، ولا دروس الفيديو من YouTube والمنصات الأخرى. ويزيد مالك المركز المساحة بحزم «${LEARNING_COPY_FACTS.packName.ar}»، وإذا امتلأت المساحة لا يُحذف شيء.`,
        `${LEARNING_COPY_FACTS.storage.en} for learning files`,
        `The Learning plan includes ${LEARNING_COPY_FACTS.storage.en} for the files you upload to “Learning”: the PDFs, pictures and diagrams in your lessons, and videos once converted, in all their qualities. A video’s original file, kept for ${LEARNING_COPY_FACTS.sourceKeptDays} days for reprocessing, does not count, nor do video lessons from YouTube and other platforms. The center’s owner adds space with packs of “${LEARNING_COPY_FACTS.packName.en}”, and if the space fills up, nothing is deleted.`,
        link('أسعار الباقتين والمساحة الإضافية', 'Plan and extra storage prices', '/pricing')],
    ],
    faq: [
      ['هل «التعلّم» مشمول في الباقتين؟', 'لا. «التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية، ولا تشمله «الباقة الأساسية». وينتقل مالك المركز من «الباقة الأساسية» إلى «باقة التعلّم» من صفحة «اشتراك المركز» في أي يوم من الفترة المدفوعة، ويدفع فرق السعر بين الباقتين عن الأيام المتبقية منها فقط. تجد الأسعار في صفحة [الأسعار](/pricing).',
        'Is “Learning” in both plans?', 'No. “Learning” is included in the Learning plan and in the free trial, not in the Basic plan. The center owner moves from the Basic plan to the Learning plan on the “Center subscription” page on any day of the paid period, and pays the price difference for the days left in it only. The prices are on the [pricing page](/pricing).'],
      ['هل يستطيع الطالب تسجيل الفيديو؟', 'لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب.',
        'Can a student record a video?', 'Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder.'],
      ['ماذا يحدث لمقرراتي إذا عدت إلى «الباقة الأساسية»؟', 'يتوقف «التعلّم» لطلابك وفريقك من التجديد التالي دون أن يُحذف شيء، فتبقى المقررات والاختبارات والملفات محفوظة وتعود عند الترقية.',
        'What happens to my courses if I go back to the Basic plan?', '“Learning” stops for your students and staff from the next renewal, but nothing is deleted: courses, quizzes and files are kept and come back when you upgrade.'],
      ['من يرى بيانات الطالب في «التعلّم»؟', 'المركز هو المسؤول عن بيانات طلابه في «التعلّم»، والمنصة تعالجها نيابةً عنه. يرى الطالب تقدّمه ونتائجه، ويرى ولي الأمر تقدّم أبنائه ونتائجهم، ويرى المدرس طلاب مقرراته فقط.',
        'Who sees a student’s data in “Learning”?', 'The center is the controller of its students’ data in “Learning”, and the platform processes it on the center’s behalf. The student sees their own progress and results, guardians see their children’s, and a teacher sees only the students of their own courses.'],
    ],
    tryName: ['التعلّم الإلكتروني', 'online learning'],
    seo: ['التعلّم الإلكتروني لطلاب مركزك التعليمي', 'مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي في بوابة مركزك، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب، في باقة التعلّم.',
      'Online learning for your center’s students', 'Online courses, lessons and auto-graded quizzes in your portal, and encrypted videos that do not play outside the student’s account. In the Learning plan.'],
  },
  {
    slug: 'lms', key: 'lms', order: 10, mock: null,
    title: ['المنصة التعليمية', 'Learning platform'],
    lead: ['إذا كان لمركزك موقع تعليمي على tadreb.live، يشترك الطالب في دورة الشهر تلقائيًا بمجرد سداد ذلك الشهر، ويُلغى اشتراكه أو يُوقف إذا لم يعد الشهر مسددًا.',
      'If your center has a learning site on tadreb.live, a student is enrolled in the month’s course as soon as that month is paid, and removed or suspended if it stops being paid.'],
    rows: [
      ['ربط الدورات بالصفوف', 'لكل صف دراسي دورة لكل شهر، ويمكنك تخصيص دورة لمادة بعينها.', 'Courses mapped to grades', 'Every grade has a course for each month, and you can set a course for a single subject.'],
      ['حساب الطالب على المنصة', 'يتعرف النظام على حساب الطالب برقم محموله ثم برقم محمول ولي الأمر، ويمكنك إدخال رقم حساب المنصة يدويًا.',
        'The student’s platform account', 'The system finds the student’s account by their mobile number, then the guardian’s, and you can enter the platform account number by hand.'],
      ['متابعة كل اشتراك', 'صفحة «اشتراكات المنصة» تعرض حالة كل طالب: مشترك، أو قيد المزامنة، أو يحتاج إلى متابعة، مع «إعادة المحاولة» عند الحاجة.',
        'Every enrollment tracked', 'The “Platform subscriptions” page shows each student’s status: subscribed, syncing or needing attention, with a retry when needed.'],
      ['مفاتيحك محمية', 'يدخل كل مركز مفاتيح منصته بنفسه، ولا يظهر المفتاح السري بعد حفظه.', 'Your keys stay protected', 'Each center enters its own platform keys, and the secret key is never shown after it is saved.'],
    ],
    faq: [
      ['هل أحتاج إلى منصة على tadreb.live؟', 'نعم، هذه الميزة تعمل مع المنصات التعليمية على tadreb.live فقط.', 'Do I need a site on tadreb.live?', 'Yes. This feature works with learning sites on tadreb.live only.'],
      ['ماذا يحدث إذا أُلغيت دفعة الشهر؟', 'يُلغى اشتراك الطالب في دورة ذلك الشهر تلقائيًا، أو يُوقف إذا مضى على اشتراكه في الدورة أكثر من 7 أيام.',
        'What if the month’s payment is voided?', 'The student’s enrollment in that month’s course is removed automatically, or suspended once it is more than 7 days old.'],
    ],
    tryName: ['ربط المنصة التعليمية', 'the learning platform'],
    seo: ['ربط المنصة التعليمية على tadreb.live', 'اشتراك تلقائي للطالب في دورة الشهر على منصتك التعليمية في tadreb.live بمجرد سداد الشهر.',
      'Learning platform on tadreb.live', 'Students are enrolled in the month’s course on your tadreb.live learning site as soon as that month is paid.'],
  },
  {
    slug: 'roles', key: 'roles', order: 11, mock: null,
    title: ['الأدوار والصلاحيات', 'Roles and permissions'],
    lead: ['لكل مستخدم في مركزك دوره، ولكل دور ما يحتاجه فقط، من المالك حتى جهاز الحضور الذاتي.',
      'Every user at your center gets a role, and every role gets only what it needs, from the owner to the self check-in device.'],
    rows: [
      ['أدوار جاهزة', 'المالك، ومدير المركز، والسكرتير، والمحاسب، والمدرس، والمساعد، وجهاز الحضور الذاتي.', 'Ready-made roles', 'Owner, administrator, secretary, accountant, teacher, assistant and self check-in device.'],
      ['صلاحيات لكل شاشة', 'عرض، وإضافة، وتعديل، وحذف، واستيراد، وتصدير لكل شاشة، وصلاحيات خاصة مثل التحصيل والاسترداد وإرسال الرسائل. ويمكنك إنشاء أدوار جديدة.',
        'Permissions per screen', 'View, add, edit, delete, import and export on every screen, plus special permissions such as collecting payments, refunds and sending messages. You can also create your own roles.'],
      ['المدرس يرى مجموعاته فقط', 'يسجّل المدرس الحضور والدرجات لمجموعاته، ولا تظهر له المستحقات ولا المدفوعات في أي شاشة.',
        'Teachers see their own groups', 'Teachers take attendance and enter marks for their groups, and never see dues or payments on any screen.'],
      ['حساب لكل جهاز', 'حساب مستقل لكل شاشة استقبال، وحساب لجهاز الحضور الذاتي لا يفتح إلا صفحة الحضور الذاتي.',
        'An account per device', 'A separate account for each reception screen, and a self check-in account that can open only the self check-in page.'],
    ],
    faq: [
      ['كيف أضيف مستخدمًا؟', 'من «إعدادات المركز» ← «المستخدمون»؛ تظهر كلمة المرور مرة واحدة لترسلها إليه.',
        'How do I add a user?', 'From “Center settings” → “Users”; the password is shown once for you to send them.'],
      ['هل يمكن إيقاف حساب مؤقتًا؟', 'نعم، بـ«إيقاف الحساب»، ثم «تفعيل الحساب» متى أردت.', 'Can I suspend an account?', 'Yes, with “Disable account”, then “Enable account” whenever you like.'],
    ],
    tryName: ['الأدوار والصلاحيات', 'roles and permissions'],
    seo: ['الأدوار والصلاحيات', 'المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد، ولكل دور صلاحياته. المدرس يرى مجموعاته فقط دون المبالغ.',
      'Roles and permissions', 'Owner, administrator, secretary, accountant, teacher and assistant, each with its own permissions. Teachers see their groups, never the money.'],
  },
  {
    slug: 'import-export', key: 'importexport', order: 12, mock: null,
    title: ['الاستيراد والتصدير', 'Import and export'],
    lead: ['انقل بيانات مركزك من ملفات إكسل في دقائق، وصدّر أي قائمة بالتصفية التي تختارها.',
      'Move your center’s data over from Excel files in minutes, and export any list with the filters you choose.'],
    rows: [
      ['أربع خطوات واضحة', 'رفع الملف، وربط الأعمدة، والمراجعة، والانتهاء. ملف إكسل (.xlsx) أو CSV حتى 5 ميجابايت و10,000 صف.',
        'Four clear steps', 'Upload, match columns, review, done. An Excel (.xlsx) or CSV file of up to 5 MB and 10,000 rows.'],
      ['نموذج جاهز بالعربية', 'يتضمن الأعمدة بالعربية ومثالًا وقوائم اختيار جاهزة، ويربط النظام الأعمدة المعروفة تلقائيًا، ويمكنك حفظ الربط قالبًا لاستخدامه مرة أخرى.',
        'A ready-made Arabic template', 'With Arabic column names, an example row and ready drop-down lists. Known columns are matched automatically, and you can save your matching as a template to reuse.'],
      ['لا شيء يُحفظ قبل المراجعة', 'ترى الصفوف السليمة والصفوف التي بها أخطاء قبل الاستيراد، وتختار تحديث السجلات الموجودة أو تركها، وتنزّل الأخطاء في ملف إكسل لتصحيحها.',
        'Nothing is saved before you review it', 'You see the valid rows and the rows with errors before importing, choose whether existing records are updated or left alone, and download the errors as an Excel file to fix them.'],
      ['بحث وتصفية وتصدير في كل قائمة', 'تصفية وتجميع ومفضلة محفوظة، ثم تصدير القائمة كما تراها.',
        'Search, filter and export every list', 'Filters, grouping and saved favorites, then export the list exactly as you see it.'],
    ],
    faq: [
      ['ما صيغة التاريخ المقبولة؟', 'يوم/شهر/سنة أو سنة-شهر-يوم أو شهر/يوم/سنة؛ تختارها قبل المراجعة.',
        'Which date formats work?', 'Day/month/year, year-month-day or month/day/year; you pick it before the review.'],
      ['هل يمكن استيراد الصفوف السليمة فقط؟', 'نعم، أو إلغاء الاستيراد كله إن وُجد خطأ، حسب اختيارك.',
        'Can I import only the valid rows?', 'Yes, or cancel the whole import when any row has an error, as you prefer.'],
    ],
    tryName: ['الاستيراد والتصدير', 'import and export'],
    seo: ['استيراد الطلاب من إكسل والتصدير', 'انقل بيانات طلابك من ملف إكسل بنموذج عربي جاهز وربط للأعمدة ومراجعة قبل الحفظ، وصدّر أي قائمة.',
      'Import students from Excel, export any list', 'Move your students from Excel with a ready Arabic template, column matching and a review before saving, and export any list.'],
  },
  {
    slug: 'center-address', key: 'centeraddress', order: 13, mock: null,
    title: ['رابط خاص لكل مركز', 'An address for every center'],
    lead: ['يعمل مركزك على رابطه الخاص، مثل alnour.ecms.tadreb.live، وبقاعدة بيانات مستقلة لا يصل إليها أي مركز آخر.',
      'Your center runs on its own address, such as alnour.ecms.tadreb.live, with its own database that no other center can reach.'],
    rows: [
      ['رابط تختاره عند التسجيل', 'بالأحرف الإنجليزية، ويعمل فورًا بشهادة أمان (https).', 'An address you choose at sign-up', 'In English letters, working at once with a security certificate (https).'],
      ['قاعدة بيانات لكل مركز', 'بيانات طلابك ومدفوعاتك في قاعدة بيانات خاصة بمركزك، منفصلة تمامًا عن غيرها.',
        'A database per center', 'Your students and payments live in a database of their own, completely separate from everyone else’s.'],
      ['نطاقك الخاص', 'أضف نطاقك (مثل example.com)، وأنشئ سجلَّي DNS اللذين يظهران لك، ثم اضغط «تحقق»؛ ويبقى رابط المركز الأصلي يعمل دائمًا.',
        'Your own domain', 'Add your domain (such as example.com), create the two DNS records shown to you and press “Verify”; your original center address keeps working.'],
      ['نسيت الرابط؟', 'أدخل رقم محمولك في صفحة «نسيت رابط مركزك؟»، وبعد التحقق تظهر لك مراكزك.',
        'Forgot the address?', 'Enter your mobile number on the “Forgot your center’s address?” page; once verified, your centers are listed.'],
    ],
    faq: [
      ['هل يمكن تغيير رابط المركز لاحقًا؟', 'رابط المركز ثابت، ويمكنك إضافة نطاق خاص في أي وقت.', 'Can I change the center’s address later?', 'The center address is fixed; you can add your own domain at any time.'],
      ['هل تُحفظ نسخ احتياطية؟', 'نعم، نسخة احتياطية يومية لكل مركز.', 'Are there backups?', 'Yes, a daily backup of every center.'],
    ],
    tryName: ['ECMS Pro', 'ECMS Pro'],
    seo: ['رابط خاص وقاعدة بيانات لكل مركز', 'يعمل مركزك على رابطه الخاص وبقاعدة بيانات مستقلة ونسخ احتياطية يومية، ويمكنك ربط نطاقك الخاص.',
      'Its own address and database', 'Your center runs on its own address with its own database and daily backups, and you can connect your own domain.'],
  },
];

const FEATURE_CTA_LEAD = (): L => l('تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع.', 'A 14-day free trial with every feature, no payment details.');

/** «من داخل النظام» / «كيف يعمل، خطوة بخطوة» (FEATURE_SHOTS): a section per language, hidden in the other one. */
const HIDDEN_IN: Record<'ar' | 'en', { ar: boolean; en: boolean }> = { ar: { ar: false, en: true }, en: { ar: true, en: false } };

/** The framed screenshot (and its loop on the Arabic page) of a row: null when the manifest has not got it. */
function shotOf(m: SeedMedia, r: FeatureShots['rows'][number], lang: 'ar' | 'en') {
  const still = m.ref(`${r.shot}.${r.device}.${lang}`);
  if (!still) return null;
  const loop = lang === 'ar' && r.clip ? m.ref(`${r.clip}.${r.device}.ar`) : null;
  const poster = loop ? m.ref(`${r.clip}.poster.${r.device}.ar`) : null;
  return {
    media: (poster ?? still) as SiteMediaRef, clip: loop, frame: r.device === 'phone' ? 'phone' as const : 'browser' as const,
    framePath: r.device === 'phone' ? null : r.path || null,
  };
}

/** «3 و4. امسح…» → ['3 و4', 'امسح…'] */
function stepLabel(label: string): [string, string] {
  const m = /^([0-9][0-9 و–]*)\.\s+(.+)$/u.exec(label);
  if (!m) throw new Error(`cms seed: a how-to tab label without its step number: '${label}'`);
  return [m[1]!, m[2]!];
}

function shotSections(f: FeatureCopy, m: SeedMedia): { shots: SiteSection[]; how: SiteSection[] } {
  const fs = FEATURE_SHOTS[f.slug];
  if (!fs) return { shots: [], how: [] };
  const shots = (['ar', 'en'] as const).flatMap((lang) => {
    const items = fs.rows.flatMap((r) => {
      const shot = shotOf(m, r, lang);
      return shot ? [{ title: l(...r.title), text: l(...r.text), bullets: (r.bullets ?? []).map((b) => l(...b)), mock: null, link: null, before: noText(), ...shot }] : [];
    });
    return items.length ? [section(`f${f.key}shots${lang}`, 'feature-rows', 'alternate', {
      title: l('من داخل النظام', 'Inside the system'), subtitle: l(...fs.subtitle), items,
    }, { band: 'paper', hidden: HIDDEN_IN[lang] })] : [];
  });
  const how = !fs.how ? [] : (['ar', 'en'] as const).flatMap((lang) => {
    const h = fs.how!;
    const tabs = h.steps.flatMap((st) => {
      const media = m.ref(`${st.shot}.desk.${lang}`);
      // the step's number (the red ring's) leads the panel's title, not the tab: a tab label is a flex box, and the
      // number's <bdi> would stand apart from its dot
      const [noAr, labelAr] = stepLabel(st.label[0]);
      const [noEn, labelEn] = stepLabel(st.label[1]);
      return media ? [{
        label: l(labelAr, labelEn), title: l(`${noAr}. ${st.title[0]}`, `${noEn}. ${st.title[1]}`), text: l(...st.text), media, mock: null, icon: null, bullets: [],
        link: link('الدليل الكامل خطوة بخطوة', 'The full step-by-step guide', h.href), frame: 'browser' as const, framePath: st.path || null, clip: null,
      }] : [];
    });
    return tabs.length ? [section(`f${f.key}how${lang}`, 'product-tour', 'tabs', {
      title: l('كيف يعمل، خطوة بخطوة', 'How it works, step by step'),
      subtitle: l(`الخطوات الأولى من دليل «${h.guide[0]}» في مركز المساعدة، بأرقامها في الصور.`, `The first steps of the “${h.guide[1]}” guide in the help center, numbered as in the pictures.`),
      tabs,
    }, { band: 'ink', hidden: HIDDEN_IN[lang] })] : [];
  });
  return { shots, how };
}

function featurePage(f: FeatureCopy): SeedPage {
  const id = (s: string) => `f${f.key}${s}`;
  const title = l(...f.title);
  const build = (m: SeedMedia) => {
    const extra = shotSections(f, m);
    const hero = section(id('hero'), 'hero', f.mock ? 'mockup' : 'centered', {
      ...pageHero(title, l(...f.lead), START_TRIAL(), BOOK_DEMO(), f.isNew ? NEW_BADGE() : noText()),
      mock: f.mock,
    }, { band: 'paper' });
    // the details right under the hero, as in Phase 6; the real screens come after them (Phase 7): their pictures then
    // sit beyond the first screens a phone loads, so the hero's text stays the page's first paint (Lighthouse LCP)
    const rows = section(id('rows'), 'feature-rows', 'stacked', {
      title: noText(),
      subtitle: noText(),
      items: f.rows.map(([ta, xa, te, xe, more]) => ({ title: l(ta, te), text: l(xa, xe), bullets: [], media: null, mock: null, link: more ?? null, before: noText(), ...NO_SHOT() })),
    }, { band: 'white' });
    const faq = section(id('faq'), 'faq', 'accordion', {
      title: l('الأسئلة الشائعة', 'Frequently asked questions'),
      items: f.faq.map(([qA, aA, qE, aE]) => qa(qA, aA, qE, aE)),
      jsonLd: true,
      more: null,
    }, { band: extra.shots.length && !extra.how.length ? 'white' : 'paper' });
    const cta = section(id('cta'), 'cta-band', 'contrast', ctaBand(
      l(`جرّب ${f.tryName[0]} في مركزك`, `Try ${f.tryName[1]} at your center`),
      FEATURE_CTA_LEAD(),
    ));
    const og = m.optional(`og.feat.${f.slug}`);
    return { sections: [hero, rows, ...extra.shots, ...extra.how, faq, cta], seo: { ...seo(...f.seo), ogImageMediaId: og?.mediaId ?? null } };
  };
  return {
    slug: `features/${f.slug}`,
    kind: 'feature',
    title,
    nav: { header: false, footer: false, order: f.order },
    langs: ['ar', 'en'],
    legalVersion: null,
    ...withMedia(build),
  };
}

interface SoonCopy {
  slug: string;
  key: string;
  title: Pair;
  lead: Pair;
  /** what to use until it ships (Markdown) */
  meanwhile: Pair | null;
  seo: [string, string, string, string];
  order: number;
}

const SOON: SoonCopy[] = [
  {
    slug: 'desktop', key: 'desktop', order: 14,
    title: ['تطبيق سطح المكتب', 'Desktop app'],
    lead: ['نافذة مستقلة لنظام مركزك على أجهزة الكمبيوتر، تفتح على رابط مركزك مباشرة دون شريط المتصفح. نجهّز حاليًا إصدارات Windows وmacOS وLinux.',
      'Your center’s system in its own window on your computers, opening straight to your center’s address without the browser bar. Windows, macOS and Linux versions are being prepared.'],
    meanwhile: ['**حتى يصدر:** يعمل ECMS Pro في أي متصفح حديث، وتعمل شاشة الاستقبال وجهاز الحضور الذاتي بوضع ملء الشاشة.',
      '**Until then:** ECMS Pro runs in any modern browser, and the reception screen and the self check-in device run full screen.'],
    seo: ['تطبيق سطح المكتب (قريبًا)', 'نافذة مستقلة لنظام مركزك على Windows وmacOS وLinux. قريبًا.',
      'Desktop app (coming soon)', 'Your center’s system in its own window on Windows, macOS and Linux. Coming soon.'],
  },
];

/** «أخبرني عند الإصدار»: the contact form (one red button: the page's own action). */
const NOTIFY_ME = () => link('أخبرني عند الإصدار', 'Tell me when it ships', '/contact');

function soonPage(s: SoonCopy): SeedPage {
  const id = (x: string) => `f${s.key}${x}`;
  const title = l(...s.title);
  const sections: SiteSection[] = [
    section(id('hero'), 'hero', 'centered', pageHero(title, l(...s.lead), NOTIFY_ME(), null, l('قريبًا', 'Coming soon')), { band: 'paper' }),
  ];
  if (s.meanwhile) sections.push(section(id('meanwhile'), 'rich-text', 'narrow', { body: l(...s.meanwhile) }, { band: 'white' }));
  sections.push(section(id('cta'), 'cta-band', 'contrast', ctaBand(l('جرّب ECMS Pro في مركزك', 'Try ECMS Pro at your center'), FEATURE_CTA_LEAD())));
  return {
    slug: `features/${s.slug}`,
    kind: 'feature',
    title,
    nav: { header: false, footer: false, order: s.order },
    langs: ['ar', 'en'],
    legalVersion: null,
    ...withMedia((m) => ({ sections, seo: { ...seo(...s.seo), ogImageMediaId: m.optional(`og.feat.${s.slug}`)?.mediaId ?? null } })),
  };
}

/* ------------------------------------------------------------------ the overview */

/** An overview card: the title is the link to the feature page; a Phase 3–5 feature carries the «جديد» badge. */
const card = (icon: string, slug: string, title: Pair, text: Pair, isNew = false) => ({
  icon, title: l(...title), text: l(...text), link: { label: l(...title), href: `/features/${slug}` }, bullets: [],
  ...(isNew ? { badge: NEW_BADGE() } : {}),
});
const group = (id: string, title: L, items: ReturnType<typeof card>[], band: 'white' | 'paper', columns: 2 | 3 = 3) =>
  section(id, 'feature-grid', 'cards', { title, subtitle: noText(), columns, items }, { band });

const overview: SeedPage = {
  slug: 'features',
  kind: 'features',
  title: l('المزايا', 'Features'),
  nav: { header: true, footer: true, order: 1 },
  langs: ['ar', 'en'],
  legalVersion: null,
  doc: {
    sections: [
      section('featureshero', 'hero', 'centered', pageHero(
        l('كل مزايا ECMS Pro', 'Every ECMS Pro feature'),
        l('كل ما يحتاجه المركز التعليمي من الحضور حتى رسالة ولي الأمر وموقع المركز، في كلتا الباقتين ودون رسوم على عدد الطلاب.',
          'Everything an education center needs, from attendance to the parent’s message and the center’s website, in both plans and with no per-student fees.'),
        START_TRIAL(), BOOK_DEMO(),
      ), { band: 'paper' }),
      group('featuresnew', l('الجديد', 'New'), [
        card('message-circle', 'whatsapp-business', ['واتساب للأعمال', 'WhatsApp Business'],
          ['رسائل المركز من رقمه مباشرة، بحالة التسليم والقراءة.', 'The center’s messages from its own number, with delivered and read ticks.'], true),
        card('messages-square', 'whatsapp-chat', ['محادثات واتساب', 'WhatsApp chats'],
          ['ردود أولياء الأمور في صندوق واحد لفريقك.', 'Parents’ replies in one inbox for your team.'], true),
        card('globe', 'center-website', ['موقع المركز', 'Center website'],
          ['موقع عام لمركزك تحرره بنفسك، بمواعيد المجموعات ونموذج تسجيل.', 'A public site you edit yourself, with group schedules and a sign-up form.'], true),
        card('smartphone', 'portal', ['بوابة الطلاب وأولياء الأمور', 'Student and guardian portal'],
          ['دخول برقم المحمول لمتابعة الحضور والدرجات.', 'Sign in with a mobile number to follow attendance and marks.'], true),
      ], 'white', 2),
      group('featuresdaily', l('العمل اليومي', 'Day to day'), [
        card('clipboard-check', 'attendance', ['الحضور والحضور الذاتي', 'Attendance and self check-in'], ['كشف لكل حصة، ومسح البطاقة عند الباب.', 'A register for every session, and card scans at the door.']),
        card('scan-line', 'reception', ['شاشة الاستقبال والإيصالات', 'Reception screen and receipts'], ['بحث وتحصيل وطباعة إيصال حراري في ثوانٍ.', 'Find, collect and print a thermal receipt in seconds.']),
        card('banknote', 'payments', ['المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds'],
          ['خطط دفع مرنة، ورصيد ومتأخرات محسوبة دائمًا.', 'Flexible plans, with credit and overdue amounts always up to date.']),
      ], 'paper'),
      // Phase 10: «التعلّم» (the Learning plan only, as its card says) beside the tadreb.live connection, two by two
      group('featuresfamilies', l('الطلاب وأولياء الأمور', 'Students and parents'), [
        card('graduation-cap', 'marks', ['الدرجات ونتائج واتساب', 'Marks and WhatsApp results'], ['تسميع وواجب واختبارات، ورابط نتائج لكل طالب.', 'Recitation, homework and exams, with a results link for every student.']),
        card('bell', 'reminders', ['رسائل التذكير والإشعارات', 'Reminders and notifications'], ['رسائل جاهزة لأولياء الأمور، وتنبيهات فورية لفريقك.', 'Ready messages for parents, live alerts for your team.']),
        card('presentation', 'learning', ['التعلّم الإلكتروني', 'Online learning'],
          ['في باقة التعلّم: مقررات ودروس واختبارات إلكترونية في بوابة المركز، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب.',
            'In the Learning plan: online courses, lessons and quizzes in the center’s portal, and encrypted videos that do not play outside the student’s account.'], true),
        card('book-open', 'lms', ['المنصة التعليمية', 'Learning platform'],
          ['اشتراك تلقائي في دورة الشهر على tadreb.live عند السداد.', 'Automatic enrollment in the month’s course on tadreb.live once it is paid.']),
      ], 'white', 2),
      group('featuresadmin', l('الإدارة', 'Running the center'), [
        card('shield-check', 'roles', ['الأدوار والصلاحيات', 'Roles and permissions'], ['لكل مستخدم ما يحتاجه فقط.', 'Every user gets exactly what they need.']),
        card('file-spreadsheet', 'import-export', ['الاستيراد والتصدير', 'Import and export'], ['انقل بياناتك من إكسل، وصدّر أي قائمة.', 'Bring your data from Excel and export any list.']),
        card('globe', 'center-address', ['رابط خاص لكل مركز', 'An address for every center'],
          ['رابط وقاعدة بيانات مستقلة، ونطاق خاص إن أردت.', 'Its own address and database, and your own domain if you want one.']),
      ], 'paper'),
      group('featuressoon', l('قريبًا', 'Coming soon'), [
        card('monitor', 'desktop', ['تطبيق سطح المكتب', 'Desktop app'], ['نافذة مستقلة لنظامك على الكمبيوتر.', 'Your system in its own window on a computer.']),
      ], 'white'),
      section('featurescta', 'cta-band', 'contrast', ctaBand(l('جرّب ECMS Pro في مركزك', 'Try ECMS Pro at your center'), FEATURE_CTA_LEAD())),
    ],
    seo: seo(
      'مزايا نظام إدارة المراكز التعليمية',
      'حضور وغياب الطلاب بالبطاقة، والتحصيل والإيصالات، ورسائل واتساب لأولياء الأمور من رقم مركزك، وموقع المركز وبوابة أولياء الأمور، في كلتا الباقتين.',
      'Features for running an education center',
      'Card attendance, payments and receipts, WhatsApp messages to parents from your own number, a center website and a parent portal, in both plans.',
    ),
  },
};

export const FEATURE_PAGES: SeedPage[] = [overview, ...FEATURES.map(featurePage), ...SOON.map(soonPage)];
