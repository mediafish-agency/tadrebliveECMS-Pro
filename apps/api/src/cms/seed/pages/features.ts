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
import { AUDIENCE_CARDS } from './audiences.js';
import { tourVideoSections } from './tour-video.js';
import type { SeedMedia } from '../media/types.js';
import { LEARNING_COPY_FACTS } from '../plans.js';
import type { SeedPage } from '../types.js';
import { FEATURE_SHOTS, type FeatureShots } from './feature-shots.js';

type Pair = [string, string];

interface FeatureCopy {
  /** the page slug after `features/` and the section-id prefix */
  slug: string;
  key: string;
  /** the page's name: its breadcrumb, the overview card and «جرّب …»'s neighbours */
  title: Pair;
  /**
   * SEO-D (docs/design/copy/seo-keywords.md §6): the hero's h1 when it says more than the name — the page's primary search
   * term in words a visitor reads (the title stays the short name of the breadcrumb)
   */
  h1?: Pair;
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
  /**
   * SEO-D (docs/design/copy/seo-keywords.md §8): the tag of the blog's guides on this page's subject — «مقالات ذات صلة», the
   * newest three (`blog-latest`) before the closing band. One word: the site keeps only one-word tags (site/store.ts).
   */
  related: string;
  seo: [string, string, string, string];
  order: number;
}

const FEATURES: FeatureCopy[] = [
  {
    slug: 'attendance', key: 'attendance', order: 1, mock: 'attendance',
    title: ['الحضور والحضور الذاتي', 'Attendance and self check-in'],
    h1: ['برنامج حضور وغياب الطلاب والحضور الذاتي', 'Student attendance and self check-in'],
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
      ['سجل الحضور', 'كل تسجيل حضور في المركز في قائمة واحدة: التاريخ والمجموعة والطالب والحالة، ووقت الحضور ومن سجّله ودرجتا التسميع والواجب إن أردت. صفِّها باليوم أو الأسبوع أو الشهر، أو بالغياب أو التأخير أو «حضر في مجموعة أخرى»، وجمّعها حسب المجموعة أو الطالب أو المدرس، وصدّر النتيجة إلى إكسل.',
        'The attendance log', 'Every attendance record of the center in one list: date, group, student and status, plus the check-in time, who recorded it and the recitation and homework marks if you want them. Filter it by day, week or month, or by absences, lateness or “Attended in another group”, group it by group, student or teacher, and export the result to Excel.'],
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
    related: 'attendance',
    seo: ['برنامج حضور وغياب الطلاب بالبطاقة وQR', 'كشف حضور وغياب لكل حصة بأربع حالات، ومسح بطاقة الطالب برمز QR أو الرمز الشريطي، وجهاز حضور ذاتي عند الباب، وسجل حضور تصفّيه وتصدّره إلى إكسل.',
      'Student attendance system with QR cards', 'A register for every session with four statuses, student cards with a QR code and a barcode, a self check-in device at the door, and a log you can export.'],
  },
  {
    slug: 'reception', key: 'reception', order: 2, mock: 'pos',
    title: ['شاشة الاستقبال والإيصالات', 'Reception screen and receipts'],
    h1: ['شاشة الاستقبال وطباعة إيصالات الطلاب', 'The front desk screen and student receipts'],
    lead: ['شاشة واحدة لموظف الاستقبال: يمسح بطاقة الطالب، فيرى حصصه ومستحقاته، ويحصّل ويطبع الإيصال ويسجّل الحضور والدرجات دون أن يغادرها.',
      'One screen for the front desk: scan a student’s card to see their sessions and dues, then collect, print the receipt and record attendance and marks without leaving it.'],
    rows: [
      ['ابحث بأي طريقة', 'امسح البطاقة، أو اكتب الكود أو الاسم أو رقم المحمول أو الرقم القومي. تعمل الشاشة حتى لو كانت لغة لوحة المفاتيح عربية.',
        'Find a student any way', 'Scan the card, or type the code, name, mobile number or national ID. It works even when the keyboard is set to Arabic.'],
      ['حصّل في ثوانٍ', 'لوحة أرقام كبيرة، ومبالغ سريعة («المستحق» و«إجمالي المفتوح»)، وطرق الدفع التي يقبلها مركزك مثل النقد وفودافون كاش وإنستاباي. ترى قبل التحصيل «الباقي بعد الدفع»، وتذهب أي زيادة إلى رصيد الطالب.',
        'Collect in seconds', 'A large keypad, quick amounts (“Due” and “Total open”) and the payment methods your center accepts, such as cash, Vodafone Cash and InstaPay. Before you collect you see what remains after the payment, and any extra goes to the student’s credit.'],
      ['إيصال حراري يُطبع فورًا', 'على طابعة 80 مم أو 58 مم أو على ورق A5، دون نافذة الطباعة عند تجهيز المتصفح بوضع الطباعة الصامتة. كل إيصال مرقّم، ويحمل رمز QR يفتح نسخة الإيصال على هاتف الطالب أو ولي الأمر.',
        'A thermal receipt, printed at once', 'On an 80 mm or 58 mm printer or on A5 paper, with no print dialog once the browser is set up for silent printing. Every receipt is numbered and carries a QR code that opens a copy on the student’s or parent’s phone.'],
      ['ملخص اليوم', 'يرى كل موظف ما حصّله اليوم بطرق الدفع، والمسترد والصافي وأرقام الإيصالات، ويطبعه عند الإغلاق ليوقّع المستلم.',
        'Today’s summary', 'Each staff member sees what they collected today by payment method, with refunds, the net and the receipt numbers, and prints it at closing for the receiver to sign.'],
      ['تبويب لكل عمل', 'بعد مسح البطاقة: «تحصيل»، و«الحضور» لتسجيل حضور الطالب في حصة اليوم أو تغييره إلى متأخر أو إضافته إلى حصة مجموعة أخرى، و«التسميع والواجب» بعد تسجيل حضوره، و«الاختبارات» لدرجته في اختبارات مجموعاته خلال آخر 21 يومًا، مع «غائب» وملاحظة. ويرى كل موظف التبويبات التي تسمح بها صلاحياته.',
        'A tab for every task', 'After the scan: “Collect”, “Attendance” to check the student in to today’s session, change them to late or add them to another group’s session, “Recitation & homework” once they are checked in, and “Exams” for their score in their groups’ exams of the last 21 days, with “Absent” and a note. Each staff member sees the tabs their permissions allow.',
        link('دليل تبويبات شاشة الاستقبال', 'The reception screen’s tabs', '/help/reception/reception-tabs')],
      // 2026-10-29: «مسح بالكاميرا» (shared/camera-scan: QR / Code 128 cards, EAN / UPC / Code 128 books; https; the scan bar and «الكتب»)
      ['مسح بالكاميرا دون قارئ', 'لا يوجد قارئ رموز؟ اضغط «مسح بالكاميرا» بجوار خانة البحث ووجّه كاميرا الهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول إلى بطاقة الطالب، فيقرأ رمز QR أو الرمز الشريطي ويفتح بطاقته. ويقرأ في تبويب «الكتب» الرموز الشريطية للكتب. وتبدّل بين الكاميرات، وتشغّل الكشاف إن كان في الجهاز، على رابط المركز الآمن في أحدث إصدار من Chrome أو Safari.',
        'Scan with the camera, no scanner', 'No scanner? Press “Scan with camera” beside the search box and point the camera of a phone, a tablet or a laptop at the student’s card: it reads the QR code or the barcode and opens their card. In the “Books” tab it reads the books’ barcodes too. You switch between cameras and turn the torch on where the device has one, on the center’s secure link in a current Chrome or Safari.'],
    ],
    faq: [
      ['ماذا لو انقطع الاتصال أثناء التحصيل؟', 'تحتفظ الشاشة بالعملية حتى تتأكد من تسجيلها، فلا تُسجَّل الدفعة مرتين.',
        'What if the connection drops while collecting?', 'The screen keeps the payment until it confirms it was recorded, so it is never recorded twice.'],
      ['هل يمكن إعادة طباعة إيصال؟', 'نعم، من الشاشة نفسها أو من صفحة الطالب.', 'Can I reprint a receipt?', 'Yes, from the reception screen or the student’s page.'],
      ['هل أحتاج إلى طابعة حرارية؟', 'لا. يُطبع الإيصال على ورق A5 بطابعة عادية أيضًا، والطابعة الحرارية 80 مم أو 58 مم أسرع عند الاستقبال.',
        'Do I need a thermal printer?', 'No. Receipts also print on A5 paper on an office printer; an 80 mm or 58 mm thermal printer is faster at the front desk.'],
      ['هل أحتاج إلى قارئ رموز؟', 'لا. اضغط «مسح بالكاميرا» لتقرأ البطاقة بكاميرا الجهاز، أو اكتب الكود أو الاسم أو رقم المحمول، والقارئ يجعل المسح أسرع في وقت الزحام.',
        'Do I need a scanner?', 'No. Press “Scan with camera” to read the card with the device’s camera, or type the code, name or mobile number; a scanner just makes it faster at busy times.'],
    ],
    tryName: ['شاشة الاستقبال', 'the reception screen'],
    related: 'الاستقبال',
    seo: ['برنامج طباعة إيصالات الطلاب وشاشة الاستقبال', 'امسح بطاقة الطالب بقارئ الرموز أو بالكاميرا فترى حصصه ومستحقاته، وحصّل بطريقة الدفع التي يقبلها مركزك، واطبع إيصالًا حراريًا مرقّمًا برمز QR، وراجع ملخص اليوم.',
      'Front desk screen and student receipt printing', 'Scan a student’s card to see their sessions and dues, collect by the methods you accept, print a numbered thermal receipt with a QR code, and close the day.'],
  },
  {
    slug: 'payments', key: 'payments', order: 3, mock: 'student-account',
    title: ['المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds'],
    h1: ['تحصيل رسوم الطلاب: المدفوعات والأقساط والاسترداد', 'Student fees: payments, installments and refunds'],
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
    related: 'payments',
    seo: ['برنامج تحصيل رسوم الطلاب والأقساط', 'خطط دفع شهرية وبالحصة وبالأقساط، وشهور تُضاف تلقائيًا، ومستحقات ومتأخرات ورصيد محسوبة لكل طالب، واسترداد بإيصال خاص. والمدرس لا يرى أي مبالغ.',
      'Tuition fee management: plans, dues, refunds', 'Monthly, per-session and installment plans, months added automatically, dues, overdue amounts and credit per student, and refunds with their own voucher.'],
  },
  {
    slug: 'marks', key: 'marks', order: 4, mock: 'results',
    title: ['الدرجات ونتائج واتساب', 'Marks and WhatsApp results'],
    h1: ['رصد درجات الطلاب ونتائجهم عبر واتساب', 'Student marks and results on WhatsApp'],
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
    related: 'marks',
    seo: ['برنامج رصد درجات الطلاب ونتائجهم', 'التسميع والواجب في كشف الحصة بتقدير تلقائي، واختبارات تنشر نتائجها متى أردت، ورابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب.',
      'Student marks and results software', 'Recitation and homework on the register with a rating, exams you publish when ready, and a private results link per student, sent to parents on WhatsApp.'],
  },
  {
    slug: 'reminders', key: 'reminders', order: 5, mock: 'whatsapp',
    title: ['رسائل التذكير والإشعارات', 'Reminders and notifications'],
    h1: ['رسائل الغياب والمستحقات والإشعارات', 'Absence and fee reminders, and team alerts'],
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
    related: 'whatsapp',
    seo: ['رسائل الغياب والمستحقات لأولياء الأمور', 'رسالة غياب جاهزة لكل غائب بعد حفظ الكشف، ورسالة مستحقات للمتأخرين في السداد، بنصوص تعدّلها بنفسك وسجل لكل رسالة، وإشعارات فورية لفريق المركز.',
      'Absence and fee reminders to parents', 'A ready absence message for every absent student, fee reminders for overdue ones, with text you edit and a log of every message, plus live alerts for your team.'],
  },
  {
    slug: 'whatsapp-business', key: 'wabusiness', order: 6, mock: 'wa-status', isNew: true,
    title: ['واتساب للأعمال من رقم مركزك', 'WhatsApp Business from your center’s number'],
    h1: ['رسائل واتساب لأولياء الأمور من رقم مركزك', 'WhatsApp messages to parents from your number'],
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
    related: 'whatsapp',
    seo: ['رسائل واتساب لأولياء الأمور من رقم المركز', 'أرسل رسائل الغياب والدرجات والمستحقات لأولياء الأمور من رقم مركزك على واتساب للأعمال، بحالة التسليم والقراءة، بضغطة أو تلقائيًا بعد حفظ الكشف.',
      'WhatsApp messages to parents from your number', 'Send absence, marks and dues messages to parents from your center’s WhatsApp Business number, with delivered and read ticks, in one tap or automatically.'],
  },
  {
    slug: 'whatsapp-chat', key: 'wachat', order: 7, mock: 'chat', isNew: true,
    title: ['محادثات واتساب', 'WhatsApp chats'],
    h1: ['محادثات واتساب لفريق المركز في صندوق واحد', 'WhatsApp chats for your whole front office'],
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
    related: 'whatsapp',
    seo: ['واتساب للأعمال لأكثر من موظف في المركز', 'ردود أولياء الأمور على رقم مركزك في صندوق واحد يعمل عليه فريقك: إسناد المحادثة، والطالب المرتبط بكل رقم، والصور والمستندات، ولا تظهر للمدرسين.',
      'A shared WhatsApp inbox for your center’s team', 'Parents’ replies to your center’s number in one inbox your team shares: assignment, the student behind each number, photos and documents. Never for teachers.'],
  },
  {
    slug: 'center-website', key: 'centerwebsite', order: 8, mock: 'center-site', isNew: true,
    title: ['موقع المركز', 'Center website'],
    h1: ['موقع إلكتروني لمركزك التعليمي', 'A website for your education center'],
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
      ['هل يعرض الموقع مقررات «التعلّم»؟', 'نعم، في «باقة التعلّم». إذا جعلت مقررًا «عامًا»، تظهر صفحة «التعلّم الإلكتروني» في موقع مركزك ورابطها في رأسه تلقائيًا، بالمقررات العامة ووحداتها ودروسها وحتى معاينتين مجانيتين لكل مقرر، وزر «ابدأ التعلّم» يفتح الدخول إلى البوابة. ولا تظهر فيها ملفات PDF ولا الاختبارات ولا أسماء الطلاب. [تعرّف على التعلّم](/features/learning)',
        'Does the website show the “Learning” courses?', 'Yes, in the Learning plan. When you make a course “Public”, an “Online learning” page appears on your center’s site, with its link in the header, listing the public courses with their units and lessons and up to two free previews each, and a “Start learning” button that opens the portal sign-in. PDFs, quizzes and students’ names never show there. [More about Learning](/features/learning)'],
      ['هل للموقع رسوم إضافية؟', 'لا، الموقع مشمول في الباقة.', 'Is there an extra fee for the website?', 'No, the website is included in the plan.'],
    ],
    tryName: ['موقع المركز', 'the center website'],
    related: 'website',
    seo: ['موقع إلكتروني لمركز تعليمي من بيانات النظام', 'موقع لمركزك يأخذ المجموعات ومواعيدها والمدرسين من النظام، ونموذج التحاق يصل إليك، بأربعة تصاميم وبالعربية والإنجليزية، على رابطك أو نطاقك، دون رسوم إضافية.',
      'A website for your education center', 'A site built from your system: courses, schedules and teachers, a form that reaches you as an inquiry, four designs, Arabic and English, on your link or domain.'],
  },
  {
    slug: 'portal', key: 'portal', order: 9, mock: 'portal', isNew: true,
    title: ['بوابة الطلاب وأولياء الأمور', 'Student and guardian portal'],
    h1: ['بوابة أولياء الأمور لمتابعة الحضور والدرجات', 'A parent portal for attendance and marks'],
    lead: ['يدخل ولي الأمر برقم محموله ورمز تحقق يصله عبر واتساب، فيتابع حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم في مكان واحد. يفعّلها المركز ويختار ما يظهر فيها.',
      'Parents sign in with their mobile number and a verification code sent on WhatsApp to follow their children’s attendance, marks, results and schedule in one place. The center turns it on and chooses what it shows.'],
    rows: [
      ['كل ما يسأل عنه ولي الأمر', 'نسبة الحضور والحصة القادمة، ثم الحضور، والتسميع والواجب، والاختبارات والنتائج بعد نشرها، والمواعيد، واشتراك المنصة التعليمية. وبجوار اسم المدرس صورته إذا وافق على عرضها. والمستحقات والإيصالات فقط إذا فعّلها المركز.',
        'Everything parents ask about', 'The attendance rate and the next session, then attendance, recitation and homework, exams and results once published, the schedule and the learning-platform enrollment. Beside the teacher’s name, their photo when they agreed to show it. Dues and receipts only if the center turns them on.'],
      ['دخول بلا كلمة مرور', 'رقم المحمول المسجّل لدى المركز ورمز تحقق عبر واتساب، أو برسالة نصية إذا أتاحها المركز. ومن صفحة الطالب يرسل المركز رابط دخول صالحًا 24 ساعة ولمرة واحدة، مع رمز QR يمكن طباعته.',
        'Signing in without a password', 'The mobile number the center has on record and a verification code on WhatsApp, or by SMS if the center allows it. From the student page, the center sends a login link valid for 24 hours and one use, with a QR code that can be printed.'],
      ['كل رقم يرى طلابه فقط', 'يرى ولي الأمر أبناءه المرتبطين برقمه فقط، ولا تظهر أرقام المحمول ولا الرقم القومي ولا العنوان. وإذا صحّح المركز رقمًا، يفقد الرقم القديم الوصول فورًا.',
        'Every number sees its own students', 'Parents see only the children linked to their number, and mobile numbers, national IDs and addresses never show. When the center corrects a number, the old one loses access at once.'],
      ['المركز يقرر', 'اختر من يدخل (أولياء الأمور، والطلاب الأكبر سنًا إن أردت)، والأقسام التي تظهر، وحالات الطلاب المسموح بها. أضف رقمًا لولي أمر آخر، أو امنع رقمًا من عرض بيانات طالب، أو أوقف البوابة في أي وقت.',
        'The center decides', 'Choose who signs in (guardians, and older students if you wish), which sections show and which student statuses are allowed. Add a number for another guardian, block a number from a student’s data, or switch the portal off at any time.'],
      ['على هاتف ولي الأمر', 'تفتح على رابط مركزك، ويضيفها ولي الأمر إلى الشاشة الرئيسية كأي تطبيق، ويظهر رابطها في رأس موقع المركز إن أردت.',
        'On the parent’s phone', 'It opens on your center’s address, parents add it to their home screen like any app, and its link can show in your center website’s header.'],
      ['«التعلّم» في البوابة', 'مع «باقة التعلّم» يجد الطالب في البوابة «مقرراتي» بدروسها واختباراتها الإلكترونية، ويدخل برقم محموله أو بكود الطالب ورقمه السري. ويرى ولي الأمر في تبويب «التعلّم» تقدّم ابنه في كل مقرر ونتائج اختباراته الإلكترونية، ولا يفتح الدروس إلا إذا سمح المركز بذلك.',
        '“Learning” in the portal', 'With the Learning plan, the student finds “My courses” in the portal with its lessons and online quizzes, and signs in with their mobile number or with their student code and PIN. The guardian’s “Learning” tab shows their child’s progress in each course and online quiz results; guardians open the lessons only if the center allows it.',
        link('تعرّف على التعلّم', 'More about Learning', '/features/learning')],
    ],
    faq: [
      ['هل يستطيع ولي الأمر تعديل أي بيانات؟', 'لا. البوابة للاطلاع فقط: يوافق على إشعار الخصوصية ويدير أجهزته، ولا يغيّر أي بيانات.',
        'Can parents change any data?', 'No. The portal is read-only: they accept the privacy notice and manage their devices, and change no data.'],
      ['ماذا لو لم يصل رمز التحقق؟', 'يصل الرمز فقط إلى رقم مسجّل لطالب في المركز. تأكد من الرقم في بيانات الطالب، أو أرسل رابط الدخول من تبويب «البوابة» في صفحة الطالب.',
        'What if the code does not arrive?', 'A code reaches only a number on a student’s record at the center. Check the number on the student’s record, or send a login link from the “Portal” tab of the student page.'],
      ['هل للبوابة رسوم إضافية؟', 'لا، البوابة مشمولة في الباقة.', 'Is there an extra fee for the portal?', 'No, the portal is included in the plan.'],
    ],
    tryName: ['بوابة الطلاب وأولياء الأمور', 'the student and guardian portal'],
    related: 'portal',
    seo: ['بوابة أولياء الأمور لمتابعة الطالب', 'يتابع ولي الأمر حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم من هاتفه، بدخول برقم المحمول ورمز عبر واتساب، ويرى طلابه فقط. مشمولة في الباقة.',
      'Parent portal to follow each student', 'Parents follow their children’s attendance, marks, results and schedule on their phone, signing in with a mobile number and a WhatsApp code. In every plan.'],
  },
  // Phase 10: the built-in «التعلّم» that «باقة التعلّم» sells (Phase 9 / 9b). Every sentence is approved copy: the Learning
  // plan's features and the P1 / 9b / P2 lines of docs/design/copy/learning/claims.md (verbatim for protection), help
  // articles 21 and 23, /pricing's FAQ; the numbers are LEARNING_COPY_FACTS (plans.ts). No mock screen shows it yet: `null`.
  // `order` 15: after the desktop app's 14, so no other page's order moves.
  {
    slug: 'learning', key: 'learning', order: 15, mock: null, isNew: true,
    title: ['التعلّم الإلكتروني لطلاب مركزك', 'Online learning for your students'],
    h1: ['منصة التعلّم الإلكتروني لطلاب مركزك', 'An online learning platform for your students'],
    lead: ['مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز على الهاتف أو الكمبيوتر، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب. «التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية.',
      'Online courses, lessons and quizzes your students study in the center’s portal on a phone or a computer, with encrypted videos that do not play outside the student’s account. “Learning” is included in the Learning plan and in the free trial.'],
    rows: [
      ['مقررات بوحداتها ودروسها', 'المقرر وحدات، وكل وحدة دروس: دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية، وملفات PDF، ودروس فيديو من YouTube وVimeo وGoogle Drive وFacebook ومنصات أخرى، واختبارات إلكترونية. ولا يُحمَّل مشغّل المنصة إلا عند الضغط على زر التشغيل. وفي الدرس النصي أيضًا إطارات «ملاحظة» و«نصيحة» و«تنبيه»، وجداول وصور، ورسوم توضيحية برموز الدوائر الكهربية، وصيغ بنائية للجزيئات.',
        'Courses with their units and lessons', 'A course is made of units, and each unit of lessons: text lessons with math, physics and chemistry formulas, PDF files, video lessons from YouTube, Vimeo, Google Drive, Facebook and other platforms, and online quizzes. A platform’s player loads only when the learner presses play. A text lesson also takes “Note”, “Tip” and “Warning” boxes, tables and pictures, diagrams with electric circuit symbols, and structural formulas of molecules.'],
      ['اختبارات إلكترونية بتصحيح تلقائي', 'تسعة أنواع في بنك الأسئلة: اختيار من متعدد بإجابة واحدة أو أكثر، وصواب أو خطأ، وإجابة رقمية، وإجابة قصيرة، وأكمل الفراغات، وتوصيل، وترتيب، وسؤال مقالي. أنشئ الاختبار من أسئلة تختارها أو تُسحب عشوائيًا من البنك، وحدد مدته ومواعيده وعدد محاولاته. يُصحَّح الاختبار تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس، ويمكن ربطه باختبار في «الاختبارات» فتنتقل درجاته إليه.',
        'Online quizzes, graded automatically', 'Nine types in the question bank: multiple choice with one answer or several, true or false, numeric answer, short answer, fill in the blanks, matching, ordering and essay. Build a quiz from questions you pick or that are drawn at random from the bank, and set its duration, dates and attempts. The quiz is graded automatically, except essays, which the teacher grades, and it can be linked to an exam in “Exams” so that its marks go there.'],
      ['دروس الفيديو المحمي', 'ارفع فيديو الدرس بنفسك، فيُعالَج على خوادم المنصة ويشاهده طلابك في بوابة المركز بمشغّل محمي: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو.',
        'Protected video lessons', 'Upload a lesson video yourself: it is processed on the platform’s servers, and your students watch it in your center’s portal in a protected player, with encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video.'],
      ['يدخل الطالب بنفسه، ويتابع ولي الأمر', 'يدخل الطالب برقم محموله المسجّل لدى المركز، أو بكود الطالب ورقم سري يسلّمه له المركز في بطاقة مطبوعة برمز QR يفتح صفحة الدخول، ويدرس من البوابة على الهاتف أو الكمبيوتر، ويغيّر رقمه السري بنفسه. ويتابع ولي الأمر تقدّم أبنائه ونتائجهم.',
        'Students sign in themselves; guardians follow', 'A student signs in with their own mobile number registered at the center, or with their student code and a PIN the center gives them on a printed slip with a QR code that opens the sign-in page, studies in the portal on a phone or a computer, and changes the PIN themselves. Guardians follow their children’s progress and results.'],
      ['أنت تحدد من يدرس كل مقرر', 'تتيح المقرر لكل طلاب المركز، أو لطلاب مجموعة، أو لكل مجموعات المدرس للمادة والصف، أو لصف دراسي، أو لمن دفع الشهر أو الدورة كاملة، والمقرر كله أو وحدة منه، من تاريخ إلى تاريخ إن أردت. وتتحدث الإتاحة من بيانات المركز نفسها: إذا انتقل الطالب إلى مجموعة أخرى، أو دفع الشهر، أو أُلغيت دفعته، تغيّر ما يراه في الحال.',
        'You choose who studies each course', 'Open a course to all the center’s students, a group’s students, all of a teacher’s groups of a subject and grade, a grade, or those who paid the month or the full course — the whole course or one unit, between two dates if you want. Access follows the center’s own data: when a student moves to another group, pays the month or has a payment cancelled, what they see changes at once.'],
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
      // Phase 11 (W1): the staff tools and the learner side, each checked against the code (packages/shared/src/learning,
      // apps/web/src/app/features/learning, shared/learning-editor, api/src/learning, site/center-handler.ts) and help 21, 24, 25
      ['ما الأدوات التي يجدها المدرس في الدرس النصي؟', 'معادلات رياضية وفيزيائية بمحرر المعادلات أو بصيغة LaTeX، ومعادلات كيميائية، ورموز جاهزة، وإطارات «ملاحظة» و«نصيحة» و«تنبيه»، وجداول وصور، و«رسم توضيحي» بالخطوط والأسهم والأشكال ورموز الدوائر الكهربية، و«صيغة بنائية» ترسم بها الجزيء أو تكتبه بصيغة SMILES. والأدوات نفسها في نصوص الأسئلة وشرح إجاباتها. التفاصيل في [دليل أدوات محتوى الدروس](/help/learning/lesson-content-tools).',
        'Which tools does a teacher get in a text lesson?', 'Math and physics equations in the equation editor or in LaTeX, chemical equations, ready-made symbols, “Note”, “Tip” and “Warning” boxes, tables and pictures, a “Diagram” of lines, arrows, shapes and electric circuit symbols, and a “Structural formula” to draw a molecule or type it in SMILES. The same tools work in question texts and their explanations. The details are in the [lesson content tools guide](/help/learning/lesson-content-tools).'],
      ['هل أستورد أسئلتي من Word أو Excel؟', 'نعم. من ملف Word تُقرأ أسئلة الاختيار من متعدد والصواب والخطأ بمفاتيح إجاباتها ومعادلاتها، ويُقرأ الملف على جهازك ولا يُرفع. ومن Excel تنزّل القالب وتملؤه ثم ترفعه. وفي الحالتين تراجع الأسئلة قبل حفظها، ولا تُحفظ الأسئلة المكررة. ويُصدَّر بنك الأسئلة إلى Excel أيضًا.',
        'Can I import my questions from Word or Excel?', 'Yes. From a Word file, multiple-choice and true-or-false questions are read with their answer keys and equations, and the file is read on your device, not uploaded. From Excel, you download the template, fill it in and upload it. Either way you review the questions before saving them, and duplicates are not saved. The question bank exports to Excel too.'],
      ['هل أطبع الاختبار على ورق؟', 'نعم. يُطبع الاختبار بشعار المركز وزمنه ودرجة كل سؤال في «نموذج A» و«نموذج B»، ويختلف ترتيب الأسئلة والاختيارات بين النموذجين إذا فعّلت الترتيب العشوائي، ومعه «مفتاح الإجابة» و«ورقة الإجابة» بدوائر يظللها الطالب. وتُصحَّح ورقة الإجابة يدويًا، فالنظام لا يقرؤها آليًا. التفاصيل في [دليل الأسئلة والتصحيح](/help/learning/quiz-questions-and-grading).',
        'Can I print a quiz on paper?', 'Yes. The quiz prints with the center’s logo, its time and each question’s points as “Form A” and “Form B”, whose order of questions and choices differs when random order is on, with the “Answer key” and an “Answer sheet” of bubbles for the student to fill in. The answer sheet is marked by hand: the system does not read it. The details are in the [questions and grading guide](/help/learning/quiz-questions-and-grading).'],
      ['من يصحح الأسئلة المقالية، وماذا لو أخطأت في مفتاح الإجابة؟', 'يصححها المدرس من صفحة «التصحيح» التي تجمع المحاولات المنتظرة، الأقدم أولًا، فيضع الدرجة وملاحظة للطالب إن أراد. وإذا عدّلت مفتاح سؤال بعد التصحيح، فاضغط «إعادة التصحيح»: تعرض «معاينة التغييرات» الدرجات قبل التعديل وبعده، ثم «تطبيق إعادة التصحيح». وتبقى الدرجات التي وضعها المصحح يدويًا كما هي.',
        'Who grades essays, and what if an answer key was wrong?', 'The teacher grades them on the “Grading” page, which gathers the waiting attempts, oldest first, and enters the score and a note for the student if they want. If you change a question’s key after grading, press “Regrade”: “Preview the changes” shows the scores before and after, then “Apply the regrade”. Scores set by hand stay as they are.'],
      ['كيف أعرف جودة أسئلتي؟', 'من «تحليل الأسئلة»: لكل سؤال نسبة الإجابة الصحيحة ومعامل التمييز والارتباط بالدرجة وتوزيع الاختيارات بين الطلاب الأعلى والأدنى درجة، وتنبيهات مثل «صعب جدًا» و«اختيار لم يختره أحد»، ومعامل الثبات (KR-20) للاختبار كله.',
        'How do I know if my questions are good?', 'In “Item analysis”: each question’s share of correct answers, discrimination, correlation with the score and how the choices were picked by the top and bottom students, with flags such as “Too hard” and “A choice nobody picked”, and the reliability (KR-20) of the whole quiz.'],
      ['هل يكشف النظام الغش؟', 'يسجّل مؤشرات تستحق نظرة: الخروج من صفحة الاختبار، والانتقال إلى نافذة أخرى، ومحاولات النسخ واللصق، والإجابات السريعة جدًا، ونمط إجابات مطابق لمحاولة أخرى، وغيرها. والمؤشرات ليست دليلًا على الغش، ولا تغيّر الدرجة.',
        'Does the system detect cheating?', 'It records signals worth a look: leaving the quiz page, switching to another window, copy and paste attempts, very fast answers, an answer pattern matching another attempt, and more. The signals are not proof of cheating, and they never change the score.'],
      ['كيف يحصل الطالب على كوده ورقمه السري؟', 'من تبويب «التعلّم» في صفحة الطالب: «إصدار رقم سري» يظهر مرة واحدة مع بطاقة تطبعها، فيها كود الطالب والرقم السري ورمز QR يفتح صفحة الدخول. ويغيّر الطالب رقمه السري بنفسه، ويعيد المركز ضبطه إن نسيه. دليل الطالب وولي الأمر في [التعلّم للطلاب وأولياء الأمور](/help/learning/learning-for-students-and-guardians)، ودليل المركز في [التعلّم: المقررات والاختبارات الإلكترونية](/help/learning/learning).',
        'How does a student get their code and PIN?', 'On the student page’s Learning tab: “Issue a PIN” shows it once, with a slip to print holding the student code, the PIN and a QR code that opens the sign-in page. The student changes the PIN themselves, and the center resets it if they forget it. The student’s and guardian’s guide is [Learning for students and guardians](/help/learning/learning-for-students-and-guardians), and the center’s is [Learning: courses and online quizzes](/help/learning/learning).'],
      ['هل يرى زوار موقع المركز المقررات؟', 'إذا جعلت المقرر «عامًا» يظهر في صفحة «التعلّم الإلكتروني» على موقع مركزك بوحداته ودروسه، ومعه حتى معاينتين مجانيتين، وزر «ابدأ التعلّم» يفتح الدخول إلى البوابة. ولا تظهر ملفات PDF ولا الاختبارات ولا الطلاب. وتفتح دروس «معاينة مجانية» لطلاب المركز في البوابة قبل إتاحة المقرر لهم.',
        'Can visitors to the center’s website see the courses?', 'When you make a course “Public”, it shows on the “Online learning” page of your center’s site with its units and lessons, up to two free previews and a “Start learning” button that opens the portal sign-in. PDFs, quizzes and students never show. “Free preview” lessons also open to the center’s students in the portal before the course is opened to them.'],
      ['ما «جودة 1080p»؟', 'إعداد في «إعدادات التعلّم» لدروس الفيديو المحمي، لتوضيح الكتابة على السبورة. يضاعف مساحة التخزين ووقت المعالجة، ويُطبَّق على الفيديوهات التي تُرفع بعد تفعيله.',
        'What is “1080p quality”?', 'A setting in “Learning settings” for protected video lessons, to keep writing on a board sharp. It doubles the storage and the processing time, and applies to the videos uploaded after it is turned on.'],
    ],
    tryName: ['التعلّم الإلكتروني', 'online learning'],
    related: 'learning',
    seo: ['منصة تعليمية للمراكز بفيديو محمي واختبارات', 'مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي في بوابة مركزك، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو.',
      'Online learning platform for your center', 'Courses, auto-graded quizzes, encrypted videos that do not play outside the student’s account, and a moving watermark that reveals who leaked the video.'],
  },
  {
    slug: 'lms', key: 'lms', order: 10, mock: null,
    title: ['المنصة التعليمية', 'Learning platform'],
    h1: ['ربط المركز بموقعه التعليمي على tadreb.live', 'Your center, connected to tadreb.live'],
    lead: ['إذا كان لمركزك موقع تعليمي على tadreb.live، يشترك الطالب في دورة الشهر تلقائيًا بمجرد سداد ذلك الشهر، ويُلغى اشتراكه أو يُوقف إذا لم يعد الشهر مسددًا.',
      'If your center has a learning site on tadreb.live, a student is enrolled in the month’s course as soon as that month is paid, and removed or suspended if it stops being paid.'],
    rows: [
      ['ربط الدورات بالصفوف', 'لكل صف دراسي دورة لكل شهر، ويمكنك تخصيص دورة لمادة بعينها.', 'Courses mapped to grades', 'Every grade has a course for each month, and you can set a course for a single subject.'],
      ['حساب الطالب على المنصة', 'يتعرف النظام على حساب الطالب برقم محموله ثم برقم محمول ولي الأمر، ويمكنك إدخال رقم حساب المنصة يدويًا.',
        'The student’s platform account', 'The system finds the student’s account by their mobile number, then the guardian’s, and you can enter the platform account number by hand.'],
      ['متابعة كل اشتراك', 'صفحة «اشتراكات المنصة» تعرض حالة كل طالب: مشترك، أو قيد المزامنة، أو يحتاج إلى متابعة، مع «إعادة المحاولة» عند الحاجة.',
        'Every enrollment tracked', 'The “Platform subscriptions” page shows each student’s status: subscribed, syncing or needing attention, with a retry when needed.'],
      ['مفاتيحك محمية', 'يدخل كل مركز مفاتيح منصته بنفسه، ولا يظهر المفتاح السري بعد حفظه.', 'Your keys stay protected', 'Each center enters its own platform keys, and the secret key is never shown after it is saved.'],
      ['غير «التعلّم»', 'تربط هذه الميزة مركزك بموقعه التعليمي على tadreb.live. أما «التعلّم» فمقررات ودروس واختبارات إلكترونية داخل بوابة مركزك نفسها، في «باقة التعلّم».',
        'Not the same as “Learning”', 'This feature connects your center to its own learning site on tadreb.live. “Learning” is courses, lessons and online quizzes inside your center’s own portal, in the Learning plan.',
        link('تعرّف على التعلّم', 'More about Learning', '/features/learning')],
    ],
    faq: [
      ['هل أحتاج إلى منصة على tadreb.live؟', 'نعم، هذه الميزة تعمل مع المنصات التعليمية على tadreb.live فقط.', 'Do I need a site on tadreb.live?', 'Yes. This feature works with learning sites on tadreb.live only.'],
      ['ماذا يحدث إذا أُلغيت دفعة الشهر؟', 'يُلغى اشتراك الطالب في دورة ذلك الشهر تلقائيًا، أو يُوقف إذا مضى على اشتراكه في الدورة أكثر من 7 أيام.',
        'What if the month’s payment is voided?', 'The student’s enrollment in that month’s course is removed automatically, or suspended once it is more than 7 days old.'],
    ],
    tryName: ['ربط المنصة التعليمية', 'the learning platform'],
    related: 'learning',
    seo: ['اشتراك تلقائي في دورات tadreb.live', 'يشترك الطالب تلقائيًا في دورة الشهر على موقعك التعليمي في tadreb.live بمجرد سداد الشهر، دون إدخال يدوي.',
      'Automatic enrollment on tadreb.live', 'Students are enrolled in the month’s course on your tadreb.live learning site as soon as that month is paid, with no manual entry.'],
  },
  {
    slug: 'roles', key: 'roles', order: 11, mock: null,
    title: ['الأدوار والصلاحيات', 'Roles and permissions'],
    h1: ['الأدوار وصلاحيات المستخدمين', 'Roles and user permissions'],
    lead: ['لكل مستخدم في مركزك دوره، ولكل دور ما يحتاجه فقط، من المالك حتى جهاز الحضور الذاتي.',
      'Every user at your center gets a role, and every role gets only what it needs, from the owner to the self check-in device.'],
    rows: [
      ['أدوار جاهزة', 'المالك، ومدير المركز، والسكرتير، والمحاسب، والمدرس، والمساعد، وجهاز الحضور الذاتي. ويجمع المستخدم أكثر من دور، فتجتمع صلاحياتها.',
        'Ready-made roles', 'Owner, administrator, secretary, accountant, teacher, assistant and self check-in device. A user can hold several roles, and gets the permissions of all of them.'],
      ['صلاحيات لكل شاشة', 'عرض، وإضافة، وتعديل، وحذف، واستيراد، وتصدير لكل شاشة، وصلاحيات خاصة مثل التحصيل والاسترداد وإرسال الرسائل. ويمكنك إنشاء أدوار جديدة.',
        'Permissions per screen', 'View, add, edit, delete, import and export on every screen, plus special permissions such as collecting payments, refunds and sending messages. You can also create your own roles.'],
      ['المدرس يرى مجموعاته فقط', 'يسجّل المدرس الحضور والدرجات لمجموعاته، ويعدّ مقرراته واختباراته الإلكترونية ويصححها، ولا تظهر له المستحقات ولا المدفوعات في أي شاشة.',
        'Teachers see their own groups', 'Teachers take attendance and enter marks for their groups, author and grade their own courses and online quizzes, and never see dues or payments on any screen.'],
      ['صلاحيات المزايا الأحدث', 'صلاحيات خاصة لتعديل الموقع الإلكتروني ونشره، ولإدارة بوابة الطلاب وأولياء الأمور وإدارة الدخول إليها، ولإدارة واتساب للأعمال، ولعرض محادثات واتساب والرد عليها، ولإدارة التعلّم وإعداد المقررات والاختبارات الإلكترونية وتصحيحها، ولإرسال الإعلانات. وتظهر صلاحيات البوابة وواتساب للأعمال والمحادثات والتعلّم بعد تفعيلها لمركزك.',
        'Permissions for the newer features', 'Special permissions to edit and publish the website, to manage the student and guardian portal and who signs in to it, to manage WhatsApp Business, to read and reply to WhatsApp chats, to manage learning, author courses and online quizzes and grade them, and to send announcements. The portal, WhatsApp Business, chats and learning permissions show once those features are turned on for your center.'],
      ['حساب لكل جهاز', 'حساب مستقل لكل شاشة استقبال، وحساب لجهاز الحضور الذاتي لا يفتح إلا صفحة الحضور الذاتي.',
        'An account per device', 'A separate account for each reception screen, and a self check-in account that can open only the self check-in page.'],
    ],
    faq: [
      ['كيف أضيف مستخدمًا؟', 'من «إعدادات المركز» ← «المستخدمون»؛ تظهر كلمة المرور مرة واحدة لترسلها إليه.',
        'How do I add a user?', 'From “Center settings” → “Users”; the password is shown once for you to send them.'],
      ['هل يمكن إيقاف حساب مؤقتًا؟', 'نعم، بـ«إيقاف الحساب»، ثم «تفعيل الحساب» متى أردت.', 'Can I suspend an account?', 'Yes, with “Disable account”, then “Enable account” whenever you like.'],
      ['هل تظهر صور المستخدمين؟', 'نعم. يضيف كل مستخدم صورته ويعدّل اسمه من «إعداداتي»، أو تضيفها الإدارة من «الملف الشخصي» في «المستخدمون»، فتظهر بجوار اسمه في شاشات النظام. ولا تظهر صورة المدرس للطلاب وأولياء الأمور في البوابة إلا بموافقته.',
        'Can users have a photo?', 'Yes. Each user adds a photo and edits their name under “My settings”, or the management adds it from “Profile” under “Users”, and it shows beside their name across the system. A teacher’s photo shows to students and guardians in the portal only with the teacher’s consent.'],
    ],
    tryName: ['الأدوار والصلاحيات', 'roles and permissions'],
    related: 'team',
    seo: ['صلاحيات المستخدمين والأدوار في المركز', 'المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد، ولكل دور صلاحيات تحددها لكل شاشة. والمدرس يرى مجموعاته فقط دون أي مبالغ.',
      'User roles and permissions for your center', 'Owner, administrator, secretary, accountant, teacher and assistant, with permissions you set per screen. Teachers see their own groups and never the money.'],
  },
  {
    slug: 'import-export', key: 'importexport', order: 12, mock: null,
    title: ['الاستيراد والتصدير', 'Import and export'],
    h1: ['استيراد بيانات مركزك من إكسل وتصدير أي قائمة', 'Bring your data from Excel, export any list'],
    lead: ['انقل بيانات مركزك من ملفات إكسل في دقائق، وصدّر أي قائمة بالتصفية التي تختارها.',
      'Move your center’s data over from Excel files in minutes, and export any list with the filters you choose.'],
    rows: [
      ['أربع خطوات واضحة', 'رفع الملف، وربط الأعمدة، والمراجعة، والانتهاء. ملف إكسل (.xlsx) أو CSV حتى 5 ميجابايت و10,000 صف.',
        'Four clear steps', 'Upload, match columns, review, done. An Excel (.xlsx) or CSV file of up to 5 MB and 10,000 rows.'],
      ['نموذج جاهز بالعربية', 'يتضمن الأعمدة بالعربية ومثالًا وقوائم اختيار جاهزة، ويربط النظام الأعمدة المعروفة تلقائيًا، ويمكنك حفظ الربط قالبًا لاستخدامه مرة أخرى.',
        'A ready-made Arabic template', 'With Arabic column names, an example row and ready drop-down lists. Known columns are matched automatically, and you can save your matching as a template to reuse.'],
      ['لا شيء يُحفظ قبل المراجعة', 'ترى الصفوف السليمة والصفوف التي بها أخطاء قبل الاستيراد، وتختار تحديث السجلات الموجودة أو تركها، وتنزّل الأخطاء في ملف إكسل لتصحيحها.',
        'Nothing is saved before you review it', 'You see the valid rows and the rows with errors before importing, choose whether existing records are updated or left alone, and download the errors as an Excel file to fix them.'],
      ['ليس الطلاب فقط', 'تستورد بالخطوات نفسها المجموعات (ثم تضيف مواعيد كل مجموعة فتُنشأ حصصها)، واشتراكات الطلاب فيها، وخطط الدفع، والمدرسين، والمواد، والصفوف، والقاعات. وفي استيراد الطلاب يسجّلهم عمود «المجموعة» في مجموعاتهم، ويضيف عمود «متأخرات سابقة» ما عليهم من قبل.',
        'Not only students', 'The same steps import groups (add each group’s schedule afterwards and its sessions are created), enrollments, payment plans, teachers, subjects, grades and rooms. In the student import, the “Group” column enrolls each student in their group, and the “Opening balance” column adds what they owed before.',
        link('دليل استيراد البيانات الأخرى', 'Importing other data', '/help/getting-started/import-other-data')],
      ['بحث وتصفية وتصدير في كل قائمة', 'تصفية جاهزة أو مخصصة، وتجميع حتى مستويين بمجاميعه، ومفضلة تحفظ البحث والأعمدة وتشاركها مع المركز إن أردت، و«تثبيت في القائمة» يضع القائمة بتصفيتها في «المفضلة» بالقائمة الجانبية. ثم صدّر السجلات المختارة أو كل النتائج إلى إكسل أو CSV، للقراءة أو بصيغة تقبلها شاشة الاستيراد.',
        'Search, filter and export every list', 'Ready-made or custom filters, grouping up to two levels with totals, favorites that save the search and the columns and can be shared with the center, and “Pin to the menu”, which puts the list with its filters under “Favorites” in the side menu. Then export the selected records or all the results to Excel or CSV, readable or in the form the import accepts.',
        link('دليل القوائم والتصفية والتصدير', 'The lists, filters and export guide', '/help/admin/lists-filters-export')],
    ],
    faq: [
      ['ما صيغة التاريخ المقبولة؟', 'يوم/شهر/سنة أو سنة-شهر-يوم أو شهر/يوم/سنة؛ تختارها قبل المراجعة.',
        'Which date formats work?', 'Day/month/year, year-month-day or month/day/year; you pick it before the review.'],
      ['هل يمكن استيراد الصفوف السليمة فقط؟', 'نعم، أو إلغاء الاستيراد كله إن وُجد خطأ، حسب اختيارك.',
        'Can I import only the valid rows?', 'Yes, or cancel the whole import when any row has an error, as you prefer.'],
      // R6: the owner's «إعادة تهيئة بيانات المركز» (help 34; the platform setting centerReset.owner is on for every center)
      ['أدخلت بيانات تجريبية؛ هل أستطيع البدء من جديد؟', 'نعم. يحذف مالك المركز بيانات المركز كلها من «إعدادات المركز» ← «إعادة تهيئة البيانات»، بعد رمز تحقق يصل إلى رقم محموله، ويبدأ من جديد برابط مركزه واشتراكه وكلمة مروره نفسها. صدّر ما تحتاجه قبلها. [دليل إعادة تهيئة بيانات المركز](/help/admin/center-reset)',
        'I entered test data; can I start afresh?', 'Yes. The center’s owner deletes all the center’s data under “Center settings” → “Reset data”, after a verification code sent to their mobile, and starts afresh with the same center link, subscription and password. Export what you need first. [Resetting your center’s data](/help/admin/center-reset)'],
    ],
    tryName: ['الاستيراد والتصدير', 'import and export'],
    related: 'excel',
    seo: ['استيراد بيانات الطلاب من إكسل وتصديرها', 'انقل طلابك ومجموعاتهم ومتأخراتهم السابقة من ملف إكسل بنموذج عربي جاهز وربط للأعمدة ومراجعة قبل الحفظ، وصدّر أي قائمة.',
      'Import students from Excel, export any list', 'Move your students, their groups and past dues from Excel with a ready Arabic template, column matching and a review before saving, and export any list.'],
  },
  {
    slug: 'center-address', key: 'centeraddress', order: 13, mock: null,
    title: ['رابط خاص لكل مركز', 'An address for every center'],
    h1: ['رابط خاص وقاعدة بيانات مستقلة لكل مركز', 'An address and a database of its own'],
    lead: ['يعمل مركزك على رابطه الخاص، مثل alnour.ecms.tadreb.live، وبقاعدة بيانات مستقلة لا يصل إليها أي مركز آخر.',
      'Your center runs on its own address, such as alnour.ecms.tadreb.live, with its own database that no other center can reach.'],
    rows: [
      ['رابط تختاره عند التسجيل', 'بالأحرف الإنجليزية، ويعمل فورًا بشهادة أمان (https).', 'An address you choose at sign-up', 'In English letters, working at once with a security certificate (https).'],
      ['قاعدة بيانات لكل مركز', 'بيانات طلابك ومدفوعاتك في قاعدة بيانات خاصة بمركزك، منفصلة تمامًا عن غيرها.',
        'A database per center', 'Your students and payments live in a database of their own, completely separate from everyone else’s.'],
      ['نطاقك الخاص', 'أضف نطاقك (مثل example.com) من «إعدادات المركز» ← «النطاق»، فيظهر لك سجل TXT يثبت ملكيتك وسجل CNAME (أو سجل A للنطاق الرئيسي)، ثم اضغط «تحقق». تصدر شهادة الأمان (https) لنطاقك تلقائيًا بعد التحقق، ويمكنك جعله النطاق الأساسي لموقع مركزك، ويبقى رابط المركز الأصلي يعمل دائمًا.',
        'Your own domain', 'Add your domain (such as example.com) under “Center settings” → “Domain”: a TXT record that proves it is yours and a CNAME record (or an A record for a root domain) show up, then press “Verify”. The security certificate (https) is issued for your domain automatically once verified, you can make it your center website’s main domain, and your original center address keeps working.'],
      ['نسيت الرابط؟', 'أدخل رقم محمولك في صفحة «نسيت رابط مركزك؟»، وبعد التحقق تظهر لك مراكزك.',
        'Forgot the address?', 'Enter your mobile number on the “Forgot your center’s address?” page; once verified, your centers are listed.'],
    ],
    faq: [
      ['هل يمكن تغيير رابط المركز لاحقًا؟', 'رابط المركز ثابت، ويمكنك إضافة نطاق خاص في أي وقت.', 'Can I change the center’s address later?', 'The center address is fixed; you can add your own domain at any time.'],
      ['هل تُحفظ نسخ احتياطية؟', 'نعم، نسخة احتياطية يومية لكل مركز.', 'Are there backups?', 'Yes, a daily backup of every center.'],
    ],
    tryName: ['ECMS Pro', 'ECMS Pro'],
    related: 'website',
    seo: ['رابط ونطاق وقاعدة بيانات مستقلة لكل مركز', 'يعمل مركزك على رابطه الخاص وبقاعدة بيانات مستقلة ونسخ احتياطية يومية، ويمكنك ربط نطاقك الخاص بشهادة أمان تصدر تلقائيًا.',
      'Its own address, domain and database', 'Your center runs on its own address with its own database and daily backups, and you can connect your own domain with an automatic security certificate.'],
  },
  // Phase 11 (W1): the screens every center uses from the first day — the home page, the groups and their sessions with the
  // master data, the student record — each checked against the code (features/dashboard, features/groups, the registry,
  // features/students) and help 17 / 19 / 01 / 18 / 02, 26–29. `order` 16–18: after «التعلّم»'s 15, so no order moves.
  {
    slug: 'dashboard', key: 'dashboard', order: 16, mock: 'kpis',
    title: ['لوحة المتابعة', 'Dashboard'],
    h1: ['لوحة متابعة المركز التعليمي', 'Your education center at a glance'],
    lead: ['أول ما يراه فريقك بعد الدخول: مؤشرات المركز اليوم، وحصصه بحالاتها، وأكثر الطلاب تأخرًا في السداد، واختصارات أكثر الأعمال تكرارًا، مع إشعارات فورية بما يحدث في المركز.',
      'The first thing your team sees after signing in: today’s figures, the day’s sessions and their status, the students most behind on fees and shortcuts to the most frequent tasks, with live notifications of what happens at the center.'],
    rows: [
      ['مؤشرات اليوم', 'الطلاب المستمرون، وحصص اليوم ومنها الجارية الآن، ونسبة الحضور في آخر 7 أيام، والمحصَّل هذا الشهر (وصافيه بعد الاسترداد إن وُجد)، والمتأخرات وعدد الطلاب المتأخرين في السداد.',
        'Today’s figures', 'Active students, today’s sessions and how many are live now, the attendance rate over the last 7 days, what was collected this month (net of refunds when there are any), and the overdue amount with how many students are behind on fees.'],
      ['حصص اليوم بحالاتها', 'كل حصة بموعدها ومادتها ومدرسها وقاعتها، وحالتها: قادمة، أو جارية الآن، أو انتهت، أو ملغاة، وعدد الحاضرين من المشتركين، ومعها زر «تسجيل الحضور». وتُنشأ حصص اليوم من مواعيد المجموعات تلقائيًا.',
        'Today’s sessions and their status', 'Every session with its time, subject, teacher and room, its status — upcoming, live now, finished or cancelled — and how many of those enrolled are present, with a “Take attendance” button. Today’s sessions are created from the groups’ schedules automatically.'],
      ['المتأخرون في السداد، والتحصيل بضغطة', 'أكثر الطلاب تأخرًا في السداد بالمبلغ المتأخر على كل طالب ورقم محموله وكوده، وبجوار كل طالب زر «تحصيل» يفتح التحصيل بالمبلغ المتأخر. وفي أسفل الصفحة رسم صافي التحصيل في آخر 6 أشهر.',
        'Who is behind on fees, and collecting in one tap', 'The students most behind on fees, each with the overdue amount, mobile number and code, and a “Collect” button that opens the payment with the overdue amount filled in. Further down, a chart of net collections over the last 6 months.'],
      ['لكل مستخدم ما يخصه', 'تظهر الاختصارات («تحصيل» و«طالب جديد» و«استيراد طلاب» و«تسجيل الحضور») حسب صلاحيات كل مستخدم. ويرى المدرس مؤشرات مجموعاته وحصصها فقط، ولا تظهر له أي مبالغ. ويختار كل مستخدم الصفحة التي تفتح بعد الدخول من «إعداداتي».',
        'Each user sees their own', 'The shortcuts (“Collect”, “New student”, “Import students” and “Take attendance”) follow each user’s permissions. A teacher sees the figures and sessions of their own groups only, and no amounts. Each user picks the page that opens after signing in under “My settings”.'],
      ['ابدأ مركزك خطوة بخطوة', 'يجد مالك المركز الجديد على الصفحة الرئيسية قائمة بسبع خطوات: «أضف شعار مركزك»، و«أضف أول مدرس»، و«أنشئ مجموعة وولّد حصصها»، و«أضف طلابك أو استوردهم من إكسل»، و«اطبع بطاقات الطلاب»، و«سجّل حضور أول حصة»، و«حصّل أول دفعة». ولكل خطوة زر يفتح شاشتها، ويُحدَّث التقدم تلقائيًا كلما أكملت خطوة، وبجوار كل خطوة «أرني كيف»: جولة ترشدك وأنت تنفذها بنفسك.',
        'Set up your center step by step', 'A new center’s owner finds a seven-step list on the home page: “Add your center’s logo”, “Add your first teacher”, “Create a group and generate its sessions”, “Add your students or import them from Excel”, “Print the student cards”, “Take your first session’s attendance” and “Collect your first payment”. Each step has a button that opens its screen, the progress updates on its own as you complete each step, and “Show me how” beside each step guides you while you do it yourself.',
        link('دليل إنشاء حسابك وتجهيز مركزك', 'Create your account and set up your center', '/help/getting-started/create-your-center')],
      ['جولة إرشادية في كل شاشة', 'أول مرة يفتح أي مستخدم شاشة، تشرحها جولة قصيرة خطوة بخطوة، بحسب صلاحياته وبلغته. وتبدأ «الجولة الترحيبية» عند أول دخول، ويعيد زر «؟» أي جولة متى شاء ويفتح دليل الشاشة. ولبوابة الطلاب وأولياء الأمور جولاتها أيضًا.',
        'A guided tour of every screen', 'The first time anyone opens a screen, a short tour explains it step by step, following their permissions and their language. The “Welcome tour” starts at the first sign-in, the “?” button replays any tour whenever they like and opens the screen’s guide, and the student and guardian portal has tours of its own.',
        link('دليل الجولة الإرشادية وقائمة البدء', 'Guided tours and the start checklist', '/help/getting-started/guided-tours')],
      ['الإشعارات والإعلانات', 'يعرض جرس الإشعارات التحصيل والاسترداد، وتغيّر الحصص، واكتمال المجموعات، وطلبات الالتحاق الجديدة، وانتهاء الاستيراد لحظة وقوعها، مع تنبيهات سطح المكتب إن فعّلتها. وبعد كل حصة يصل ملخص الغائبين، أو تنبيه إن لم يُسجَّل الحضور بعد، وكل يوم ملخص المتأخرين في السداد. وترسل الإدارة إعلانًا إلى كل المستخدمين أو إلى أدوار محددة.',
        'Notifications and announcements', 'The bell shows payments and refunds, session changes, full groups, new website inquiries and finished imports as they happen, with desktop alerts if you turn them on. After each session comes a summary of the absent students, or a reminder when attendance was not taken, and every day a summary of the students behind on fees. The administration sends announcements to every user or to chosen roles.',
        link('دليل الإشعارات والإعلانات', 'Notifications and announcements', '/help/admin/notifications')],
    ],
    faq: [
      ['هل يرى كل الموظفين المبالغ؟', 'لا. تظهر مؤشرات التحصيل والمتأخرات لمن تسمح له صلاحياته بالمالية فقط، ولا تظهر للمدرس أبدًا.',
        'Do all staff see the amounts?', 'No. The collection and overdue figures show only to users whose permissions cover finance, and never to a teacher.'],
      ['هل يمكن إيقاف بعض الإشعارات؟', 'نعم. يختار كل مستخدم من «إعداداتي» أنواع الإشعارات التي تصله: المالية، والحضور، والمجموعات والحصص، والنظام. وتصل إشعارات الحساب والإعلانات دائمًا.',
        'Can I turn some notifications off?', 'Yes. Each user chooses under “My settings” which kinds reach them: money, attendance, groups and sessions, and system. Account notifications and announcements always arrive.'],
      ['متى تختفي قائمة «ابدأ مركزك خطوة بخطوة»؟', 'عند إكمال خطواتها السبع، أو عند الضغط على «إخفاء القائمة»، ولا تعود بعد ذلك. وتبقى كل خطوة متاحة من القائمة الجانبية.',
        'When does the start list go away?', 'Once its seven steps are done, or when you press “Hide this list”; it does not come back. Every step stays in the side menu.'],
      ['هل يمكن إيقاف الجولات الإرشادية؟', 'نعم. في كل بطاقة جولة «تخطي الجولة» و«عدم إظهار الجولات تلقائيًا»، ومن زر «؟» يشغّل كل مستخدم الجولات التلقائية أو يوقفها. ولا تبدأ الجولات وحدها في الحسابات التي أُنشئت قبل إضافتها بأكثر من 30 يومًا، وتبقى متاحة لها من «؟».',
        'Can the guided tours be turned off?', 'Yes. Every tour card has “Skip tour” and “Don’t show tours automatically”, and each user turns automatic tours on or off from the “?” button. Tours don’t start by themselves for accounts created more than 30 days before they were added, and stay available there from “?”.'],
    ],
    tryName: ['لوحة المتابعة', 'the dashboard'],
    related: 'guide',
    seo: ['لوحة متابعة المركز التعليمي ومؤشراته', 'مؤشرات المركز اليوم: الطلاب المستمرون وحصص اليوم ونسبة الحضور والمحصَّل والمتأخرات، وإشعارات فورية لفريقك، وقائمة «ابدأ مركزك خطوة بخطوة».',
      'Education center dashboard and daily figures', 'Today’s figures at a glance: active students, today’s sessions, attendance rate, collections and overdue amounts, live team notifications and a guided start.'],
  },
  {
    slug: 'groups-schedules', key: 'groups', order: 17, mock: null,
    title: ['المجموعات والمواعيد', 'Groups and schedules'],
    h1: ['إدارة المجموعات ومواعيد الحصص', 'Groups, schedules and sessions'],
    lead: ['أنشئ المجموعة بمادتها ومدرسها وصفها ومواعيدها الأسبوعية وخطة دفعها، فتُنشأ حصصها تلقائيًا وتظهر في «تسجيل الحضور» يوم موعدها. وتبقى المواد والصفوف والمدرسون والقاعات في «البيانات الأساسية» تختار منها.',
      'Create a group with its subject, teacher, grade, weekly schedule and payment plan, and its sessions are created automatically and show under “Take attendance” on their day. Subjects, grades, teachers and rooms stay in “Master data”, ready to pick from.'],
    rows: [
      ['المجموعة في نموذج واحد', 'اسم المجموعة ومادتها ومدرسها وصفها الدراسي وسعتها، والقاعة والفئة (مختلط أو بنين أو بنات) واللون إن أردت، وحالتها: قيد الإعداد أو نشطة أو منتهية، وخطة الدفع التي تُحسب منها مستحقات طلابها. ولكل مجموعة كود يضعه النظام تلقائيًا.',
        'A group in one form', 'The group’s name, subject, teacher, grade and capacity, the room, the category (mixed, boys or girls) and a color if you like, its status — draft, running or closed — and the payment plan its students’ dues follow. Every group gets a code automatically.'],
      ['مواعيد أسبوعية', 'أضف موعدًا لكل يوم تجتمع فيه المجموعة بوقت بدايته ونهايته، ثم تاريخ البداية، وتاريخ النهاية إن كان معروفًا. يتحقق النظام من أن وقت النهاية بعد وقت البداية، ولا يقبل موعدين متداخلين في اليوم نفسه.',
        'A weekly schedule', 'Add a slot for each day the group meets with its start and end time, then the start date, and the end date if you know it. The system checks that each slot ends after it starts, and refuses two overlapping slots on the same day.'],
      ['الحصص تُنشأ وحدها', 'عند حفظ مجموعة نشطة لها مواعيد تُنشأ حصصها للأيام القادمة التي تحددها في «إعدادات المركز» (28 يومًا افتراضيًا)، دون أن تتجاوز تاريخ النهاية، و«توليد الحصص» يمدّها متى أردت دون تكرار حصة. وإذا عدّلت المواعيد، تُعاد الحصص القادمة التي لم يُسجَّل حضورها، وتبقى الحصص المسجلة كما هي.',
        'Sessions created on their own', 'When an active group with a schedule is saved, its sessions are created for the days ahead you set in “Center settings” (28 days by default), never past its end date, and “Generate sessions” extends them whenever you like without repeating a session. When you change the schedule, the coming sessions with no attendance are rebuilt, and the ones already taken stay as they are.'],
      ['حصة واحدة تتغير', 'انقل حصة إلى يوم أو وقت آخر، أو ألغها، أو أضف حصة تعويضية أو مراجعة أو اختبار من «الحصص». وعند إلغاء حصة تُلغى رسومها إن كانت الخطة بالحصة، ويعود ما دُفع منها رصيدًا للطالب. ويمكن للإدارة تكليف مدرس بديل لحصة، ولكل حصة رقمها وعنوان درسها وعدد حاضريها وغائبيها.',
        'One session changes', 'Move a session to another day or time, cancel it, or add a make-up, review or exam session under “Sessions”. When a session is cancelled, its fees are cancelled if the plan is per session, and anything paid for it returns to the student’s credit. The administration can give a session a substitute teacher, and every session keeps its lesson number, its title and its present and absent counts.'],
      ['تسجيل الطلاب والسعة', 'من صفحة المجموعة «تسجيل طلاب»: ابحث بالاسم أو الكود أو رقم المحمول وأضف أكثر من طالب، بتاريخ بداية الاشتراك، وخطة دفع مختلفة أو خصم لمن تريد. وبجوار الزر عدد الأماكن المشغولة من السعة، وإذا اكتملت المجموعة يُرفض الزائدون أو يُضافون إلى قائمة الانتظار حسب اختيارك. ومن الصفحة نفسها تطبع بطاقات طلاب المجموعة.',
        'Enrolling students, and the capacity', 'On the group page, “Enroll students”: search by name, code or mobile and add several students at once, with the enrollment start date and, for whoever needs it, a different payment plan or a discount. The seats taken out of the capacity show beside the button, and once the group is full the extra students are refused or put on the waitlist, as you choose. The same page prints the group’s student cards.'],
      ['البيانات الأساسية', 'المدرسون بلقبهم ورقم محمولهم وواتساب، والمواد بلونها، والصفوف الدراسية بمراحلها من رياض الأطفال إلى الثانوية (يبدأ كل مركز جديد ومعه 14 صفًا جاهزًا)، والقاعات بسعتها. تستوردها من ملف إكسل، وتؤرشف ما لم تعد تستخدمه بدل حذفه، ويظهر المدرس في موقع المركز بملفه التعريفي إن أردت.',
        'Master data', 'Teachers with their title, mobile and WhatsApp numbers, subjects with their color, grades in their stages from kindergarten to secondary (every new center starts with 14 grades ready), and rooms with their capacity. You can import them from Excel, archive what you no longer use instead of deleting it, and show a teacher on the center’s website with their profile if you want.',
        link('دليل البيانات الأساسية', 'The master data guide', '/help/getting-started/master-data')],
    ],
    faq: [
      ['هل ينبّهني النظام إذا تعارض موعدان؟', 'يرفض النظام موعدين متداخلين في المجموعة نفسها. ويعرض كشف الحصة الحصص التي تُعقد في الوقت نفسه مع المدرس نفسه أو في القاعة نفسها.',
        'Does the system warn me about clashing times?', 'The system refuses two overlapping slots in the same group, and the session register lists the sessions held at the same time with the same teacher or in the same room.'],
      ['هل أستطيع استيراد المجموعات؟', 'نعم، من ملف إكسل بالخطوات نفسها لاستيراد الطلاب، ثم تضيف مواعيد كل مجموعة وتحفظها فتُنشأ حصصها. ويُستورد كذلك المدرسون والمواد والصفوف والقاعات وخطط الدفع.',
        'Can I import groups?', 'Yes, from an Excel file with the same steps as the student import; then add each group’s schedule and save it, and its sessions are created. Teachers, subjects, grades, rooms and payment plans import too.'],
      ['ماذا يحدث عند إنهاء مجموعة؟', 'عند تغيير حالتها إلى «منتهية» تُحذف حصصها القادمة، وتتوقف مستحقاتها بعد آخر يوم لها، ويبقى حضور حصصها السابقة ودرجاتها كما هي.',
        'What happens when a group ends?', 'When its status changes to “Closed”, its coming sessions are removed and its dues stop after its last day; the attendance and marks of its past sessions stay as they are.'],
    ],
    tryName: ['المجموعات والمواعيد', 'groups and schedules'],
    related: 'groups',
    seo: ['برنامج مواعيد المجموعات والحصص', 'مجموعات بمادتها ومدرسها وصفها ومواعيدها الأسبوعية، وحصص تُنشأ تلقائيًا، وتسجيل الطلاب بالسعة وقائمة الانتظار، والمدرسون والمواد والصفوف والقاعات.',
      'Group schedules and sessions software', 'Groups with their subject, teacher, grade and weekly schedule, sessions created automatically, enrollments with capacity and a waitlist, and your master data.'],
  },
  {
    slug: 'students', key: 'students', order: 18, mock: null,
    title: ['الطلاب', 'Students'],
    h1: ['ملف لكل طالب وولي أمره', 'A record for every student and guardian'],
    lead: ['صفحة لكل طالب تجمع بياناته وولي أمره ومجموعاته وحضوره ودرجاته ومدفوعاته، وقائمة طلاب تبحث فيها وتصفّيها وتصدّرها، واستيراد من ملف إكسل تنقل به كل طلابك في دقائق.',
      'A page for every student with their details, guardian, groups, attendance, marks and payments; a students list you search, filter and export; and an Excel import to bring all your students in within minutes.'],
    rows: [
      ['كل شيء عن الطالب في صفحة واحدة', 'في رأس الصفحة كود الطالب وحالته (مستمر، أو موقوف، أو متخرج، أو منسحب)، وعدد مجموعاته ونسبة حضوره والمستحق عليه، و«طباعة بطاقة الطالب»، و«محادثة واتساب» إن فعّلت محادثات واتساب. ثم التبويبات: البيانات الأساسية، وولي الأمر، والمجموعات، والحضور، والدرجات، وخطة الدفع والمدفوعات، والبوابة والتعلّم والمنصة التعليمية حين تكون مفعّلة.',
        'Everything about a student on one page', 'At the top: the student’s code and status (active, suspended, graduated or withdrawn), their number of groups, attendance rate and amount due, “Print student card”, and “WhatsApp chat” when WhatsApp chats are on. Then the tabs: Basic info, Guardian, Groups, Attendance, Marks, Plan & payments, and the Portal, Learning and learning-platform tabs when they are turned on.',
        link('دليل صفحة الطالب', 'The student page guide', '/help/getting-started/student-page')],
      ['البيانات الأساسية وولي الأمر', 'الاسم بالعربية والإنجليزية، ورقم محمول الطالب وواتساب، والرقم القومي (ومنه يُملأ تاريخ الميلاد والنوع والمحافظة إن كانت فارغة)، والصف والشعبة والمدرسة والعنوان. وفي «ولي الأمر» اسمه ورقم محموله وصلة القرابة، وإلى رقمه تُرسل رسائل الغياب والمستحقات عبر واتساب.',
        'Basic info and the guardian', 'Name in Arabic and English, the student’s mobile and WhatsApp numbers, the national ID (which fills in the birth date, gender and governorate when they are empty), grade, track, school and address. The Guardian tab holds the guardian’s name, mobile number and relation, and absence and dues messages go to that number on WhatsApp.'],
      ['مجموعات الطالب', 'يعرض تبويب «المجموعات» اشتراكات الطالب بمجموعاتها ومدرسيها وحالتها وتاريخ بدايتها، و«إضافة إلى مجموعة» يسجّله في مجموعة أخرى بعد أن ترى الأماكن المتاحة فيها، أو يضيفه إلى قائمة انتظارها إن كانت مكتملة. ولتغيير تاريخ بداية اشتراكات كثيرة مرة واحدة، حددها في قائمة «الاشتراكات» واختر «تعديل جماعي»، فتُعاد مستحقاتها غير المسددة من التاريخ الجديد.',
        'The student’s groups', 'The Groups tab lists the student’s enrollments with their group, teacher, status and start date, and “Add to a group” enrolls them in another group once you see its free seats, or puts them on its waitlist when it is full. To move the start date of many enrollments at once, select them in the Enrollments list and choose “Mass edit”: their unpaid dues are recalculated from the new date.'],
      ['الحضور والدرجات', 'يعدّ تبويب «الحضور» كل حالة، ومنها «حضر في مجموعة أخرى» والزيارات لمجموعات أخرى، مع نسبة الحضور وسجل كل حصة. ويعرض تبويب «الدرجات» نتائج كل مادة والاختبارات، و«رابط النتائج» الذي يفتحه ولي الأمر دون تسجيل دخول.',
        'Attendance and marks', 'The Attendance tab counts each status, including “Attended in another group” and visits to other groups, with the attendance rate and every session’s record. The Marks tab shows the results of each subject, the exams, and the results link the guardian opens without signing in.'],
      ['المدفوعات من الصفحة نفسها', 'في «خطة الدفع والمدفوعات» المستحق حتى اليوم والمتأخرات والرصيد والاستحقاق القادم، ثم خطط الدفع والأقساط والمدفوعات وعمليات الاسترداد، مع «تعيين خطة» و«تحصيل دفعة» و«استرداد» لمن له صلاحيتها. ولا يظهر هذا التبويب للمدرس.',
        'Payments on the same page', 'Plan & payments shows what is due until today, the overdue amount, the credit and the next due date, then the payment plans, installments, payments and refunds, with “Assign plan”, “Receive payment” and “Refund” for those allowed. Teachers never see this tab.',
        link('تفاصيل المدفوعات والأقساط', 'More about payments and installments', '/features/payments')],
      ['قائمة الطلاب واستيرادهم', 'ابحث في القائمة بالاسم أو المحمول أو الكود، ولو كُتب الاسم بهمزة مختلفة، وصفِّها بالحالة أو «لديه مستحقات» أو «متأخر في السداد» أو «غير مشترك في أي مجموعة»، وجمّعها واحفظ مفضلتك وصدّرها إلى إكسل. ولتبدأ، استورد طلابك من ملف إكسل، ومعهم مجموعاتهم ومتأخراتهم السابقة إن أردت.',
        'The students list, and importing it', 'Search the list by name, mobile or code, even when a name is typed with a different hamza, filter it by status, “Has dues”, “Overdue” or “Not in any group”, group it, save your favorites and export it to Excel. To start, import your students from an Excel file, with their groups and earlier arrears if you want.',
        link('دليل القوائم والتصفية والتصدير', 'The lists, filters and export guide', '/help/admin/lists-filters-export')],
    ],
    faq: [
      ['هل يمكن إضافة رقم محمول لولي أمر آخر؟', 'نعم، إذا فعّلت بوابة الطلاب وأولياء الأمور: من تبويب «البوابة» في صفحة الطالب تضيف حتى 4 أرقام محمول إضافية بصلة القرابة (الأم، أو الأب، أو ولي أمر آخر)، فيتابع صاحب كل رقم الطالب في البوابة.',
        'Can I add a mobile number for another guardian?', 'Yes, once the student and guardian portal is on: on the student page’s Portal tab you add up to 4 more mobile numbers with their relation (mother, father or another guardian), and each number’s owner follows the student in the portal.'],
      ['ماذا أفعل بطالب ترك المركز؟', 'غيّر حالته إلى «منسحب» أو «متخرج»، أو أرشفه، فيبقى سجله كاملًا: حضوره ودرجاته ومدفوعاته. وتعرض القائمة الطلاب المستمرين افتراضيًا، وتجد غيرهم بتصفية الحالة أو «المؤرشف».',
        'What do I do with a student who left?', 'Change their status to “Withdrawn” or “Graduated”, or archive them, and their whole record stays: attendance, marks and payments. The list shows active students by default, and you find the others by filtering on the status or “Archived”.'],
      ['كيف أنقل طلابي من ملف إكسل؟', 'من «الطلاب» ← «استيراد من إكسل»: نزّل النموذج الجاهز أو ارفع ملفك، واربط أعمدته، وراجع الصفوف قبل الحفظ. الخطوات كاملة في [دليل استيراد الطلاب](/help/getting-started/import-students)، واستيراد المجموعات والبيانات الأساسية وخطط الدفع في [دليل استيراد البيانات الأخرى](/help/getting-started/import-other-data).',
        'How do I bring my students over from Excel?', 'Under “Students” → “Import from Excel”: download the ready template or upload your own file, match its columns and review the rows before saving. Every step is in the [student import guide](/help/getting-started/import-students), and importing groups, master data and payment plans in the [guide to importing other data](/help/getting-started/import-other-data).'],
    ],
    tryName: ['إدارة الطلاب', 'student records'],
    related: 'excel',
    seo: ['برنامج إدارة بيانات الطلاب وأولياء الأمور', 'صفحة لكل طالب: بياناته وولي أمره ومجموعاته وحضوره ودرجاته ومدفوعاته، وقائمة طلاب بالتصفية والتجميع والتصدير، واستيراد الطلاب من إكسل.',
      'Student and guardian records software', 'A page for every student: details, guardian, groups, attendance, marks and payments, a students list with filters, grouping and export, and Excel import.'],
  },
  // 2026-10-29: «الكتب والمذكرات» (phase 1, docs/INVENTORY.md; live since 96413b86) — every sentence checked against
  // apps/api/src/inventory, features/inventory, the POS «الكتب» tab and the portal «كتبي», and help 35–38. Phase 1 only:
  // nothing about shipping, and no push notification to guardians (book.ready is an app push; the app is not offered).
  // In both plans (no plan gate). `order` 19: after the students' 18, so no order moves.
  {
    slug: 'books', key: 'books', order: 19, mock: null, isNew: true,
    title: ['الكتب والمذكرات', 'Books and handouts'],
    lead: ['أصناف مركزك من كتب ومذكرات برموزها الشريطية وملصقاتها: تستلمها في المخزن، وتبيعها أو تسلّم النسخ المجانية لطلاب المجموعات من شاشة الاستقبال بمسح بطاقة الطالب، والمخزون والتقارير أمامك.',
      'Your center’s books and handouts with their barcodes and labels: receive them into stock, sell them or hand free copies to your groups’ students at the reception screen with a card scan, and keep the stock and the reports in view.'],
    rows: [
      ['أصناف برموزها الشريطية', 'كتاب أو مذكرة أو صنف آخر بسعره، ورقم ISBN أو EAN المطبوع عليه، أو رمز داخلي ينشئه النظام إن لم يكن له رمز. يرفض النظام الرقم الخاطئ، ويحوّل رقم ISBN القديم من 10 أرقام إلى 13 رقمًا. وتستورد الأصناف من ملف إكسل.',
        'Items with their barcodes', 'A book, a handout or any other item with its price, and the ISBN or EAN printed on it, or an internal code the system creates when it has none. A wrong number is refused, and an old 10-digit ISBN becomes its 13-digit one. Items import from Excel too.'],
      ['ملصقات تطبعها بنفسك', 'اطبع ملصقات الأصناف باسمها وسعرها ورمزها الشريطي على ورق A4 (24 ملصقًا في الورقة)، أو على طابعة ملصقات 50×25 مم أو 40×30 مم، فيقرؤها قارئ الرموز في شاشة الاستقبال.',
        'Labels you print yourself', 'Print item labels with the name, price and barcode on A4 (24 labels a sheet) or on a 50×25 mm or 40×30 mm label printer, and the reception screen’s scanner reads them.'],
      ['استلام البضاعة والمخزون', 'امسح كل نسخة في «استلام بضاعة»، واكتب تكلفة الوحدة والمورد إن أردت، فيزيد الرصيد فورًا. ولكل صنف رصيده والمحجوز منه والمتاح ومتوسط تكلفته وكل حركاته، مع «تسوية» و«إعدام تالف» و«الجرد».',
        'Receiving goods, and the stock', 'Scan each copy under “Receive goods”, add the unit cost and the supplier if you like, and the stock goes up at once. Every item has its on-hand, reserved and available copies, its average cost and all its moves, with adjustments, write-offs and stock counts.',
        link('دليل استلام البضاعة والجرد والتقارير', 'Receiving goods, stock counts and reports', '/help/books/books-receiving-and-counts')],
      ['البيع والنسخ المجانية في شاشة الاستقبال', 'امسح بطاقة الطالب ثم افتح «الكتب»: تظهر نسخه المجانية المستحقة وأصناف مجموعاته. امسح الكتاب ثم «تحصيل وطباعة». يسدد المبلغ الكتب وحدها، ولا يُستخدم رصيد الطالب فيها، والنسخة المجانية تُسلَّم مرة واحدة لكل طالب.',
        'Sales and free copies at the reception', 'Scan the student’s card, then open “Books”: their free copies due and their groups’ items show. Scan the book, then “Collect and print”. The money pays the books only, the student’s credit is never used for them, and a free copy is handed to each student once.',
        link('دليل البيع والتسليم في شاشة الاستقبال', 'Selling and handing over at the reception', '/help/books/books-at-the-reception')],
      ['بيع سريع لمن يشتري من خارج المركز', 'لولي أمر زائر أو أي مشترٍ: اسمه ورقم محموله اختياريان، وإيصال بيع خاص لا يدخل في حساب أي طالب، ويظهر في «ملخص اليوم» مع النسخ المجانية المسلّمة.',
        'A quick sale to buyers from outside', 'For a visiting parent or any buyer: their name and mobile are optional, with a sale receipt of its own that goes to no student’s account, and it shows in today’s summary with the free copies handed over.'],
      ['الطلبات والمرتجعات والتقارير', 'اطلب للطالب صنفًا غير متوفر فيُحجز له مع البضاعة التالية، وأبلغ ولي الأمر برسالة واتساب جاهزة. وأرجع ما يعود إلى المخزن فيصبح ثمنه رصيدًا للطالب تصرفه بـ«استرداد». وتقارير المخزون وقيمته والمبيعات والنسخ المجانية لكل مجموعة، ويتابع ولي الأمر طلباته في «كتبي».',
        'Orders, returns and reports', 'Pre-order an item that is out of stock and it is held for the student with the next goods, then tell the guardian with a ready WhatsApp message. Take returns back into stock and their money becomes the student’s credit, paid out with a refund. Reports of the stock and its value, sales and free copies per group, and parents follow their orders in “My books”.',
        link('دليل الطلبات والمرتجعات', 'Book orders and returns', '/help/books/books-orders-and-returns')],
    ],
    faq: [
      ['هل أستخدم الرمز الشريطي المطبوع على الكتاب؟', 'نعم: اكتب رقم ISBN أو EAN المطبوع على الصنف، أو امسحه بقارئ الرموز. وإن لم يكن للصنف رمز، مثل المذكرات التي يطبعها المركز، ينشئ النظام رمزًا داخليًا تطبعه على ملصقاته.',
        'Can I use the barcode printed on the book?', 'Yes: enter the ISBN or EAN printed on the item, or scan it. When an item has none, such as the handouts your center prints, the system creates an internal code that you print on its labels.'],
      ['هل يختلط ثمن الكتب بمستحقات الطالب؟', 'لا. المبلغ الذي يُدفع في الكتب يسددها وحدها، فلا يُخصم منه شيء لمستحقات قديمة، ولا يُستخدم رصيد الطالب في سداد الكتب. ويُطبع في إيصال الطالب المعتاد «اسم الصنف × العدد».',
        'Does book money mix with the student’s dues?', 'No. What is paid for books pays the books only: none of it goes to old dues, and the student’s credit never pays for books. The student’s usual receipt prints “item name × quantity”.'],
      ['هل أحتاج إلى قارئ رموز؟', 'لا. ابحث عن الصنف بالاسم أو الكود، أو اضغطه من أصناف مجموعات الطالب، والقارئ يجعل البيع أسرع.',
        'Do I need a scanner?', 'No. Search for the item by name or code, or press it among the student’s group items; a scanner just makes selling faster.'],
      ['هل الكتب والمذكرات في الباقتين؟', 'نعم، في «الباقة الأساسية» و«باقة التعلّم»، وفي التجربة المجانية، دون رسوم إضافية.',
        'Are books and handouts in both plans?', 'Yes, in the Basic plan and the Learning plan, and in the free trial, with no extra fee.'],
    ],
    tryName: ['الكتب والمذكرات', 'books and handouts'],
    related: 'books',
    seo: ['الكتب والمذكرات: المخزون والبيع في مركزك', 'أصناف برموزها الشريطية وملصقاتها، واستلام البضاعة والجرد، والبيع وتسليم النسخ المجانية من شاشة الاستقبال، والبيع السريع، والمرتجعات والتقارير.',
      'Books and handouts: stock and sales', 'Items with barcodes and labels, receiving goods and stock counts, sales and free copies at the reception, quick sales, returns and reports.'],
  },
  // 2026-10-29: «الحسابات» (ACC-1, docs/ACCOUNTING.md; help 40–45): every claim checked against apps/api/src/accounting and
  // the app's labels (i18n accounting / pos). ACC-2 (2026-10-30, §16–§20): supplier bills and payments, aging, the balance
  // sheet, the period lock, opening balances. Not claimed: teacher settlements (ACC-3), VAT or tax filing, payroll. The hero is the INTERACTIVE mock screen `accounting` (four screens behind tabs).
  {
    slug: 'accounting', key: 'accounting', order: 20, mock: 'accounting', isNew: true,
    title: ['الحسابات', 'Accounting'],
    lead: ['حسابات مركزك تُسجَّل وحدها: كل تحصيل واسترداد وبيع ومصروف قيدٌ مزدوج في الدفاتر، ونقدية الاستقبال في ورديات تُغلق بعدّ الصندوق، والمصروفات بحد يومي واعتماد، وفواتير الموردين وسدادها في مكان واحد، والتقارير المالية والميزانية جاهزة متى أردتها.',
      'Your center’s books keep themselves: every payment, refund, sale and expense is posted as a double entry, front-desk cash runs in shifts closed with a count, expenses have a daily limit and approval, supplier bills and payments sit in one place, and the reports and balance sheet are always ready.'],
    rows: [
      ['قيد مزدوج من كل عملية', 'كل إيصال واسترداد ومستحق وبيع كتاب واستلام بضاعة ومصروف وإيراد يُسجَّل قيدًا مزدوجًا تلقائيًا، مدينه يساوي دائنه، على شجرة حسابات جاهزة على النمط المصري تضيف إليها حساباتك الفرعية. ولا تُعدَّل القيود ولا تُحذف: يُصحَّح الخطأ بإلغاء المستند نفسه أو بقيد عكسي، وللمحاسب القيود اليدوية.',
        'A double entry from every operation', 'Every receipt, refund, charge, book sale, goods receipt, expense and income is posted automatically as a double entry, its debit equal to its credit, on a ready Egyptian-style chart of accounts you add your own sub-accounts to. Entries are never edited or deleted: a mistake is corrected by voiding the document itself or with a reversal, and the accountant posts manual journals.',
        link('دليل شجرة الحسابات والقيود', 'The chart of accounts and journal entries', '/help/accounting/chart-of-accounts-and-journal')],
      ['وردية الصندوق في شاشة الاستقبال', 'يفتح موظف الاستقبال ورديته برصيد البداية، فتُحسب على صندوقها كل نقدية يسجلها. وعند الإغلاق يكتب ما عدّه، فيعرض النظام النقدية المتوقعة والفرق زيادةً أو عجزًا بسببه، ويطبع تقرير الوردية بدل «ملخص اليوم». ويستطيع المركز أن يشترط فتح وردية قبل تحصيل النقدية.',
        'Cash shifts at the reception screen', 'The front desk opens its shift with the opening float, and every cash amount it records counts on that drawer. At the close it enters what it counted: the system shows the expected cash and the difference, over or short, with its reason, and prints the shift report instead of “Today’s summary”. The center can require an open shift before cash is taken.',
        link('دليل وردية الصندوق', 'Cash shifts at the reception screen', '/help/accounting/cash-shifts')],
      ['إيرادات ومصروفات أخرى من الاستقبال', 'لوحة في شاشة الاستقبال لـ«إيراد متنوع» مثل تصوير المستندات، و«مصروف» مع صورة فاتورته، و«إيداع نقدية» و«سحب نقدية»، ولكل عملية إذن مطبوع برقمه على طابعة الإيصالات.',
        'Other income and expenses at the front desk', 'A reception-screen panel for “Other income” such as photocopying, an “Expense” with a photo of its invoice, “Cash in” and “Cash out”, each with a numbered voucher printed on the receipt printer.',
        link('دليل إيرادات ومصروفات أخرى', 'Other income and expenses at the reception', '/help/accounting/other-income-and-expenses')],
      ['حد يومي للمصروفات واعتماد', 'لكل كاشير حد يومي للمصروفات (1000 جنيه في البداية، ويغيره المركز): ما يتجاوزه ينتظر اعتماد صاحب المركز أو المحاسب، وتخرج نقديته من الصندوق عهدةً باسم من سجّله حتى يُعتمد أو يُرفض. ولا يعتمد أحد مصروفًا سجّله بنفسه.',
        'A daily expense limit, and approval', 'Each cashier has a daily expense limit (1,000 pounds at first; the center changes it): anything over it waits for the owner’s or the accountant’s approval, and its cash leaves the drawer as an advance in the name of whoever recorded it until it is approved or rejected. Nobody approves an expense they recorded.',
        link('دليل المصروفات وحد الاعتماد', 'Expenses and the approval limit', '/help/accounting/expenses-and-approval')],
      ['الخزائن والتحويلات', 'الخزينة الرئيسية وصناديق الاستقبال والحساب البنكي والمحفظة الإلكترونية، ولكل طريقة دفع خزينتها: فودافون كاش إلى المحفظة وإنستاباي إلى البنك. والتحويل بين الخزائن بإذن مطبوع، ولكل خزينة «دفتر النقدية» برصيدها بعد كل حركة.',
        'Treasuries and transfers', 'The main treasury, the reception drawers, the bank account and the e-wallet, and a treasury for each payment method: Vodafone Cash to the wallet, InstaPay to the bank. Transfers between treasuries come with a printed voucher, and every treasury has its cash book with the balance after each movement.',
        link('دليل الخزائن والتحويلات', 'Treasuries, transfers and payment methods', '/help/accounting/treasuries-and-transfers')],
      ['تقارير مالية جاهزة', '«ميزان المراجعة»، و«دفتر الأستاذ»، و«دفتر النقدية»، و«تقرير النقدية اليومي»، و«قائمة الدخل» بجوار الفترة السابقة، و«المصروفات حسب البند»، و«الإيرادات حسب المصدر» لكل مجموعة أو مدرس أو مادة، مع التصدير إلى إكسل والطباعة. ويرى صاحب المركز على الصفحة الرئيسية صافي ربح الشهر والنقدية في الخزائن.',
        'Financial reports, ready', 'The trial balance, the account ledger, the cash book, the daily cash report, the income statement beside the previous period, expenses by category and revenue by source for each group, teacher or subject, with Excel export and printing. The owner sees this month’s net profit and the cash in the treasuries on the home page.',
        link('دليل التقارير المالية', 'Financial reports', '/help/accounting/financial-reports')],
    ],
    faq: [
      ['هل الحسابات في الباقتين؟', 'نعم، في «الباقة الأساسية» و«باقة التعلّم»، وفي التجربة المجانية، دون رسوم إضافية.',
        'Is accounting in both plans?', 'Yes, in the Basic plan and the Learning plan, and in the free trial, with no extra fee.'],
      ['هل تغني «الحسابات» عن المحاسب؟', 'لا. يسجّل النظام كل عملية قيدًا مزدوجًا ويجهّز التقارير المالية، ويبقى للمحاسب أن يراجعها، ويعتمد المصروفات، ويسجّل القيود اليدوية. وتشمل الحسابات فواتير الموردين وسدادها وأعمار الديون والميزانية و«إقفال الفترة»، ولا تشمل تسويات المدرسين ولا ضريبة القيمة المضافة والإقرارات الضريبية ولا حساب الرواتب.',
        'Does accounting replace my accountant?', 'No. The system posts every operation as a double entry and prepares the financial reports; your accountant still reviews them, approves expenses and posts the manual journals. It includes supplier bills and payments, aging, the balance sheet and the period lock, but not teacher settlements, VAT or tax filing, or payroll.'],
      ['مركزي يعمل منذ مدة: هل تدخل بياناته السابقة؟', 'نعم. يُرحِّل النظام المستحقات والمدفوعات والاسترداد والكتب والمخزون السابقة إلى الدفاتر بتواريخها، ثم يكتب المالك أو المحاسب الرصيد الفعلي لكل خزينة في خطوة «بدء الحسابات»، ويُسجَّل الفرق في «جاري المالك».',
        'My center has been running for a while: does its history come in?', 'Yes. The system posts the past charges, payments, refunds, books and stock to the books on their own dates, then the owner or the accountant enters each treasury’s real balance in the “Start accounting” step, and the difference goes to the owner’s current account.'],
      ['هل يرى المدرس الحسابات؟', 'لا. لا يرى المدرس شيئًا من الحسابات، ويسجّل موظف الاستقبال المصروفات والإيرادات على صندوق ورديته فقط، والتقارير لمن تسمح له صلاحياته.',
        'Can teachers see the accounts?', 'No. Teachers see nothing of the accounts, the front desk records expenses and income on its own shift’s drawer only, and the reports are for those whose permissions allow them.'],
    ],
    tryName: ['الحسابات', 'accounting'],
    related: 'accounting',
    seo: ['برنامج حسابات المراكز التعليمية', 'قيود مزدوجة تلقائية، ووردية الصندوق في الاستقبال، والمصروفات بحد يومي واعتماد، وفواتير الموردين وسدادها، وأعمار الديون والميزانية، في الباقتين.',
      'Accounting for education centers', 'Automatic double entries, cash shifts at the front desk, expenses with approval, supplier bills and payments, aging and the balance sheet, in both plans.'],
  },
];

/** SEO-D: the related guides' heading on every feature page */
const RELATED_TITLE = (): L => l('مقالات ذات صلة', 'Related guides');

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

function shotSections(f: FeatureCopy, m: SeedMedia): { shots: SiteSection[]; tools: SiteSection[]; how: SiteSection[] } {
  const fs = FEATURE_SHOTS[f.slug];
  if (!fs) return { shots: [], tools: [], how: [] };
  // «من داخل النظام» (paper) and, for a page with more screens than a section holds (Phase 11: «التعلّم»'s staff tools),
  // a second one of its own (white)
  const rowSections = (id: string, rows: FeatureShots['rows'], title: L, subtitle: L, band: 'paper' | 'white') => (['ar', 'en'] as const).flatMap((lang) => {
    const items = rows.flatMap((r) => {
      const shot = shotOf(m, r, lang);
      return shot ? [{ title: l(...r.title), text: l(...r.text), bullets: (r.bullets ?? []).map((b) => l(...b)), mock: null, link: r.more ?? null, before: noText(), ...shot }] : [];
    });
    return items.length ? [section(`f${f.key}${id}${lang}`, 'feature-rows', 'alternate', { title, subtitle, items }, { band, hidden: HIDDEN_IN[lang] })] : [];
  });
  const shots = rowSections('shots', fs.rows, l('من داخل النظام', 'Inside the system'), l(...fs.subtitle), 'paper');
  const tools = !fs.tools || !shots.length ? [] : rowSections('tools', fs.tools.rows, l(...fs.tools.title), l(...fs.tools.subtitle), 'white');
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
  return { shots, tools, how };
}

function featurePage(f: FeatureCopy): SeedPage {
  const id = (s: string) => `f${f.key}${s}`;
  const title = l(...f.title);
  const build = (m: SeedMedia) => {
    const extra = shotSections(f, m);
    const hero = section(id('hero'), 'hero', f.mock ? 'mockup' : 'centered', {
      ...pageHero(f.h1 ? l(...f.h1) : title, l(...f.lead), START_TRIAL(), BOOK_DEMO(), f.isNew ? NEW_BADGE() : noText()),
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
    }, { band: extra.how.length || !extra.shots.length || extra.tools.length ? 'paper' : 'white' });
    // SEO-D: the blog's guides on the page's subject, on the band the FAQ's is not (seo-keywords.md §8)
    const related = section(id('related'), 'blog-latest', 'cards', { title: RELATED_TITLE(), kind: 'blog', count: 3, tag: f.related },
      { band: faq.design?.background === 'muted' ? 'white' : 'paper' });
    const cta = section(id('cta'), 'cta-band', 'contrast', ctaBand(
      l(`جرّب ${f.tryName[0]} في مركزك`, `Try ${f.tryName[1]} at your center`),
      FEATURE_CTA_LEAD(),
    ));
    const og = m.optional(`og.feat.${f.slug}`);
    return { sections: [hero, rows, ...extra.shots, ...extra.tools, ...extra.how, faq, related, cta], seo: { ...seo(...f.seo), ogImageMediaId: og?.mediaId ?? null } };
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
    // SEO-D (owner decision O2, 2026-10-29): a «قريبًا» page has no product behind it — noindex until it ships, so it is
    // out of the sitemap, llms.txt and the search index (it stays linked from /features and the footer)
    ...withMedia((m) => ({ sections, seo: { ...seo(...s.seo, true), ogImageMediaId: m.optional(`og.feat.${s.slug}`)?.mediaId ?? null } })),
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
  // Phase 11: the ~3-minute tour video before the closing band (tour-video.ts)
  ...withMedia((m) => ({
    sections: [
      section('featureshero', 'hero', 'centered', pageHero(
        // SEO-D (seo-keywords.md §6, K02): the hub's h1 names its search term
        l('كل مزايا إدارة الدروس الخصوصية في نظام واحد', 'Every feature for running a tuition center'),
        // Phase 11: «التعلّم» is listed here, so the lead names its plan instead of «في كلتا الباقتين» (docs/PHASE11-PLAN.md)
        l('كل ما يحتاجه المركز التعليمي، من لوحة المتابعة والمجموعات والحضور حتى رسالة ولي الأمر وموقع المركز، دون رسوم على عدد الطلاب. و«التعلّم» في «باقة التعلّم».',
          'Everything an education center needs, from the dashboard, groups and attendance to the parent’s message and the center’s website, with no per-student fees. “Learning” is in the Learning plan.'),
        START_TRIAL(), BOOK_DEMO(),
      ), { band: 'paper' }),
      // 2026-10-30: the three audience pages (pages/audiences.ts), on the hero's paper: they close it, and the bands below keep alternating
      group('featuresaudiences', l('لمن ECMS Pro؟', 'Who ECMS Pro is for'), AUDIENCE_CARDS.map((c) => ({ ...card(c.icon, c.slug, c.title, c.text), link: link(c.link[0], c.link[1], `/features/${c.slug}`) })), 'paper'),
      // 2026-10-29: «الحسابات», the newest, first, then «الكتب والمذكرات» (six cards: three columns, two rows)
      group('featuresnew', l('الجديد', 'New'), [
        card('calculator', 'accounting', ['الحسابات', 'Accounting'],
          ['قيود تلقائية من كل عملية، ووردية الصندوق في الاستقبال، وقائمة الدخل.', 'Automatic entries from every operation, cash shifts at the front desk and the income statement.'], true),
        card('book', 'books', ['الكتب والمذكرات', 'Books and handouts'],
          ['أصناف برموزها الشريطية، وبيع ونسخ مجانية من شاشة الاستقبال.', 'Items with barcodes, and sales and free copies at the reception.'], true),
        card('message-circle', 'whatsapp-business', ['واتساب للأعمال', 'WhatsApp Business'],
          ['رسائل المركز من رقمه مباشرة، بحالة التسليم والقراءة.', 'The center’s messages from its own number, with delivered and read ticks.'], true),
        card('messages-square', 'whatsapp-chat', ['محادثات واتساب', 'WhatsApp chats'],
          ['ردود أولياء الأمور في صندوق واحد لفريقك.', 'Parents’ replies in one inbox for your team.'], true),
        card('globe', 'center-website', ['موقع المركز', 'Center website'],
          ['موقع عام لمركزك تحرره بنفسك، بمواعيد المجموعات ونموذج تسجيل.', 'A public site you edit yourself, with group schedules and a sign-up form.'], true),
        card('smartphone', 'portal', ['بوابة الطلاب وأولياء الأمور', 'Student and guardian portal'],
          ['دخول برقم المحمول لمتابعة الحضور والدرجات.', 'Sign in with a mobile number to follow attendance and marks.'], true),
      ], 'white'),
      group('featuresdaily', l('العمل اليومي', 'Day to day'), [
        card('layout-dashboard', 'dashboard', ['لوحة المتابعة', 'Dashboard'], ['مؤشرات اليوم وحصصه والمتأخرون، وإشعارات فورية.', 'Today’s figures, sessions and overdue students, with live notifications.']),
        card('clipboard-check', 'attendance', ['الحضور والحضور الذاتي', 'Attendance and self check-in'], ['كشف لكل حصة، ومسح البطاقة عند الباب.', 'A register for every session, and card scans at the door.']),
        card('scan-line', 'reception', ['شاشة الاستقبال والإيصالات', 'Reception screen and receipts'], ['بحث وتحصيل وطباعة إيصال حراري في ثوانٍ.', 'Find, collect and print a thermal receipt in seconds.']),
        card('banknote', 'payments', ['المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds'],
          ['خطط دفع مرنة، ورصيد ومتأخرات محسوبة دائمًا.', 'Flexible plans, with credit and overdue amounts always up to date.']),
      ], 'paper', 2),
      // Phase 11: the groups with their sessions and master data, the student record, and the imports and lists
      group('featuresorg', l('المجموعات والطلاب', 'Groups and students'), [
        card('calendar-days', 'groups-schedules', ['المجموعات والمواعيد', 'Groups and schedules'],
          ['مواعيد أسبوعية وحصص تُنشأ وحدها، والمدرسون والمواد والصفوف والقاعات.', 'Weekly schedules and sessions created on their own, with teachers, subjects, grades and rooms.']),
        card('users', 'students', ['الطلاب', 'Students'],
          ['صفحة لكل طالب بولي أمره ومجموعاته وحضوره ودرجاته ومدفوعاته.', 'A page for every student with their guardian, groups, attendance, marks and payments.']),
        card('file-spreadsheet', 'import-export', ['الاستيراد والتصدير', 'Import and export'],
          ['انقل طلابك من ملف إكسل بربط الأعمدة ومراجعة البيانات قبل الحفظ، وصدّر أي قائمة.',
            'Bring your students over from an Excel file by matching columns and reviewing the data first, and export any list.']),
      ], 'white'),
      // Phase 10: «التعلّم» (the Learning plan only, as its card says) beside the tadreb.live connection, two by two
      group('featuresfamilies', l('الطلاب وأولياء الأمور', 'Students and parents'), [
        card('graduation-cap', 'marks', ['الدرجات ونتائج واتساب', 'Marks and WhatsApp results'], ['تسميع وواجب واختبارات، ورابط نتائج لكل طالب.', 'Recitation, homework and exams, with a results link for every student.']),
        // 2026-10-29: the card carries the home bento's former reminders tile text (the tile gave its place to «الكتب والمذكرات»)
        card('bell', 'reminders', ['رسائل التذكير والإشعارات', 'Reminders and notifications'],
          ['رسائل جاهزة للغياب والمستحقات، وإشعارات بالتحصيل والغياب والمتأخرات.', 'Ready messages for absences and dues, and notifications for payments, absences and overdue amounts.']),
        card('presentation', 'learning', ['التعلّم الإلكتروني', 'Online learning'],
          ['في باقة التعلّم: مقررات ودروس واختبارات إلكترونية في بوابة المركز، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب.',
            'In the Learning plan: online courses, lessons and quizzes in the center’s portal, and encrypted videos that do not play outside the student’s account.'], true),
        card('book-open', 'lms', ['المنصة التعليمية', 'Learning platform'],
          ['اشتراك تلقائي في دورة الشهر على tadreb.live عند السداد.', 'Automatic enrollment in the month’s course on tadreb.live once it is paid.']),
      ], 'paper', 2),
      // Phase 11: the roles card carries the home bento's former roles tile text (the M1.1 mock's), the bento having
      // given its place to the dashboard and the groups
      group('featuresadmin', l('الإدارة', 'Running the center'), [
        card('shield-check', 'roles', ['الأدوار والصلاحيات', 'Roles and permissions'],
          ['لكل مستخدم دوره. المدرس يرى مجموعاته ودرجات طلابه فقط، دون المبالغ.', 'Every user gets a role. Teachers see their own groups and their students’ marks, never the money.']),
        card('globe', 'center-address', ['رابط خاص لكل مركز', 'An address for every center'],
          ['رابط وقاعدة بيانات مستقلة، ونطاق خاص إن أردت.', 'Its own address and database, and your own domain if you want one.']),
      ], 'white', 2),
      group('featuressoon', l('قريبًا', 'Coming soon'), [
        card('monitor', 'desktop', ['تطبيق سطح المكتب', 'Desktop app'], ['نافذة مستقلة لنظامك على الكمبيوتر.', 'Your system in its own window on a computer.']),
      ], 'paper'),
      ...tourVideoSections(m, 'featurestourvideo', 'white'),
      section('featurescta', 'cta-band', 'contrast', ctaBand(l('جرّب ECMS Pro في مركزك', 'Try ECMS Pro at your center'), FEATURE_CTA_LEAD())),
    ],
    seo: seo(
      'برنامج إدارة الدروس الخصوصية: كل المزايا',
      'كل ما يحتاجه مركز الدروس الخصوصية: المجموعات ومواعيدها، والحضور بالبطاقة، والتحصيل والأقساط، ورسائل واتساب لأولياء الأمور، والموقع والبوابة والتعلّم الإلكتروني.',
      'Tuition center management system: features',
      'Groups and schedules, card attendance, fees and installments, WhatsApp messages to parents, a center website, a parent portal, and online learning in its plan.',
    ),
  })),
};

export const FEATURE_PAGES: SeedPage[] = [overview, ...FEATURES.map(featurePage), ...SOON.map(soonPage)];
