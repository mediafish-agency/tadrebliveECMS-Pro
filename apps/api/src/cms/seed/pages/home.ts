/**
 * The home page (`/`, `/en`): the M1.1 mock docs/design/mock/home.html, section by section (docs/DESIGN.md §9.5), with
 * the copy of docs/design/copy/home.md (which mirrors this file).
 *
 * Choices the deck leaves to the seed: step 1 is the ASSISTED variant (production signs up in assisted mode; its `otp`
 * visual returns with instant mode); the testimonials are placeholders and stay HIDDEN in both languages until real,
 * consented quotes replace them; the CTA band's WhatsApp line is off until the sales number exists. The pricing teaser
 * is bound to the plans (no price is written here).
 */
import { BOOK_DEMO, HIDDEN, MORE_QUESTIONS, START_TRIAL, ctaBand, l, link, noText, qa, section, seo } from '../kit.js';
import type { BentoVisual, MockScreen } from '@ecms/shared';
import type { SeedPage } from '../types.js';

const hero = section('homehero', 'hero', 'split', {
  eyebrow: noText(),
  title: l('مركزك التعليمي في نظام واحد', 'Your center, in one system'),
  subtitle: l(
    'سجّل الحضور بمسح بطاقة الطالب، وحصّل الرسوم واطبع الإيصال في ثوانٍ، وأرسل الدرجات والغياب إلى أولياء الأمور عبر واتساب. نظام عربي صُمّم للمراكز التعليمية في مصر.',
    'Take attendance by scanning the student’s card, collect fees and print the receipt in seconds, and send marks and absences to parents on WhatsApp. Built Arabic-first for education centers in Egypt.',
  ),
  primary: link('ابدأ تجربتك المجانية لمدة 14 يومًا', 'Start your 14-day free trial', '/signup'),
  secondary: BOOK_DEMO(),
  media: null,
  // `pos` in a split hero is the composed stage: the reception screen, the printed receipt, the parent's phone, the toast
  mock: 'pos',
  badges: [
    { icon: 'circle-check', text: l('كل المزايا خلال التجربة', 'Every feature during the trial') },
    { icon: 'circle-check', text: l('دون بيانات دفع', 'No payment details') },
    { icon: 'circle-check', text: l('بالعربية والإنجليزية', 'Arabic and English') },
  ],
  flow: [
    l('مسح البطاقة', 'Card scan'),
    l('تسجيل الحضور', 'Check-in'),
    l('التحصيل وطباعة الإيصال', 'Payment and receipt'),
    l('رسالة ولي الأمر', 'The parent’s message'),
  ],
}, { band: 'paper' });

/** The trust bar: facts about the product, never invented customer counts (docs/DESIGN.md §9.13). */
const trust = section('hometrust', 'stats', 'facts', {
  title: l('لماذا ECMS Pro', 'Why ECMS Pro'),
  items: [],
  facts: [
    { title: l('قاعدة بيانات مستقلة', 'A database of its own'), text: l('لكل مركز، على رابطه الخاص', 'For every center, on its own address') },
    { title: l('14 يومًا مجانًا', '14 days free'), text: l('بكل المزايا ودون بيانات دفع', 'Every feature, no payment details') },
    {
      title: l('6 رسائل جاهزة', '6 ready messages'),
      text: l('للغياب والمستحقات والدرجات ونتائج الاختبارات، وتعدّل نصوصها بنفسك', 'For absences, dues, marks and exam results, with text you can edit'),
    },
    {
      title: l('إيصال حراري', 'Thermal receipts'),
      text: l('80 مم أو 58 مم، ومعه رمز QR لعرضه على الهاتف', '80 mm or 58 mm, with a QR code to view them on a phone'),
    },
  ],
}, { band: 'paper' });

const pair = (beforeAr: string, titleAr: string, textAr: string, beforeEn: string, titleEn: string, textEn: string) => ({
  title: l(titleAr, titleEn), text: l(textAr, textEn), bullets: [], media: null, mock: null, link: null, before: l(beforeAr, beforeEn),
});

/** Problem → solution: «قبل ECMS Pro» (`before`) → «مع ECMS Pro» (`title` + `text`). */
const pairs = section('homepairs', 'feature-rows', 'pairs', {
  title: l('ما تفعله اليوم بالورق، يتولاه النظام', 'What you do on paper today, the system takes over'),
  subtitle: l(
    'الكشوف الورقية ودفاتر التحصيل ومكالمات أولياء الأمور تستهلك وقت فريقك كل يوم. هذا ما يتغيّر من أول أسبوع.',
    'Paper registers, collection notebooks and calls to parents take your team’s time every day. Here is what changes in the first week.',
  ),
  items: [
    pair('كشف حضور ورقي لكل حصة، ثم نقله إلى دفتر في آخر اليوم.', 'كشف حضور على الشاشة', 'حاضر ومتأخر وبعذر وغائب بضغطة أو بمسح البطاقة، والتعديلات تُحفظ تلقائيًا.',
      'A paper register for every session, copied into a notebook at the end of the day.', 'An on-screen register', 'Present, late, excused or absent in one tap or a card scan, saved automatically.'),
    pair('إيصالات مكتوبة باليد، وحساب يدوي للمتبقي على كل طالب.', 'تحصيل من شاشة الاستقبال', 'إيصال حراري مرقّم يُطبع فورًا، والمستحق والرصيد محسوبان لكل طالب في كل لحظة.',
      'Handwritten receipts, and every student’s balance worked out by hand.', 'Payments at the reception screen', 'A numbered thermal receipt prints at once, and every student’s dues and credit are always up to date.'),
    pair('مكالمات ورسائل لأولياء الأمور واحدًا بعد الآخر.', 'رسائل واتساب جاهزة', 'للغياب والمستحقات والدرجات، تُفتح لكل ولي أمر بضغطة، ويُسجَّل كل ما أُرسل حتى لا يتكرر دون قصد.',
      'Calls and messages to parents, one after another.', 'Ready WhatsApp messages', 'For absences, dues and marks, opened for each parent in one tap. Every message sent is logged, so none goes out twice by mistake.'),
    pair('لا تعرف مَن تأخر في السداد إلا في آخر الشهر.', 'المتأخرات أمامك دائمًا', 'على الصفحة الرئيسية وفي قائمة المستحقات، مع إشعار فوري بكل تحصيل.',
      'You find out who is behind on payments only at the end of the month.', 'Overdue amounts always in view', 'On the home page and the dues list, with a live notification for every payment.'),
    pair('بيانات الطلاب موزعة بين ملفات إكسل وأوراق.', 'كل البيانات في مكان واحد', 'استيراد من إكسل بربط الأعمدة، وبحث وتصفية وتصدير في كل قائمة.',
      'Student data scattered across Excel files and paper.', 'All your data in one place', 'Import from Excel by matching columns, then search, filter and export every list.'),
  ],
}, { band: 'white' });

type Tile = {
  icon: string; title: [string, string]; text: [string, string]; size: 's' | 'm' | 'l'; href: string;
  visual: BentoVisual; soon?: boolean;
};
/** A bento tile: the whole tile links to the feature page (its label is the tile's title). */
const tile = (t: Tile) => ({
  icon: t.icon, title: l(...t.title), text: l(...t.text), media: null, mock: null, size: t.size,
  link: { label: l(...t.title), href: t.href }, visual: t.visual, soon: t.soon ?? false,
});

/** Rows of 7 + 5 and 5 + 7, then 4 + 4 + 4 (docs/DESIGN.md §9.7); the unreleased desktop app carries «قريبًا». */
const bento = section('homebento', 'feature-bento', 'default', {
  title: l('كل ما يحتاجه المركز في يومه', 'Everything a center needs in a day'),
  subtitle: l(
    'من أول طالب يدخل من الباب إلى ملخص اليوم عند الإغلاق. اختر ميزة لتعرف تفاصيلها.',
    'From the first student through the door to the day’s summary at closing. Pick a feature to learn more.',
  ),
  items: [
    tile({
      icon: 'clipboard-check', size: 'l', visual: 'attendance', href: '/features/attendance',
      title: ['الحضور والحضور الذاتي', 'Attendance and self check-in'],
      text: ['كشف لكل حصة بأربع حالات واختصارات لوحة المفاتيح ومسح البطاقة. وعند الباب يمسح الطالب بطاقته بنفسه على جهاز الحضور الذاتي.',
        'A register for every session with four statuses, keyboard shortcuts and card scanning. At the door, students scan their own card on the self check-in device.'],
    }),
    tile({
      icon: 'scan-line', size: 'm', visual: 'receipt', href: '/features/reception',
      title: ['شاشة الاستقبال والإيصالات', 'Reception screen and receipts'],
      text: ['امسح البطاقة فتظهر مستحقات الطالب وحصصه. حصّل بلوحة الأرقام، واطبع إيصالًا حراريًا يحمل رمز QR لعرضه على الهاتف.',
        'Scan a card to see the student’s dues and sessions. Collect on the keypad and print a thermal receipt with a QR code to view it on a phone.'],
    }),
    tile({
      icon: 'banknote', size: 'm', visual: 'months', href: '/features/payments',
      title: ['المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds'],
      text: ['اشتراك شهري أو بالحصة أو الدورة كاملة أو بالتقسيط. تُضاف الشهور تلقائيًا، ويُحسب الرصيد والمتأخرات، وللاسترداد إيصال خاص.',
        'Monthly, per session, full course or installments. Months are added automatically, credit and overdue amounts are tracked, and refunds get their own voucher.'],
    }),
    tile({
      icon: 'graduation-cap', size: 'l', visual: 'marks', href: '/features/marks',
      title: ['الدرجات ونتائج واتساب', 'Marks and WhatsApp results'],
      text: ['التسميع والواجب في كشف الحضور، واختبارات تُنشر نتائجها، ورابط نتائج خاص بكل طالب يصل إلى ولي الأمر عبر واتساب بعد كل حصة.',
        'Recitation and homework on the attendance register, exams with results you publish, and a private results link for every student that reaches the parent on WhatsApp after each session.'],
    }),
    tile({
      icon: 'bell', size: 's', visual: 'notifications', href: '/features/reminders',
      title: ['رسائل التذكير والإشعارات', 'Reminders and notifications'],
      text: ['رسائل جاهزة للغياب والمستحقات، وإشعارات بالتحصيل والغياب والمتأخرات.', 'Ready messages for absences and dues, and notifications for payments, absences and overdue amounts.'],
    }),
    tile({
      icon: 'book-open', size: 's', visual: 'lms', href: '/features/lms',
      title: ['المنصة التعليمية', 'Learning platform'],
      text: ['إن كان لمركزك موقع تعليمي على tadreb.live، يشترك الطالب في دورة الشهر تلقائيًا عند سداده.',
        'If your center has a learning site on tadreb.live, a paid month subscribes the student to that month’s course automatically.'],
    }),
    tile({
      icon: 'shield-check', size: 's', visual: 'roles', href: '/features/roles',
      title: ['الأدوار والصلاحيات', 'Roles and permissions'],
      text: ['لكل مستخدم دوره. المدرس يرى مجموعاته ودرجات طلابه فقط، دون المبالغ.', 'Every user gets a role. Teachers see their own groups and their students’ marks, never the money.'],
    }),
    tile({
      icon: 'file-spreadsheet', size: 's', visual: 'import', href: '/features/import-export',
      title: ['الاستيراد والتصدير', 'Import and export'],
      text: ['انقل طلابك من ملف إكسل بربط الأعمدة ومراجعة البيانات قبل الحفظ، وصدّر أي قائمة.',
        'Bring your students over from an Excel file by matching columns and reviewing the data first, and export any list.'],
    }),
    tile({
      icon: 'monitor', size: 's', visual: 'desktop', href: '/features/desktop', soon: true,
      title: ['تطبيق سطح المكتب', 'Desktop app'],
      text: ['نافذة مستقلة لنظام مركزك على أجهزة الكمبيوتر، دون شريط المتصفح.', 'Your center’s system in its own window on your computers, without the browser bar.'],
    }),
    tile({
      icon: 'globe', size: 's', visual: 'address', href: '/features/center-address',
      title: ['رابط خاص لكل مركز', 'An address for every center'],
      text: ['مركزك على رابطه الخاص وبقاعدة بيانات مستقلة، ويمكنك ربط نطاقك الخاص.', 'Your center on its own address with its own database, and you can connect your own domain.'],
    }),
  ],
}, { band: 'paper', anchor: 'features' });

type Tab = {
  icon: string; label: [string, string]; title: [string, string]; text: [string, string]; bullets: [string, string][];
  more: [string, string, string]; mock: MockScreen;
};
const tab = (t: Tab) => ({
  label: l(...t.label), title: l(...t.title), text: l(...t.text), media: null, mock: t.mock, icon: t.icon,
  bullets: t.bullets.map(([ar, en]) => l(ar, en)), link: link(...t.more),
});

/** The ink band: five screens as they appear in the system. */
const tour = section('hometour', 'product-tour', 'tabs', {
  title: l('جولة في النظام', 'Product tour'),
  subtitle: l('هذه هي الشاشات التي يعمل عليها فريقك كل يوم، كما تظهر في النظام.', 'These are the screens your team works on every day, as they appear in the system.'),
  tabs: [
    tab({
      icon: 'clipboard-check', mock: 'attendance', label: ['كشف الحضور', 'Attendance register'], title: ['كشف الحضور', 'Attendance register'],
      text: ['افتح حصة اليوم، وسجّل حضور المجموعة كلها في أقل من دقيقة.', 'Open today’s session and take the whole group’s attendance in under a minute.'],
      bullets: [
        ['حاضر ومتأخر وبعذر وغائب بضغطة، أو بالأرقام 1 إلى 4 من لوحة المفاتيح.', 'Present, late, excused or absent in one tap, or keys 1 to 4.'],
        ['«الكل حاضر» و«الباقون غائبون» لإنهاء الكشف بسرعة.', '“All present” and “Rest absent” finish the register quickly.'],
        ['درجة التسميع والواجب في الصف نفسه، ورسالة ولي الأمر جاهزة.', 'Recitation and homework marks on the same row, and the parent’s message ready.'],
      ],
      more: ['تفاصيل تسجيل الحضور', 'More about attendance', '/features/attendance'],
    }),
    tab({
      icon: 'scan-face', mock: 'kiosk', label: ['الحضور الذاتي', 'Self check-in'], title: ['الحضور الذاتي وبطاقة الطالب', 'Self check-in and student cards'],
      text: ['ضع جهازًا عند الباب، فيمسح كل طالب بطاقته ويدخل حصته دون انتظار.', 'Put a device at the door: every student scans their card and walks into the session without queuing.'],
      bullets: [
        ['يعرض اسم الطالب وحصته فقط، دون مبالغ أو درجات.', 'Shows the student’s name and session only, never amounts or marks.'],
        ['يُحتسب الطالب متأخرًا تلقائيًا حسب إعدادات المركز.', 'Late arrivals are marked late automatically, by your center’s rule.'],
        ['بطاقات بشعار المركز ورمز QR ورمز شريطي، تُطبع على ورق A4 أو طابعة بطاقات.', 'Cards with your logo, a QR code and a barcode, printed on A4 or a card printer.'],
      ],
      more: ['تفاصيل الحضور الذاتي', 'More about self check-in', '/features/attendance'],
    }),
    tab({
      icon: 'banknote', mock: 'student-account', label: ['حساب الطالب', 'Student account'], title: ['حساب الطالب', 'Student account'],
      text: ['كل ما على الطالب وما دفعه في صفحة واحدة، محسوب دائمًا.', 'Everything a student owes and has paid on one page, always up to date.'],
      bullets: [
        ['خطة دفع لكل اشتراك: شهري، أو بالحصة، أو الدورة كاملة، أو تقسيط.', 'A payment plan per enrollment: monthly, per session, full course or installments.'],
        ['الشهور تُضاف تلقائيًا، والزيادة تبقى رصيدًا يُخصم من الشهور القادمة.', 'Months are added automatically; overpayments stay as credit for the coming months.'],
        ['استرداد بإيصال خاص، مع سحب الطالب من مجموعاته إن أردت.', 'Refunds with their own voucher, and an option to withdraw the student from their groups.'],
      ],
      more: ['تفاصيل المدفوعات والأقساط', 'More about payments', '/features/payments'],
    }),
    tab({
      icon: 'graduation-cap', mock: 'results', label: ['نتائج الطالب', 'Student results'], title: ['نتائج الطالب على هاتف ولي الأمر', 'Results on the parent’s phone'],
      text: ['لكل طالب رابط نتائج خاص يفتح دون تسجيل دخول، ويصل مع رسالة الدرجات عبر واتساب.',
        'Every student has a private results link that opens without signing in and arrives with the marks message on WhatsApp.'],
      bullets: [
        ['الحضور والتسميع والواجب والاختبارات لكل مادة ومدرس.', 'Attendance, recitation, homework and exams per subject and teacher.'],
        ['التقدير المصري: ممتاز، جيد جدًا، جيد، مقبول، ضعيف.', 'The Egyptian rating scale: excellent, very good, good, pass, weak.'],
        ['لا تظهر نتائج أي اختبار حتى ينشرها المدرس.', 'No exam result shows until the teacher publishes it.'],
      ],
      more: ['تفاصيل الدرجات والنتائج', 'More about marks and results', '/features/marks'],
    }),
    tab({
      icon: 'layout-dashboard', mock: 'kpis', label: ['الصفحة الرئيسية', 'Home page'], title: ['الصفحة الرئيسية', 'Home page'],
      text: ['صورة المركز اليوم في نظرة واحدة، ومنها إلى أي عمل بضغطة.', 'Your center today at a glance, and any task one tap away.'],
      bullets: [
        ['الطلاب المستمرون وحصص اليوم ونسبة الحضور.', 'Active students, today’s sessions and the attendance rate.'],
        ['المحصَّل هذا الشهر والمتأخرات، وأكثر الطلاب تأخرًا في السداد.', 'Collected this month, overdue amounts and the students most behind on payments.'],
        ['يرى كل مستخدم ما تسمح به صلاحياته فقط.', 'Every user sees only what their permissions allow.'],
      ],
      // there is no dashboard page of its own: the overview lists every feature
      more: ['تفاصيل لوحة المتابعة', 'More about the dashboard', '/features'],
    }),
  ],
}, { band: 'ink', anchor: 'tour' });

/** «كيف تبدأ»: a real sequence (the renderer numbers it «الخطوة 1…»). Step 1 = the assisted signup. */
const steps = section('homesteps', 'steps', 'row', {
  title: l('ابدأ في ثلاث خطوات', 'Get started in three steps'),
  subtitle: l('لا تحتاج إلى تركيب أي برنامج. يعمل النظام في المتصفح على الكمبيوتر والهاتف.', 'Nothing to install. It runs in the browser on a computer or a phone.'),
  items: [
    {
      icon: 'user-plus', when: noText(), visual: null, title: l('أنشئ حسابك', 'Create your account'),
      text: l('أرسل اسمك ورقم المحمول وبيانات مركزك، ويتصل بك فريقنا لتفعيل مركزك.',
        'Send your name, mobile number and center details, and our team will call you to activate your center.'),
    },
    {
      icon: 'link', when: noText(), visual: 'slug', title: l('جهّز مركزك', 'Set up your center'),
      text: l('اختر اسم مركزك ورابطه، ثم استورد طلابك من ملف إكسل.', 'Choose your center’s name and address, then import your students from an Excel file.'),
    },
    {
      icon: 'printer', when: noText(), visual: 'card', title: l('ابدأ العمل', 'Start working'),
      text: l('اطبع بطاقات الطلاب، وافتح شاشة الاستقبال، وسجّل حضور أول حصة.', 'Print the student cards, open the reception screen and take your first session’s attendance.'),
    },
  ],
}, { band: 'white' });

const quote = (quoteAr: string, roleAr: string, quoteEn: string, roleEn: string) => ({
  quote: l(quoteAr, quoteEn), name: l('اسم توضيحي', 'Placeholder name'), role: l(roleAr, roleEn), center: noText(), photo: null,
});

/**
 * PLACEHOLDERS, hidden in both languages: never published as real quotes. Replace them with real ones (name, role,
 * governorate, with the person's written consent), then show the section from the editor — and swap the teaser's and
 * the FAQ's bands, so white and paper keep alternating (docs/DESIGN.md §9.3).
 */
const quotes = section('homequotes', 'testimonials', 'cards', {
  title: l('من أصحاب المراكز', 'From center owners'),
  items: [
    quote('كنا نقضي أول ساعة من كل يوم في مراجعة الكشوف. الآن يسجّل الطالب حضوره بنفسه عند الباب.', 'مدير مركز تعليمي، الجيزة',
      'We used to spend the first hour of every day checking registers. Now students check themselves in at the door.', 'Center manager, Giza'),
    quote('أكثر ما يطمئنني أن لكل إيصال رقمًا، وأن ولي الأمر يستطيع أن يراه على هاتفه.', 'محاسب، مركز تعليمي في المنصورة',
      'What reassures me most is that every receipt has a number, and parents can see it on their phones.', 'Accountant, a center in Mansoura'),
    quote('رسالة الدرجات بعد كل حصة جعلت أولياء الأمور يتابعون معنا أسبوعًا بأسبوع.', 'مدرس رياضيات، الإسكندرية',
      'The marks message after every session keeps parents following their children with us week by week.', 'Mathematics teacher, Alexandria'),
  ],
}, { band: 'paper', hidden: HIDDEN });

/** The teaser: the plan card is data-bound (its name, price or «تواصل معنا», trial line); `bullets` sit beside it. */
const teaser = section('homepricing', 'pricing', 'teaser', {
  title: l('باقة واحدة بكل المزايا', 'One plan with every feature'),
  subtitle: l(
    'سعر ثابت لكل مركز، شهريًا أو سنويًا، شامل ضريبة القيمة المضافة 14%. لا رسوم على عدد الطلاب ولا مزايا مخفية في باقات أعلى.',
    'A flat price per center, monthly or yearly, including 14% VAT. No per-student fees and no features held back for a higher tier.',
  ),
  showToggle: false,
  defaultPeriod: 'month',
  planCodes: [],
  note: l('الأسعار شاملة ضريبة القيمة المضافة 14%', 'Prices include 14% VAT'),
  bullets: [
    l('الحضور والحضور الذاتي', 'Attendance and self check-in'),
    l('شاشة الاستقبال والإيصالات', 'Reception screen and receipts'),
    l('المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds'),
    l('الدرجات والاختبارات والنتائج', 'Marks, exams and results'),
    l('رسائل واتساب والإشعارات', 'WhatsApp messages and notifications'),
    l('الأدوار والصلاحيات', 'Roles and permissions'),
  ],
  paymentMethods: [],
}, { band: 'paper' });

const faq = section('homefaq', 'faq', 'two-columns', {
  title: l('الأسئلة الشائعة', 'Frequently asked questions'),
  items: [
    qa('هل أحتاج إلى بطاقة دفع لبدء التجربة؟', 'لا. تبدأ التجربة دون أي بيانات دفع، وتستمر 14 يومًا بكل المزايا. وعند انتهائها تختار الدفع الشهري أو السنوي.',
      'Do I need a payment card to start the trial?', 'No. The trial starts without any payment details and lasts 14 days with every feature. When it ends, you choose to pay monthly or yearly.'),
    qa('ماذا يحدث لبياناتي بعد انتهاء التجربة؟', 'تبقى بياناتك كما هي. اشترك في أي وقت لتكمل العمل دون انقطاع. ولا نحذف بيانات أي مركز تلقائيًا، ويستطيع مالك المركز تصدير بياناته دائمًا.',
      'What happens to my data after the trial?', 'It stays as it is. Subscribe at any time to carry on without interruption. We never delete a center’s data automatically, and the center owner can always export it.'),
    qa('هل يعمل النظام على الهاتف؟', 'نعم. يعمل في متصفح الهاتف والكمبيوتر دون تثبيت. وتعمل شاشة الاستقبال وجهاز الحضور الذاتي على كمبيوتر بوضع ملء الشاشة.',
      'Does it work on a phone?', 'Yes. It runs in the browser on phones and computers with nothing to install. The reception screen and the self check-in device run full screen on a computer.'),
    qa('هل يمكنني نقل بيانات طلابي من إكسل؟', 'نعم. ارفع ملف إكسل أو CSV، واربط أعمدته بحقول النظام، وراجع البيانات قبل الاستيراد. ويتوفر نموذج جاهز بالعربية.',
      'Can I bring my students over from Excel?', 'Yes. Upload an Excel or CSV file, match its columns to the system’s fields and review the data before importing. A ready-made Arabic template is included.'),
    qa('كيف تصل الرسائل إلى أولياء الأمور؟', 'يجهّز النظام نص الرسالة ورقم محمول ولي الأمر، ويفتح محادثة واتساب بضغطة واحدة من جهاز الموظف، ويسجّل كل رسالة حتى لا تتكرر.',
      'How do messages reach parents?', 'The system prepares the text and the guardian’s mobile number and opens a WhatsApp chat in one tap from the staff member’s device. Every message is logged so it isn’t sent twice.'),
    qa('هل بيانات مركزي منفصلة عن المراكز الأخرى؟', 'نعم. لكل مركز قاعدة بيانات مستقلة ورابط خاص، ولا يستطيع أي مركز الوصول إلى بيانات غيره.',
      'Is my center’s data separate from other centers?', 'Yes. Every center has its own database and its own address, and no center can reach another center’s data.'),
    qa('ما الأجهزة التي أحتاجها لشاشة الاستقبال؟',
      'كمبيوتر بنظام Windows، وطابعة إيصالات حرارية 80 مم أو 58 مم، وقارئ رموز USB. ودليل التجهيز خطوة بخطوة في [مركز المساعدة](/help/reception/set-up-reception-screen).',
      'What hardware does the reception screen need?',
      'A Windows computer, an 80 mm or 58 mm thermal receipt printer and a USB scanner. A step-by-step setup guide is in the [help center](/help/reception/set-up-reception-screen).'),
    qa('هل يرى المدرس المبالغ؟', 'لا. يرى المدرس مجموعاته وحصصه ودرجات طلابه فقط، ولا تظهر له المستحقات ولا المدفوعات.',
      'Can teachers see the money?', 'No. Teachers see their own groups, sessions and their students’ marks only. Dues and payments are hidden from them.'),
  ],
  jsonLd: true,
  more: MORE_QUESTIONS(),
}, { band: 'white', anchor: 'faq' });

const cta = section('homecta', 'cta-band', 'contrast', ctaBand(
  l('جرّب ECMS Pro في مركزك 14 يومًا مجانًا', 'Try ECMS Pro at your center, free for 14 days'),
  l('أنشئ حساب مركزك، واستورد طلابك، وسجّل حضور أول حصة.', 'Create your center’s account, import your students and take your first session’s attendance.'),
  START_TRIAL(),
  BOOK_DEMO(),
));

export const HOME_PAGE: SeedPage = {
  slug: 'home',
  kind: 'home',
  title: l('الصفحة الرئيسية', 'Home page'),
  nav: { header: false, footer: false, order: 0 },
  langs: ['ar', 'en'],
  legalVersion: null,
  doc: {
    sections: [hero, trust, pairs, bento, tour, steps, quotes, teaser, faq, cta],
    seo: seo(
      'نظام إدارة المراكز التعليمية في مصر',
      'سجّل الحضور بمسح البطاقة، وحصّل الرسوم واطبع الإيصال فورًا، وأرسل الدرجات إلى أولياء الأمور عبر واتساب. جرّب ECMS Pro مجانًا لمدة 14 يومًا.',
      'Education center management for Egypt',
      'Take attendance with a card scan, collect fees and print receipts on the spot, and send marks to parents on WhatsApp. Try ECMS Pro free for 14 days.',
    ),
  },
};
