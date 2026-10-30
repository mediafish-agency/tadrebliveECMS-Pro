/**
 * Phase 7 (P7-E, docs/PHASE7-PLAN.md §E): the real screens of every feature page — the showcase's screenshots and loop
 * clips (e2e/showcase/shots/features.ts, cms/seed/media/manifest.ts), never a claim of their own: each row says what its
 * picture shows, in the words of the feature's copy (Phase 6 checked) and the app's own labels.
 *
 *  - `rows`: «من داخل النظام», a `feature-rows` of framed screenshots after the page's details — a desk shot in the
 *    browser frame with the path its address bar shows, a phone shot in the phone frame; a row with a `clip` loops the
 *    Arabic clip over its still on the Arabic page (the clips exist in Arabic only) and shows the English screenshot on
 *    the English page;
 *  - `how`: «كيف يعمل، خطوة بخطوة», a `product-tour` whose tabs are the first steps of the feature's help guide with the
 *    guide's own numbered pictures (`help.<slug>.step<n>`: the red ring's number is the step's), and the guide's link.
 *
 * Every shot exists in both languages (`<key>.desk.ar` / `.desk.en`, or `.phone.*`); the Arabic page uses the Arabic
 * shots and the English page the English ones (two sections, each hidden in the other language). Without the media
 * (a run without the manifest's files) neither section is written: the page is Phase 6's.
 */
import type { SiteLink } from '@ecms/shared';
import { link } from '../kit.js';
import { LEARNING_COPY_FACTS } from '../plans.js';

type Pair = [string, string];

export interface ShotRow {
  /** the manifest shot key without its view: `feat.attendance.sheet` → `.desk.ar` / `.desk.en` */
  shot: string;
  device: 'desk' | 'phone';
  /** the browser bar's path after alnour.ecms.tadreb.live (desk only) */
  path?: string;
  /** a loop clip `clip.<name>` (Arabic page only): its still is the clip's own poster */
  clip?: string;
  title: Pair;
  text: Pair;
  bullets?: Pair[];
  /** a link under the row's text (ACC-2's rows: the help article) */
  more?: SiteLink;
}

export interface HowStep {
  /** `help.<slug>.step<n>` (desk) */
  shot: string;
  path: string;
  label: Pair;
  title: Pair;
  text: Pair;
}

export interface FeatureShots {
  subtitle: Pair;
  rows: ShotRow[];
  /** Phase 11: a second section of screens after «من داخل النظام», for a page with more than its eight rows */
  tools?: { title: Pair; subtitle: Pair; rows: ShotRow[] };
  how?: { guide: Pair; href: string; steps: HowStep[] };
}

const A = (p: string) => `/admin${p}`;

export const FEATURE_SHOTS: Readonly<Record<string, FeatureShots>> = {
  attendance: {
    subtitle: ['كشف الحصة على الكمبيوتر والهاتف، وجهاز الحضور الذاتي عند الباب، والبطاقات المطبوعة، كما تظهر في ECMS Pro.',
      'The session register on a computer and a phone, the self check-in device at the door and the printed cards, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.attendance.sheet', device: 'desk', path: A('/attendance/412'), clip: 'clip.absence-send',
        title: ['الكشف أثناء الحصة', 'The register during the session'],
        text: ['أعلى الكشف عدد الحاضرين والمتأخرين والغائبين ومن لم يُسجَّل بعد. ولكل طالب الحالات الأربع وفوق كل حالة رقمها في لوحة المفاتيح، وبجوارها خانتا التسميع والواجب.',
          'The top of the register counts who is present, late, absent and not marked yet. Every student has the four statuses, each with its keyboard number, beside the recitation and homework boxes.'],
        bullets: [
          ['مسح البطاقة أو كتابة الكود في خانة واحدة.', 'Scan the card or type the code in one box.'],
          ['رقم الحصة وعنوان الدرس في رأس الكشف.', 'The lesson number and title at the top of the register.'],
          ['المستحق على الطالب بجوار اسمه لمن يرى المبالغ فقط.', 'What the student owes beside their name, only for users who see amounts.'],
          ['رسالة الغياب إلى ولي الأمر بضغطة من الكشف نفسه.', 'The absence message to the parent in one tap from the register itself.'],
        ],
      },
      {
        shot: 'feat.attendance.kiosk', device: 'desk', path: '/kiosk',
        title: ['الحضور الذاتي عند الباب', 'Self check-in at the door'],
        text: ['يمسح الطالب بطاقته، فيرحّب به الجهاز باسمه ويسجّل حضوره في حصته الحالية، دون انتظار عند الاستقبال.',
          'The student scans their card: the device greets them by name and checks them in to their current session, with no queue at the front desk.'],
        bullets: [
          ['لا يعرض الجهاز أي مبالغ أو درجات.', 'The device never shows amounts or marks.'],
          ['حساب خاص بالجهاز لا يفتح إلا صفحة الحضور الذاتي.', 'An account of its own that opens only the self check-in page.'],
        ],
      },
      {
        shot: 'feat.attendance.covered', device: 'desk', path: A('/attendance/356'),
        title: ['من حضر الدرس مع مجموعة أخرى', 'Attended the lesson with another group'],
        text: ['إذا غاب الطالب عن حصته وحضر الدرس نفسه مع مجموعة أخرى للمدرس نفسه، يظهر ذلك في صفه بكشف مجموعته، ولا يُحتسب غائبًا.',
          'When a student misses their session but attends the same lesson with another of the same teacher’s groups, their row on their own register says so, and they are not counted absent.'],
      },
      {
        shot: 'feat.attendance.sheet', device: 'phone',
        title: ['من الهاتف أيضًا', 'On a phone too'],
        text: ['الكشف نفسه على هاتف المدرس أو المساعد، بالحالات الأربع وخانة الكود و«الكل حاضر».',
          'The same register on the teacher’s or the assistant’s phone, with the four statuses, the code box and “All present”.'],
      },
      {
        shot: 'feat.attendance.cards', device: 'desk', path: '/print/cards',
        title: ['بطاقات جاهزة للطباعة', 'Cards ready to print'],
        text: ['عشر بطاقات على ورقة A4 بعلامات القص، أو بطاقة في كل صفحة لطابعة بطاقات PVC. على كل بطاقة شعار المركز واسم الطالب وكوده وصفه، ورمز QR ورمز شريطي.',
          'Ten cards on an A4 sheet with crop marks, or one card per page for a PVC card printer. Each card has the center’s logo, the student’s name, code and grade, a QR code and a barcode.'],
      },
      {
        shot: 'feat.attendance.log', device: 'desk', path: A('/m/attendance'),
        title: ['سجل الحضور', 'The attendance log'],
        text: ['كل تسجيل حضور بتاريخه ومجموعته وطالبه وحالته، هنا بتصفية «هذا الأسبوع»، مع التجميع والتصدير.',
          'Every attendance record with its date, group, student and status, here filtered on “This week”, with grouping and export.'],
      },
    ],
    how: {
      guide: ['تسجيل الحضور من كشف الحصة', 'Take attendance on the session register'], href: '/help/attendance/take-attendance',
      steps: [
        { shot: 'help.take-attendance.step1', path: A('/attendance'), label: ['1. افتح الحصة', '1. Open the session'],
          title: ['افتح حصة اليوم', 'Open today’s session'],
          text: ['من «المجموعات والحضور» ← «تسجيل الحضور» تظهر حصص اليوم بحالاتها، فافتح الحصة الجارية الآن.',
            'Under “Groups & attendance” → “Take attendance”, today’s sessions show with their state: open the one running now.'] },
        { shot: 'help.take-attendance.step2', path: A('/attendance/412'), label: ['2. اختر الحالة', '2. Mark each student'],
          title: ['حاضر، متأخر، بعذر، غائب', 'Present, late, excused, absent'],
          text: ['اختر الطالب واضغط 1 أو 2 أو 3 أو 4، أو اضغط الحالة نفسها. تُحفظ التعديلات تلقائيًا.',
            'Pick a student and press 1, 2, 3 or 4, or tap the status itself. Changes save automatically.'] },
        { shot: 'help.take-attendance.step3', path: A('/attendance/412'), label: ['3 و4. امسح، ثم «الكل حاضر»', '3–4. Scan, then “All present”'],
          title: ['امسح البطاقة، أو أنهِ الكشف بضغطة', 'Scan the card, or finish in one tap'],
          text: ['امسح بطاقة الطالب أو اكتب كوده فيُسجَّل حاضرًا، ثم «الكل حاضر» أو «الباقون غائبون».',
            'Scan the student’s card or type the code to mark them present, then “All present” or “Rest absent”.'] },
      ],
    },
  },

  reception: {
    subtitle: ['شاشة الاستقبال بعد مسح البطاقة، وملخص اليوم عند الإغلاق، والتحصيل من صفحة الطالب، والمسح بالكاميرا، كما تظهر في ECMS Pro.',
      'The reception screen after a card scan, today’s summary at closing, collecting from the student page and scanning with the camera, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.reception.card', device: 'desk', path: '/pos', clip: 'clip.reception-collect',
        title: ['بطاقة الطالب بعد المسح', 'The student’s card after a scan'],
        text: ['يمسح الموظف البطاقة، فتظهر المستحقات الآن والمتأخرات والرصيد وآخر إيصال وحصص اليوم، ولوحة الأرقام جاهزة للتحصيل.',
          'Staff scan the card: what is due now, overdue amounts, credit, the last receipt and today’s sessions show, with the keypad ready to collect.'],
        bullets: [
          ['طرق الدفع التي يقبلها مركزك.', 'The payment methods your center accepts.'],
          ['«الباقي بعد الدفع» قبل التأكيد.', 'What remains after the payment, before you confirm.'],
          ['الحضور والتسميع والواجب والاختبارات على الشاشة نفسها.', 'Attendance, recitation, homework and exams on the same screen.'],
        ],
      },
      {
        shot: 'feat.reception.summary', device: 'desk', path: '/pos',
        title: ['ملخص اليوم عند الإغلاق', 'Today’s summary at closing'],
        text: ['المحصَّل والمسترد والصافي حسب طريقة الدفع، وكل إيصال برقمه ووقته وطالبه ومبلغه، ثم «طباعة» ليوقّع المستلم.',
          'Collected, refunded and net by payment method, every receipt with its number, time, student and amount, then “Print” for the receiver to sign.'],
      },
      {
        shot: 'help.collect-and-receipts.step7', device: 'desk', path: A('/m/student/24'),
        title: ['أو من صفحة الطالب', 'Or from the student’s page'],
        text: ['«تحصيل دفعة» من صفحة الطالب، ويعرض النظام كيف سيُوزَّع المبلغ على المستحقات قبل الحفظ، وتُسجَّل أي زيادة رصيدًا للطالب.',
          '“Receive payment” on the student’s page: before saving you see how the amount is applied to the dues, and anything extra becomes the student’s credit.'],
      },
      {
        shot: 'feat.reception.attendance', device: 'desk', path: '/pos',
        title: ['تبويب «الحضور»', 'The “Attendance” tab'],
        text: ['حصة الطالب اليوم ووقت حضوره، و«تغيير إلى متأخر»، و«حصة مجموعة أخرى» لإضافته إلى حصة غير حصته.',
          'The student’s session today and their check-in time, “Change to late”, and “Another group’s session” to add them to a session other than their own.'],
      },
      {
        shot: 'feat.reception.marks', device: 'desk', path: '/pos',
        title: ['تبويب «التسميع والواجب»', 'The “Recitation & homework” tab'],
        text: ['درجتا التسميع والواجب من الدرجة العظمى لحصة اليوم، ثم «حفظ».', 'Today’s recitation and homework marks out of their maximum, then “Save”.'],
      },
      {
        shot: 'feat.reception.exams', device: 'desk', path: '/pos',
        title: ['تبويب «الاختبارات»', 'The “Exams” tab'],
        text: ['اختبارات مجموعات الطالب الأخيرة بدرجته في كل منها، و«غائب» وملاحظة، و«النتائج منشورة» لما نُشرت نتيجته.',
          'The recent exams of the student’s groups with their score in each, “Absent” and a note, and “Results published” where the results are out.'],
      },
      // 2026-10-29: «مسح بالكاميرا» (the showcase's camera is Chrome's fake one: a student card on a desk)
      {
        shot: 'feat.reception.camera', device: 'desk', path: '/pos',
        title: ['«مسح بالكاميرا» في خانة البحث', '“Scan with camera” in the search box'],
        text: ['زر الكاميرا بجوار خانة البحث، حيث يتيح المتصفح الكاميرا: على الهاتف والجهاز اللوحي والكمبيوتر المحمول.',
          'The camera button beside the search box, wherever the browser offers a camera: on a phone, a tablet or a laptop.'],
      },
      {
        shot: 'feat.reception.camera-scan', device: 'phone',
        title: ['البطاقة أمام الكاميرا', 'The card in front of the camera'],
        text: ['وجّه الكاميرا إلى رمز QR أو الرمز الشريطي على بطاقة الطالب، فتُفتح بطاقته. ومعها «تبديل الكاميرا» و«إلغاء».',
          'Point the camera at the QR code or the barcode on the student’s card and their card opens, with “Switch camera” and “Cancel”.'],
      },
    ],
    how: {
      guide: ['التحصيل والإيصالات وملخص اليوم', 'Collecting payments, receipts and today’s summary'], href: '/help/reception/collect-and-receipts',
      steps: [
        { shot: 'help.collect-and-receipts.step1', path: '/pos', label: ['1. امسح البطاقة', '1. Scan the card'],
          title: ['بطاقة الطالب بعد المسح', 'The student’s card after the scan'],
          text: ['امسح بطاقة الطالب، أو اكتب الكود أو الاسم أو رقم المحمول.', 'Scan the student’s card, or type the code, name or mobile number.'] },
        { shot: 'help.collect-and-receipts.step2', path: '/pos', label: ['2. اختر المبلغ', '2. Pick the amount'],
          title: ['مبلغ سريع أو لوحة الأرقام', 'A quick amount, or the keypad'],
          text: ['اضغط «المستحق» أو «إجمالي المفتوح»، أو اكتب المبلغ بلوحة الأرقام.', 'Press “Due” or “Total open”, or type the amount on the keypad.'] },
        { shot: 'help.collect-and-receipts.step3', path: '/pos', label: ['3 و4. الطريقة والتحصيل', '3–4. Method, then collect'],
          title: ['طريقة الدفع، ثم «تحصيل وطباعة»', 'The method, then “Collect & print”'],
          text: ['اختر طريقة الدفع، وراجع «الباقي بعد الدفع»، ثم اضغط «تحصيل وطباعة».', 'Choose the payment method, check what remains, then press “Collect & print”.'] },
        { shot: 'help.collect-and-receipts.step4', path: '/pos', label: ['5. تم التحصيل', '5. The payment is recorded'],
          title: ['الإيصال مطبوع ومرقّم', 'The receipt is printed and numbered'],
          text: ['يظهر «تم التحصيل» ورقم الإيصال، ويُطبع الإيصال إن كانت الطباعة الصامتة مجهزة.', 'The payment and its receipt number are confirmed, and the receipt prints when silent printing is set up.'] },
      ],
    },
  },

  payments: {
    subtitle: ['حساب الطالب وخطة دفعه، والمتأخرون في السداد، وسجل المدفوعات، والاسترداد، كما تظهر في ECMS Pro.',
      'A student’s account and payment plan, the students behind on fees, the payments register and refunds, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.payments.student', device: 'desk', path: A('/m/student/37'),
        title: ['حساب الطالب في صفحة واحدة', 'A student’s account on one page'],
        text: ['المستحق حتى اليوم والمتأخرات والرصيد والاستحقاق القادم، وخطة الدفع لكل اشتراك، والأقساط بحالاتها، وسجل المدفوعات.',
          'Due until today, overdue, credit and the next due date, the payment plan of each enrollment, the installments with their status and the payment history.'],
      },
      {
        shot: 'feat.payments.overdue', device: 'desk', path: A('/m/student'),
        title: ['المتأخرون في السداد', 'Who is behind on fees'],
        text: ['تصفية واحدة تعرض الطلاب المتأخرين في السداد، ومع كل طالب المستحق عليه، ويمكنك تصدير القائمة كما تراها.',
          'One filter lists the students behind on their fees, each with what they owe, and you can export the list as you see it.'],
      },
      {
        shot: 'feat.payments.list', device: 'desk', path: A('/m/payment'),
        title: ['سجل المدفوعات', 'The payments register'],
        text: ['كل دفعة برقم إيصالها وتاريخها وطالبها ومبلغها وطريقة دفعها، مع البحث والتصفية والتجميع.',
          'Every payment with its receipt number, date, student, amount and method, with search, filters and grouping.'],
      },
      {
        shot: 'help.plans-credit-refunds.step3', device: 'desk', path: A('/m/student/12'),
        title: ['الاسترداد بحساب واضح', 'Refunds worked out clearly'],
        text: ['اختر البنود المدفوعة، واسحب الطالب من مجموعاته إن أردت، ويحسب النظام «الحد الأقصى للاسترداد» قبل أن تدخل أي مبلغ.',
          'Pick the paid items, withdraw the student from their groups if you want, and the system works out the most that can be refunded before you enter any amount.'],
      },
    ],
    how: {
      guide: ['خطط الدفع والمستحقات والرصيد والاسترداد', 'Payment plans, dues, credit and refunds'], href: '/help/payments/plans-credit-refunds',
      steps: [
        { shot: 'help.plans-credit-refunds.step1', path: A('/m/payment-plan'), label: ['1. خطط الدفع', '1. Payment plans'],
          title: ['خطط مركزك', 'Your center’s plans'],
          text: ['شهري، أو بالحصة، أو الدورة كاملة، أو أقساط، بقيمتها ورسوم التسجيل ويوم الاستحقاق.', 'Monthly, per session, full course or installments, with the amount, registration fee and due day.'] },
        { shot: 'help.plans-credit-refunds.step2', path: A('/m/student/37'), label: ['2. المستحقات', '2. Dues'],
          title: ['مستحقات الطالب في نظرة واحدة', 'A student’s dues at a glance'],
          text: ['تُضاف الشهور تلقائيًا، ويصبح القسط متأخرًا بعد أيام السماح التي تحددها.', 'Months are added automatically, and an installment becomes overdue after the grace days you set.'] },
        { shot: 'help.plans-credit-refunds.step3', path: A('/m/student/12'), label: ['4. الاسترداد', '4. Refunds'],
          title: ['استرداد بإيصال خاص', 'A refund with its own voucher'],
          text: ['اختر البنود، وأدخل المبلغ وطريقة الصرف والسبب، ثم اطبع إيصال الاسترداد.', 'Pick the items, enter the amount, payout method and reason, then print the refund voucher.'] },
      ],
    },
  },

  marks: {
    subtitle: ['التسميع والواجب في الكشف، وكشف الاختبار، ورابط النتائج على هاتف ولي الأمر، كما تظهر في ECMS Pro.',
      'Recitation and homework on the register, the exam sheet and the results link on a parent’s phone, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.marks.scores', device: 'desk', path: A('/attendance/398'),
        title: ['التسميع والواجب في الكشف', 'Recitation and homework on the register'],
        text: ['خانتا التسميع والواجب لكل طالب حاضر في كشف الحصة، بالدرجة العظمى التي تحددها، ورسالة الدرجات جاهزة لولي الأمر وللطالب.',
          'The recitation and homework boxes for every student present on the session register, out of the maximum you set, with the marks message ready for the parent and the student.'],
      },
      {
        shot: 'feat.marks.exam-sheet', device: 'desk', path: A('/m/exam/14'),
        title: ['كشف درجات الاختبار', 'The exam score sheet'],
        text: ['درجة كل طالب من الدرجة العظمى ونسبتها وتقديرها، ثم «نشر النتائج» متى قررت، و«إرسال للتالي» يمرّ على رسائل النتائج.',
          'Each student’s score out of the maximum with its percentage and rating, then “Publish results” when you decide, and “Send the next one” walks through the result messages.'],
      },
      {
        shot: 'feat.marks.results-phone', device: 'phone', clip: 'clip.marks-results',
        title: ['رابط النتائج على هاتف ولي الأمر', 'The results link on a parent’s phone'],
        text: ['صفحة خاصة لكل طالب تفتح دون تسجيل دخول: الحضور والتسميع والواجب والاختبارات المنشورة لكل مادة ومدرس، بالتقدير المصري.',
          'A private page for every student that opens without signing in: attendance, recitation, homework and published exams per subject and teacher, with the Egyptian rating scale.'],
      },
    ],
    how: {
      guide: ['التسميع والواجب والاختبارات ورابط النتائج', 'Recitation, homework, exams and the results link'], href: '/help/marks/marks-exams-results',
      steps: [
        { shot: 'help.marks-exams-results.step1', path: A('/settings/center/marks'), label: ['1. التسميع والواجب', '1. Recitation and homework'],
          title: ['الدرجة العظمى لكل منهما', 'The maximum of each'],
          text: ['من «إعدادات المركز» ← «الدرجات» فعّل التسميع والواجب، وحدد الدرجة العظمى لكل منهما.', 'Under “Center settings” → “Marks”, turn recitation and homework on and set the maximum of each.'] },
        { shot: 'help.marks-exams-results.step2', path: A('/m/group/3'), label: ['2. اختبار جديد', '2. A new exam'],
          title: ['الاسم والتاريخ والدرجة العظمى', 'Name, date and maximum mark'],
          text: ['أنشئ الاختبار مرة واحدة لكل مجموعاتك للمادة نفسها والصف نفسه.', 'Create the exam once for all your groups of the same subject and grade.'] },
        { shot: 'help.marks-exams-results.step3', path: A('/m/exam/14'), label: ['3 و4. الدرجات والنشر', '3–4. Scores, then publish'],
          title: ['ارصد الدرجات، ثم انشر', 'Enter the scores, then publish'],
          text: ['لا يرى الطلاب وأولياء الأمور أي نتيجة قبل «نشر النتائج».', 'Students and parents see no result before “Publish results”.'] },
        { shot: 'help.marks-exams-results.step4', path: A('/m/student/41'), label: ['5. رابط النتائج', '5. The results link'],
          title: ['رابط خاص لكل طالب', 'A private link for every student'],
          text: ['انسخه أو أرسله، و«إنشاء رابط جديد» يوقف الرابط القديم فورًا.', 'Copy it or send it; “Create a new link” stops the old one at once.'] },
      ],
    },
  },

  reminders: {
    subtitle: ['صفحة «رسائل واتساب» بتبويبي الغياب والمستحقات، على الكمبيوتر والهاتف، كما تظهر في ECMS Pro.',
      'The “WhatsApp reminders” page with its absences and fees tabs, on a computer and a phone, as it looks in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.reminders.absences', device: 'desk', path: A('/reminders'),
        title: ['رسائل الغياب جاهزة', 'Absence messages, ready'],
        text: ['كل غائب في اليوم ومعه رسالة رسمية جاهزة إلى ولي أمره، و«إرسال إلى التالي» يمرّ على الجميع. ومع واتساب للأعمال تظهر حالة كل رسالة: تم التسليم، ثم تمت القراءة.',
          'Every absent student of the day with a formal message ready for their parent, and “Send the next one” walks through everyone. With WhatsApp Business each message shows its status: delivered, then read.'],
      },
      {
        shot: 'feat.reminders.dues', device: 'desk', path: A('/reminders'),
        title: ['رسائل المستحقات', 'Fee reminders'],
        text: ['الطلاب المستحق عليهم، مع «كل المستحقات» أو «المتأخرات فقط»، والمبلغ في نص الرسالة.',
          'The students who owe money, with “All due” or “Overdue only”, and the amount in the message.'],
      },
      {
        shot: 'feat.reminders.absences', device: 'phone',
        title: ['من الهاتف', 'From a phone'],
        text: ['الصفحة نفسها على الهاتف، وزر «إرسال إلى التالي» في أسفلها.', 'The same page on a phone, with “Send the next one” at the bottom.'],
      },
    ],
    how: {
      guide: ['رسائل واتساب لأولياء الأمور', 'WhatsApp messages to parents'], href: '/help/messages/whatsapp-messages',
      steps: [
        { shot: 'help.whatsapp-messages.step1', path: A('/reminders'), label: ['1 و2. الغياب والمستحقات', '1–2. Absences and fees'],
          title: ['تبويبان، ورسالة جاهزة في كل صف', 'Two tabs, a ready message on every row'],
          text: ['«الغياب» للغائبين في اليوم الذي تختاره، و«المستحقات» للطلاب المستحق عليهم.', '“Absences” for the absent students of the day you pick, “Fees” for the students who owe money.'] },
        { shot: 'help.whatsapp-messages.step2', path: A('/reminders'), label: ['3. حالة كل رسالة', '3. Each message’s status'],
          title: ['تم التسليم، ثم تمت القراءة', 'Delivered, then read'],
          text: ['مع الإرسال المباشر من رقم المركز تظهر حالة كل رسالة ووقتها.', 'With direct sending from the center’s number, each message shows its status and time.'] },
        { shot: 'help.whatsapp-messages.step3', path: A('/attendance/409'), label: ['4. من كشف الحصة', '4. From the register'],
          title: ['رسالة الغياب بضغطة', 'The absence message in one tap'],
          text: ['بعد حفظ الكشف تظهر رسالة الغياب لكل غائب، ورسالة الدرجات لكل حاضر.', 'Once the register is saved, the absence message shows for every absent student and the marks message for every present one.'] },
        { shot: 'help.whatsapp-messages.step5', path: A('/settings/center/whatsapp-business'), label: ['5. الإرسال التلقائي', '5. Automatic sends'],
          title: ['تلقائيًا إن أردت', 'Automatically, if you want'],
          text: ['رسائل الغياب والدرجات ونتائج الاختبارات تُرسل تلقائيًا بعد ربط رقم المركز، وكل نوع بمفتاحه.', 'Absence, marks and exam-result messages go out automatically once the center’s number is connected, each kind with its own switch.'] },
      ],
    },
  },

  'whatsapp-business': {
    subtitle: ['رسالة الغياب من الكشف إلى قراءتها، والقوالب المعتمدة، وبيانات الربط، كما تظهر في ECMS Pro.',
      'The absence message from the register until it is read, the approved templates and the connection details, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.whatsapp-business.ticks', device: 'desk', path: A('/attendance/409'), clip: 'clip.absence-send',
        title: ['من الكشف إلى «تمت القراءة»', 'From the register to “Read”'],
        text: ['تُرسل رسالة الغياب من رقم المركز مباشرة من كشف الحصة، وتظهر حالتها بجوار الطالب: تم الإرسال، ثم تم التسليم، ثم تمت القراءة.',
          'The absence message leaves from the center’s number straight from the session register, and its status shows beside the student: sent, then delivered, then read.'],
      },
      {
        shot: 'feat.whatsapp-business.templates', device: 'desk', path: A('/settings/center/whatsapp-business'),
        title: ['قوالب تعتمدها Meta', 'Templates approved by Meta'],
        text: ['قوالب الغياب والمستحقات والدرجات ونتائج الاختبارات ورابط البوابة وبدء المحادثة ورمز التحقق، تُرسل للمراجعة بضغطة، وتتابع حالتها حتى «معتمد».',
          'The absence, fees, marks, exam-result, portal-link, start-a-conversation and verification-code templates go for review in one tap, and you follow their status until “Approved”.'],
      },
      {
        shot: 'feat.whatsapp-business.settings', device: 'desk', path: A('/settings/center/whatsapp-business'),
        title: ['رقمك وحسابك أنت', 'Your number, your account'],
        text: ['يربط المركز رقمه بحسابه الخاص لدى Meta، ويعرض «اختبار الاتصال» الرقم والاسم المعتمد وتقييم الجودة. ويُحفظ رمز الوصول والمفتاح السري مشفّرين.',
          'The center connects its number with its own Meta account, and “Test connection” shows the number, the verified name and the quality rating. The access token and the app secret are stored encrypted.'],
      },
    ],
    how: {
      guide: ['ربط رقم المركز على واتساب للأعمال', 'Connect your center’s WhatsApp Business number'], href: '/help/messages/whatsapp-business',
      steps: [
        { shot: 'help.whatsapp-business.step5', path: A('/settings/center/whatsapp-business'), label: ['5. اختبار الاتصال', '5. Test the connection'],
          title: ['أدخل البيانات واختبر الاتصال', 'Enter the details and test the connection'],
          text: ['المعرّفات ورمز الوصول والمفتاح السري، ثم «اختبار الاتصال» و«حفظ».', 'The IDs, the access token and the app secret, then “Test connection” and “Save”.'] },
        { shot: 'help.whatsapp-business.step6', path: A('/settings/center/whatsapp-business'), label: ['6. الاستقبال', '6. Receiving'],
          title: ['«ضبط الاستقبال تلقائيًا»', '“Set up receiving automatically”'],
          text: ['يستقبل النظام حالة الرسائل وردود أولياء الأمور بعد أن تتحقق Meta من الرابط.', 'The system receives message statuses and parents’ replies once Meta verifies the address.'] },
        { shot: 'help.whatsapp-business.step7', path: A('/settings/center/whatsapp-business'), label: ['7. القوالب', '7. Templates'],
          title: ['«إرسال القوالب للمراجعة»', '“Submit templates for review”'],
          text: ['تُرسل رسائل كل نوع مباشرة بعد اعتماد قالبه.', 'Each kind of message is sent directly once its template is approved.'] },
        { shot: 'help.whatsapp-business.step8', path: A('/settings/center/whatsapp-business'), label: ['8. الإشعار', '8. The notice'],
          title: ['إشعار معالجة البيانات', 'The data processing notice'],
          text: ['يقبله مالك المركز وحده قبل التفعيل.', 'Only the center’s owner accepts it, before turning it on.'] },
        { shot: 'help.whatsapp-business.step9', path: A('/settings/center/whatsapp-business'), label: ['9. التفعيل', '9. Turn it on'],
          title: ['«تفعيل واتساب للأعمال»', '“Enable WhatsApp Business”'],
          text: ['ثم اختر الإرسال التلقائي ورموز البوابة والحد اليومي للرسائل المباشرة.', 'Then choose the automatic sends, the portal codes and the daily limit of direct messages.'] },
      ],
    },
  },

  'whatsapp-chat': {
    subtitle: ['صندوق المحادثات على الكمبيوتر والهاتف، والرد على ولي أمر من رقم المركز، كما تظهر في ECMS Pro.',
      'The inbox on a computer and a phone, and answering a parent from the center’s number, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.whatsapp-chat.inbox', device: 'desk', path: A('/chat/7'), clip: 'clip.chat-reply',
        title: ['صندوق واحد لكل الردود', 'One inbox for every reply'],
        text: ['قائمة المحادثات، والمحادثة المفتوحة بصورها ورسائلها، وبيانات المحادثة: الطالب المرتبط بالرقم، والإسناد، والإغلاق.',
          'The conversations, the open one with its photos and messages, and the conversation details: the student linked to the number, assignment and closing.'],
      },
      {
        shot: 'feat.whatsapp-chat.absence-reply', device: 'desk', path: A('/chat/11'),
        title: ['ردود على رسائل الغياب', 'Replies to absence messages'],
        text: ['حين يرد ولي الأمر على رسالة الغياب، يصل رده إلى «محادثات واتساب» ومعه الطالب المرتبط بالرقم، فيرد الفريق من رقم المركز.',
          'When a parent answers the absence message, the reply reaches “WhatsApp chats” with the student linked to the number, and the team answers from the center’s number.'],
      },
      {
        shot: 'feat.whatsapp-chat.list-phone', device: 'phone',
        title: ['المحادثات على الهاتف', 'The chats on a phone'],
        text: ['قائمة المحادثات على هاتف السكرتير، بعدد غير المقروءة والطالب المرتبط بكل رقم.',
          'The chats on the secretary’s phone, with the unread count and the student each number belongs to.'],
      },
      {
        shot: 'feat.whatsapp-chat.thread-phone', device: 'phone',
        title: ['رسالة صوتية ورد', 'A voice note and an answer'],
        text: ['تصل الصور والمستندات والرسائل الصوتية، ويرد الفريق من الهاتف خلال نافذة الرد.',
          'Photos, documents and voice messages arrive, and the team answers from the phone within the reply window.'],
      },
    ],
    how: {
      guide: ['محادثات واتساب: الرد على أولياء الأمور من النظام', 'WhatsApp chats: answering parents from the system'], href: '/help/messages/whatsapp-chat',
      steps: [
        { shot: 'help.whatsapp-chat.step1', path: A('/chat'), label: ['1. القائمة والتصفية', '1. The list and filters'],
          title: ['الكل، وغير المقروءة، والمسندة إليّ', 'All, unread, assigned to me'],
          text: ['تصل الرسائل الجديدة فور إرسالها، مع البحث باسم الطالب أو رقم المحمول.', 'New messages arrive as they are sent, with search by student name or mobile number.'] },
        { shot: 'help.whatsapp-chat.step2', path: A('/chat/3'), label: ['2 و3. الرد والمرفقات', '2–3. Reply and attach'],
          title: ['«اكتب رسالة» أو «إرفاق ملف»', '“Type a message” or “Attach a file”'],
          text: ['يرد الفريق برقم المركز، ويرسل صورة أو مستندًا مع تعليق.', 'The team answers with the center’s number, and sends a photo or a document with a caption.'] },
        { shot: 'help.whatsapp-chat.step3', path: A('/chat/9'), label: ['4. نافذة الرد', '4. The reply window'],
          title: ['24 ساعة، ثم قالب معتمد', '24 hours, then an approved template'],
          text: ['بعد انتهاء النافذة تتابع المحادثة بقالب اعتمدته Meta.', 'Once the window closes, the conversation continues with a template Meta approved.'] },
        { shot: 'help.whatsapp-chat.step5', path: A('/chat/7'), label: ['5 و6. الإسناد والإغلاق', '5–6. Assign and close'],
          title: ['فريق يعمل معًا', 'A team working together'],
          text: ['أسند المحادثة إلى زميل، وأغلقها بعد إنهائها.', 'Assign the conversation to a colleague, and close it once it is done.'] },
      ],
    },
  },

  'center-website': {
    subtitle: ['موقع المركز كما يراه الزوار على الكمبيوتر والهاتف، ومحرر الصفحات، وطلبات الالتحاق، كما تظهر في ECMS Pro.',
      'The center’s site as visitors see it on a computer and a phone, the page editor and the inquiries, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.center-website.public', device: 'desk', path: '',
        title: ['موقع مركزك كما يراه الزوار', 'Your center’s site as visitors see it'],
        text: ['تصميم «أكاديمي» باسم المركز وشعاره، وزرا «سجّل الآن» و«تعرّف على المجموعات»، والمجموعات المتاحة بمواعيدها.',
          'The “Academic” design with the center’s name and logo, the “Register now” and “See our courses” buttons, and the courses available with their times.'],
      },
      {
        shot: 'feat.center-website.editor', device: 'desk', path: A('/settings/website/pages/3'), clip: 'clip.website-publish',
        title: ['تحرير ونشر بنفسك', 'Edit and publish yourself'],
        text: ['اختر قسمًا وعدّله بجوار معاينة حية، ثم اضغط «نشر» فيظهر التعديل للزوار.',
          'Pick a section and edit it beside a live preview, then press “Publish” and visitors see the change.'],
      },
      {
        shot: 'feat.center-website.courses', device: 'desk', path: '/courses',
        title: ['المجموعات ومواعيدها تتحدث وحدها', 'Courses and schedules that update themselves'],
        text: ['صفحة المجموعات الدراسية تأخذ المادة والصف والمدرس والمواعيد من النظام، وتعرض الرسوم إن أردت، وحالة الأماكن دون أعداد.',
          'The courses page takes the subject, grade, teacher and times from the system, shows the fee if you want, and the seat status without numbers.'],
      },
      {
        shot: 'feat.center-website.inquiries', device: 'desk', path: A('/m/site-inquiry'),
        title: ['طلبات الالتحاق تصل إليك', 'Inquiries reach you'],
        text: ['كل طلب من نموذج الموقع بنوعه وحالته واسم الطالب ورقم المحمول والصف، وتفتح منه بضغطة نموذج الطالب ببياناته.',
          'Every request from the site’s form with its kind, status, the student’s name, mobile number and grade, and one tap opens the student form with its details.'],
      },
      {
        shot: 'feat.center-website.public', device: 'phone',
        title: ['على هاتف ولي الأمر', 'On a parent’s phone'],
        text: ['الموقع نفسه على الهاتف، بقائمة مختصرة وزر «سجّل الآن».', 'The same site on a phone, with a compact menu and the “Register now” button.'],
      },
    ],
    how: {
      guide: ['إنشاء موقع المركز ونشره', 'Build and publish your center’s website'], href: '/help/website/center-website',
      steps: [
        { shot: 'help.center-website.step1', path: A('/settings/website/pages'), label: ['1. الموقع المبدئي', '1. The starter site'],
          title: ['صفحات جاهزة مسودات', 'Pages ready as drafts'],
          text: ['يجد كل مركز جديد صفحات موقعه المبدئي جاهزة، ولا يظهر شيء للزوار حتى تنشره.', 'Every new center finds its starter pages ready, and nothing shows to visitors until you publish it.'] },
        { shot: 'help.center-website.step2', path: A('/settings/website/theme'), label: ['2. التصميم', '2. The design'],
          title: ['أربعة تصاميم، ثم الألوان والخط', 'Four designs, then colors and font'],
          text: ['ويتحقق النظام من أن النصوص واضحة ومقروءة على الألوان التي تختارها.', 'The system checks that text stays clear and readable on the colors you pick.'] },
        { shot: 'help.center-website.step3', path: A('/settings/website/pages'), label: ['3. الصفحات', '3. The pages'],
          title: ['حالة نشر كل صفحة', 'Each page’s publishing status'],
          text: ['افتح أي صفحة وحرّرها، ثم انشرها.', 'Open any page, edit it, then publish it.'] },
        { shot: 'help.center-website.step7', path: A('/settings/website'), label: ['7. النشر', '7. Publishing'],
          title: ['«نشر الموقع»', '“Publish the site”'],
          text: ['بعد التفعيل والنشر يفتح رابط مركزك موقعه للزوار، ويدخل فريقك من /admin.', 'Once turned on and published, your center’s address opens its website, and your team signs in at /admin.'] },
      ],
    },
  },

  portal: {
    subtitle: ['البوابة على هاتف ولي الأمر، وإعداداتها، وتبويب «البوابة» في صفحة الطالب، كما تظهر في ECMS Pro.',
      'The portal on a parent’s phone, its settings and the student page’s “Portal” tab, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.portal.home-phone', device: 'phone', clip: 'clip.portal-signin',
        title: ['دخول برقم المحمول', 'Signing in with a mobile number'],
        text: ['يُدخل ولي الأمر رقم محموله ورمز التحقق الذي يصله، ثم يختار ابنه من «الطلاب».',
          'The parent enters their mobile number and the verification code they receive, then picks their child under “Students”.'],
      },
      {
        shot: 'feat.portal.student-phone', device: 'phone',
        title: ['صفحة الطالب في البوابة', 'A student in the portal'],
        text: ['نسبة الحضور والحصة القادمة، ثم الحضور والتسميع والواجب والاختبارات المنشورة والمواعيد، والمستحقات إن فعّلها المركز.',
          'The attendance rate and the next session, then attendance, recitation, homework, published exams and the schedule, and dues if the center turns them on.'],
      },
      {
        shot: 'feat.portal.settings', device: 'desk', path: A('/settings/center/portal'),
        title: ['المركز يقرر', 'The center decides'],
        text: ['من يدخل، وما يظهر، وحالات الطلاب المسموح بها، ورمز التحقق وحده اليومي، في صفحة واحدة.',
          'Who signs in, what shows, the allowed student statuses, and the verification code with its daily limit, on one page.'],
      },
      {
        shot: 'feat.portal.student-tab', device: 'desk', path: A('/m/student/24'),
        title: ['رابط دخول لكل رقم', 'A sign-in link for each number'],
        text: ['من تبويب «البوابة» في صفحة الطالب ترى الأرقام المسموح لها، وترسل رابط دخول صالحًا 24 ساعة ولمرة واحدة.',
          'On the student page’s “Portal” tab you see the numbers allowed in, and send a sign-in link valid for 24 hours and one use.'],
      },
      {
        shot: 'feat.portal.learning-tab', device: 'phone',
        title: ['«التعلّم» على هاتف ولي الأمر', '“Learning” on a parent’s phone'],
        text: ['في «باقة التعلّم»: تقدّم الابن في كل مقرر بعدد الدروس المكتملة وآخر نشاط، ونتائج اختباراته الإلكترونية.',
          'In the Learning plan: the child’s progress in each course, with the lessons completed and the last activity, and their online quiz results.'],
      },
    ],
    how: {
      guide: ['تفعيل بوابة الطلاب وأولياء الأمور', 'Turn on the student and guardian portal'], href: '/help/portal/portal',
      steps: [
        { shot: 'help.portal.step1', path: A('/settings/center/portal'), label: ['1. الإشعار', '1. The notice'],
          title: ['يقبل مالك المركز الإشعار', 'The owner accepts the notice'],
          text: ['من «إعدادات المركز» ← «بوابة الطلاب وأولياء الأمور».', 'Under “Center settings” → “Student & guardian portal”.'] },
        { shot: 'help.portal.step2', path: A('/settings/center/portal'), label: ['2 و3. من يدخل وما يظهر', '2–3. Who and what'],
          title: ['أولياء الأمور، والأقسام', 'Guardians, and the sections'],
          text: ['والطلاب الأكبر سنًا إن أردت، والمستحقات فقط إن فعّلتها.', 'Older students if you want, and dues only if you turn them on.'] },
        { shot: 'help.portal.step3', path: A('/settings/center/portal'), label: ['4. رمز التحقق', '4. The verification code'],
          title: ['عبر واتساب، وحد يومي', 'On WhatsApp, with a daily limit'],
          text: ['ثم «تفعيل البوابة»، وشارك رابطها مع أولياء الأمور.', 'Then “Enable the portal”, and share its link with parents.'] },
        { shot: 'help.portal.step9', path: A('/m/student/24'), label: ['5. رابط الدخول', '5. The sign-in link'],
          title: ['«إرسال رابط الدخول»', '“Send login link”'],
          text: ['لمن لا يستخدم واتساب: رابط برمز QR يمكن طباعته.', 'For parents who do not use WhatsApp: a link with a QR code that can be printed.'] },
      ],
    },
  },

  lms: {
    subtitle: ['ربط الدورات بالصفوف واشتراكات المنصة، كما تظهر في ECMS Pro.', 'Mapping courses to grades and the platform enrollments, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.lms.mapping', device: 'desk', path: A('/lms/courses'),
        title: ['دورة لكل صف في كل شهر', 'A course per grade, per month'],
        text: ['جدول الصفوف والشهور: اختر في كل خانة دورة الشهر على منصتك، أو «بدون دورة».',
          'A grid of grades and months: pick the month’s course on your platform in every cell, or “No course”.'],
      },
      {
        shot: 'feat.lms.subscriptions', device: 'desk', path: A('/lms/subscriptions'),
        title: ['اشتراكات المنصة', 'Platform enrollments'],
        text: ['حالة اشتراك كل طالب في دورة شهره: مشترك، أو قيد المزامنة، أو تحتاج متابعة، مع إعادة المحاولة.',
          'Every student’s enrollment in the month’s course: subscribed, syncing or needing attention, with a retry.'],
      },
    ],
    how: {
      guide: ['ربط المنصة التعليمية', 'Connecting your learning platform'], href: '/help/admin/learning-platform',
      steps: [
        { shot: 'help.learning-platform.step1', path: A('/settings/center/lms'), label: ['1 و2. المفتاحان والاختبار', '1–2. Keys and test'],
          title: ['مفاتيح منصتك', 'Your platform keys'],
          text: ['المفتاح العام والمفتاح السري، ثم «اختبار الاتصال».', 'The public and secret keys, then “Test connection”.'] },
        { shot: 'help.learning-platform.step2', path: A('/settings/center/lms'), label: ['3 و4. الموقع وشهر البدء', '3–4. Site and first month'],
          title: ['الموقع التعليمي وشهر بدء المزامنة', 'The learning site and the first month'],
          text: ['الشهور السابقة لا تُرسل إلى المنصة.', 'Earlier months are never sent to the platform.'] },
        { shot: 'help.learning-platform.step3', path: A('/lms/courses'), label: ['5. ربط الدورات', '5. Map the courses'],
          title: ['دورة الشهر لكل صف', 'The month’s course for each grade'],
          text: ['ويمكنك تخصيص دورة لمادة بعينها.', 'You can also set a course for a single subject.'] },
        { shot: 'help.learning-platform.step5', path: A('/lms/subscriptions'), label: ['7. المتابعة', '7. Follow up'],
          title: ['«تحتاج متابعة»', '“Needs attention”'],
          text: ['لما يحتاج إلى تدخل: لا توجد دورة مرتبطة، أو لا يوجد حساب على المنصة.', 'For what needs a hand: no course mapped, or no platform account.'] },
      ],
    },
  },

  roles: {
    subtitle: ['مستخدمو المركز وأدوارهم، وصلاحيات كل دور، وما يراه المدرس، كما تظهر في ECMS Pro.',
      'The center’s users and their roles, each role’s permissions and what a teacher sees, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.roles.users', device: 'desk', path: A('/settings/center/users'),
        title: ['مستخدمو المركز', 'The center’s users'],
        text: ['كل مستخدم برقم محموله وآخر دخول له وحالة حسابه، وحساب مستقل لكل شاشة استقبال ولجهاز الحضور الذاتي.',
          'Every user with their mobile number, last sign-in and account status, and an account of its own for each reception screen and the self check-in device.'],
      },
      {
        shot: 'feat.roles.roles', device: 'desk', path: A('/settings/center/roles'),
        title: ['صلاحيات كل دور', 'Each role’s permissions'],
        text: ['لكل دور: العرض والإضافة والتعديل والحذف والاستيراد والتصدير لكل شاشة، وصلاحيات خاصة مثل التحصيل والاسترداد.',
          'For every role: view, add, edit, delete, import and export on each screen, plus special permissions such as collecting payments and refunds.'],
      },
      {
        shot: 'feat.roles.teacher-view', device: 'desk', path: A(''),
        title: ['ما يراه المدرس', 'What a teacher sees'],
        text: ['حصصه وطلابه ونسبة حضورهم، وقائمة جانبية مختصرة، دون أي مبلغ.',
          'Their sessions, their students and the attendance rate, with a short side menu and no amounts.'],
      },
      {
        shot: 'feat.roles.special', device: 'desk', path: A('/settings/center/roles'),
        title: ['الصلاحيات الخاصة', 'Special permissions'],
        text: ['صلاحيات دور السكرتير الخاصة، ومنها الموقع الإلكتروني والبوابة وواتساب للأعمال ومحادثات واتساب والتعلّم.',
          'The secretary role’s special permissions, among them the website, the portal, WhatsApp Business, WhatsApp chats and learning.'],
      },
    ],
    how: {
      guide: ['المستخدمون والأدوار والصلاحيات', 'Users, roles and permissions'], href: '/help/admin/users-and-roles',
      steps: [
        { shot: 'help.users-and-roles.step1', path: A('/settings/center/users'), label: ['1. المستخدمون', '1. Users'],
          title: ['«مستخدم جديد»', '“New user”'],
          text: ['من «إعدادات المركز» ← «المستخدمون».', 'Under “Center settings” → “Users”.'] },
        { shot: 'help.users-and-roles.step2', path: A('/settings/center/users'), label: ['2. أضف المستخدم', '2. Add the user'],
          title: ['الاسم ورقم المحمول والأدوار', 'Name, mobile and roles'],
          text: ['تظهر كلمة المرور مرة واحدة لترسلها إليه.', 'The password is shown once for you to send them.'] },
        { shot: 'help.users-and-roles.step3', path: A('/settings/center/roles'), label: ['3. الصلاحيات', '3. Permissions'],
          title: ['صلاحيات كل شاشة', 'Permissions per screen'],
          text: ['ويمكنك إنشاء دور جديد.', 'You can also create a new role.'] },
        { shot: 'help.users-and-roles.step4', path: A(''), label: ['4. حساب المدرس', '4. A teacher’s account'],
          title: ['دون أي مبالغ', 'With no amounts'],
          text: ['لا يرى المدرس المستحقات أو المدفوعات في أي شاشة.', 'Teachers never see dues or payments on any screen.'] },
      ],
    },
  },

  'import-export': {
    subtitle: ['استيراد الطلاب من إكسل، وقائمة الطلاب على الكمبيوتر والهاتف، والتصدير، كما تظهر في ECMS Pro.',
      'Importing students from Excel, the students list on a computer and a phone, and exporting, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'help.import-students.step3', device: 'desk', path: A('/m/student/import'), clip: 'clip.import',
        title: ['الاستيراد من إكسل', 'Importing from Excel'],
        text: ['ارفع الملف، واربط أعمدته، وراجع الصفوف السليمة والتي بها أخطاء، ثم استورد. لا يُحفظ شيء قبل المراجعة.',
          'Upload the file, map its columns, review the valid rows and those with errors, then import. Nothing is saved before the review.'],
      },
      {
        shot: 'feat.import-export.students', device: 'desk', path: A('/m/student'),
        title: ['قائمة الطلاب', 'The students list'],
        text: ['الكود والصف ورقم المحمول والمستحق والحالة لكل طالب، مع البحث والتصفية والتجميع والمفضلة المحفوظة.',
          'Each student’s code, grade, mobile number, amount due and status, with search, filters, grouping and saved favorites.'],
      },
      {
        shot: 'feat.import-export.export', device: 'desk', path: A('/m/student'),
        title: ['تصدير أي قائمة', 'Export any list'],
        text: ['صدّر القائمة إلى ملف إكسل بالأعمدة التي تختارها، كما تراها بعد التصفية.',
          'Export the list to an Excel file with the columns you choose, as you see it after filtering.'],
      },
      {
        shot: 'feat.import-export.students', device: 'phone',
        title: ['القائمة على الهاتف', 'The list on a phone'],
        text: ['القائمة نفسها على الهاتف، مع البحث والتصفية.', 'The same list on a phone, with search and filters.'],
      },
      {
        shot: 'feat.import-export.filters', device: 'desk', path: A('/m/student'),
        title: ['التصفية والتجميع والمفضلة', 'Filters, group by and favorites'],
        text: ['تصفية جاهزة مثل «متأخر في السداد» أو مخصصة، والتجميع حسب الصف أو الحالة أو غيرهما، و«حفظ البحث الحالي» في المفضلة.',
          'Ready-made filters such as “Overdue”, or custom ones, grouping by grade, status and more, and “Save current search” to your favorites.'],
      },
      {
        shot: 'feat.import-export.groups', device: 'desk', path: A('/m/group/import'),
        title: ['استيراد المجموعات أيضًا', 'Groups import too'],
        text: ['الخطوات الأربع نفسها للمجموعات واشتراكات الطلاب فيها وخطط الدفع والمدرسين والمواد والصفوف والقاعات، ولكل منها نموذج إكسل جاهز.',
          'The same four steps for groups, enrollments, payment plans, teachers, subjects, grades and rooms, each with its own ready Excel template.'],
      },
    ],
    how: {
      guide: ['استيراد الطلاب من ملف إكسل', 'Import students from Excel'], href: '/help/getting-started/import-students',
      steps: [
        { shot: 'help.import-students.step1', path: A('/m/student/import'), label: ['1. رفع الملف', '1. Upload'],
          title: ['اسحب الملف أو اختره', 'Drop the file or choose it'],
          text: ['ملف إكسل أو CSV حتى 5 ميجابايت و10,000 صف، أو نزّل النموذج الجاهز أولًا.', 'An Excel or CSV file of up to 5 MB and 10,000 rows, or download the ready template first.'] },
        { shot: 'help.import-students.step2', path: A('/m/student/import'), label: ['2. ربط الأعمدة', '2. Map columns'],
          title: ['عمود في الملف ← حقل في النظام', 'A column in the file → a field in the app'],
          text: ['يربط النظام الأعمدة المعروفة تلقائيًا، ويقترح ربطًا لغيرها.', 'Known columns are mapped automatically, and the others get a suggestion.'] },
        { shot: 'help.import-students.step3', path: A('/m/student/import'), label: ['3. المراجعة', '3. Review'],
          title: ['الصفوف السليمة والأخطاء', 'Valid rows and errors'],
          text: ['ونزّل الأخطاء في ملف إكسل لتصحيحها.', 'Download the errors as an Excel file to fix them.'] },
        { shot: 'help.import-students.step4', path: A('/m/student/import'), label: ['4. الانتهاء', '4. Done'],
          title: ['تم الاستيراد', 'The import is done'],
          text: ['ترى ما أُضيف وما حُدِّث وما تُخطّي.', 'You see what was added, updated and skipped.'] },
      ],
    },
  },

  // Phase 10: «التعلّم» (docs/LEARNING.md §8.3; the approved claims of docs/design/copy/learning/claims.md, the P2 lines
  // verbatim, backed by docs/LEARNING.md §6) — the showcase's course, quizzes and lectures (e2e/showcase/shots/learning.ts).
  // No `how` tour yet: «التعلّم»'s help articles get their numbered pictures in Phase 11 (W2).
  learning: {
    subtitle: ['المقرر بوحداته ودروسه، والدرس النصي بمعادلاته، والاختبارات، ودروس الفيديو المحمي، وما يراه الطالب في بوابة المركز، كما تظهر في ECMS Pro.',
      'A course with its units and lessons, a text lesson with its formulas, the quizzes, protected video lessons and what the student sees in the center’s portal, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.learning.course', device: 'desk', path: A('/learning/courses/1'),
        title: ['مقرر بوحداته ودروسه', 'A course with its units and lessons'],
        text: ['المقرر وحدات، وكل وحدة دروس: دروس نصية، ومحاضرات فيديو، وملفات PDF، واختبارات إلكترونية، ولكل درس حالته: منشور أو مسودة.',
          'A course is made of units, and each unit of lessons: text lessons, video lectures, PDF files and online quizzes, each with its state, published or draft.'],
        bullets: [
          ['المدرس وعدد الدروس المنشورة وعدد المتعلمين في رأس المقرر.', 'The teacher, the published lessons and the number of learners at the top of the course.'],
          ['تحدد من يدرس المقرر: كل الطلاب، أو مجموعة، أو صف دراسي، أو من دفع الشهر.', 'You choose who studies the course: every student, a group, a grade, or those who paid the month.'],
        ],
      },
      {
        shot: 'feat.learning.text-lesson', device: 'phone',
        title: ['درس نصي بمعادلاته', 'A text lesson with its formulas'],
        text: ['دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية، يقرؤها الطالب على هاتفه، ثم يضغط «تم» عند إنهاء الدرس.',
          'Text lessons with math, physics and chemistry formulas, read by the student on their phone, who then taps “Done” at the end of the lesson.'],
      },
      {
        shot: 'feat.learning.quiz-builder', device: 'desk', path: A('/learning/quizzes/2'),
        title: ['اختبار من بنك الأسئلة', 'A quiz from the question bank'],
        text: ['اختر أسئلة الاختبار من بنك الأسئلة أو اسحبها منه عشوائيًا، وحدد مدته وعدد المحاولات وما يراه الطالب بعد التسليم.',
          'Pick the quiz’s questions from the question bank or draw them from it at random, and set its duration, the attempts and what the student sees after submitting.'],
      },
      {
        shot: 'feat.learning.quiz-take', device: 'phone',
        title: ['الطالب يحل الاختبار على هاتفه', 'The student takes the quiz on their phone'],
        text: ['سؤال واحد في كل صفحة والوقت المتبقي ظاهر، ويُصحَّح الاختبار تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس.',
          'One question per page with the time left shown; the quiz is graded automatically, except essays, which the teacher grades.'],
      },
      {
        shot: 'feat.learning.video-processing', device: 'desk', path: A('/learning/lessons/8'),
        title: ['ارفع فيديو الدرس بنفسك', 'Upload the lesson video yourself'],
        text: ['ارفع الفيديو من صفحة الدرس، فيُعالَج على خوادم المنصة وتظهر مرحلة المعالجة ونسبتها، ثم يصبح جاهزًا للنشر.',
          'Upload the video on the lesson page: it is processed on the platform’s servers, with the processing stage and its progress shown, then it is ready to publish.'],
      },
      {
        shot: 'feat.learning.player', device: 'phone', clip: 'clip.learn-player',
        title: ['المشغّل المحمي', 'The protected player'],
        text: ['يشاهد الطالب المحاضرة في بوابة المركز بمشغّل محمي: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو.',
          'The student watches the lecture in the center’s portal in a protected player: encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video.'],
      },
      {
        shot: 'feat.learning.portal', device: 'phone',
        title: ['«التعلّم» في بوابة الطالب', '“Learning” in the student’s portal'],
        text: ['يدخل الطالب برقم محموله أو بكود الطالب ورقمه السري، فيجد مقرراته ونسبة تقدمه في كل مقرر، ويتابع من حيث توقف.',
          'The student signs in with their mobile number or with their student code and PIN, finds their courses and their progress in each, and continues where they stopped.'],
      },
      {
        shot: 'feat.learning.storage', device: 'desk', path: A('/subscription'),
        title: ['مساحة التعلّم في «باقتك»', 'The learning storage in “Your plan”'],
        text: [`المساحة المستخدمة من ملفات التعلّم أمامك في صفحة «اشتراك المركز»: ${LEARNING_COPY_FACTS.storage.ar} في «باقة التعلّم»، وتزيدها حزم «${LEARNING_COPY_FACTS.packName.ar}».`,
          `The learning storage used shows on the “Center subscription” page: ${LEARNING_COPY_FACTS.storage.en} in the Learning plan, raised by packs of “${LEARNING_COPY_FACTS.packName.en}”.`],
      },
    ],
    // Phase 11 (W1): the staff tools — the question types and the bank, the quiz on paper, item analysis, attempts and
    // grading, the PIN slips, the settings (e2e/showcase/shots/features-b.ts)
    tools: {
      title: ['أدوات المدرس', 'The teacher’s tools'],
      subtitle: ['بنك الأسئلة بأنواعه، والاختبار على الورق، وتحليل الأسئلة، والمحاولات والتصحيح، وبطاقات الدخول، وإعدادات التعلّم، كما تظهر في ECMS Pro.',
        'The question bank and its types, the quiz on paper, item analysis, attempts and grading, the sign-in slips and the learning settings, as they look in ECMS Pro.'],
      rows: [
        {
          shot: 'feat.learning.question-types', device: 'desk', path: A('/learning/bank/questions/new'),
          title: ['تسعة أنواع من الأسئلة', 'Nine question types'],
          text: ['سؤال جديد في بنك الأسئلة: اختر نوعه، ولكل نوع وصف قصير، ثم اكتب نصه بالأدوات نفسها التي في الدروس: المعادلات والرموز والصور والرسوم.',
            'A new question in the bank: pick its type, each with a short description, then write its text with the same tools as in lessons: equations, symbols, pictures and diagrams.'],
        },
        {
          shot: 'feat.learning.bank', device: 'desk', path: A('/learning/bank'),
          title: ['بنك الأسئلة', 'The question bank'],
          text: ['كل سؤال بنوعه وصعوبته ونسخته وعدد الاختبارات التي يُستخدم فيها، مع البحث والتصفية، و«استيراد من Word» و«استيراد من Excel» و«تصدير إلى Excel».',
            'Every question with its type, difficulty, version and the number of quizzes it is used in, with search and filters, “Import from Word”, “Import from Excel” and “Export to Excel”.'],
        },
        {
          shot: 'feat.learning.print', device: 'desk', path: '/print/learning/quiz/2',
          title: ['الاختبار على الورق', 'The quiz on paper'],
          text: ['«نموذج A» أو «نموذج B» بشعار المركز وزمن الاختبار ودرجة كل سؤال، ومعه «مفتاح الإجابة» و«ورقة الإجابة» إن أردت.',
            '“Form A” or “Form B” with the center’s logo, the quiz’s time and each question’s points, with the “Answer key” and the “Answer sheet” if you want them.'],
        },
        {
          shot: 'feat.learning.answer-sheet', device: 'desk', path: '/print/learning/quiz/2',
          title: ['ورقة الإجابة', 'The answer sheet'],
          text: ['دائرة لكل اختيار يظللها الطالب، وخانتا اسمه وكوده، والأسئلة المكتوبة يُجاب عنها في ورقة الأسئلة.',
            'A bubble for each choice for the student to fill in, boxes for their name and code, and the written questions answered on the question paper.'],
        },
        {
          shot: 'feat.learning.analysis', device: 'desk', path: A('/learning/quizzes/1/analysis'),
          title: ['تحليل الأسئلة', 'Item analysis'],
          text: ['لكل سؤال نسبة الإجابة الصحيحة ومعامل التمييز وتوزيع الاختيارات، وتنبيهات مثل «صعب جدًا»، وتنبيه بأن النتائج تقريبية حين تقل المحاولات عن 30.',
            'Each question’s share of correct answers, discrimination and how the choices were picked, flags such as “Too hard”, and a note that the results are approximate under 30 attempts.'],
        },
        {
          shot: 'feat.learning.attempts', device: 'desk', path: A('/learning/quizzes/1/attempts'),
          title: ['المحاولات والتصحيح', 'Attempts and grading'],
          text: ['كل محاولة بدرجتها ومؤشراتها، وإجابات الطالب سؤالًا سؤالًا مع «تعديل الدرجة»، و«إعادة التصحيح» و«تصدير إلى Excel».',
            'Every attempt with its score and signals, the student’s answers question by question with “Change the score”, and “Regrade” and “Export to Excel”.'],
        },
        {
          shot: 'feat.learning.pin-slips', device: 'desk', path: '/print/learning/credentials',
          title: ['بطاقات الدخول', 'Sign-in slips'],
          text: ['لكل طالب بطاقة باسم المركز واسمه وكوده ورقمه السري، ورمز QR يفتح صفحة الدخول دون الرقم السري.',
            'A slip for each student with the center’s name, their name, code and PIN, and a QR code that opens the sign-in page without the PIN.'],
        },
        {
          shot: 'feat.learning.settings', device: 'desk', path: A('/learning/settings'),
          title: ['إعدادات التعلّم', 'Learning settings'],
          text: ['كيف يدخل الطالب بنفسه، وهل يفتح ولي الأمر الدروس، وحالات الطلاب التي تبقى لها الإتاحة، وتسجيل نتائج الاختبارات الإلكترونية في «الاختبارات».',
            'How students sign in themselves, whether guardians open lessons, which student statuses keep access, and recording online quiz results in “Exams”.'],
        },
      ],
    },
  },

  'center-address': {
    subtitle: ['رابط المركز الخاص ونطاقه، كما يظهران في ECMS Pro.', 'The center’s own address and its domain, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.center-address.domain', device: 'desk', path: A('/settings/center/domain'),
        title: ['رابطك ونطاقك', 'Your address and your domain'],
        text: ['رابط المركز الخاص على ecms.tadreb.live، وإضافة نطاقك والتحقق منه بسجلَّي DNS اللذين يظهران لك.',
          'The center’s own address on ecms.tadreb.live, and adding your domain and verifying it with the two DNS records shown to you.'],
      },
      {
        shot: 'feat.center-address.dns', device: 'desk', path: A('/settings/center/domain'),
        title: ['سجلات DNS جاهزة للنسخ', 'DNS records ready to copy'],
        text: ['نطاق بانتظار التحقق: سجل TXT يثبت ملكيتك، وسجل CNAME يوجّه النطاق إلى رابط المركز، ولكل قيمة زر نسخ، ثم «تحقق».',
          'A domain waiting to be verified: a TXT record that proves it is yours and a CNAME record that points it to the center address, each value with a copy button, then “Verify”.'],
      },
    ],
    // Phase 11: help 31 «center-domain» (W2's article; its three pictures `help.center-domain.step<n>` hold steps 1–2, 3–4 and 5)
    how: {
      guide: ['رابط المركز والنطاق الخاص', 'The center link and your own domain'], href: '/help/website/center-domain',
      steps: [
        { shot: 'help.center-domain.step1', path: A('/settings/center/domain'), label: ['1 و2. الرابط والنطاق', '1–2. Link and domain'],
          title: ['«إعدادات المركز» ← «النطاق»', '“Center settings” → “Domain”'],
          text: ['رابط مركزك متاح دائمًا ولا يتغير، وتكتب نطاقك في «إضافة نطاق» ثم «إضافة».', 'Your center link is always there and never changes; type your domain in “Add domain”, then “Add”.'] },
        { shot: 'help.center-domain.step2', path: A('/settings/center/domain'), label: ['3 و4. سجلا DNS', '3–4. Two DNS records'],
          title: ['سجل TXT وسجل CNAME', 'A TXT and a CNAME record'],
          text: ['أنشئهما في لوحة تحكم DNS كما يظهران لك، ولكل قيمة زر نسخ.', 'Create them in your DNS control panel as they are shown to you; each value has a copy button.'] },
        { shot: 'help.center-domain.step3', path: A('/settings/center/domain'), label: ['5. التحقق', '5. Verify'],
          title: ['«تحقق»', '“Verify”'],
          text: ['بعد حفظ السجلين، وقد يستغرق ذلك حتى ساعة، ثم يُفتح المركز على نطاقك بـ https تلقائيًا.', 'Once both records are saved, which can take up to an hour; then the center opens on your domain over https by itself.'] },
      ],
    },
  },
  // Phase 11 (W1): the new pages' screens (e2e/showcase/shots/features-b.ts) and their help guides' tours (17, 19, 27)
  dashboard: {
    subtitle: ['الصفحة الرئيسية على الكمبيوتر والهاتف، وقائمة «ابدأ مركزك خطوة بخطوة» والجولة الإرشادية، والإشعارات والإعلانات، وما يراه المدرس، كما تظهر في ECMS Pro.',
      'The home page on a computer and a phone, the step-by-step start list and the guided tours, notifications and announcements, and what a teacher sees, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.dashboard.home', device: 'desk', path: A(''), clip: 'clip.dashboard',
        title: ['صورة مركزك اليوم', 'Your center today'],
        text: ['المؤشرات في أعلى الصفحة، ثم حصص اليوم بحالاتها وعدد الحاضرين في كل حصة، وأكثر الطلاب تأخرًا في السداد. ومن الحصة الجارية الآن إلى كشفها بضغطة.',
          'The figures at the top, then today’s sessions with their status and how many are present in each, and the students most behind on fees. From the session running now to its register in one click.'],
        bullets: [
          ['«تسجيل الحضور» بجوار كل حصة.', '“Take attendance” beside every session.'],
          ['«تحصيل» بجوار كل طالب متأخر في السداد.', '“Collect” beside every student behind on fees.'],
        ],
      },
      {
        shot: 'help.create-your-center.step4', device: 'desk', path: A(''),
        title: ['ابدأ مركزك خطوة بخطوة', 'Set up your center step by step'],
        text: ['على الصفحة الرئيسية لمركز جديد سبع خطوات: الشعار، وأول مدرس، والمجموعة وحصصها، والطلاب، والبطاقات، وأول حضور، وأول تحصيل. وتكتمل كل خطوة وحدها حين يجد النظام بياناتها، وبجوار كل خطوة «أرني كيف».',
          'Seven steps on a new center’s home page: the logo, the first teacher, a group and its sessions, the students, the cards, the first attendance and the first payment. Each step ticks itself once the system finds its data, with “Show me how” beside it.'],
      },
      // «الجولة الإرشادية» (tour-int): a screen's own tour, the first time it is opened (help 39's picture)
      {
        shot: 'help.guided-tours.step2', device: 'desk', path: A('/m/student'),
        title: ['جولة في كل شاشة', 'A tour of every screen'],
        text: ['أول مرة تفتح شاشة تشرحها جولة قصيرة خطوة بخطوة، وزر «؟» في أعلى الصفحة يعيدها متى شئت.',
          'The first time you open a screen, a short tour explains it step by step, and the “?” button at the top replays it whenever you like.'],
      },
      {
        shot: 'feat.dashboard.bell', device: 'desk', path: A(''),
        title: ['الإشعارات لحظة وقوعها', 'Notifications as they happen'],
        text: ['جرس الإشعارات بعدد غير المقروءة: ملخص الغائبين بعد الحصة، وطلبات الالتحاق الجديدة، وما يخص اشتراك المركز، مع «تحديد الكل كمقروء» و«عرض كل الإشعارات».',
          'The bell with the unread count: the absence summary after a session, new website inquiries and news about the center’s subscription, with “Mark all as read” and “View all notifications”.'],
      },
      {
        shot: 'feat.dashboard.announcements', device: 'desk', path: A('/settings/center/announcements'),
        title: ['إعلان إلى فريقك', 'An announcement to your team'],
        text: ['عنوان ونص، ثم «كل المستخدمين» أو «أدوار محددة»، و«إرسال». وتحت النموذج الإعلانات السابقة بمرسلها وعدد من قرأها.',
          'A title and a message, then “All users” or “Selected roles”, and “Send”. Under the form, the earlier announcements with their sender and how many read them.'],
      },
      {
        shot: 'feat.roles.teacher-view', device: 'desk', path: A(''),
        title: ['الصفحة الرئيسية للمدرس', 'A teacher’s home page'],
        text: ['حصص مجموعاته ومؤشراتها فقط، وقائمة جانبية مختصرة، دون أي مبلغ.', 'Only their own groups’ sessions and figures, a short side menu, and no amounts.'],
      },
      {
        shot: 'feat.dashboard.home', device: 'phone',
        title: ['من الهاتف', 'On a phone'],
        text: ['الصفحة الرئيسية نفسها على الهاتف، بمؤشراتها وحصص اليوم.', 'The same home page on a phone, with its figures and today’s sessions.'],
      },
    ],
    how: {
      guide: ['الصفحة الرئيسية ومؤشراتها', 'The home page and its figures'], href: '/help/getting-started/dashboard',
      steps: [
        { shot: 'help.dashboard.step1', path: A(''), label: ['1. المؤشرات', '1. The figures'],
          title: ['الطلاب والحصص والحضور والتحصيل', 'Students, sessions, attendance, collections'],
          text: ['الطلاب المستمرون، وحصص اليوم، ونسبة الحضور في آخر 7 أيام، وصافي المحصَّل هذا الشهر، والمتأخرات.',
            'Active students, today’s sessions, the attendance rate over the last 7 days, net collected this month, and the overdue amount.'] },
        { shot: 'help.dashboard.step2', path: A(''), label: ['2. حصص اليوم', '2. Today’s sessions'],
          title: ['انتهت، جارية الآن، قادمة', 'Finished, live now, upcoming'],
          text: ['لكل حصة عدد الحاضرين من المشتركين وزر «تسجيل الحضور».', 'Each session with how many of those enrolled are present, and a “Take attendance” button.'] },
        { shot: 'help.dashboard.step3', path: A(''), label: ['3. المتأخرون', '3. Overdue students'],
          title: ['أكثر الطلاب تأخرًا في السداد', 'The students most behind on fees'],
          text: ['بالمبلغ المتأخر ورقم المحمول والكود، وزر «تحصيل» بجوار كل طالب.', 'With the overdue amount, mobile number and code, and a “Collect” button beside each.'] },
        { shot: 'help.dashboard.step4', path: A(''), label: ['4. الاختصارات', '4. The shortcuts'],
          title: ['أكثر الأعمال تكرارًا بضغطة', 'The most frequent tasks in one tap'],
          text: ['«تحصيل» و«طالب جديد» و«استيراد طلاب» و«تسجيل الحضور».', '“Collect”, “New student”, “Import students” and “Take attendance”.'] },
      ],
    },
  },

  'groups-schedules': {
    subtitle: ['قائمة المجموعات، وصفحة المجموعة ومواعيدها الأسبوعية، والحصص، والمدرسون والصفوف الدراسية، كما تظهر في ECMS Pro.',
      'The groups list, a group’s page and weekly schedule, the sessions, the teachers and the grades, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.groups-schedules.list', device: 'desk', path: A('/m/group'),
        title: ['كل المجموعات في قائمة', 'Every group in one list'],
        text: ['كل مجموعة بكودها واسمها ومادتها ومدرسها وصفها وعدد المشتركين فيها وقيمتها وحالتها، مع البحث والتصفية، ومنها «بها أماكن متاحة» و«مجموعاتي».',
          'Each group with its code, name, subject, teacher, grade, enrolled students, fee and status, with search and filters such as “Has seats” and “My groups”.'],
      },
      {
        shot: 'feat.groups-schedules.group', device: 'desk', path: A('/m/group/3'),
        title: ['صفحة المجموعة', 'A group’s page'],
        text: ['الأماكن المشغولة من السعة، و«توليد الحصص» و«تسجيل طلاب» و«طباعة بطاقات الطلاب»، ثم بيانات المجموعة، وتحتها تبويبات الطلاب المشتركين والحصص القادمة والاختبارات.',
          'The seats taken out of the capacity, “Generate sessions”, “Enroll students” and “Print student cards”, then the group’s details, with the enrolled students, upcoming sessions and exams tabs below.'],
      },
      {
        shot: 'feat.groups-schedules.schedule', device: 'desk', path: A('/m/group/3'),
        title: ['مواعيد المجموعة الأسبوعية', 'The group’s weekly schedule'],
        text: ['لكل موعد يومه ووقت بدايته ونهايته ومدته، وفوقها المواعيد كلها في سطر واحد، ثم تاريخ البداية وخطة الدفع.',
          'Each slot with its day, start and end time and length, all of them summed up in one line above, then the start date and the payment plan.'],
      },
      {
        shot: 'feat.groups-schedules.sessions', device: 'desk', path: A('/m/session'),
        title: ['الحصص', 'Sessions'],
        text: ['كل حصة بمجموعتها وتاريخها ووقتها وحالتها ورقمها وعنوان درسها وعدد الحاضرين والغائبين، والحصة الملغاة ظاهرة بحالتها.',
          'Every session with its group, date, time, status, lesson number and title and its present and absent counts; a cancelled session shows as such.'],
      },
      {
        shot: 'feat.groups-schedules.teachers', device: 'desk', path: A('/m/teacher'),
        title: ['المدرسون', 'Teachers'],
        text: ['المدرسون بأكوادهم وألقابهم ورقم المحمول، وتستوردهم من إكسل أو تضيفهم من «جديد».',
          'The teachers with their codes, titles and mobile numbers, imported from Excel or added with “New”.'],
      },
      {
        shot: 'feat.groups-schedules.grades', device: 'desk', path: A('/m/grade'),
        title: ['الصفوف الدراسية', 'Grades'],
        text: ['الصفوف من رياض الأطفال إلى الثالث الثانوي، ولكل صف اسمه المختصر ومرحلته.',
          'The grades from kindergarten to Secondary 3, each with its short name and stage.'],
      },
      {
        shot: 'feat.groups-schedules.list', device: 'phone',
        title: ['من الهاتف', 'On a phone'],
        text: ['قائمة المجموعات على الهاتف، بقيمة كل مجموعة وحالتها.', 'The groups list on a phone, with each group’s fee and status.'],
      },
    ],
    how: {
      guide: ['إعداد المجموعات والمواعيد', 'Set up groups and schedules'], href: '/help/getting-started/groups-and-schedules',
      steps: [
        { shot: 'help.groups-and-schedules.step1', path: A('/m/group'), label: ['1. أنشئ المجموعة', '1. Create the group'],
          title: ['«جديد» في قائمة المجموعات', '“New” on the groups list'],
          text: ['ثم الاسم والمادة والمدرس والصف والسعة، والقاعة إن أردت.', 'Then its name, subject, teacher, grade and capacity, and the room if you like.'] },
        { shot: 'help.groups-and-schedules.step2', path: A('/m/group/new'), label: ['2. المواعيد', '2. The schedule'],
          title: ['يوم ووقت لكل موعد', 'A day and a time for every slot'],
          text: ['ثم تاريخ البداية وخطة الدفع، واحفظ: تُنشأ حصص المجموعة النشطة تلقائيًا.', 'Then the start date and the payment plan, and save: an active group’s sessions are created automatically.'] },
        { shot: 'help.groups-and-schedules.step3', path: A('/m/group/3'), label: ['3 و4. الطلاب والحصص', '3–4. Students and sessions'],
          title: ['«تسجيل طلاب» و«توليد الحصص»', '“Enroll students” and “Generate sessions”'],
          text: ['وبجوارهما الأماكن المشغولة من السعة.', 'Beside them, the seats taken out of the capacity.'] },
        { shot: 'help.groups-and-schedules.step5', path: A('/m/group/3'), label: ['4. الحصص القادمة', '4. Upcoming sessions'],
          title: ['حصص المجموعة بعد التوليد', 'The group’s sessions, once generated'],
          text: ['كل حصة بتاريخها ووقتها وحالتها، وتظهر في «تسجيل الحضور» يوم موعدها.', 'Each with its date, time and status, and under “Take attendance” on its day.'] },
      ],
    },
  },

  students: {
    subtitle: ['صفحة الطالب وتبويباتها على الكمبيوتر والهاتف، كما تظهر في ECMS Pro.', 'The student page and its tabs on a computer and a phone, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.students.profile', device: 'desk', path: A('/m/student/3'),
        title: ['صفحة الطالب', 'The student page'],
        text: ['الكود والحالة وعدد المجموعات ونسبة الحضور والمستحق في الرأس، ثم التبويبات، وأولها «البيانات الأساسية» بالاسم ورقم المحمول والصف والشعبة والمدرسة.',
          'The code, status, number of groups, attendance rate and amount due at the top, then the tabs, starting with Basic info: name, mobile, grade, track and school.'],
      },
      {
        shot: 'feat.students.guardian', device: 'desk', path: A('/m/student/3'),
        title: ['ولي الأمر', 'The guardian'],
        text: ['اسم ولي الأمر ورقم محموله وصلة القرابة، وإلى رقمه تُرسل رسائل الغياب والمستحقات.', 'The guardian’s name, mobile number and relation; absence and dues messages go to that number.'],
      },
      {
        shot: 'feat.students.groups', device: 'desk', path: A('/m/student/3'),
        title: ['مجموعات الطالب', 'The student’s groups'],
        text: ['كل اشتراك بمجموعته ومدرسه وحالته وتاريخ بدايته، و«إضافة إلى مجموعة».', 'Each enrollment with its group, teacher, status and start date, and “Add to a group”.'],
      },
      {
        shot: 'feat.students.attendance', device: 'desk', path: A('/m/student/3'),
        title: ['حضور الطالب', 'The student’s attendance'],
        text: ['عدد كل حالة ونسبة الحضور، ثم كل حصة بتاريخها ومجموعتها وحالتها.', 'Each status counted and the attendance rate, then every session with its date, group and status.'],
      },
      {
        shot: 'feat.students.marks', device: 'desk', path: A('/m/student/3'),
        title: ['درجات الطالب', 'The student’s marks'],
        text: ['نتائج كل مادة والاختبارات، و«رابط النتائج» الخاص بالطالب.', 'The results of each subject, the exams, and the student’s own results link.'],
      },
      {
        shot: 'feat.payments.student', device: 'desk', path: A('/m/student/3'),
        title: ['خطة الدفع والمدفوعات', 'Plan & payments'],
        text: ['المستحق حتى اليوم والمتأخرات والرصيد، وخطة الدفع والأقساط بحالاتها وسجل المدفوعات.', 'Due until today, overdue and credit, the payment plan, the installments with their status and the payment history.'],
      },
      {
        shot: 'feat.students.profile', device: 'phone',
        title: ['من الهاتف', 'On a phone'],
        text: ['صفحة الطالب نفسها على الهاتف.', 'The same student page on a phone.'],
      },
    ],
    // Phase 11: help 27 «student-page» (W2's article)
    how: {
      guide: ['صفحة الطالب وتبويباتها وتسجيله في المجموعات', 'The student page, its tabs and enrollments'], href: '/help/getting-started/student-page',
      steps: [
        { shot: 'help.student-page.step1', path: A('/m/student/3'), label: ['1 و2. أعلى الصفحة', '1–2. The top of the page'],
          title: ['الاسم والكود والحالة ومربعات سريعة', 'Name, code, status and quick boxes'],
          text: ['عدد المجموعات ونسبة الحضور والمستحق، و«طباعة بطاقة الطالب»، وتحتها «البيانات الأساسية».', 'Groups, attendance rate and amount due, “Print student card”, and Basic info below.'] },
        { shot: 'help.student-page.step3', path: A('/m/student/3'), label: ['4. المجموعات', '4. Groups'],
          title: ['«إضافة إلى مجموعة»', '“Add to group”'],
          text: ['مجموعات الطالب بمدرسيها، وحالة كل اشتراك وتاريخ بدايته.', 'The student’s groups with their teachers, and each enrollment’s status and start date.'] },
        { shot: 'help.student-page.step4', path: A('/m/student/3'), label: ['4. التسجيل', '4. Enrolling'],
          title: ['المجموعة والأماكن المتاحة', 'The group and its free seats'],
          text: ['وإذا اكتملت المجموعة: «إضافته إلى قائمة الانتظار».', 'If the group is full: “Add to the waitlist”.'] },
        { shot: 'help.student-page.step8', path: A('/m/student/3'), label: ['8. البوابة', '8. Portal'],
          title: ['الأرقام التي تدخل البوابة', 'The numbers that sign in to the portal'],
          text: ['رقما ولي الأمر والطالب، و«إضافة رقم محمول إضافي» حتى 4، و«إرسال رابط الدخول» لكل رقم.', 'The guardian’s and the student’s mobile, “Add an extra mobile number” (up to 4), and “Send login link” for each.'] },
      ],
    },
  },

  // 2026-10-29: «الكتب والمذكرات» (e2e/showcase/shots/books.ts; the seed's books step); the tour is help 35's
  books: {
    subtitle: ['الأصناف وملصقاتها، واستلام البضاعة، وتبويب «الكتب» والبيع السريع في شاشة الاستقبال، والطلبات والتقارير، و«كتبي» في البوابة، كما تظهر في ECMS Pro.',
      'The items and their labels, receiving goods, the reception screen’s Books tab and quick sales, orders and reports, and “My books” in the portal, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.books.items', device: 'desk', path: A('/m/inv-item'),
        title: ['كل الأصناف في قائمة', 'Every item in one list'],
        text: ['الكتب والمذكرات بأكوادها وأنواعها ورموزها الشريطية وأسعارها وأرصدتها، والمجاني منها للمشتركين، مع البحث والتصفية والتصدير.',
          'Books and handouts with their codes, kinds, barcodes, prices and stock, and which are free for enrolled students, with search, filters and export.'],
      },
      {
        shot: 'feat.books.labels', device: 'desk', path: '/print/labels',
        title: ['ملصقات برموزها الشريطية', 'Labels with their barcodes'],
        text: ['ورقة A4 من 24 ملصقًا، أو ملصق واحد على طابعة ملصقات، باسم الصنف وسعره ورمزه الشريطي.',
          'An A4 sheet of 24 labels, or one label at a time on a label printer, with the item’s name, price and barcode.'],
      },
      {
        shot: 'feat.books.receive', device: 'desk', path: A('/books/receive'),
        title: ['استلام بضاعة', 'Receive goods'],
        text: ['امسح كل نسخة أو ابحث عن الصنف، واكتب الكمية وتكلفة الوحدة ورقم فاتورة المورد، ثم احفظ الإذن فيزيد الرصيد فورًا.',
          'Scan each copy or search for the item, enter the quantity, the unit cost and the supplier invoice number, then save the receipt and the stock goes up at once.'],
      },
      {
        shot: 'feat.books.pos', device: 'desk', path: '/pos',
        title: ['تبويب «الكتب» في شاشة الاستقبال', 'The Books tab of the reception screen'],
        text: ['بعد مسح بطاقة الطالب: نسخه المجانية المستحقة، وطلباته الجاهزة بزر «تسليم»، وأصناف مجموعاته بأسعارها والمتاح منها، ثم «تحصيل وطباعة».',
          'After the card scan: the student’s free copies due, their ready orders with a Hand over button, and their groups’ items with prices and stock, then “Collect and print”.'],
      },
      {
        shot: 'feat.books.quick-sale', device: 'desk', path: '/pos',
        title: ['بيع سريع', 'Quick sale'],
        text: ['لمن يشتري من خارج المركز: اسمه ورقم محموله اختياريان، والأصناف الممسوحة، وإيصال بيع خاص.',
          'For a buyer from outside the center: their name and mobile are optional, the scanned items, and a sale receipt of its own.'],
      },
      {
        shot: 'feat.books.order', device: 'desk', path: A('/m/inv-order/20'),
        title: ['طلب جاهز للاستلام', 'An order ready for pickup'],
        text: ['طلب مسبق حُجز له الصنف، و«إبلاغ بجاهزية الطلب» برسالة واتساب جاهزة لولي الأمر، و«تسليم» يُحصَّل عنده الثمن.',
          'A pre-order with its item reserved, “Notify: order ready” with a ready WhatsApp message to the guardian, and “Deliver”, where the price is collected.'],
      },
      {
        shot: 'feat.books.reports', device: 'desk', path: A('/books/reports'),
        title: ['تقارير المبيعات والمخزون', 'Sales and stock reports'],
        text: ['المباع والمجاني والمرتجع من كل صنف، والإيرادات والتكلفة وهامش الربح لمن يرى التقارير المالية، والمخزون وقيمته.',
          'The sold, free and returned copies of each item, the revenue, cost and margin for users who see the finance reports, and the stock and its value.'],
      },
      {
        shot: 'feat.books.portal', device: 'phone',
        title: ['«كتبي» على هاتف ولي الأمر', '“My books” on a parent’s phone'],
        text: ['طلبات الطالب بحالاتها والنسخ المجانية المستلمة، والأسعار فقط إذا أظهر المركز المستحقات.',
          'The student’s orders and their status and the free copies received, with prices only when the center shows dues.'],
      },
    ],
    how: {
      guide: ['الكتب والمذكرات: الأصناف والرموز الشريطية والملصقات', 'Books and handouts: items, barcodes and labels'], href: '/help/books/books-and-handouts',
      steps: [
        { shot: 'help.books-and-handouts.step1', path: A('/m/inv-item'), label: ['1. الأصناف', '1. Items'],
          title: ['«جديد» في «الأصناف»', '“New” on “Items”'],
          text: ['تعرض القائمة كل صنف بنوعه ورمزه الشريطي وسعره ورصيده.', 'Each item with its kind, barcode, price and stock.'] },
        { shot: 'help.books-and-handouts.step2', path: A('/m/inv-item/1'), label: ['2. الرمز الشريطي', '2. The barcode'],
          title: ['رقم ISBN أو EAN، أو رمز داخلي', 'An ISBN or EAN, or an internal code'],
          text: ['اسم الصنف ونوعه وسعره، ثم الرمز الشريطي المطبوع عليه إن وُجد.', 'The item’s name, kind and price, then the barcode printed on it, if any.'] },
        { shot: 'help.books-and-handouts.step3', path: A('/m/inv-item/2'), label: ['3. النسخة المجانية', '3. The free copy'],
          title: ['«نسخة مجانية للمشتركين»', '“Free copy for enrolled students”'],
          text: ['واربط الصنف بمجموعة أو مادة أو صف أو مدرس: نسخة واحدة لكل طالب مشترك.', 'Link it to a group, subject, grade or teacher: one copy for every enrolled student.'] },
        { shot: 'help.books-and-handouts.step6', path: A('/m/inv-item/1'), label: ['6. الملصقات', '6. Labels'],
          title: ['«طباعة الملصقات» من «المخزون»', '“Print labels” from “Stock”'],
          text: ['على ورق A4 أو طابعة ملصقات، باسم الصنف وسعره ورمزه الشريطي.', 'On A4 or a label printer, with the item’s name, price and barcode.'] },
      ],
    },
  },
  // 2026-10-29: «الحسابات» — e2e/showcase/shots/accounting.ts on the showcase seed's accounting step
  accounting: {
    subtitle: ['الوردية وتقريرها في شاشة الاستقبال، و«إيرادات ومصروفات أخرى»، والمصروفات واعتمادها، والتقارير المالية، كما تظهر في ECMS Pro.',
      'The shift and its report at the reception screen, “Other income and expenses”, expenses and their approval, and the financial reports, as they look in ECMS Pro.'],
    rows: [
      {
        shot: 'feat.accounting.pos-shift', device: 'desk', path: '/pos',
        title: ['تقرير الوردية في أي وقت', 'The shift report at any time'],
        text: ['رصيد البداية والإيصالات النقدية والإيرادات والمصروفات والإيداع والسحب حتى النقدية المتوقعة، والتحصيل حسب طريقة الدفع، وكل عملية برقمها ووقتها.',
          'The opening float, cash receipts, income, expenses, cash in and out up to the expected cash, collections by payment method, and every operation with its number and time.'],
      },
      {
        shot: 'feat.accounting.close', device: 'desk', path: '/pos',
        title: ['إغلاق الوردية بعدّ الصندوق', 'Closing the shift with a count'],
        text: ['النقدية المعدودة بجوار المتوقعة، والفرق زيادةً أو عجزًا وسببه، والمسلَّم للخزينة الرئيسية، والباقي رصيد بداية الوردية التالية.',
          'The counted cash beside the expected, the difference over or short and its reason, the handover to the main treasury, and the rest as the next shift’s float.'],
      },
      {
        shot: 'feat.accounting.cash-panel', device: 'desk', path: '/pos',
        title: ['مصروف من الاستقبال', 'An expense at the front desk'],
        text: ['البند والمبلغ والمستفيد وصورة الإيصال، ويُنبَّه الموظف قبل الحفظ إن تجاوز مصروفه الحد اليومي فانتظر الاعتماد.',
          'The category, amount, payee and the receipt’s photo, and a notice before saving when the expense passes the daily limit and waits for approval.'],
      },
      {
        shot: 'feat.accounting.expenses', device: 'desk', path: A('/m/expense'),
        title: ['المصروفات واعتمادها', 'Expenses and their approval'],
        text: ['كل مصروف برقمه وتاريخه وبنده ومبلغه وخزينته وحالته، والمنتظر منها يعتمده صاحب المركز أو المحاسب.',
          'Every expense with its number, date, category, amount, treasury and status; the waiting ones are approved by the owner or the accountant.'],
      },
      {
        shot: 'feat.accounting.income-statement', device: 'desk', path: A('/accounting/reports'),
        title: ['قائمة الدخل', 'The income statement'],
        text: ['إيرادات الفترة ومصروفاتها حسابًا حسابًا بجوار الفترة السابقة، وصافي الربح.', 'The period’s revenue and expenses account by account beside the previous period, and the net profit.'],
      },
      {
        shot: 'feat.accounting.dashboard', device: 'desk', path: A('/'),
        title: ['على الصفحة الرئيسية', 'On the home page'],
        text: ['صافي ربح هذا الشهر بإيراداته ومصروفاته، والنقدية في الخزائن والمصروفات المنتظرة، لمن يرى التقارير المالية.',
          'This month’s net profit with its revenue and expenses, and the cash in the treasuries with the expenses awaiting approval, for whoever sees the financial reports.'],
      },
    ],
    // 2026-10-30, ACC-2 (docs/ACCOUNTING.md §16–§20; the seed's vendors; help 46–48 and 50)
    tools: {
      title: ['الموردون والميزانية', 'Vendors and the balance sheet'],
      subtitle: ['فواتير الموردين وسدادها، وأعمار الديون، والميزانية، و«إقفال الفترة»، والأرصدة الافتتاحية، كما تظهر في ECMS Pro.',
        'Vendor bills and payments, aging, the balance sheet, the period lock and opening balances, as they look in ECMS Pro.'],
      rows: [
        {
          shot: 'feat.accounting.vendors', device: 'desk', path: A('/accounting/vendors'),
          title: ['الموردون وفواتيرهم', 'Vendors and their bills'],
          text: ['كل مورد برصيده المستحق وفواتيره المفتوحة وما تأخر منها ودفعاته المقدمة وأذون الاستلام التي لم تصدر لها فاتورة، مع كشف حساب لكل مورد.',
            'Every vendor with its balance, open bills, what is overdue, its advances and the goods receipts not billed yet, with a statement for each vendor.'],
          more: link('دليل الموردين وفواتيرهم', 'Vendors and their bills', '/help/accounting/vendors-and-bills'),
        },
        {
          shot: 'feat.accounting.vendor-bill', device: 'desk', path: A('/accounting/vendor-bills/new'),
          title: ['فاتورة من إذن الاستلام أو بالآجل', 'A bill from a goods receipt, or on credit'],
          text: ['حدد أذون الاستلام واكتب مبلغ فاتورة المورد: يظهر فرق السعر ويُسجَّل في حسابه دون أن يغير متوسط التكلفة. ولما يُشترى بالآجل، بنود على حسابات المصروفات أو الأصول، مع صورة الفاتورة وتاريخ استحقاقها.',
            'Tick the goods receipts and enter the vendor’s invoice amount: the price variance shows and goes to its own account, leaving the average cost alone. For what is bought on credit, lines on expense or asset accounts, with the invoice photo and its due date.'],
        },
        {
          shot: 'feat.accounting.vendor-pay', device: 'desk', path: A('/accounting/vendor-payments/new'),
          title: ['سداد الموردين', 'Vendor payments'],
          text: ['سدد من خزينة أو من صندوق ورديتك أو من «جاري المالك»، ويتوزع المبلغ على الفواتير بدءًا بالأقدم أو كما تحدد، وما يزيد يبقى دفعة مقدمة تخصمها الفاتورة التالية. وفي الأدوار الجاهزة يسدد المالك والمدير والمحاسب.',
            'Pay from a treasury, your shift’s drawer or the owner’s current account; the amount goes to the bills oldest first or as you choose, and any excess stays as an advance the next bill takes. In the ready-made roles the owner, the administrator and the accountant pay.'],
          more: link('دليل سداد الموردين', 'Vendor payments', '/help/accounting/vendor-payments'),
        },
        {
          shot: 'feat.accounting.aging', device: 'desk', path: A('/accounting/aging'),
          title: ['أعمار الديون', 'Aging'],
          text: ['ما على المركز لكل مورد وما على كل طالب حسب أيام التأخير: 0–30 و31–60 و61–90 وأكثر من 90 يومًا، مع تصفية ديون الطلاب بالمجموعة والمدرس والصف، ومطابقة الإجمالي للدفاتر.',
            'What the center owes each vendor and what each student owes, by days late: 0–30, 31–60, 61–90 and over 90, with receivables filtered by group, teacher and grade, and the total checked against the books.'],
        },
        {
          shot: 'feat.accounting.balance-sheet', device: 'phone',
          title: ['الميزانية', 'The balance sheet'],
          text: ['الأصول والخصوم وحقوق الملكية في أي تاريخ، وصافي ربح العام حتى التاريخ، والمقارنة بتاريخ آخر، وتأكيد أن الميزانية متوازنة، مع التصدير إلى إكسل والطباعة.',
            'Assets, liabilities and equity at any date, this year’s result to date, a comparison with another date and the check that it balances, with Excel export and printing.'],
          more: link('دليل أعمار الديون والميزانية', 'Aging and the balance sheet', '/help/accounting/aging-and-balance-sheet'),
        },
        {
          shot: 'feat.accounting.period-lock', device: 'desk', path: A('/accounting/period-lock'),
          title: ['إقفال الفترة', 'The period lock'],
          text: ['بعد مراجعة الشهر يغلقه المالك أو مدير المركز، فلا يُسجَّل فيه مستند بتاريخ قديم، وما يتولد تلقائيًا يُسجَّل في أول يوم مفتوح. وفتحه للمالك وحده بسبب يُحفظ في السجل.',
            'After reviewing a month the owner or the administrator locks it: no document can be dated in it, and what is generated automatically posts on the first open day. Reopening is the owner’s alone, with a reason kept in the history.'],
        },
        {
          shot: 'feat.accounting.opening', device: 'desk', path: A('/accounting/opening'),
          title: ['الأرصدة الافتتاحية', 'Opening balances'],
          text: ['ما على المركز وما له قبل بدء حساباته: أرصدة الموردين تصبح فواتير تُسدَّد كغيرها، والأصول الثابتة ورأس المال وغيرها في قيد واحد، والفرق في حساب «أرصدة افتتاحية».',
            'What the center owed and owned before its accounting started: vendors’ balances become bills paid like any other, fixed assets, capital and the like go into one entry, and the difference onto “Opening balances”.'],
          more: link('دليل إقفال الفترة والأرصدة الافتتاحية', 'The period lock and opening balances', '/help/accounting/period-lock-and-opening-balances'),
        },
      ],
    },
    how: {
      guide: ['وردية الصندوق في شاشة الاستقبال', 'Cash shifts at the reception screen'], href: '/help/accounting/cash-shifts',
      steps: [
        { shot: 'help.cash-shifts.step1', path: '/pos', label: ['1. افتح الوردية', '1. Open the shift'],
          title: ['الصندوق ورصيد البداية', 'The drawer and the opening float'],
          text: ['يقترح النظام المفروض وجوده في الصندوق، وأي فرق يُكتب سببه.', 'The system suggests what the drawer should hold; any difference needs its reason.'] },
        { shot: 'help.cash-shifts.step2', path: '/pos', label: ['2. حصّل', '2. Collect'],
          title: ['الوردية المفتوحة في أعلى الشاشة', 'The open shift at the top of the screen'],
          text: ['رقمها والنقدية المتوقعة الآن، وكل تحصيل نقدي يُحسب عليها.', 'Its number and the expected cash now; every cash payment counts on it.'] },
        { shot: 'help.cash-shifts.step3', path: '/pos', label: ['3. تقرير الوردية', '3. The shift report'],
          title: ['«تقرير الوردية» بدل «ملخص اليوم»', 'The shift report instead of “Today’s summary”'],
          text: ['كل بند من بنود النقدية حتى النقدية المتوقعة، وعمليات الوردية.', 'Every cash line up to the expected cash, and the shift’s operations.'] },
        { shot: 'help.cash-shifts.step4', path: '/pos', label: ['4. أغلق الوردية', '4. Close the shift'],
          title: ['المعدود والفرق وسببه', 'The count, the difference and its reason'],
          text: ['اكتب النقدية المعدودة وسبب الفرق، وما تسلّمه للخزينة الرئيسية.', 'Enter the counted cash, the reason for any difference and what you hand to the main treasury.'] },
      ],
    },
  },
};
