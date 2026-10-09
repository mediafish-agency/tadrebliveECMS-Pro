/**
 * «المزايا»: the overview (`/features`) and one page per feature (`/features/<slug>`), with the copy of
 * docs/design/copy/features.md (which mirrors this file). Every claim is in the shipped product; the desktop app, the
 * center website (Phase 3) and the student and parent portal (Phase 4) are marked «قريبًا» and never sold as available.
 *
 * A feature page: `hero` (`mockup` with the feature's mock screen, `centered` when it has none), `feature-rows`
 * (`stacked`, four blocks; five for the reception screen), `faq` (two questions, FAQPage JSON-LD), `cta-band`. A «قريبًا» page: `hero` with the «قريبًا»
 * eyebrow and «أخبرني عند الإصدار» (the contact form), what to use until then when there is something, `cta-band`.
 */
import type { L, MockScreen, SiteSection } from '@ecms/shared';
import { BOOK_DEMO, START_TRIAL, ctaBand, l, link, noText, pageHero, qa, section, seo } from '../kit.js';
import type { SeedPage } from '../types.js';

type Pair = [string, string];

interface FeatureCopy {
  /** the page slug after `features/` and the section-id prefix */
  slug: string;
  key: string;
  title: Pair;
  lead: Pair;
  mock: MockScreen | null;
  /** the blocks (four; five for the reception screen): [titleAr, textAr, titleEn, textEn] */
  rows: [string, string, string, string][];
  /** two questions: [qAr, aAr, qEn, aEn] */
  faq: [string, string, string, string][];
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
    ],
    tryName: ['الحضور والحضور الذاتي', 'attendance and self check-in'],
    seo: ['الحضور والحضور الذاتي بالبطاقة', 'كشف حضور لكل حصة بأربع حالات واختصارات لوحة المفاتيح، وجهاز حضور ذاتي عند الباب يمسح عليه الطالب بطاقته.',
      'Attendance and card self check-in', 'A register for every session with four statuses and keyboard shortcuts, and a self check-in device where students scan their own card.'],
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
      ['إرسال الدرجات عبر واتساب', 'بعد الحصة أو بعد نشر النتائج، رسالة جاهزة إلى ولي الأمر وأخرى إلى الطالب، و«إرسال للتالي» يمرّ على الجميع بضغطة لكل رسالة. ويرسل المدرس رسائل مجموعاته بنفسه.',
        'Marks on WhatsApp', 'After a session or once results are published, a ready message to the parent and another to the student, and “Send the next one” walks through everyone one tap at a time. Teachers send their own groups’ messages.'],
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
    lead: ['رسائل واتساب جاهزة لأولياء الأمور بالغياب والمستحقات، وإشعارات لفريقك بما يحدث في المركز.',
      'Ready WhatsApp messages to parents about absences and dues, and notifications for your team about what happens at the center.'],
    rows: [
      ['رسائل الغياب والمستحقات', 'صفحة «رسائل واتساب» تعرض الغائبين في كل يوم والطلاب المستحق عليهم، ومع كل صف رسالة رسمية جاهزة. كل ضغطة تفتح محادثة ولي أمر واحد، و«إرسال إلى التالي» تمرّ على الباقين.',
        'Absence and dues messages', 'The “WhatsApp reminders” page lists each day’s absences and the students who owe money, each with a formal message ready. Every tap opens one parent’s chat, and “Send the next one” walks through the rest.'],
      ['نصوص تعدّلها بنفسك', 'ستة قوالب: الغياب، والمستحقات، ودرجات الحصة لولي الأمر وللطالب، ونتيجة الاختبار لولي الأمر وللطالب، بمتغيرات مثل اسم الطالب والمجموعة والمبلغ.',
        'Text you edit yourself', 'Six templates: absence, dues, session marks to the parent and to the student, and exam results to the parent and to the student, with fields such as the student’s name, the group and the amount.'],
      ['سجل لكل رسالة', 'يُسجَّل كل ما أُرسل ومَن أرسله ومتى، ويتخطى «إرسال إلى التالي» مَن وصلته رسالته، فلا يُرسل التذكير نفسه مرتين دون قصد.',
        'A log of every message', 'Every message sent is logged with who sent it and when, and “Send the next one” skips anyone already messaged, so no reminder goes twice by mistake.'],
      ['إشعارات فورية', 'جرس الإشعارات يعرض كل تحصيل وأحداث المجموعات لحظة وقوعها، وملخص الغياب بعد كل حصة، وملخصًا يوميًا بالمتأخرات، مع تنبيهات سطح المكتب إن أردت، وإعلانات يرسلها المركز إلى فريقه.',
        'Live notifications', 'The bell shows every payment and group event as it happens, an absence summary after each session and a daily overdue summary, with optional desktop alerts, plus announcements the center sends to its team.'],
    ],
    faq: [
      ['هل تُرسل الرسائل تلقائيًا؟', 'لا. تُرسل من واتساب الموظف بضغطة لكل رسالة؛ فيبقى رقم المركز هو المرسل.',
        'Are messages sent automatically?', 'No. They go from the staff member’s WhatsApp, one tap per message, so the center’s own number is the sender.'],
      ['هل يرسل المدرس رسائل المستحقات؟', 'لا؛ يرسل المدرس رسائل الغياب والدرجات لمجموعاته فقط.',
        'Do teachers send dues reminders?', 'No. Teachers send absence and marks messages for their own groups only.'],
    ],
    tryName: ['رسائل التذكير والإشعارات', 'reminders and notifications'],
    seo: ['رسائل التذكير والإشعارات', 'رسائل واتساب جاهزة لأولياء الأمور بالغياب والمستحقات تعدّل نصوصها بنفسك، وإشعارات فورية لفريق المركز.',
      'Reminders and notifications', 'Ready WhatsApp messages to parents about absences and dues, with text you edit, and live notifications for your center’s team.'],
  },
  {
    slug: 'lms', key: 'lms', order: 6, mock: null,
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
    slug: 'roles', key: 'roles', order: 7, mock: null,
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
      ['هل يمكن إيقاف حساب مؤقتًا؟', 'نعم، بـ«إيقاف الحساب»، ثم «تفعيل الحساب» متى أردت.', 'Can I suspend an account?', 'Yes, with “Deactivate account”, and reactivate it whenever you like.'],
    ],
    tryName: ['الأدوار والصلاحيات', 'roles and permissions'],
    seo: ['الأدوار والصلاحيات', 'المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد، ولكل دور صلاحياته. المدرس يرى مجموعاته فقط دون المبالغ.',
      'Roles and permissions', 'Owner, administrator, secretary, accountant, teacher and assistant, each with its own permissions. Teachers see their groups, never the money.'],
  },
  {
    slug: 'import-export', key: 'importexport', order: 8, mock: null,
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
    slug: 'center-address', key: 'centeraddress', order: 9, mock: null,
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

function featurePage(f: FeatureCopy): SeedPage {
  const id = (s: string) => `f${f.key}${s}`;
  const title = l(...f.title);
  const hero = section(id('hero'), 'hero', f.mock ? 'mockup' : 'centered', {
    ...pageHero(title, l(...f.lead), START_TRIAL(), BOOK_DEMO()),
    mock: f.mock,
  }, { band: 'paper' });
  const rows = section(id('rows'), 'feature-rows', 'stacked', {
    title: noText(),
    subtitle: noText(),
    items: f.rows.map(([ta, xa, te, xe]) => ({ title: l(ta, te), text: l(xa, xe), bullets: [], media: null, mock: null, link: null, before: noText() })),
  }, { band: 'white' });
  const faq = section(id('faq'), 'faq', 'accordion', {
    title: l('الأسئلة الشائعة', 'Frequently asked questions'),
    items: f.faq.map(([qA, aA, qE, aE]) => qa(qA, aA, qE, aE)),
    jsonLd: true,
    more: null,
  }, { band: 'paper' });
  const cta = section(id('cta'), 'cta-band', 'contrast', ctaBand(
    l(`جرّب ${f.tryName[0]} في مركزك`, `Try ${f.tryName[1]} at your center`),
    FEATURE_CTA_LEAD(),
  ));
  return {
    slug: `features/${f.slug}`,
    kind: 'feature',
    title,
    nav: { header: false, footer: false, order: f.order },
    langs: ['ar', 'en'],
    legalVersion: null,
    doc: { sections: [hero, rows, faq, cta], seo: seo(...f.seo) },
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
    slug: 'desktop', key: 'desktop', order: 10,
    title: ['تطبيق سطح المكتب', 'Desktop app'],
    lead: ['نافذة مستقلة لنظام مركزك على أجهزة الكمبيوتر، تفتح على رابط مركزك مباشرة دون شريط المتصفح. نجهّز حاليًا إصدارات Windows وmacOS وLinux.',
      'Your center’s system in its own window on your computers, opening straight to your center’s address without the browser bar. Windows, macOS and Linux versions are being prepared.'],
    meanwhile: ['**حتى يصدر:** يعمل ECMS Pro في أي متصفح حديث، وتعمل شاشة الاستقبال وجهاز الحضور الذاتي بوضع ملء الشاشة.',
      '**Until then:** ECMS Pro runs in any modern browser, and the reception screen and the self check-in device run full screen.'],
    seo: ['تطبيق سطح المكتب (قريبًا)', 'نافذة مستقلة لنظام مركزك على Windows وmacOS وLinux. قريبًا.',
      'Desktop app (coming soon)', 'Your center’s system in its own window on Windows, macOS and Linux. Coming soon.'],
  },
  {
    slug: 'center-website', key: 'centerwebsite', order: 11, meanwhile: null,
    title: ['موقع المركز', 'Center website'],
    lead: ['موقع عام لمركزك تنشئه وتحرره بنفسك من النظام: المجموعات ومواعيدها، والمدرسون، ونموذج تسجيل يصل إليك طلبًا جديدًا. بأربعة تصاميم جاهزة، وعلى رابط مركزك أو نطاقك الخاص.',
      'A public site for your center that you build and edit yourself in the system: groups and their schedules, teachers, and a sign-up form that reaches you as a new inquiry. Four ready designs, on your center’s address or your own domain.'],
    seo: ['موقع المركز (قريبًا)', 'موقع عام لمركزك تحرره بنفسك، بمواعيد المجموعات والمدرسين ونموذج تسجيل. قريبًا.',
      'Center website (coming soon)', 'A public website you edit yourself, with group schedules, teachers and a sign-up form. Coming soon.'],
  },
  {
    slug: 'portal', key: 'portal', order: 12, meanwhile: null,
    title: ['بوابة الطلاب وأولياء الأمور', 'Student and parent portal'],
    lead: ['يدخل ولي الأمر برقم محموله ورمز تأكيد يصله عبر واتساب، فيتابع حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم في مكان واحد. يفعّلها المركز متى أراد.',
      'Parents sign in with their mobile number and a confirmation code sent on WhatsApp to follow their children’s attendance, marks, results and schedule in one place. Each center turns it on when it is ready.'],
    seo: ['بوابة الطلاب وأولياء الأمور (قريبًا)', 'يتابع ولي الأمر حضور أبنائه ودرجاتهم ونتائجهم بدخول برقم المحمول. قريبًا.',
      'Student and parent portal (coming soon)', 'Parents follow their children’s attendance, marks and results by signing in with their mobile number. Coming soon.'],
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
    doc: { sections, seo: seo(...s.seo) },
  };
}

/* ------------------------------------------------------------------ the overview */

/** An overview card: the title is the link to the feature page. */
const card = (icon: string, slug: string, title: Pair, text: Pair) => ({
  icon, title: l(...title), text: l(...text), link: { label: l(...title), href: `/features/${slug}` }, bullets: [],
});
const group = (id: string, title: L, items: ReturnType<typeof card>[], band: 'white' | 'paper') =>
  section(id, 'feature-grid', 'cards', { title, subtitle: noText(), columns: 3, items }, { band });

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
        l('كل ما يحتاجه المركز التعليمي من الحضور حتى رسالة ولي الأمر، في باقة واحدة ودون إضافات مدفوعة.',
          'Everything an education center needs, from attendance to the parent’s message, in one plan with no paid add-ons.'),
        START_TRIAL(), BOOK_DEMO(),
      ), { band: 'paper' }),
      group('featuresdaily', l('العمل اليومي', 'Day to day'), [
        card('clipboard-check', 'attendance', ['الحضور والحضور الذاتي', 'Attendance and self check-in'], ['كشف لكل حصة، ومسح البطاقة عند الباب.', 'A register for every session, and card scans at the door.']),
        card('scan-line', 'reception', ['شاشة الاستقبال والإيصالات', 'Reception screen and receipts'], ['بحث وتحصيل وطباعة إيصال حراري في ثوانٍ.', 'Find, collect and print a thermal receipt in seconds.']),
        card('banknote', 'payments', ['المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds'],
          ['خطط دفع مرنة، ورصيد ومتأخرات محسوبة دائمًا.', 'Flexible plans, with credit and overdue amounts always up to date.']),
      ], 'white'),
      group('featuresfamilies', l('الطلاب وأولياء الأمور', 'Students and parents'), [
        card('graduation-cap', 'marks', ['الدرجات ونتائج واتساب', 'Marks and WhatsApp results'], ['تسميع وواجب واختبارات، ورابط نتائج لكل طالب.', 'Recitation, homework and exams, with a results link for every student.']),
        card('bell', 'reminders', ['رسائل التذكير والإشعارات', 'Reminders and notifications'], ['رسائل جاهزة لأولياء الأمور، وتنبيهات فورية لفريقك.', 'Ready messages for parents, live alerts for your team.']),
        card('book-open', 'lms', ['المنصة التعليمية', 'Learning platform'],
          ['اشتراك تلقائي في دورة الشهر على tadreb.live عند السداد.', 'Automatic enrollment in the month’s course on tadreb.live once it is paid.']),
      ], 'paper'),
      group('featuresadmin', l('الإدارة', 'Running the center'), [
        card('shield-check', 'roles', ['الأدوار والصلاحيات', 'Roles and permissions'], ['لكل مستخدم ما يحتاجه فقط.', 'Every user gets exactly what they need.']),
        card('file-spreadsheet', 'import-export', ['الاستيراد والتصدير', 'Import and export'], ['انقل بياناتك من إكسل، وصدّر أي قائمة.', 'Bring your data from Excel and export any list.']),
        card('globe', 'center-address', ['رابط خاص لكل مركز', 'An address for every center'],
          ['رابط وقاعدة بيانات مستقلة، ونطاق خاص إن أردت.', 'Its own address and database, and your own domain if you want one.']),
      ], 'white'),
      group('featuressoon', l('قريبًا', 'Coming soon'), [
        card('monitor', 'desktop', ['تطبيق سطح المكتب', 'Desktop app'], ['نافذة مستقلة لنظامك على الكمبيوتر.', 'Your system in its own window on a computer.']),
        card('layout-template', 'center-website', ['موقع المركز', 'Center website'],
          ['موقع عام لمركزك تحرره بنفسك، بمواعيد المجموعات ونموذج تسجيل.', 'A public site you edit yourself, with group schedules and a sign-up form.']),
        card('users', 'portal', ['بوابة الطلاب وأولياء الأمور', 'Student and parent portal'],
          ['دخول برقم المحمول لمتابعة الحضور والدرجات.', 'Sign in with a mobile number to follow attendance and marks.']),
      ], 'paper'),
      section('featurescta', 'cta-band', 'contrast', ctaBand(l('جرّب ECMS Pro في مركزك', 'Try ECMS Pro at your center'), FEATURE_CTA_LEAD())),
    ],
    seo: seo(
      'مزايا نظام إدارة المراكز التعليمية',
      'الحضور الذاتي، وشاشة الاستقبال والإيصالات، والأقساط والاسترداد، والدرجات ورسائل واتساب، والأدوار والصلاحيات، في باقة واحدة.',
      'Features for running an education center',
      'Self check-in, the reception screen and receipts, installments and refunds, marks and WhatsApp messages, roles and permissions, all in one plan.',
    ),
  },
};

export const FEATURE_PAGES: SeedPage[] = [overview, ...FEATURES.map(featurePage), ...SOON.map(soonPage)];
