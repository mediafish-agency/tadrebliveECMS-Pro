# Features (`/features`, `/features/:slug`)

Every claim here is in the shipped product (production cfeec92 and docs; Phase 6 checked each one against the code and
`docs/{WHATSAPP,PORTAL,BILLING,PRIVACY,OPS}.md`, `docs/CONTRACTS.md` «Phase 6 — WP-B»). Only the desktop app is marked
«قريبًا» / "Coming soon" (downloads paused). The features of Phases 3–5 — WhatsApp Business, WhatsApp chats, the center
website and the portal — carry the «جديد» / "New" tag on their page and the badge on the overview.
Each feature page uses the blocks `hero` (`mockup` with the feature's mock screen, or `centered` when there is none),
`feature-rows` (`stacked`: the blocks below, four to six), `faq`, `cta-band`. The CTA band is the same on every page
(see the end of this file). The overview is one `feature-grid` per group; a card's link is its title.
**The seed is the source of truth** (`apps/api/src/cms/seed/pages/features.ts`); this file mirrors it (the sections
below are printed from the seed, so they stay in step). SEO-D (2026-10-29, `seo-keywords.md` §6): a page's **h1** names its
search term when it says more than the page's **title**, which stays its short name (the breadcrumb, the overview card);
the titles and descriptions are in `seo.md`. `/features/desktop` is `noindex` until the app ships (owner decision O2).

---

## Overview (`/features`)

| Key | AR | EN |
|---|---|---|
| h1 (SEO-D, K02) | كل مزايا إدارة الدروس الخصوصية في نظام واحد | Every feature for running a tuition center |
| lead | كل ما يحتاجه المركز التعليمي، من لوحة المتابعة والمجموعات والحضور حتى رسالة ولي الأمر وموقع المركز، دون رسوم على عدد الطلاب. و«التعلّم» في «باقة التعلّم». | Everything an education center needs, from the dashboard, groups and attendance to the parent’s message and the center’s website, with no per-student fees. “Learning” is in the Learning plan. |
| group.audiences (2026-10-30, the audience pages, `audiences.md`: on the hero's paper) | لمن ECMS Pro؟ | Who ECMS Pro is for |
| group.new | الجديد | New |
| group.daily | العمل اليومي | Day to day |
| group.org | المجموعات والطلاب | Groups and students |
| group.families | الطلاب وأولياء الأمور | Students and parents |
| group.admin | الإدارة | Running the center |
| group.soon | قريبًا | Coming soon |
| badge (new cards) | جديد | New |
| tour video (Phase 11, before the closing band; `home.md` «Tour video») | ECMS Pro في ثلاث دقائق | ECMS Pro in three minutes |

| Group | Slug | AR card (title — one line) | EN card (title — one line) |
|---|---|---|---|
| audiences | `private-tutors` | مدرسو الدروس الخصوصية — تدير مجموعاتك بنفسك من هاتفك، دون موظفين ودون قارئ رموز. | Private tutors — You run your own groups from your phone, with no staff and no scanner. |
| audiences | `teachers` | المدرسون — تنظّم طلابك ودرجاتهم، وتعلّمهم خارج القاعة في باقة التعلّم. | Teachers — You organize your students and their marks, and teach beyond the room with the Learning plan. |
| audiences | `tutoring-centers` | مراكز الدروس الخصوصية — عدة مدرسين وموظف استقبال ومحاسب، ولكل منهم شاشته وصلاحياته. | Tutoring centers — Several teachers, a receptionist and an accountant, each with their own screen and permissions. |
| new | `accounting` | الحسابات «جديد» — قيود تلقائية من كل عملية، ووردية الصندوق في الاستقبال، وقائمة الدخل. | Accounting (new) — Automatic entries from every operation, cash shifts at the front desk and the income statement. |
| new | `books` | الكتب والمذكرات «جديد» — أصناف برموزها الشريطية، وبيع ونسخ مجانية من شاشة الاستقبال. | Books and handouts (new) — Items with barcodes, and sales and free copies at the reception. |
| new | `whatsapp-business` | واتساب للأعمال «جديد» — رسائل المركز من رقمه مباشرة، بحالة التسليم والقراءة. | WhatsApp Business (new) — The center’s messages from its own number, with delivered and read ticks. |
| new | `whatsapp-chat` | محادثات واتساب «جديد» — ردود أولياء الأمور في صندوق واحد لفريقك. | WhatsApp chats (new) — Parents’ replies in one inbox for your team. |
| new | `center-website` | موقع المركز «جديد» — موقع عام لمركزك تحرره بنفسك، بمواعيد المجموعات ونموذج تسجيل. | Center website (new) — A public site you edit yourself, with group schedules and a sign-up form. |
| new | `portal` | بوابة الطلاب وأولياء الأمور «جديد» — دخول برقم المحمول لمتابعة الحضور والدرجات. | Student and guardian portal (new) — Sign in with a mobile number to follow attendance and marks. |
| daily | `dashboard` | لوحة المتابعة — مؤشرات اليوم وحصصه والمتأخرون، وإشعارات فورية. | Dashboard — Today’s figures, sessions and overdue students, with live notifications. |
| daily | `attendance` | الحضور والحضور الذاتي — كشف لكل حصة، ومسح البطاقة عند الباب. | Attendance and self check-in — A register for every session, and card scans at the door. |
| daily | `reception` | شاشة الاستقبال والإيصالات — بحث وتحصيل وطباعة إيصال حراري في ثوانٍ. | Reception screen and receipts — Find, collect and print a thermal receipt in seconds. |
| daily | `payments` | المدفوعات والأقساط والاسترداد — خطط دفع مرنة، ورصيد ومتأخرات محسوبة دائمًا. | Payments, installments and refunds — Flexible plans, with credit and overdue amounts always up to date. |
| org | `groups-schedules` | المجموعات والمواعيد — مواعيد أسبوعية وحصص تُنشأ وحدها، والمدرسون والمواد والصفوف والقاعات. | Groups and schedules — Weekly schedules and sessions created on their own, with teachers, subjects, grades and rooms. |
| org | `students` | الطلاب — صفحة لكل طالب بولي أمره ومجموعاته وحضوره ودرجاته ومدفوعاته. | Students — A page for every student with their guardian, groups, attendance, marks and payments. |
| org | `import-export` | الاستيراد والتصدير — انقل طلابك من ملف إكسل بربط الأعمدة ومراجعة البيانات قبل الحفظ، وصدّر أي قائمة. | Import and export — Bring your students over from an Excel file by matching columns and reviewing the data first, and export any list. |
| families | `marks` | الدرجات ونتائج واتساب — تسميع وواجب واختبارات، ورابط نتائج لكل طالب. | Marks and WhatsApp results — Recitation, homework and exams, with a results link for every student. |
| families | `reminders` | رسائل التذكير والإشعارات — رسائل جاهزة للغياب والمستحقات، وإشعارات بالتحصيل والغياب والمتأخرات. | Reminders and notifications — Ready messages for absences and dues, and notifications for payments, absences and overdue amounts. |
| families | `learning` | التعلّم الإلكتروني «جديد» — في باقة التعلّم: مقررات ودروس واختبارات إلكترونية في بوابة المركز، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب. | Online learning (new) — In the Learning plan: online courses, lessons and quizzes in the center’s portal, and encrypted videos that do not play outside the student’s account. |
| families | `lms` | المنصة التعليمية — اشتراك تلقائي في دورة الشهر على tadreb.live عند السداد. | Learning platform — Automatic enrollment in the month’s course on tadreb.live once it is paid. |
| admin | `roles` | الأدوار والصلاحيات — لكل مستخدم دوره. المدرس يرى مجموعاته ودرجات طلابه فقط، دون المبالغ. | Roles and permissions — Every user gets a role. Teachers see their own groups and their students’ marks, never the money. |
| admin | `center-address` | رابط خاص لكل مركز — رابط وقاعدة بيانات مستقلة، ونطاق خاص إن أردت. | An address for every center — Its own address and database, and your own domain if you want one. |
| soon | `desktop` | تطبيق سطح المكتب — نافذة مستقلة لنظامك على الكمبيوتر. | Desktop app — Your system in its own window on a computer. |

Phase 10: the families group shows its four cards two by two, «التعلّم» (`learning`, «باقة التعلّم» only, as its card says)
beside the tadreb.live connection (`lms`).
Phase 11: the lead names «التعلّم»'s plan instead of «في كلتا الباقتين» (the overview lists it); the daily group gains the
dashboard (two by two), a new group «المجموعات والطلاب» holds the groups and schedules, the students and the import and
export (whose card takes the home bento's former import tile text, as the roles card takes the roles tile's: both tiles
gave their place to the dashboard and the groups), and the admin group keeps the roles and the center address (two by two).
2026-10-29: «الكتب والمذكرات» (`books`, «جديد») opens the new group, now three by row (five cards); the reminders card takes
the home bento's former reminders tile text (the tile gave its place to the books).
2026-10-29 (acc-content): «الحسابات» (`accounting`, «جديد») opens the new group, before the books: six cards, three by row.

---

## 1. Attendance and self check-in (`/features/attendance`)

**AR**

- **h1:** برنامج حضور وغياب الطلاب والحضور الذاتي
- **title** (breadcrumb, card): الحضور والحضور الذاتي
- **lead:** سجّل حضور المجموعة كلها في أقل من دقيقة من كشف الحصة، أو دع الطلاب يسجّلون حضورهم بأنفسهم بمسح بطاقاتهم عند الباب.
- **mock:** `attendance`
- **كشف لكل حصة** — أربع حالات: حاضر، متأخر، بعذر، غائب. اختر الطالب واضغط 1 أو 2 أو 3 أو 4، وتنقّل بالأسهم، أو امسح بطاقته فيُسجَّل حاضرًا. «الكل حاضر» و«الباقون غائبون» تُنهيان الكشف بضغطة، والتعديلات تُحفظ تلقائيًا.
- **الحضور الذاتي عند الباب** — جهاز الحضور الذاتي يعرض «امسح بطاقتك»، فيمسح الطالب بطاقته ويُسجَّل حضوره في حصته الحالية. يبدأ التسجيل قبل الحصة بالمدة التي تحددها (30 دقيقة افتراضيًا)، ويُحتسب الطالب متأخرًا بعد عدد الدقائق الذي تختاره. ولا يعرض الجهاز أي مبالغ أو درجات؛ وإن لم تكن للطالب حصة ظهرت له رسالة «راجع الاستقبال».
- **طالب من مجموعة أخرى** — إن حضر طالب حصة غير حصة مجموعته، أضفه إلى الكشف بحضور مجاني. ينبّهك النظام قبل الإضافة إن كانت لديه حصة في الموعد نفسه، أو كان في صف أو مادة أخرى. وإن كان للحصتين رقم الدرس نفسه، في مجموعتين للمدرس نفسه والمادة نفسها والصف نفسه، لا يُحتسب غائبًا في مجموعته.
- **بطاقة الطالب** — اطبع بطاقات بشعار المركز واسم الطالب وكوده وصفه، مع رمز QR ورمز شريطي، على ورق A4 (10 بطاقات) أو على طابعة بطاقات PVC.
- **سجل الحضور** — كل تسجيل حضور في المركز في قائمة واحدة: التاريخ والمجموعة والطالب والحالة، ووقت الحضور ومن سجّله ودرجتا التسميع والواجب إن أردت. صفِّها باليوم أو الأسبوع أو الشهر، أو بالغياب أو التأخير أو «حضر في مجموعة أخرى»، وجمّعها حسب المجموعة أو الطالب أو المدرس، وصدّر النتيجة إلى إكسل.
- **FAQ:** «هل أحتاج إلى قارئ رموز؟» — لا. يمكنك كتابة الكود أو اختيار الحالة بالضغط، والقارئ يجعل المسح أسرع. / «ماذا لو سجّل جهازان الحضور في الوقت نفسه؟» — يحفظ النظام كل تعديل على حدة، ولا يكتب كشف قديم فوق حضور سُجِّل عند الباب. / «هل يعمل الكشف على الهاتف؟» — نعم. يعمل النظام في المتصفح على الكمبيوتر والهاتف، والكشف نفسه بحالاته الأربع وخانة الكود على الهاتف.

**EN**

- **h1:** Student attendance and self check-in
- **title** (breadcrumb, card): Attendance and self check-in
- **lead:** Take the whole group’s attendance from the session register in under a minute, or let students check themselves in by scanning their cards at the door.
- **mock:** `attendance`
- **A register for every session** — Four statuses: present, late, excused, absent. Pick a student and press 1, 2, 3 or 4, move with the arrow keys, or scan their card to mark them present. “All present” and “Rest absent” finish the register in one tap, and changes save automatically.
- **Self check-in at the door** — The self check-in device shows “Scan your card”; the student scans it and is checked in to their current session. Check-in opens before the session by the time you set (30 minutes by default), and students count as late after the number of minutes you choose. The device never shows amounts or marks; a student with no session now is told to see the front desk.
- **A student from another group** — When a student attends another group’s session, add them to that register as a free make-up. Before adding them, the system warns you about a clash with their own session, or a different grade or subject. When both sessions carry the same lesson number, in groups with the same teacher, subject and grade, the student is not counted absent in their own group.
- **Student cards** — Print cards with your logo and the student’s name, code and grade, plus a QR code and a barcode, on A4 paper (10 cards a sheet) or on a PVC card printer.
- **The attendance log** — Every attendance record of the center in one list: date, group, student and status, plus the check-in time, who recorded it and the recitation and homework marks if you want them. Filter it by day, week or month, or by absences, lateness or “Attended in another group”, group it by group, student or teacher, and export the result to Excel.
- **FAQ:** “Do I need a scanner?” — No. You can type the code or tap the status; a scanner just makes it faster. / “What if two devices take attendance at the same time?” — Every change is saved on its own, and an old register never overwrites a check-in made at the door. / “Does the register work on a phone?” — Yes. The system runs in the browser on a computer or a phone, and the same register, with its four statuses and the code box, works on a phone.

## 2. Reception screen and receipts (`/features/reception`)

**AR**

- **h1:** شاشة الاستقبال وطباعة إيصالات الطلاب
- **title** (breadcrumb, card): شاشة الاستقبال والإيصالات
- **lead:** شاشة واحدة لموظف الاستقبال: يمسح بطاقة الطالب، فيرى حصصه ومستحقاته، ويحصّل ويطبع الإيصال ويسجّل الحضور والدرجات دون أن يغادرها.
- **mock:** `pos`
- **ابحث بأي طريقة** — امسح البطاقة، أو اكتب الكود أو الاسم أو رقم المحمول أو الرقم القومي. تعمل الشاشة حتى لو كانت لغة لوحة المفاتيح عربية.
- **حصّل في ثوانٍ** — لوحة أرقام كبيرة، ومبالغ سريعة («المستحق» و«إجمالي المفتوح»)، وطرق الدفع التي يقبلها مركزك مثل النقد وفودافون كاش وإنستاباي. ترى قبل التحصيل «الباقي بعد الدفع»، وتذهب أي زيادة إلى رصيد الطالب.
- **إيصال حراري يُطبع فورًا** — على طابعة 80 مم أو 58 مم أو على ورق A5، دون نافذة الطباعة عند تجهيز المتصفح بوضع الطباعة الصامتة. كل إيصال مرقّم، ويحمل رمز QR يفتح نسخة الإيصال على هاتف الطالب أو ولي الأمر.
- **ملخص اليوم** — يرى كل موظف ما حصّله اليوم بطرق الدفع، والمسترد والصافي وأرقام الإيصالات، ويطبعه عند الإغلاق ليوقّع المستلم.
- **تبويب لكل عمل** — بعد مسح البطاقة: «تحصيل»، و«الحضور» لتسجيل حضور الطالب في حصة اليوم أو تغييره إلى متأخر أو إضافته إلى حصة مجموعة أخرى، و«التسميع والواجب» بعد تسجيل حضوره، و«الاختبارات» لدرجته في اختبارات مجموعاته خلال آخر 21 يومًا، مع «غائب» وملاحظة. ويرى كل موظف التبويبات التي تسمح بها صلاحياته. [دليل تبويبات شاشة الاستقبال](/help/reception/reception-tabs)
- **مسح بالكاميرا دون قارئ** — لا يوجد قارئ رموز؟ اضغط «مسح بالكاميرا» بجوار خانة البحث ووجّه كاميرا الهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول إلى بطاقة الطالب، فيقرأ رمز QR أو الرمز الشريطي ويفتح بطاقته. ويقرأ في تبويب «الكتب» الرموز الشريطية للكتب. وتبدّل بين الكاميرات، وتشغّل الكشاف إن كان في الجهاز، على رابط المركز الآمن في أحدث إصدار من Chrome أو Safari.
- **FAQ:** «ماذا لو انقطع الاتصال أثناء التحصيل؟» — تحتفظ الشاشة بالعملية حتى تتأكد من تسجيلها، فلا تُسجَّل الدفعة مرتين. / «هل يمكن إعادة طباعة إيصال؟» — نعم، من الشاشة نفسها أو من صفحة الطالب. / «هل أحتاج إلى طابعة حرارية؟» — لا. يُطبع الإيصال على ورق A5 بطابعة عادية أيضًا، والطابعة الحرارية 80 مم أو 58 مم أسرع عند الاستقبال. / «هل أحتاج إلى قارئ رموز؟» — لا. اضغط «مسح بالكاميرا» لتقرأ البطاقة بكاميرا الجهاز، أو اكتب الكود أو الاسم أو رقم المحمول، والقارئ يجعل المسح أسرع في وقت الزحام.

**EN**

- **h1:** The front desk screen and student receipts
- **title** (breadcrumb, card): Reception screen and receipts
- **lead:** One screen for the front desk: scan a student’s card to see their sessions and dues, then collect, print the receipt and record attendance and marks without leaving it.
- **mock:** `pos`
- **Find a student any way** — Scan the card, or type the code, name, mobile number or national ID. It works even when the keyboard is set to Arabic.
- **Collect in seconds** — A large keypad, quick amounts (“Due” and “Total open”) and the payment methods your center accepts, such as cash, Vodafone Cash and InstaPay. Before you collect you see what remains after the payment, and any extra goes to the student’s credit.
- **A thermal receipt, printed at once** — On an 80 mm or 58 mm printer or on A5 paper, with no print dialog once the browser is set up for silent printing. Every receipt is numbered and carries a QR code that opens a copy on the student’s or parent’s phone.
- **Today’s summary** — Each staff member sees what they collected today by payment method, with refunds, the net and the receipt numbers, and prints it at closing for the receiver to sign.
- **A tab for every task** — After the scan: “Collect”, “Attendance” to check the student in to today’s session, change them to late or add them to another group’s session, “Recitation & homework” once they are checked in, and “Exams” for their score in their groups’ exams of the last 21 days, with “Absent” and a note. Each staff member sees the tabs their permissions allow. [The reception screen’s tabs](/help/reception/reception-tabs)
- **Scan with the camera, no scanner** — No scanner? Press “Scan with camera” beside the search box and point the camera of a phone, a tablet or a laptop at the student’s card: it reads the QR code or the barcode and opens their card. In the “Books” tab it reads the books’ barcodes too. You switch between cameras and turn the torch on where the device has one, on the center’s secure link in a current Chrome or Safari.
- **FAQ:** “What if the connection drops while collecting?” — The screen keeps the payment until it confirms it was recorded, so it is never recorded twice. / “Can I reprint a receipt?” — Yes, from the reception screen or the student’s page. / “Do I need a thermal printer?” — No. Receipts also print on A5 paper on an office printer; an 80 mm or 58 mm thermal printer is faster at the front desk. / “Do I need a scanner?” — No. Press “Scan with camera” to read the card with the device’s camera, or type the code, name or mobile number; a scanner just makes it faster at busy times.

## 3. Payments, installments and refunds (`/features/payments`)

**AR**

- **h1:** تحصيل رسوم الطلاب: المدفوعات والأقساط والاسترداد
- **title** (breadcrumb, card): المدفوعات والأقساط والاسترداد
- **lead:** خطة دفع لكل اشتراك، وشهور تُضاف وحدها، ورصيد ومتأخرات محسوبة لكل طالب في كل لحظة.
- **mock:** `student-account`
- **خطط تناسب مركزك** — اشتراك شهري، أو بالحصة، أو الدورة كاملة، أو تقسيط على دفعات، مع رسوم التسجيل والخصم ويوم الاستحقاق.
- **الشهور تُضاف تلقائيًا** — يُضاف مستحق كل شهر في بدايته، ولا تُحسب شهور مستقبلية قبل موعدها. وما يدفعه الطالب زيادةً يبقى رصيدًا يُخصم تلقائيًا من الشهور القادمة.
- **المتأخرات أمامك** — يُعد القسط متأخرًا بعد أيام السماح التي تحددها، ويظهر الطلاب المتأخرون على الصفحة الرئيسية وفي قائمة المستحقات.
- **استرداد بإيصال خاص** — استرد من رصيد الطالب أو من بنود مدفوعة تختارها، مع مبلغ مستقطع اختياري يحتفظ به المركز، وإيصال استرداد مرقّم. ويمكنك سحب الطالب من جميع المجموعات في الخطوة نفسها. تُمنح صلاحية الاسترداد للمالك ومدير المركز والمحاسب.
- **FAQ:** «هل يمكن إلغاء دفعة سُجِّلت بالخطأ؟» — نعم، بإلغاء الدفعة، ويبقى أثرها في السجل. / «هل تُسترد رسوم التسجيل؟» — لا؛ رسوم التسجيل لا تُسترد.

**EN**

- **h1:** Student fees: payments, installments and refunds
- **title** (breadcrumb, card): Payments, installments and refunds
- **lead:** A payment plan per enrollment, months added on their own, and every student’s credit and overdue amounts always up to date.
- **mock:** `student-account`
- **Plans that fit your center** — Monthly, per session, full course or installments, with a registration fee, discounts and a due day.
- **Months are added automatically** — Each month’s fee is added at its start, and future months are never charged early. Anything a student overpays stays as credit and is applied to the coming months automatically.
- **Overdue amounts in view** — An installment becomes overdue after the grace days you set, and overdue students show on the home page and the dues list.
- **Refunds with their own voucher** — Refund from the student’s credit or from paid items you pick, with an optional deduction the center keeps and a numbered refund voucher. You can withdraw the student from all their groups in the same step. Refunds are allowed for the owner, the administrator and the accountant.
- **FAQ:** “Can I cancel a payment recorded by mistake?” — Yes, by voiding it; the record keeps a trace. / “Are registration fees refundable?” — No, registration fees are not refunded.

## 4. Marks and WhatsApp results (`/features/marks`)

**AR**

- **h1:** رصد درجات الطلاب ونتائجهم عبر واتساب
- **title** (breadcrumb, card): الدرجات ونتائج واتساب
- **lead:** التسميع والواجب في كشف الحضور، والاختبارات بنتائج تنشرها متى أردت، ورابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب.
- **mock:** `results`
- **التسميع والواجب في الكشف** — خانتان لكل طالب في كشف الحصة، بدرجة عظمى تحددها (10 افتراضيًا)، وتقدير تلقائي: ممتاز، جيد جدًا، جيد، مقبول، ضعيف.
- **اختبارات لكل مجموعة** — أنشئ الاختبار مرة واحدة لكل مجموعات المدرس في المادة نفسها والصف نفسه، وارصد الدرجات في كشفه. لا يرى الطلاب وأولياء الأمور النتائج حتى تنشرها.
- **رابط نتائج لكل طالب** — صفحة خاصة تعرض الحضور والتسميع والواجب والاختبارات لكل مادة ومدرس، تفتح دون تسجيل دخول، ويمكنك إنشاء رابط جديد يوقف الرابط القديم فورًا.
- **إرسال الدرجات عبر واتساب** — بعد الحصة أو بعد نشر النتائج، رسالة جاهزة إلى ولي الأمر وأخرى إلى الطالب، و«إرسال للتالي» يمرّ على الجميع بضغطة لكل رسالة. ومع واتساب للأعمال تُرسل من رقم المركز مباشرة، أو تلقائيًا عند حفظ الدرجات ونشر النتائج. ويرسل المدرس رسائل مجموعاته بنفسه.
- **FAQ:** «هل يمكن إيقاف التسميع أو الواجب؟» — نعم، من إعدادات المركز «الدرجات». / «هل يرصد المساعد درجات الاختبارات؟» — نعم، فرصد درجات الاختبارات من صلاحيات دور المساعد، ويمكنك تعديلها من «الأدوار والصلاحيات».

**EN**

- **h1:** Student marks and results on WhatsApp
- **title** (breadcrumb, card): Marks and WhatsApp results
- **lead:** Recitation and homework on the attendance register, exams with results you publish when you choose, and a private results link for every student that reaches the parent on WhatsApp.
- **mock:** `results`
- **Recitation and homework on the register** — Two boxes per student on the session register, with a maximum you set (10 by default) and an automatic rating: excellent, very good, good, pass, weak.
- **Exams per group** — Create an exam once for all of a teacher’s groups of the same subject and grade, and enter the scores on its sheet. Students and parents see nothing until you publish the results.
- **A results link for every student** — A private page with attendance, recitation, homework and exams for each subject and teacher. It opens without signing in, and a new link stops the old one at once.
- **Marks on WhatsApp** — After a session or once results are published, a ready message to the parent and another to the student, and “Send the next one” walks through everyone one tap at a time. With WhatsApp Business they go straight from the center’s number, or automatically when marks are saved and results published. Teachers send their own groups’ messages.
- **FAQ:** “Can recitation or homework be turned off?” — Yes, in the center settings under “Marks”. / “Can an assistant enter exam scores?” — Yes. Entering exam scores is part of the assistant role, and you can change that under “Roles and permissions”.

## 5. Reminders and notifications (`/features/reminders`)

**AR**

- **h1:** رسائل الغياب والمستحقات والإشعارات
- **title** (breadcrumb, card): رسائل التذكير والإشعارات
- **lead:** رسائل واتساب جاهزة لأولياء الأمور بالغياب والمستحقات، تُرسل بضغطة من رقم مركزك إن ربطته على واتساب للأعمال، وإشعارات لفريقك بما يحدث في المركز.
- **mock:** `whatsapp`
- **رسائل الغياب والمستحقات** — صفحة «رسائل واتساب» تعرض الغائبين في كل يوم والطلاب المستحق عليهم، ومع كل صف رسالة رسمية جاهزة. و«إرسال إلى التالي» يمرّ على الجميع: بضغطة من رقم المركز إن ربطته، وإلا تفتح كل ضغطة محادثة ولي أمر واحد في واتساب.
- **من رقم المركز، بحالة كل رسالة** — مع واتساب للأعمال تُرسل الرسالة من رقم المركز دون فتح واتساب، وتظهر حالتها: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. ويمكن أن تُرسل رسائل الغياب تلقائيًا عند حفظ كشف الحضور.
- **نصوص تعدّلها بنفسك** — ستة قوالب: الغياب، والمستحقات، ودرجات الحصة لولي الأمر وللطالب، ونتيجة الاختبار لولي الأمر وللطالب، بمتغيرات مثل اسم الطالب والمجموعة والمبلغ.
- **سجل لكل رسالة** — يُسجَّل كل ما أُرسل ومَن أرسله ومتى، ويتخطى «إرسال إلى التالي» مَن وصلته رسالته، فلا يُرسل التذكير نفسه مرتين دون قصد.
- **إشعارات فورية** — جرس الإشعارات يعرض كل تحصيل وأحداث المجموعات لحظة وقوعها، وملخص الغياب بعد كل حصة، وملخصًا يوميًا بالمتأخرات، مع تنبيهات سطح المكتب إن أردت، وإعلانات يرسلها المركز إلى فريقه.
- **FAQ:** «هل تُرسل الرسائل تلقائيًا؟» — إن أردت. بعد ربط رقم مركزك على واتساب للأعمال يمكنك تفعيل الإرسال التلقائي لرسائل الغياب والدرجات ونتائج الاختبارات. ودون ربط، تُرسل كل رسالة بضغطة من واتساب الموظف. / «هل يرسل المدرس رسائل المستحقات؟» — لا؛ يرسل المدرس رسائل الغياب والدرجات لمجموعاته فقط.

**EN**

- **h1:** Absence and fee reminders, and team alerts
- **title** (breadcrumb, card): Reminders and notifications
- **lead:** Ready WhatsApp messages to parents about absences and dues, sent in one tap from your center’s number once you connect WhatsApp Business, and notifications for your team about what happens at the center.
- **mock:** `whatsapp`
- **Absence and dues messages** — The “WhatsApp reminders” page lists each day’s absences and the students who owe money, each with a formal message ready. “Send the next one” walks through everyone: one tap from the center’s number once it is connected, or one parent’s chat opened in WhatsApp per tap.
- **From the center’s number, with every message’s status** — With WhatsApp Business the message leaves from the center’s number without opening WhatsApp, and its status shows: sent, then delivered, then read. Absence messages can also go out automatically when the attendance sheet is saved.
- **Text you edit yourself** — Six templates: absence, dues, session marks to the parent and to the student, and exam results to the parent and to the student, with fields such as the student’s name, the group and the amount.
- **A log of every message** — Every message sent is logged with who sent it and when, and “Send the next one” skips anyone already messaged, so no reminder goes twice by mistake.
- **Live notifications** — The bell shows every payment and group event as it happens, an absence summary after each session and a daily overdue summary, with optional desktop alerts, plus announcements the center sends to its team.
- **FAQ:** “Are messages sent automatically?” — If you want. Once your center’s WhatsApp Business number is connected, you can turn on automatic absence, marks and exam-result messages. Without it, each message goes out in one tap from the staff member’s WhatsApp. / “Do teachers send dues reminders?” — No. Teachers send absence and marks messages for their own groups only.

## 6. WhatsApp Business from your center’s number (`/features/whatsapp-business`) — «جديد»

**AR**

- **h1:** رسائل واتساب لأولياء الأمور من رقم مركزك
- **title** (breadcrumb, card): واتساب للأعمال من رقم مركزك
- **tag:** جديد
- **lead:** اربط رقم مركزك على واتساب للأعمال، فتُرسل رسائل الغياب والمستحقات والدرجات ونتائج الاختبارات بضغطة من رقم المركز، بحالة التسليم والقراءة، وتصل ردود أولياء الأمور إلى «محادثات واتساب».
- **mock:** `wa-status`
- **ضغطة واحدة من رقم المركز** — تُرسل الرسالة من رقم المركز مباشرة، دون أن يُفتح واتساب على جهاز الموظف. يجهّز النظام نصها من بيانات الطالب، فلا يكتب الموظف شيئًا، ولا تذهب إلا إلى أرقام الطالب المسجّلة.
- **تعرف مَن قرأ الرسالة** — تظهر بجوار كل رسالة حالتها: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. وإن تعذّر الإرسال تظهر «تعذّر الإرسال» ومعها «إعادة الإرسال».
- **إرسال تلقائي إن أردت** — رسائل الغياب عند حفظ كشف الحضور، ورسائل الدرجات عند حفظها، ونتائج الاختبارات عند نشرها، بعد مدة انتظار تختارها بالدقائق. يتحقق النظام قبل كل رسالة من أنها ما زالت صحيحة ولم تُرسل يدويًا، وتذهب إلى أولياء الأمور فقط ما لم تختر الطلاب أيضًا.
- **رموز البوابة من رقمك** — يمكن أن تصل رموز الدخول إلى بوابة الطلاب وأولياء الأمور من رقم المركز نفسه، وإن تعذّر ذلك تصل من الرقم المركزي.
- **رقمك وحسابك أنت** — يربط المركز رقمه من خلال حسابه الخاص لدى Meta، وتحاسبه Meta على رسائل القوالب حسب أسعارها. لا يضيف ECMS Pro أي رسوم على الرسائل، ويُحفظ رمز الوصول والمفتاح السري مشفّرين ولا يُعرضان بعد الحفظ.
- **احترام طلبات الإيقاف** — إذا أرسل ولي الأمر «إيقاف»، تتوقف الرسائل إلى رقمه. وتحدد أنت الحد اليومي للرسائل المباشرة، ويقبل مالك المركز إشعار معالجة البيانات قبل التفعيل.
- **FAQ:** «هل أحتاج إلى رقم جديد؟» — تحتاج إلى رقم لا يعمل حاليًا على تطبيق واتساب أو واتساب للأعمال في الهاتف. يمكنك استخدام رقمك الحالي بعد حذف حسابه من التطبيق، أو استخدام رقم جديد. / «من يدفع تكلفة الرسائل؟» — تحاسب Meta مركزك مباشرةً على رسائل القوالب حسب أسعارها، من وسيلة الدفع في حساب واتساب للأعمال الخاص بمركزك. ولا يضيف ECMS Pro أي رسوم على الرسائل. / «ماذا لو لم أربط رقمي؟» — يعمل كل شيء كما هو: تفتح الضغطة محادثة واتساب من جهاز الموظف والرسالة مكتوبة، ويُسجَّل كل ما أُرسل. / «كيف أبدأ؟» — من «إعدادات المركز» ← «واتساب للأعمال»: اربط تطبيق Meta الخاص بمركزك ورقمه، ثم «اختبار الاتصال» و«حفظ»، ثم «ضبط الاستقبال تلقائيًا» و«إرسال القوالب للمراجعة»، ويقبل مالك المركز إشعار معالجة البيانات، ثم «تفعيل». الخطوات كاملة في [دليل الربط خطوة بخطوة](/help/messages/whatsapp-business)، وإن احتجت مساعدة في الربط، فريقنا معك عبر [واتساب](https://wa.me/201125353363).

**EN**

- **h1:** WhatsApp messages to parents from your number
- **title** (breadcrumb, card): WhatsApp Business from your center’s number
- **tag:** New
- **lead:** Connect your center’s WhatsApp Business number: absence, dues, marks and exam-result messages go out in one tap from the center’s number, with delivered and read ticks, and parents’ replies reach “WhatsApp chats”.
- **mock:** `wa-status`
- **One tap, from the center’s number** — The message leaves straight from the center’s number, without opening WhatsApp on the staff member’s device. The system builds its text from the student’s data, so staff type nothing, and it goes only to the student’s registered numbers.
- **Know who read it** — Every message shows its status: sent, then delivered, then read. When sending fails, “Not sent” shows with “Resend”.
- **Automatic sends, if you want** — Absence messages when the attendance sheet is saved, marks messages when marks are saved and exam results when an exam is published, after a delay in minutes you choose. Before each message the system checks it is still right and was not sent by hand, and it goes to guardians only unless you add students.
- **Portal codes from your number** — Sign-in codes for the student and guardian portal can come from the center’s own number; if that fails, they come from the central number.
- **Your number, your account** — The center connects its number through its own Meta account, and Meta charges it for template messages at its own prices. ECMS Pro adds no fee for messages, and the access token and the app secret are stored encrypted and never shown after saving.
- **Stop requests honoured** — When a parent sends “إيقاف” (stop), messages to their number stop. You set the daily limit of direct messages, and the center owner accepts the data processing notice before it is turned on.
- **FAQ:** “Do I need a new number?” — You need a number that is not currently on the WhatsApp or WhatsApp Business phone app. You can use your current number after deleting its account from the app, or use a new one. / “Who pays for the messages?” — Meta charges your center directly for template messages at its own prices, through the payment method on your center’s WhatsApp Business account. ECMS Pro adds no fee for messages. / “What if I do not connect my number?” — Everything works as it does today: the tap opens a WhatsApp chat on the staff member’s device with the message written, and every message is logged. / “How do I start?” — In “Center settings” → “WhatsApp Business”: connect your center’s own Meta app and number, press “Test connection” and “Save”, then “Set up receiving automatically” and “Submit templates for review”; the center owner accepts the data processing notice, then “Enable”. Every step is in the [step-by-step guide](/help/messages/whatsapp-business), and if you need help connecting, our team is with you on [WhatsApp](https://wa.me/201125353363).

## 7. WhatsApp chats (`/features/whatsapp-chat`) — «جديد»

**AR**

- **h1:** محادثات واتساب لفريق المركز في صندوق واحد
- **title** (breadcrumb, card): محادثات واتساب
- **tag:** جديد
- **lead:** ردود أولياء الأمور والطلاب على رقم مركزك تصل إلى صندوق واحد داخل النظام، فيرد فريقك برقم المركز، دون هواتف شخصية.
- **mock:** `chat`
- **كل الردود في مكان واحد** — تظهر المحادثات الجديدة فور وصولها، ومعها عدد غير المقروءة في القائمة. اختر من التصفية: الكل، وغير المقروءة، والمسندة إليّ، وغير المسندة، والمغلقة، وابحث باسم الطالب أو رقم المحمول.
- **تعرف مَن يكتب** — يعرض النظام مع كل محادثة الطالب المرتبط بالرقم حسب أرقام الطلاب المسجّلة، ويفتح ملفه بضغطة.
- **فريق يعمل معًا** — أسند المحادثة إلى زميل، وأغلقها بعد إنهائها، وأعد فتحها عند الحاجة. تظهر المحادثات افتراضيًا لمالك المركز ومدير المركز والسكرتير، ولا تظهر للمدرسين أبدًا.
- **صور ومستندات ورسائل صوتية** — تصل الصور والمستندات والرسائل الصوتية والفيديو والموقع، وترسل صورة أو مستندًا مع تعليق. تُحفظ الملفات في مساحة خاصة لا يصل إليها إلا مستخدمو المركز المصرّح لهم.
- **نافذة الرد والقوالب** — تبقى نافذة الرد مفتوحة 24 ساعة بعد آخر رسالة من ولي الأمر، وبعدها تتابع المحادثة بقالب اعتمدته Meta. وتبدأ محادثة جديدة مع أي طالب بقالب «بدء محادثة».
- **إيقاف الرسائل وحذف المحادثة** — كلمة «إيقاف» من ولي الأمر توقف الرسائل إلى رقمه، ويمكن لفريقك إيقافها أيضًا. وتُحذف المحادثة بضغطة، أو تلقائيًا بعد 12 شهرًا من آخر رسالة.
- **FAQ:** «هل تحتاج المحادثات إلى واتساب للأعمال؟» — نعم. تعمل بعد ربط رقم مركزك على واتساب للأعمال وتفعيل المحادثات من إعداداته. / «هل يرى المدرس المحادثات؟» — لا. تظهر افتراضيًا لمالك المركز ومدير المركز والسكرتير، ولا تظهر لأي مدرس مهما كانت صلاحياته. / «هل تُدفع رسوم إضافية؟» — لا، المحادثات مشمولة في الباقة. وتحاسب Meta مركزك على رسائل القوالب حسب أسعارها.

**EN**

- **h1:** WhatsApp chats for your whole front office
- **title** (breadcrumb, card): WhatsApp chats
- **tag:** New
- **lead:** Replies from parents and students to your center’s number reach one inbox inside the system, and your team answers with the center’s number, with no personal phones.
- **mock:** `chat`
- **Every reply in one place** — New conversations show as soon as they arrive, with the unread count in the menu. Filter by all, unread, assigned to me, unassigned or closed, and search by student name or mobile number.
- **Know who is writing** — Every conversation shows the student linked to the number, matched with the students’ registered numbers, and opens their record in one tap.
- **A team working together** — Assign a conversation to a colleague, close it once it is done and reopen it when needed. By default, chats show to the center’s owner, its administrator and the secretary — never to teachers.
- **Photos, documents and voice messages** — Photos, documents, voice messages, videos and locations arrive, and you can send a photo or a document with a caption. Files are kept in private storage that only the center’s authorized users can reach.
- **The reply window and templates** — The reply window stays open for 24 hours after the parent’s last message; after that, the conversation continues with a template Meta approved. You start a new conversation with any student with the “Start a conversation” template.
- **Stopping messages, deleting a chat** — The word “إيقاف” (stop) from a parent stops messages to their number, and your team can stop them too. A conversation is deleted in one tap, or automatically 12 months after its last message.
- **FAQ:** “Do the chats need WhatsApp Business?” — Yes. They work once your center’s WhatsApp Business number is connected and conversations are turned on in its settings. / “Can teachers see the chats?” — No. By default they show to the center’s owner, its administrator and the secretary, and never to a teacher, whatever their permissions. / “Is there an extra fee?” — No, the chats are included in the plan. Meta charges your center for template messages at its own prices.

## 8. Center website (`/features/center-website`) — «جديد»

**AR**

- **h1:** موقع إلكتروني لمركزك التعليمي
- **title** (breadcrumb, card): موقع المركز
- **tag:** جديد
- **lead:** موقع عام لمركزك تنشئه من بيانات النظام وتحرره بنفسك: المجموعات ومواعيدها، والمدرسون، ونموذج يصل إليك طلبَ التحاق. بأربعة تصاميم جاهزة، على رابط مركزك أو نطاقك الخاص.
- **mock:** `center-site`
- **موقع مبدئي من بياناتك** — عند إنشاء مركزك تُنشأ مسودات صفحات موقعه من اسمه وشعاره وعنوانه وأرقامه، وتعرض أقسام المجموعات والمدرسين ما تنشره منها. لا يُنشر شيء قبل مراجعتك.
- **أربعة تصاميم تناسب مركزك** — إشارة، وأكاديمي، ونضارة، وهادئ. عدّل الألوان والخط وشكل الزوايا، ويتحقق النظام من أن النصوص تبقى واضحة ومقروءة.
- **صفحات تحررها بنفسك** — الرئيسية، والمجموعات الدراسية، والمدرسون، والمواعيد، وعن المركز، وتواصل معنا، والتسجيل، ومعرض الصور، والنتائج والإنجازات، والأخبار، وصفحات إضافية. بالعربية، ومعها نسخة إنجليزية إن أردت.
- **مواعيد تتحدث وحدها** — المجموعات المنشورة تأخذ مواعيدها ومدرسها وصفها من النظام، وتتحدث تلقائيًا. وتختار إظهار الرسوم، وحالة الأماكن: متاح، أو أماكن محدودة، أو مكتمل، دون أعداد.
- **طلبات الالتحاق تصل إليك** — كل طلب من نموذج الموقع يصل إلى «طلبات الالتحاق» بحالته، فتتواصل مع صاحبه عبر واتساب، وتسجّله بضغطة «تسجيل طالب جديد بهذه البيانات».
- **خصوصية الطلاب** — لا تظهر أسماء الطلاب ولا القاعات ولا الأعداد. ولا تُنشر صورة طالب قبل تأكيد موافقة ولي الأمر، ولا صورة مدرس دون موافقته. ولا تُحمَّل الخريطة إلا عند الضغط عليها.
- **FAQ:** «هل يعمل الموقع على نطاقي الخاص؟» — نعم. أضف نطاقك وتحقق منه من «إعدادات المركز» ← «النطاق»، ثم اجعله النطاق الأساسي للموقع. ويبقى رابط المركز يعمل دائمًا. / «كيف يدخل فريقي إلى النظام بعد نشر الموقع؟» — من /admin على رابط مركزك، وتبقى شاشة الاستقبال والحضور الذاتي والإيصالات على روابطها. / «هل يعرض الموقع مقررات «التعلّم»؟» — نعم، في «باقة التعلّم». إذا جعلت مقررًا «عامًا»، تظهر صفحة «التعلّم الإلكتروني» في موقع مركزك ورابطها في رأسه تلقائيًا، بالمقررات العامة ووحداتها ودروسها وحتى معاينتين مجانيتين لكل مقرر، وزر «ابدأ التعلّم» يفتح الدخول إلى البوابة. ولا تظهر فيها ملفات PDF ولا الاختبارات ولا أسماء الطلاب. [تعرّف على التعلّم](/features/learning) / «هل للموقع رسوم إضافية؟» — لا، الموقع مشمول في الباقة.

**EN**

- **h1:** A website for your education center
- **title** (breadcrumb, card): Center website
- **tag:** New
- **lead:** A public site for your center that you build from the system’s data and edit yourself: courses and their schedules, teachers, and a form that reaches you as an inquiry. Four ready designs, on your center’s address or your own domain.
- **mock:** `center-site`
- **A starter site from your data** — When your center is created, its site’s pages are drafted from its name, logo, address and phones, and the courses and teachers sections show what you publish of them. Nothing is published before you review it.
- **Four designs to suit your center** — Signal, Academic, Fresh and Minimal. Adjust the colors, font and corners, and the system checks that text stays clear and readable.
- **Pages you edit yourself** — Home, Courses, Teachers, Schedule, About, Contact, Register, Gallery, Results, News and more pages of your own. In Arabic, with an English version if you want one.
- **Schedules that update themselves** — Published groups take their schedule, teacher and grade from the system and update automatically. You choose whether to show fees, and the seat status — places available, limited places or full — without numbers.
- **Inquiries reach you** — Every request from the site’s form reaches “Inquiries” with its status: you contact the sender on WhatsApp and register them with “Register a new student with these details”.
- **Students’ privacy** — Students’ names, rooms and numbers never show. A student’s photo is never published before the guardian’s consent is confirmed, nor a teacher’s photo without their consent. The map loads only when clicked.
- **FAQ:** “Can the site run on my own domain?” — Yes. Add and verify your domain under “Center settings” → “Domain”, then make it the website’s main domain. The center address keeps working. / “How does my team sign in once the site is live?” — At /admin on your center’s address; the reception screen, self check-in and receipts keep their addresses. / “Does the website show the “Learning” courses?” — Yes, in the Learning plan. When you make a course “Public”, an “Online learning” page appears on your center’s site, with its link in the header, listing the public courses with their units and lessons and up to two free previews each, and a “Start learning” button that opens the portal sign-in. PDFs, quizzes and students’ names never show there. [More about Learning](/features/learning) / “Is there an extra fee for the website?” — No, the website is included in the plan.

## 9. Student and guardian portal (`/features/portal`) — «جديد»

**AR**

- **h1:** بوابة أولياء الأمور لمتابعة الحضور والدرجات
- **title** (breadcrumb, card): بوابة الطلاب وأولياء الأمور
- **tag:** جديد
- **lead:** يدخل ولي الأمر برقم محموله ورمز تحقق يصله عبر واتساب، فيتابع حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم في مكان واحد. يفعّلها المركز ويختار ما يظهر فيها.
- **mock:** `portal`
- **كل ما يسأل عنه ولي الأمر** — نسبة الحضور والحصة القادمة، ثم الحضور، والتسميع والواجب، والاختبارات والنتائج بعد نشرها، والمواعيد، واشتراك المنصة التعليمية. وبجوار اسم المدرس صورته إذا وافق على عرضها. والمستحقات والإيصالات فقط إذا فعّلها المركز.
- **دخول بلا كلمة مرور** — رقم المحمول المسجّل لدى المركز ورمز تحقق عبر واتساب، أو برسالة نصية إذا أتاحها المركز. ومن صفحة الطالب يرسل المركز رابط دخول صالحًا 24 ساعة ولمرة واحدة، مع رمز QR يمكن طباعته.
- **كل رقم يرى طلابه فقط** — يرى ولي الأمر أبناءه المرتبطين برقمه فقط، ولا تظهر أرقام المحمول ولا الرقم القومي ولا العنوان. وإذا صحّح المركز رقمًا، يفقد الرقم القديم الوصول فورًا.
- **المركز يقرر** — اختر من يدخل (أولياء الأمور، والطلاب الأكبر سنًا إن أردت)، والأقسام التي تظهر، وحالات الطلاب المسموح بها. أضف رقمًا لولي أمر آخر، أو امنع رقمًا من عرض بيانات طالب، أو أوقف البوابة في أي وقت.
- **على هاتف ولي الأمر** — تفتح على رابط مركزك، ويضيفها ولي الأمر إلى الشاشة الرئيسية كأي تطبيق، ويظهر رابطها في رأس موقع المركز إن أردت.
- **«التعلّم» في البوابة** — مع «باقة التعلّم» يجد الطالب في البوابة «مقرراتي» بدروسها واختباراتها الإلكترونية، ويدخل برقم محموله أو بكود الطالب ورقمه السري. ويرى ولي الأمر في تبويب «التعلّم» تقدّم ابنه في كل مقرر ونتائج اختباراته الإلكترونية، ولا يفتح الدروس إلا إذا سمح المركز بذلك. [تعرّف على التعلّم](/features/learning)
- **FAQ:** «هل يستطيع ولي الأمر تعديل أي بيانات؟» — لا. البوابة للاطلاع فقط: يوافق على إشعار الخصوصية ويدير أجهزته، ولا يغيّر أي بيانات. / «ماذا لو لم يصل رمز التحقق؟» — يصل الرمز فقط إلى رقم مسجّل لطالب في المركز. تأكد من الرقم في بيانات الطالب، أو أرسل رابط الدخول من تبويب «البوابة» في صفحة الطالب. / «هل للبوابة رسوم إضافية؟» — لا، البوابة مشمولة في الباقة.

**EN**

- **h1:** A parent portal for attendance and marks
- **title** (breadcrumb, card): Student and guardian portal
- **tag:** New
- **lead:** Parents sign in with their mobile number and a verification code sent on WhatsApp to follow their children’s attendance, marks, results and schedule in one place. The center turns it on and chooses what it shows.
- **mock:** `portal`
- **Everything parents ask about** — The attendance rate and the next session, then attendance, recitation and homework, exams and results once published, the schedule and the learning-platform enrollment. Beside the teacher’s name, their photo when they agreed to show it. Dues and receipts only if the center turns them on.
- **Signing in without a password** — The mobile number the center has on record and a verification code on WhatsApp, or by SMS if the center allows it. From the student page, the center sends a login link valid for 24 hours and one use, with a QR code that can be printed.
- **Every number sees its own students** — Parents see only the children linked to their number, and mobile numbers, national IDs and addresses never show. When the center corrects a number, the old one loses access at once.
- **The center decides** — Choose who signs in (guardians, and older students if you wish), which sections show and which student statuses are allowed. Add a number for another guardian, block a number from a student’s data, or switch the portal off at any time.
- **On the parent’s phone** — It opens on your center’s address, parents add it to their home screen like any app, and its link can show in your center website’s header.
- **“Learning” in the portal** — With the Learning plan, the student finds “My courses” in the portal with its lessons and online quizzes, and signs in with their mobile number or with their student code and PIN. The guardian’s “Learning” tab shows their child’s progress in each course and online quiz results; guardians open the lessons only if the center allows it. [More about Learning](/features/learning)
- **FAQ:** “Can parents change any data?” — No. The portal is read-only: they accept the privacy notice and manage their devices, and change no data. / “What if the code does not arrive?” — A code reaches only a number on a student’s record at the center. Check the number on the student’s record, or send a login link from the “Portal” tab of the student page. / “Is there an extra fee for the portal?” — No, the portal is included in the plan.

## 10. Learning platform (`/features/lms`)

**AR**

- **h1:** ربط المركز بموقعه التعليمي على tadreb.live
- **title** (breadcrumb, card): المنصة التعليمية
- **lead:** إذا كان لمركزك موقع تعليمي على tadreb.live، يشترك الطالب في دورة الشهر تلقائيًا بمجرد سداد ذلك الشهر، ويُلغى اشتراكه أو يُوقف إذا لم يعد الشهر مسددًا.
- **mock:** — (a `centered` hero)
- **ربط الدورات بالصفوف** — لكل صف دراسي دورة لكل شهر، ويمكنك تخصيص دورة لمادة بعينها.
- **حساب الطالب على المنصة** — يتعرف النظام على حساب الطالب برقم محموله ثم برقم محمول ولي الأمر، ويمكنك إدخال رقم حساب المنصة يدويًا.
- **متابعة كل اشتراك** — صفحة «اشتراكات المنصة» تعرض حالة كل طالب: مشترك، أو قيد المزامنة، أو يحتاج إلى متابعة، مع «إعادة المحاولة» عند الحاجة.
- **مفاتيحك محمية** — يدخل كل مركز مفاتيح منصته بنفسه، ولا يظهر المفتاح السري بعد حفظه.
- **غير «التعلّم»** — تربط هذه الميزة مركزك بموقعه التعليمي على tadreb.live. أما «التعلّم» فمقررات ودروس واختبارات إلكترونية داخل بوابة مركزك نفسها، في «باقة التعلّم». [تعرّف على التعلّم](/features/learning)
- **FAQ:** «هل أحتاج إلى منصة على tadreb.live؟» — نعم، هذه الميزة تعمل مع المنصات التعليمية على tadreb.live فقط. / «ماذا يحدث إذا أُلغيت دفعة الشهر؟» — يُلغى اشتراك الطالب في دورة ذلك الشهر تلقائيًا، أو يُوقف إذا مضى على اشتراكه في الدورة أكثر من 7 أيام.

**EN**

- **h1:** Your center, connected to tadreb.live
- **title** (breadcrumb, card): Learning platform
- **lead:** If your center has a learning site on tadreb.live, a student is enrolled in the month’s course as soon as that month is paid, and removed or suspended if it stops being paid.
- **mock:** — (a `centered` hero)
- **Courses mapped to grades** — Every grade has a course for each month, and you can set a course for a single subject.
- **The student’s platform account** — The system finds the student’s account by their mobile number, then the guardian’s, and you can enter the platform account number by hand.
- **Every enrollment tracked** — The “Platform subscriptions” page shows each student’s status: subscribed, syncing or needing attention, with a retry when needed.
- **Your keys stay protected** — Each center enters its own platform keys, and the secret key is never shown after it is saved.
- **Not the same as “Learning”** — This feature connects your center to its own learning site on tadreb.live. “Learning” is courses, lessons and online quizzes inside your center’s own portal, in the Learning plan. [More about Learning](/features/learning)
- **FAQ:** “Do I need a site on tadreb.live?” — Yes. This feature works with learning sites on tadreb.live only. / “What if the month’s payment is voided?” — The student’s enrollment in that month’s course is removed automatically, or suspended once it is more than 7 days old.

## 11. Roles and permissions (`/features/roles`)

**AR**

- **h1:** الأدوار وصلاحيات المستخدمين
- **title** (breadcrumb, card): الأدوار والصلاحيات
- **lead:** لكل مستخدم في مركزك دوره، ولكل دور ما يحتاجه فقط، من المالك حتى جهاز الحضور الذاتي.
- **mock:** — (a `centered` hero)
- **أدوار جاهزة** — المالك، ومدير المركز، والسكرتير، والمحاسب، والمدرس، والمساعد، وجهاز الحضور الذاتي. ويجمع المستخدم أكثر من دور، فتجتمع صلاحياتها.
- **صلاحيات لكل شاشة** — عرض، وإضافة، وتعديل، وحذف، واستيراد، وتصدير لكل شاشة، وصلاحيات خاصة مثل التحصيل والاسترداد وإرسال الرسائل. ويمكنك إنشاء أدوار جديدة.
- **المدرس يرى مجموعاته فقط** — يسجّل المدرس الحضور والدرجات لمجموعاته، ويعدّ مقرراته واختباراته الإلكترونية ويصححها، ولا تظهر له المستحقات ولا المدفوعات في أي شاشة.
- **صلاحيات المزايا الأحدث** — صلاحيات خاصة لتعديل الموقع الإلكتروني ونشره، ولإدارة بوابة الطلاب وأولياء الأمور وإدارة الدخول إليها، ولإدارة واتساب للأعمال، ولعرض محادثات واتساب والرد عليها، ولإدارة التعلّم وإعداد المقررات والاختبارات الإلكترونية وتصحيحها، ولإرسال الإعلانات. وتظهر صلاحيات البوابة وواتساب للأعمال والمحادثات والتعلّم بعد تفعيلها لمركزك.
- **حساب لكل جهاز** — حساب مستقل لكل شاشة استقبال، وحساب لجهاز الحضور الذاتي لا يفتح إلا صفحة الحضور الذاتي.
- **FAQ:** «كيف أضيف مستخدمًا؟» — من «إعدادات المركز» ← «المستخدمون»؛ تظهر كلمة المرور مرة واحدة لترسلها إليه. / «هل يمكن إيقاف حساب مؤقتًا؟» — نعم، بـ«إيقاف الحساب»، ثم «تفعيل الحساب» متى أردت. / «هل تظهر صور المستخدمين؟» — نعم. يضيف كل مستخدم صورته ويعدّل اسمه من «إعداداتي»، أو تضيفها الإدارة من «الملف الشخصي» في «المستخدمون»، فتظهر بجوار اسمه في شاشات النظام. ولا تظهر صورة المدرس للطلاب وأولياء الأمور في البوابة إلا بموافقته.

**EN**

- **h1:** Roles and user permissions
- **title** (breadcrumb, card): Roles and permissions
- **lead:** Every user at your center gets a role, and every role gets only what it needs, from the owner to the self check-in device.
- **mock:** — (a `centered` hero)
- **Ready-made roles** — Owner, administrator, secretary, accountant, teacher, assistant and self check-in device. A user can hold several roles, and gets the permissions of all of them.
- **Permissions per screen** — View, add, edit, delete, import and export on every screen, plus special permissions such as collecting payments, refunds and sending messages. You can also create your own roles.
- **Teachers see their own groups** — Teachers take attendance and enter marks for their groups, author and grade their own courses and online quizzes, and never see dues or payments on any screen.
- **Permissions for the newer features** — Special permissions to edit and publish the website, to manage the student and guardian portal and who signs in to it, to manage WhatsApp Business, to read and reply to WhatsApp chats, to manage learning, author courses and online quizzes and grade them, and to send announcements. The portal, WhatsApp Business, chats and learning permissions show once those features are turned on for your center.
- **An account per device** — A separate account for each reception screen, and a self check-in account that can open only the self check-in page.
- **FAQ:** “How do I add a user?” — From “Center settings” → “Users”; the password is shown once for you to send them. / “Can I suspend an account?” — Yes, with “Disable account”, then “Enable account” whenever you like. / “Can users have a photo?” — Yes. Each user adds a photo and edits their name under “My settings”, or the management adds it from “Profile” under “Users”, and it shows beside their name across the system. A teacher’s photo shows to students and guardians in the portal only with the teacher’s consent.

## 12. Import and export (`/features/import-export`)

**AR**

- **h1:** استيراد بيانات مركزك من إكسل وتصدير أي قائمة
- **title** (breadcrumb, card): الاستيراد والتصدير
- **lead:** انقل بيانات مركزك من ملفات إكسل في دقائق، وصدّر أي قائمة بالتصفية التي تختارها.
- **mock:** — (a `centered` hero)
- **أربع خطوات واضحة** — رفع الملف، وربط الأعمدة، والمراجعة، والانتهاء. ملف إكسل (.xlsx) أو CSV حتى 5 ميجابايت و10,000 صف.
- **نموذج جاهز بالعربية** — يتضمن الأعمدة بالعربية ومثالًا وقوائم اختيار جاهزة، ويربط النظام الأعمدة المعروفة تلقائيًا، ويمكنك حفظ الربط قالبًا لاستخدامه مرة أخرى.
- **لا شيء يُحفظ قبل المراجعة** — ترى الصفوف السليمة والصفوف التي بها أخطاء قبل الاستيراد، وتختار تحديث السجلات الموجودة أو تركها، وتنزّل الأخطاء في ملف إكسل لتصحيحها.
- **ليس الطلاب فقط** — تستورد بالخطوات نفسها المجموعات (ثم تضيف مواعيد كل مجموعة فتُنشأ حصصها)، واشتراكات الطلاب فيها، وخطط الدفع، والمدرسين، والمواد، والصفوف، والقاعات. وفي استيراد الطلاب يسجّلهم عمود «المجموعة» في مجموعاتهم، ويضيف عمود «متأخرات سابقة» ما عليهم من قبل. [دليل استيراد البيانات الأخرى](/help/getting-started/import-other-data)
- **بحث وتصفية وتصدير في كل قائمة** — تصفية جاهزة أو مخصصة، وتجميع حتى مستويين بمجاميعه، ومفضلة تحفظ البحث والأعمدة وتشاركها مع المركز إن أردت، و«تثبيت في القائمة» يضع القائمة بتصفيتها في «المفضلة» بالقائمة الجانبية. ثم صدّر السجلات المختارة أو كل النتائج إلى إكسل أو CSV، للقراءة أو بصيغة تقبلها شاشة الاستيراد. [دليل القوائم والتصفية والتصدير](/help/admin/lists-filters-export)
- **FAQ:** «ما صيغة التاريخ المقبولة؟» — يوم/شهر/سنة أو سنة-شهر-يوم أو شهر/يوم/سنة؛ تختارها قبل المراجعة. / «هل يمكن استيراد الصفوف السليمة فقط؟» — نعم، أو إلغاء الاستيراد كله إن وُجد خطأ، حسب اختيارك. / «أدخلت بيانات تجريبية؛ هل أستطيع البدء من جديد؟» — نعم. يحذف مالك المركز بيانات المركز كلها من «إعدادات المركز» ← «إعادة تهيئة البيانات»، بعد رمز تحقق يصل إلى رقم محموله، ويبدأ من جديد برابط مركزه واشتراكه وكلمة مروره نفسها. صدّر ما تحتاجه قبلها. [دليل إعادة تهيئة بيانات المركز](/help/admin/center-reset)

**EN**

- **h1:** Bring your data from Excel, export any list
- **title** (breadcrumb, card): Import and export
- **lead:** Move your center’s data over from Excel files in minutes, and export any list with the filters you choose.
- **mock:** — (a `centered` hero)
- **Four clear steps** — Upload, match columns, review, done. An Excel (.xlsx) or CSV file of up to 5 MB and 10,000 rows.
- **A ready-made Arabic template** — With Arabic column names, an example row and ready drop-down lists. Known columns are matched automatically, and you can save your matching as a template to reuse.
- **Nothing is saved before you review it** — You see the valid rows and the rows with errors before importing, choose whether existing records are updated or left alone, and download the errors as an Excel file to fix them.
- **Not only students** — The same steps import groups (add each group’s schedule afterwards and its sessions are created), enrollments, payment plans, teachers, subjects, grades and rooms. In the student import, the “Group” column enrolls each student in their group, and the “Opening balance” column adds what they owed before. [Importing other data](/help/getting-started/import-other-data)
- **Search, filter and export every list** — Ready-made or custom filters, grouping up to two levels with totals, favorites that save the search and the columns and can be shared with the center, and “Pin to the menu”, which puts the list with its filters under “Favorites” in the side menu. Then export the selected records or all the results to Excel or CSV, readable or in the form the import accepts. [The lists, filters and export guide](/help/admin/lists-filters-export)
- **FAQ:** “Which date formats work?” — Day/month/year, year-month-day or month/day/year; you pick it before the review. / “Can I import only the valid rows?” — Yes, or cancel the whole import when any row has an error, as you prefer. / “I entered test data; can I start afresh?” — Yes. The center’s owner deletes all the center’s data under “Center settings” → “Reset data”, after a verification code sent to their mobile, and starts afresh with the same center link, subscription and password. Export what you need first. [Resetting your center’s data](/help/admin/center-reset)

## 13. An address for every center (`/features/center-address`)

**AR**

- **h1:** رابط خاص وقاعدة بيانات مستقلة لكل مركز
- **title** (breadcrumb, card): رابط خاص لكل مركز
- **lead:** يعمل مركزك على رابطه الخاص، مثل alnour.ecms.tadreb.live، وبقاعدة بيانات مستقلة لا يصل إليها أي مركز آخر.
- **mock:** — (a `centered` hero)
- **رابط تختاره عند التسجيل** — بالأحرف الإنجليزية، ويعمل فورًا بشهادة أمان (https).
- **قاعدة بيانات لكل مركز** — بيانات طلابك ومدفوعاتك في قاعدة بيانات خاصة بمركزك، منفصلة تمامًا عن غيرها.
- **نطاقك الخاص** — أضف نطاقك (مثل example.com) من «إعدادات المركز» ← «النطاق»، فيظهر لك سجل TXT يثبت ملكيتك وسجل CNAME (أو سجل A للنطاق الرئيسي)، ثم اضغط «تحقق». تصدر شهادة الأمان (https) لنطاقك تلقائيًا بعد التحقق، ويمكنك جعله النطاق الأساسي لموقع مركزك، ويبقى رابط المركز الأصلي يعمل دائمًا.
- **نسيت الرابط؟** — أدخل رقم محمولك في صفحة «نسيت رابط مركزك؟»، وبعد التحقق تظهر لك مراكزك.
- **FAQ:** «هل يمكن تغيير رابط المركز لاحقًا؟» — رابط المركز ثابت، ويمكنك إضافة نطاق خاص في أي وقت. / «هل تُحفظ نسخ احتياطية؟» — نعم، نسخة احتياطية يومية لكل مركز.

**EN**

- **h1:** An address and a database of its own
- **title** (breadcrumb, card): An address for every center
- **lead:** Your center runs on its own address, such as alnour.ecms.tadreb.live, with its own database that no other center can reach.
- **mock:** — (a `centered` hero)
- **An address you choose at sign-up** — In English letters, working at once with a security certificate (https).
- **A database per center** — Your students and payments live in a database of their own, completely separate from everyone else’s.
- **Your own domain** — Add your domain (such as example.com) under “Center settings” → “Domain”: a TXT record that proves it is yours and a CNAME record (or an A record for a root domain) show up, then press “Verify”. The security certificate (https) is issued for your domain automatically once verified, you can make it your center website’s main domain, and your original center address keeps working.
- **Forgot the address?** — Enter your mobile number on the “Forgot your center’s address?” page; once verified, your centers are listed.
- **FAQ:** “Can I change the center’s address later?” — The center address is fixed; you can add your own domain at any time. / “Are there backups?” — Yes, a daily backup of every center.

## 14. Desktop app (`/features/desktop`) — «قريبًا»

**AR**

- **h1:** تطبيق سطح المكتب
- **tag:** قريبًا
- **lead:** نافذة مستقلة لنظام مركزك على أجهزة الكمبيوتر، تفتح على رابط مركزك مباشرة دون شريط المتصفح. نجهّز حاليًا إصدارات Windows وmacOS وLinux.
- **حتى يصدر:** يعمل ECMS Pro في أي متصفح حديث، وتعمل شاشة الاستقبال وجهاز الحضور الذاتي بوضع ملء الشاشة.
- **CTA:** أخبرني عند الإصدار ← نموذج «تواصل معنا» برسالة جاهزة.

**EN**

- **h1:** Desktop app
- **tag:** Coming soon
- **lead:** Your center’s system in its own window on your computers, opening straight to your center’s address without the browser bar. Windows, macOS and Linux versions are being prepared.
- **Until then:** ECMS Pro runs in any modern browser, and the reception screen and the self check-in device run full screen.
- **CTA:** Tell me when it ships → the contact form with a ready message.

[للمراجعة: يُرفع «قريبًا» عند تفعيل `DESKTOP_DOWNLOADS_ENABLED`.] [REVIEW: drop “Coming soon” once downloads are enabled.]

## 15. Online learning (`/features/learning`) — «جديد» (Phase 10)

The built-in «التعلّم» of Phases 9 / 9b that «باقة التعلّم» sells; `features/lms` stays the tadreb.live connection. Every
sentence is approved copy: the Learning plan's features (`cms/seed/plans.ts`), the P1 / 9b / P2 lines of
`docs/design/copy/learning/claims.md` (verbatim for protection; the recording answer is help 23's approved limit), help
21 and 23, /pricing's FAQ. The numbers (5 جيجابايت, 30 يومًا) are the seed's `LEARNING_COPY_FACTS` (the shared data).
Its real screens and share image (`og.feat.learning`) are the showcase's (Phase 10 S6, «Phase 7: the real screens» below;
no how-to tour: «التعلّم» has no numbered help steps with pictures). Editor order 15 (after the desktop app's 14).
Phase 11: the rows name every staff tool and the learner's side (the nine question types, the lesson tools, the PIN slip,
the rules by teacher, unit and dates; «أو لطالب بعينه» left the access row: the manual grant has no screen), and the FAQ
answers the rest — Word and Excel import, forms A/B with the answer sheet, grading and regrading, item analysis, the
cheating signals, the PIN, the public `/learn` catalog and free previews, «جودة 1080p» — linking help 21, 23, 24, 25 and
33 at their `/help/learning/…` paths; the screens gain the «أدوات المدرس» section.

**AR**

- **h1:** منصة التعلّم الإلكتروني لطلاب مركزك
- **title** (breadcrumb, card): التعلّم الإلكتروني لطلاب مركزك
- **tag:** جديد
- **lead:** مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز على الهاتف أو الكمبيوتر، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب. «التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية.
- **mock:** — (a `centered` hero: no mock screen shows «التعلّم» yet)
- **مقررات بوحداتها ودروسها** — المقرر وحدات، وكل وحدة دروس: دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية، وملفات PDF، ودروس فيديو من YouTube وVimeo وGoogle Drive وFacebook ومنصات أخرى، واختبارات إلكترونية. ولا يُحمَّل مشغّل المنصة إلا عند الضغط على زر التشغيل. وفي الدرس النصي أيضًا إطارات «ملاحظة» و«نصيحة» و«تنبيه»، وجداول وصور، ورسوم توضيحية برموز الدوائر الكهربية، وصيغ بنائية للجزيئات.
- **اختبارات إلكترونية بتصحيح تلقائي** — تسعة أنواع في بنك الأسئلة: اختيار من متعدد بإجابة واحدة أو أكثر، وصواب أو خطأ، وإجابة رقمية، وإجابة قصيرة، وأكمل الفراغات، وتوصيل، وترتيب، وسؤال مقالي. أنشئ الاختبار من أسئلة تختارها أو تُسحب عشوائيًا من البنك، وحدد مدته ومواعيده وعدد محاولاته. يُصحَّح الاختبار تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس، ويمكن ربطه باختبار في «الاختبارات» فتنتقل درجاته إليه.
- **دروس الفيديو المحمي** — ارفع فيديو الدرس بنفسك، فيُعالَج على خوادم المنصة ويشاهده طلابك في بوابة المركز بمشغّل محمي: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو.
- **يدخل الطالب بنفسه، ويتابع ولي الأمر** — يدخل الطالب برقم محموله المسجّل لدى المركز، أو بكود الطالب ورقم سري يسلّمه له المركز في بطاقة مطبوعة برمز QR يفتح صفحة الدخول، ويدرس من البوابة على الهاتف أو الكمبيوتر، ويغيّر رقمه السري بنفسه. ويتابع ولي الأمر تقدّم أبنائه ونتائجهم.
- **أنت تحدد من يدرس كل مقرر** — تتيح المقرر لكل طلاب المركز، أو لطلاب مجموعة، أو لكل مجموعات المدرس للمادة والصف، أو لصف دراسي، أو لمن دفع الشهر أو الدورة كاملة، والمقرر كله أو وحدة منه، من تاريخ إلى تاريخ إن أردت. وتتحدث الإتاحة من بيانات المركز نفسها: إذا انتقل الطالب إلى مجموعة أخرى، أو دفع الشهر، أو أُلغيت دفعته، تغيّر ما يراه في الحال.
- **5 جيجابايت لملفات التعلّم** — تشمل «باقة التعلّم» 5 جيجابايت للملفات التي ترفعها إلى «التعلّم»: ملفات PDF والصور والرسوم في الدروس، والفيديوهات بعد تحويلها بكل جوداتها. ولا يُحسب الملف الأصلي للفيديو الذي يُحفظ 30 يومًا لإعادة المعالجة، ولا دروس الفيديو من YouTube والمنصات الأخرى. ويزيد مالك المركز المساحة بحزم «مساحة تعلّم إضافية 5 جيجابايت»، وإذا امتلأت المساحة لا يُحذف شيء. [أسعار الباقتين والمساحة الإضافية](/pricing)
- **FAQ:** «هل «التعلّم» مشمول في الباقتين؟» — لا. «التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية، ولا تشمله «الباقة الأساسية». وينتقل مالك المركز من «الباقة الأساسية» إلى «باقة التعلّم» من صفحة «اشتراك المركز» في أي يوم من الفترة المدفوعة، ويدفع فرق السعر بين الباقتين عن الأيام المتبقية منها فقط. تجد الأسعار في صفحة [الأسعار](/pricing). / «هل يستطيع الطالب تسجيل الفيديو؟» — لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب. / «ماذا يحدث لمقرراتي إذا عدت إلى «الباقة الأساسية»؟» — يتوقف «التعلّم» لطلابك وفريقك من التجديد التالي دون أن يُحذف شيء، فتبقى المقررات والاختبارات والملفات محفوظة وتعود عند الترقية. / «من يرى بيانات الطالب في «التعلّم»؟» — المركز هو المسؤول عن بيانات طلابه في «التعلّم»، والمنصة تعالجها نيابةً عنه. يرى الطالب تقدّمه ونتائجه، ويرى ولي الأمر تقدّم أبنائه ونتائجهم، ويرى المدرس طلاب مقرراته فقط. / «ما الأدوات التي يجدها المدرس في الدرس النصي؟» — معادلات رياضية وفيزيائية بمحرر المعادلات أو بصيغة LaTeX، ومعادلات كيميائية، ورموز جاهزة، وإطارات «ملاحظة» و«نصيحة» و«تنبيه»، وجداول وصور، و«رسم توضيحي» بالخطوط والأسهم والأشكال ورموز الدوائر الكهربية، و«صيغة بنائية» ترسم بها الجزيء أو تكتبه بصيغة SMILES. والأدوات نفسها في نصوص الأسئلة وشرح إجاباتها. التفاصيل في [دليل أدوات محتوى الدروس](/help/learning/lesson-content-tools). / «هل أستورد أسئلتي من Word أو Excel؟» — نعم. من ملف Word تُقرأ أسئلة الاختيار من متعدد والصواب والخطأ بمفاتيح إجاباتها ومعادلاتها، ويُقرأ الملف على جهازك ولا يُرفع. ومن Excel تنزّل القالب وتملؤه ثم ترفعه. وفي الحالتين تراجع الأسئلة قبل حفظها، ولا تُحفظ الأسئلة المكررة. ويُصدَّر بنك الأسئلة إلى Excel أيضًا. / «هل أطبع الاختبار على ورق؟» — نعم. يُطبع الاختبار بشعار المركز وزمنه ودرجة كل سؤال في «نموذج A» و«نموذج B»، ويختلف ترتيب الأسئلة والاختيارات بين النموذجين إذا فعّلت الترتيب العشوائي، ومعه «مفتاح الإجابة» و«ورقة الإجابة» بدوائر يظللها الطالب. وتُصحَّح ورقة الإجابة يدويًا، فالنظام لا يقرؤها آليًا. التفاصيل في [دليل الأسئلة والتصحيح](/help/learning/quiz-questions-and-grading). / «من يصحح الأسئلة المقالية، وماذا لو أخطأت في مفتاح الإجابة؟» — يصححها المدرس من صفحة «التصحيح» التي تجمع المحاولات المنتظرة، الأقدم أولًا، فيضع الدرجة وملاحظة للطالب إن أراد. وإذا عدّلت مفتاح سؤال بعد التصحيح، فاضغط «إعادة التصحيح»: تعرض «معاينة التغييرات» الدرجات قبل التعديل وبعده، ثم «تطبيق إعادة التصحيح». وتبقى الدرجات التي وضعها المصحح يدويًا كما هي. / «كيف أعرف جودة أسئلتي؟» — من «تحليل الأسئلة»: لكل سؤال نسبة الإجابة الصحيحة ومعامل التمييز والارتباط بالدرجة وتوزيع الاختيارات بين الطلاب الأعلى والأدنى درجة، وتنبيهات مثل «صعب جدًا» و«اختيار لم يختره أحد»، ومعامل الثبات (KR-20) للاختبار كله. / «هل يكشف النظام الغش؟» — يسجّل مؤشرات تستحق نظرة: الخروج من صفحة الاختبار، والانتقال إلى نافذة أخرى، ومحاولات النسخ واللصق، والإجابات السريعة جدًا، ونمط إجابات مطابق لمحاولة أخرى، وغيرها. والمؤشرات ليست دليلًا على الغش، ولا تغيّر الدرجة. / «كيف يحصل الطالب على كوده ورقمه السري؟» — من تبويب «التعلّم» في صفحة الطالب: «إصدار رقم سري» يظهر مرة واحدة مع بطاقة تطبعها، فيها كود الطالب والرقم السري ورمز QR يفتح صفحة الدخول. ويغيّر الطالب رقمه السري بنفسه، ويعيد المركز ضبطه إن نسيه. دليل الطالب وولي الأمر في [التعلّم للطلاب وأولياء الأمور](/help/learning/learning-for-students-and-guardians)، ودليل المركز في [التعلّم: المقررات والاختبارات الإلكترونية](/help/learning/learning). / «هل يرى زوار موقع المركز المقررات؟» — إذا جعلت المقرر «عامًا» يظهر في صفحة «التعلّم الإلكتروني» على موقع مركزك بوحداته ودروسه، ومعه حتى معاينتين مجانيتين، وزر «ابدأ التعلّم» يفتح الدخول إلى البوابة. ولا تظهر ملفات PDF ولا الاختبارات ولا الطلاب. وتفتح دروس «معاينة مجانية» لطلاب المركز في البوابة قبل إتاحة المقرر لهم. / «ما «جودة 1080p»؟» — إعداد في «إعدادات التعلّم» لدروس الفيديو المحمي، لتوضيح الكتابة على السبورة. يضاعف مساحة التخزين ووقت المعالجة، ويُطبَّق على الفيديوهات التي تُرفع بعد تفعيله.

**EN**

- **h1:** An online learning platform for your students
- **title** (breadcrumb, card): Online learning for your students
- **tag:** New
- **lead:** Online courses, lessons and quizzes your students study in the center’s portal on a phone or a computer, with encrypted videos that do not play outside the student’s account. “Learning” is included in the Learning plan and in the free trial.
- **mock:** — (a `centered` hero: no mock screen shows «التعلّم» yet)
- **Courses with their units and lessons** — A course is made of units, and each unit of lessons: text lessons with math, physics and chemistry formulas, PDF files, video lessons from YouTube, Vimeo, Google Drive, Facebook and other platforms, and online quizzes. A platform’s player loads only when the learner presses play. A text lesson also takes “Note”, “Tip” and “Warning” boxes, tables and pictures, diagrams with electric circuit symbols, and structural formulas of molecules.
- **Online quizzes, graded automatically** — Nine types in the question bank: multiple choice with one answer or several, true or false, numeric answer, short answer, fill in the blanks, matching, ordering and essay. Build a quiz from questions you pick or that are drawn at random from the bank, and set its duration, dates and attempts. The quiz is graded automatically, except essays, which the teacher grades, and it can be linked to an exam in “Exams” so that its marks go there.
- **Protected video lessons** — Upload a lesson video yourself: it is processed on the platform’s servers, and your students watch it in your center’s portal in a protected player, with encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video.
- **Students sign in themselves; guardians follow** — A student signs in with their own mobile number registered at the center, or with their student code and a PIN the center gives them on a printed slip with a QR code that opens the sign-in page, studies in the portal on a phone or a computer, and changes the PIN themselves. Guardians follow their children’s progress and results.
- **You choose who studies each course** — Open a course to all the center’s students, a group’s students, all of a teacher’s groups of a subject and grade, a grade, or those who paid the month or the full course — the whole course or one unit, between two dates if you want. Access follows the center’s own data: when a student moves to another group, pays the month or has a payment cancelled, what they see changes at once.
- **5 GB for learning files** — The Learning plan includes 5 GB for the files you upload to “Learning”: the PDFs, pictures and diagrams in your lessons, and videos once converted, in all their qualities. A video’s original file, kept for 30 days for reprocessing, does not count, nor do video lessons from YouTube and other platforms. The center’s owner adds space with packs of “Extra learning storage 5 GB”, and if the space fills up, nothing is deleted. [Plan and extra storage prices](/pricing)
- **FAQ:** “Is “Learning” in both plans?” — No. “Learning” is included in the Learning plan and in the free trial, not in the Basic plan. The center owner moves from the Basic plan to the Learning plan on the “Center subscription” page on any day of the paid period, and pays the price difference for the days left in it only. The prices are on the [pricing page](/pricing). / “Can a student record a video?” — Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder. / “What happens to my courses if I go back to the Basic plan?” — “Learning” stops for your students and staff from the next renewal, but nothing is deleted: courses, quizzes and files are kept and come back when you upgrade. / “Who sees a student’s data in “Learning”?” — The center is the controller of its students’ data in “Learning”, and the platform processes it on the center’s behalf. The student sees their own progress and results, guardians see their children’s, and a teacher sees only the students of their own courses. / “Which tools does a teacher get in a text lesson?” — Math and physics equations in the equation editor or in LaTeX, chemical equations, ready-made symbols, “Note”, “Tip” and “Warning” boxes, tables and pictures, a “Diagram” of lines, arrows, shapes and electric circuit symbols, and a “Structural formula” to draw a molecule or type it in SMILES. The same tools work in question texts and their explanations. The details are in the [lesson content tools guide](/help/learning/lesson-content-tools). / “Can I import my questions from Word or Excel?” — Yes. From a Word file, multiple-choice and true-or-false questions are read with their answer keys and equations, and the file is read on your device, not uploaded. From Excel, you download the template, fill it in and upload it. Either way you review the questions before saving them, and duplicates are not saved. The question bank exports to Excel too. / “Can I print a quiz on paper?” — Yes. The quiz prints with the center’s logo, its time and each question’s points as “Form A” and “Form B”, whose order of questions and choices differs when random order is on, with the “Answer key” and an “Answer sheet” of bubbles for the student to fill in. The answer sheet is marked by hand: the system does not read it. The details are in the [questions and grading guide](/help/learning/quiz-questions-and-grading). / “Who grades essays, and what if an answer key was wrong?” — The teacher grades them on the “Grading” page, which gathers the waiting attempts, oldest first, and enters the score and a note for the student if they want. If you change a question’s key after grading, press “Regrade”: “Preview the changes” shows the scores before and after, then “Apply the regrade”. Scores set by hand stay as they are. / “How do I know if my questions are good?” — In “Item analysis”: each question’s share of correct answers, discrimination, correlation with the score and how the choices were picked by the top and bottom students, with flags such as “Too hard” and “A choice nobody picked”, and the reliability (KR-20) of the whole quiz. / “Does the system detect cheating?” — It records signals worth a look: leaving the quiz page, switching to another window, copy and paste attempts, very fast answers, an answer pattern matching another attempt, and more. The signals are not proof of cheating, and they never change the score. / “How does a student get their code and PIN?” — On the student page’s Learning tab: “Issue a PIN” shows it once, with a slip to print holding the student code, the PIN and a QR code that opens the sign-in page. The student changes the PIN themselves, and the center resets it if they forget it. The student’s and guardian’s guide is [Learning for students and guardians](/help/learning/learning-for-students-and-guardians), and the center’s is [Learning: courses and online quizzes](/help/learning/learning). / “Can visitors to the center’s website see the courses?” — When you make a course “Public”, it shows on the “Online learning” page of your center’s site with its units and lessons, up to two free previews and a “Start learning” button that opens the portal sign-in. PDFs, quizzes and students never show. “Free preview” lessons also open to the center’s students in the portal before the course is opened to them. / “What is “1080p quality”?” — A setting in “Learning settings” for protected video lessons, to keep writing on a board sharp. It doubles the storage and the processing time, and applies to the videos uploaded after it is turned on.

## 16. Dashboard (`/features/dashboard`) (Phase 11)

The staff app's home page («الرئيسية»): its figures, today's sessions, the students most behind on fees, the shortcuts, «ابدأ مركزك خطوة بخطوة» (the owner of a new center: seven steps and «أرني كيف», since the guided tours), «الجولة الإرشادية» on every screen, and the notifications and announcements. Checked against `features/dashboard`, `modules/dashboard`, `modules/onboarding`, `core/tour`, `modules/notifications` and help 19, 01, 39, 18 (the tour is help 19's). Editor order 16.

**AR**

- **h1:** لوحة متابعة المركز التعليمي
- **title** (breadcrumb, card): لوحة المتابعة
- **lead:** أول ما يراه فريقك بعد الدخول: مؤشرات المركز اليوم، وحصصه بحالاتها، وأكثر الطلاب تأخرًا في السداد، واختصارات أكثر الأعمال تكرارًا، مع إشعارات فورية بما يحدث في المركز.
- **mock:** `kpis`
- **مؤشرات اليوم** — الطلاب المستمرون، وحصص اليوم ومنها الجارية الآن، ونسبة الحضور في آخر 7 أيام، والمحصَّل هذا الشهر (وصافيه بعد الاسترداد إن وُجد)، والمتأخرات وعدد الطلاب المتأخرين في السداد.
- **حصص اليوم بحالاتها** — كل حصة بموعدها ومادتها ومدرسها وقاعتها، وحالتها: قادمة، أو جارية الآن، أو انتهت، أو ملغاة، وعدد الحاضرين من المشتركين، ومعها زر «تسجيل الحضور». وتُنشأ حصص اليوم من مواعيد المجموعات تلقائيًا.
- **المتأخرون في السداد، والتحصيل بضغطة** — أكثر الطلاب تأخرًا في السداد بالمبلغ المتأخر على كل طالب ورقم محموله وكوده، وبجوار كل طالب زر «تحصيل» يفتح التحصيل بالمبلغ المتأخر. وفي أسفل الصفحة رسم صافي التحصيل في آخر 6 أشهر.
- **لكل مستخدم ما يخصه** — تظهر الاختصارات («تحصيل» و«طالب جديد» و«استيراد طلاب» و«تسجيل الحضور») حسب صلاحيات كل مستخدم. ويرى المدرس مؤشرات مجموعاته وحصصها فقط، ولا تظهر له أي مبالغ. ويختار كل مستخدم الصفحة التي تفتح بعد الدخول من «إعداداتي».
- **ابدأ مركزك خطوة بخطوة** — يجد مالك المركز الجديد على الصفحة الرئيسية قائمة بسبع خطوات: «أضف شعار مركزك»، و«أضف أول مدرس»، و«أنشئ مجموعة وولّد حصصها»، و«أضف طلابك أو استوردهم من إكسل»، و«اطبع بطاقات الطلاب»، و«سجّل حضور أول حصة»، و«حصّل أول دفعة». ولكل خطوة زر يفتح شاشتها، ويُحدَّث التقدم تلقائيًا كلما أكملت خطوة، وبجوار كل خطوة «أرني كيف»: جولة ترشدك وأنت تنفذها بنفسك. [دليل إنشاء حسابك وتجهيز مركزك](/help/getting-started/create-your-center)
- **جولة إرشادية في كل شاشة** — أول مرة يفتح أي مستخدم شاشة، تشرحها جولة قصيرة خطوة بخطوة، بحسب صلاحياته وبلغته. وتبدأ «الجولة الترحيبية» عند أول دخول، ويعيد زر «؟» أي جولة متى شاء ويفتح دليل الشاشة. ولبوابة الطلاب وأولياء الأمور جولاتها أيضًا. [دليل الجولة الإرشادية وقائمة البدء](/help/getting-started/guided-tours)
- **الإشعارات والإعلانات** — يعرض جرس الإشعارات التحصيل والاسترداد، وتغيّر الحصص، واكتمال المجموعات، وطلبات الالتحاق الجديدة، وانتهاء الاستيراد لحظة وقوعها، مع تنبيهات سطح المكتب إن فعّلتها. وبعد كل حصة يصل ملخص الغائبين، أو تنبيه إن لم يُسجَّل الحضور بعد، وكل يوم ملخص المتأخرين في السداد. وترسل الإدارة إعلانًا إلى كل المستخدمين أو إلى أدوار محددة. [دليل الإشعارات والإعلانات](/help/admin/notifications)
- **FAQ:** «هل يرى كل الموظفين المبالغ؟» — لا. تظهر مؤشرات التحصيل والمتأخرات لمن تسمح له صلاحياته بالمالية فقط، ولا تظهر للمدرس أبدًا. / «هل يمكن إيقاف بعض الإشعارات؟» — نعم. يختار كل مستخدم من «إعداداتي» أنواع الإشعارات التي تصله: المالية، والحضور، والمجموعات والحصص، والنظام. وتصل إشعارات الحساب والإعلانات دائمًا. / «متى تختفي قائمة «ابدأ مركزك خطوة بخطوة»؟» — عند إكمال خطواتها السبع، أو عند الضغط على «إخفاء القائمة»، ولا تعود بعد ذلك. وتبقى كل خطوة متاحة من القائمة الجانبية. / «هل يمكن إيقاف الجولات الإرشادية؟» — نعم. في كل بطاقة جولة «تخطي الجولة» و«عدم إظهار الجولات تلقائيًا»، ومن زر «؟» يشغّل كل مستخدم الجولات التلقائية أو يوقفها. ولا تبدأ الجولات وحدها في الحسابات التي أُنشئت قبل إضافتها بأكثر من 30 يومًا، وتبقى متاحة لها من «؟».

**EN**

- **h1:** Your education center at a glance
- **title** (breadcrumb, card): Dashboard
- **lead:** The first thing your team sees after signing in: today’s figures, the day’s sessions and their status, the students most behind on fees and shortcuts to the most frequent tasks, with live notifications of what happens at the center.
- **mock:** `kpis`
- **Today’s figures** — Active students, today’s sessions and how many are live now, the attendance rate over the last 7 days, what was collected this month (net of refunds when there are any), and the overdue amount with how many students are behind on fees.
- **Today’s sessions and their status** — Every session with its time, subject, teacher and room, its status — upcoming, live now, finished or cancelled — and how many of those enrolled are present, with a “Take attendance” button. Today’s sessions are created from the groups’ schedules automatically.
- **Who is behind on fees, and collecting in one tap** — The students most behind on fees, each with the overdue amount, mobile number and code, and a “Collect” button that opens the payment with the overdue amount filled in. Further down, a chart of net collections over the last 6 months.
- **Each user sees their own** — The shortcuts (“Collect”, “New student”, “Import students” and “Take attendance”) follow each user’s permissions. A teacher sees the figures and sessions of their own groups only, and no amounts. Each user picks the page that opens after signing in under “My settings”.
- **Set up your center step by step** — A new center’s owner finds a seven-step list on the home page: “Add your center’s logo”, “Add your first teacher”, “Create a group and generate its sessions”, “Add your students or import them from Excel”, “Print the student cards”, “Take your first session’s attendance” and “Collect your first payment”. Each step has a button that opens its screen, the progress updates on its own as you complete each step, and “Show me how” beside each step guides you while you do it yourself. [Create your account and set up your center](/help/getting-started/create-your-center)
- **A guided tour of every screen** — The first time anyone opens a screen, a short tour explains it step by step, following their permissions and their language. The “Welcome tour” starts at the first sign-in, the “?” button replays any tour whenever they like and opens the screen’s guide, and the student and guardian portal has tours of its own. [Guided tours and the start checklist](/help/getting-started/guided-tours)
- **Notifications and announcements** — The bell shows payments and refunds, session changes, full groups, new website inquiries and finished imports as they happen, with desktop alerts if you turn them on. After each session comes a summary of the absent students, or a reminder when attendance was not taken, and every day a summary of the students behind on fees. The administration sends announcements to every user or to chosen roles. [Notifications and announcements](/help/admin/notifications)
- **FAQ:** “Do all staff see the amounts?” — No. The collection and overdue figures show only to users whose permissions cover finance, and never to a teacher. / “Can I turn some notifications off?” — Yes. Each user chooses under “My settings” which kinds reach them: money, attendance, groups and sessions, and system. Account notifications and announcements always arrive. / “When does the start list go away?” — Once its seven steps are done, or when you press “Hide this list”; it does not come back. Every step stays in the side menu. / “Can the guided tours be turned off?” — Yes. Every tour card has “Skip tour” and “Don’t show tours automatically”, and each user turns automatic tours on or off from the “?” button. Tours don’t start by themselves for accounts created more than 30 days before they were added, and stay available there from “?”.

## 17. Groups and schedules (`/features/groups-schedules`) (Phase 11)

The groups, their weekly schedules and generated sessions, a single session's changes, enrolling and the capacity, and the master data (teachers, subjects, grades, rooms). Checked against `features/groups`, `modules/groups`, the registry (`group.ts`, `master-data.ts`) and help 17, 26 (the tour is help 17's). Editor order 17.

**AR**

- **h1:** إدارة المجموعات ومواعيد الحصص
- **title** (breadcrumb, card): المجموعات والمواعيد
- **lead:** أنشئ المجموعة بمادتها ومدرسها وصفها ومواعيدها الأسبوعية وخطة دفعها، فتُنشأ حصصها تلقائيًا وتظهر في «تسجيل الحضور» يوم موعدها. وتبقى المواد والصفوف والمدرسون والقاعات في «البيانات الأساسية» تختار منها.
- **mock:** — (a `centered` hero)
- **المجموعة في نموذج واحد** — اسم المجموعة ومادتها ومدرسها وصفها الدراسي وسعتها، والقاعة والفئة (مختلط أو بنين أو بنات) واللون إن أردت، وحالتها: قيد الإعداد أو نشطة أو منتهية، وخطة الدفع التي تُحسب منها مستحقات طلابها. ولكل مجموعة كود يضعه النظام تلقائيًا.
- **مواعيد أسبوعية** — أضف موعدًا لكل يوم تجتمع فيه المجموعة بوقت بدايته ونهايته، ثم تاريخ البداية، وتاريخ النهاية إن كان معروفًا. يتحقق النظام من أن وقت النهاية بعد وقت البداية، ولا يقبل موعدين متداخلين في اليوم نفسه.
- **الحصص تُنشأ وحدها** — عند حفظ مجموعة نشطة لها مواعيد تُنشأ حصصها للأيام القادمة التي تحددها في «إعدادات المركز» (28 يومًا افتراضيًا)، دون أن تتجاوز تاريخ النهاية، و«توليد الحصص» يمدّها متى أردت دون تكرار حصة. وإذا عدّلت المواعيد، تُعاد الحصص القادمة التي لم يُسجَّل حضورها، وتبقى الحصص المسجلة كما هي.
- **حصة واحدة تتغير** — انقل حصة إلى يوم أو وقت آخر، أو ألغها، أو أضف حصة تعويضية أو مراجعة أو اختبار من «الحصص». وعند إلغاء حصة تُلغى رسومها إن كانت الخطة بالحصة، ويعود ما دُفع منها رصيدًا للطالب. ويمكن للإدارة تكليف مدرس بديل لحصة، ولكل حصة رقمها وعنوان درسها وعدد حاضريها وغائبيها.
- **تسجيل الطلاب والسعة** — من صفحة المجموعة «تسجيل طلاب»: ابحث بالاسم أو الكود أو رقم المحمول وأضف أكثر من طالب، بتاريخ بداية الاشتراك، وخطة دفع مختلفة أو خصم لمن تريد. وبجوار الزر عدد الأماكن المشغولة من السعة، وإذا اكتملت المجموعة يُرفض الزائدون أو يُضافون إلى قائمة الانتظار حسب اختيارك. ومن الصفحة نفسها تطبع بطاقات طلاب المجموعة.
- **البيانات الأساسية** — المدرسون بلقبهم ورقم محمولهم وواتساب، والمواد بلونها، والصفوف الدراسية بمراحلها من رياض الأطفال إلى الثانوية (يبدأ كل مركز جديد ومعه 14 صفًا جاهزًا)، والقاعات بسعتها. تستوردها من ملف إكسل، وتؤرشف ما لم تعد تستخدمه بدل حذفه، ويظهر المدرس في موقع المركز بملفه التعريفي إن أردت. [دليل البيانات الأساسية](/help/getting-started/master-data)
- **FAQ:** «هل ينبّهني النظام إذا تعارض موعدان؟» — يرفض النظام موعدين متداخلين في المجموعة نفسها. ويعرض كشف الحصة الحصص التي تُعقد في الوقت نفسه مع المدرس نفسه أو في القاعة نفسها. / «هل أستطيع استيراد المجموعات؟» — نعم، من ملف إكسل بالخطوات نفسها لاستيراد الطلاب، ثم تضيف مواعيد كل مجموعة وتحفظها فتُنشأ حصصها. ويُستورد كذلك المدرسون والمواد والصفوف والقاعات وخطط الدفع. / «ماذا يحدث عند إنهاء مجموعة؟» — عند تغيير حالتها إلى «منتهية» تُحذف حصصها القادمة، وتتوقف مستحقاتها بعد آخر يوم لها، ويبقى حضور حصصها السابقة ودرجاتها كما هي.

**EN**

- **h1:** Groups, schedules and sessions
- **title** (breadcrumb, card): Groups and schedules
- **lead:** Create a group with its subject, teacher, grade, weekly schedule and payment plan, and its sessions are created automatically and show under “Take attendance” on their day. Subjects, grades, teachers and rooms stay in “Master data”, ready to pick from.
- **mock:** — (a `centered` hero)
- **A group in one form** — The group’s name, subject, teacher, grade and capacity, the room, the category (mixed, boys or girls) and a color if you like, its status — draft, running or closed — and the payment plan its students’ dues follow. Every group gets a code automatically.
- **A weekly schedule** — Add a slot for each day the group meets with its start and end time, then the start date, and the end date if you know it. The system checks that each slot ends after it starts, and refuses two overlapping slots on the same day.
- **Sessions created on their own** — When an active group with a schedule is saved, its sessions are created for the days ahead you set in “Center settings” (28 days by default), never past its end date, and “Generate sessions” extends them whenever you like without repeating a session. When you change the schedule, the coming sessions with no attendance are rebuilt, and the ones already taken stay as they are.
- **One session changes** — Move a session to another day or time, cancel it, or add a make-up, review or exam session under “Sessions”. When a session is cancelled, its fees are cancelled if the plan is per session, and anything paid for it returns to the student’s credit. The administration can give a session a substitute teacher, and every session keeps its lesson number, its title and its present and absent counts.
- **Enrolling students, and the capacity** — On the group page, “Enroll students”: search by name, code or mobile and add several students at once, with the enrollment start date and, for whoever needs it, a different payment plan or a discount. The seats taken out of the capacity show beside the button, and once the group is full the extra students are refused or put on the waitlist, as you choose. The same page prints the group’s student cards.
- **Master data** — Teachers with their title, mobile and WhatsApp numbers, subjects with their color, grades in their stages from kindergarten to secondary (every new center starts with 14 grades ready), and rooms with their capacity. You can import them from Excel, archive what you no longer use instead of deleting it, and show a teacher on the center’s website with their profile if you want. [The master data guide](/help/getting-started/master-data)
- **FAQ:** “Does the system warn me about clashing times?” — The system refuses two overlapping slots in the same group, and the session register lists the sessions held at the same time with the same teacher or in the same room. / “Can I import groups?” — Yes, from an Excel file with the same steps as the student import; then add each group’s schedule and save it, and its sessions are created. Teachers, subjects, grades, rooms and payment plans import too. / “What happens when a group ends?” — When its status changes to “Closed”, its coming sessions are removed and its dues stop after its last day; the attendance and marks of its past sessions stay as they are.

## 18. Students (`/features/students`) (Phase 11)

The student record and its tabs, the guardian, enrollments, the list and the import. Checked against `features/students`, the registry (`student.ts`) and help 27, 02, 28, 29 (the tour is help 02's, as on `/features/import-export`). Editor order 18.

**AR**

- **h1:** ملف لكل طالب وولي أمره
- **title** (breadcrumb, card): الطلاب
- **lead:** صفحة لكل طالب تجمع بياناته وولي أمره ومجموعاته وحضوره ودرجاته ومدفوعاته، وقائمة طلاب تبحث فيها وتصفّيها وتصدّرها، واستيراد من ملف إكسل تنقل به كل طلابك في دقائق.
- **mock:** — (a `centered` hero)
- **كل شيء عن الطالب في صفحة واحدة** — في رأس الصفحة كود الطالب وحالته (مستمر، أو موقوف، أو متخرج، أو منسحب)، وعدد مجموعاته ونسبة حضوره والمستحق عليه، و«طباعة بطاقة الطالب»، و«محادثة واتساب» إن فعّلت محادثات واتساب. ثم التبويبات: البيانات الأساسية، وولي الأمر، والمجموعات، والحضور، والدرجات، وخطة الدفع والمدفوعات، والبوابة والتعلّم والمنصة التعليمية حين تكون مفعّلة. [دليل صفحة الطالب](/help/getting-started/student-page)
- **البيانات الأساسية وولي الأمر** — الاسم بالعربية والإنجليزية، ورقم محمول الطالب وواتساب، والرقم القومي (ومنه يُملأ تاريخ الميلاد والنوع والمحافظة إن كانت فارغة)، والصف والشعبة والمدرسة والعنوان. وفي «ولي الأمر» اسمه ورقم محموله وصلة القرابة، وإلى رقمه تُرسل رسائل الغياب والمستحقات عبر واتساب.
- **مجموعات الطالب** — يعرض تبويب «المجموعات» اشتراكات الطالب بمجموعاتها ومدرسيها وحالتها وتاريخ بدايتها، و«إضافة إلى مجموعة» يسجّله في مجموعة أخرى بعد أن ترى الأماكن المتاحة فيها، أو يضيفه إلى قائمة انتظارها إن كانت مكتملة. ولتغيير تاريخ بداية اشتراكات كثيرة مرة واحدة، حددها في قائمة «الاشتراكات» واختر «تعديل جماعي»، فتُعاد مستحقاتها غير المسددة من التاريخ الجديد.
- **الحضور والدرجات** — يعدّ تبويب «الحضور» كل حالة، ومنها «حضر في مجموعة أخرى» والزيارات لمجموعات أخرى، مع نسبة الحضور وسجل كل حصة. ويعرض تبويب «الدرجات» نتائج كل مادة والاختبارات، و«رابط النتائج» الذي يفتحه ولي الأمر دون تسجيل دخول.
- **المدفوعات من الصفحة نفسها** — في «خطة الدفع والمدفوعات» المستحق حتى اليوم والمتأخرات والرصيد والاستحقاق القادم، ثم خطط الدفع والأقساط والمدفوعات وعمليات الاسترداد، مع «تعيين خطة» و«تحصيل دفعة» و«استرداد» لمن له صلاحيتها. ولا يظهر هذا التبويب للمدرس. [تفاصيل المدفوعات والأقساط](/features/payments)
- **قائمة الطلاب واستيرادهم** — ابحث في القائمة بالاسم أو المحمول أو الكود، ولو كُتب الاسم بهمزة مختلفة، وصفِّها بالحالة أو «لديه مستحقات» أو «متأخر في السداد» أو «غير مشترك في أي مجموعة»، وجمّعها واحفظ مفضلتك وصدّرها إلى إكسل. ولتبدأ، استورد طلابك من ملف إكسل، ومعهم مجموعاتهم ومتأخراتهم السابقة إن أردت. [دليل القوائم والتصفية والتصدير](/help/admin/lists-filters-export)
- **FAQ:** «هل يمكن إضافة رقم محمول لولي أمر آخر؟» — نعم، إذا فعّلت بوابة الطلاب وأولياء الأمور: من تبويب «البوابة» في صفحة الطالب تضيف حتى 4 أرقام محمول إضافية بصلة القرابة (الأم، أو الأب، أو ولي أمر آخر)، فيتابع صاحب كل رقم الطالب في البوابة. / «ماذا أفعل بطالب ترك المركز؟» — غيّر حالته إلى «منسحب» أو «متخرج»، أو أرشفه، فيبقى سجله كاملًا: حضوره ودرجاته ومدفوعاته. وتعرض القائمة الطلاب المستمرين افتراضيًا، وتجد غيرهم بتصفية الحالة أو «المؤرشف». / «كيف أنقل طلابي من ملف إكسل؟» — من «الطلاب» ← «استيراد من إكسل»: نزّل النموذج الجاهز أو ارفع ملفك، واربط أعمدته، وراجع الصفوف قبل الحفظ. الخطوات كاملة في [دليل استيراد الطلاب](/help/getting-started/import-students)، واستيراد المجموعات والبيانات الأساسية وخطط الدفع في [دليل استيراد البيانات الأخرى](/help/getting-started/import-other-data).

**EN**

- **h1:** A record for every student and guardian
- **title** (breadcrumb, card): Students
- **lead:** A page for every student with their details, guardian, groups, attendance, marks and payments; a students list you search, filter and export; and an Excel import to bring all your students in within minutes.
- **mock:** — (a `centered` hero)
- **Everything about a student on one page** — At the top: the student’s code and status (active, suspended, graduated or withdrawn), their number of groups, attendance rate and amount due, “Print student card”, and “WhatsApp chat” when WhatsApp chats are on. Then the tabs: Basic info, Guardian, Groups, Attendance, Marks, Plan & payments, and the Portal, Learning and learning-platform tabs when they are turned on. [The student page guide](/help/getting-started/student-page)
- **Basic info and the guardian** — Name in Arabic and English, the student’s mobile and WhatsApp numbers, the national ID (which fills in the birth date, gender and governorate when they are empty), grade, track, school and address. The Guardian tab holds the guardian’s name, mobile number and relation, and absence and dues messages go to that number on WhatsApp.
- **The student’s groups** — The Groups tab lists the student’s enrollments with their group, teacher, status and start date, and “Add to a group” enrolls them in another group once you see its free seats, or puts them on its waitlist when it is full. To move the start date of many enrollments at once, select them in the Enrollments list and choose “Mass edit”: their unpaid dues are recalculated from the new date.
- **Attendance and marks** — The Attendance tab counts each status, including “Attended in another group” and visits to other groups, with the attendance rate and every session’s record. The Marks tab shows the results of each subject, the exams, and the results link the guardian opens without signing in.
- **Payments on the same page** — Plan & payments shows what is due until today, the overdue amount, the credit and the next due date, then the payment plans, installments, payments and refunds, with “Assign plan”, “Receive payment” and “Refund” for those allowed. Teachers never see this tab. [More about payments and installments](/features/payments)
- **The students list, and importing it** — Search the list by name, mobile or code, even when a name is typed with a different hamza, filter it by status, “Has dues”, “Overdue” or “Not in any group”, group it, save your favorites and export it to Excel. To start, import your students from an Excel file, with their groups and earlier arrears if you want. [The lists, filters and export guide](/help/admin/lists-filters-export)
- **FAQ:** “Can I add a mobile number for another guardian?” — Yes, once the student and guardian portal is on: on the student page’s Portal tab you add up to 4 more mobile numbers with their relation (mother, father or another guardian), and each number’s owner follows the student in the portal. / “What do I do with a student who left?” — Change their status to “Withdrawn” or “Graduated”, or archive them, and their whole record stays: attendance, marks and payments. The list shows active students by default, and you find the others by filtering on the status or “Archived”. / “How do I bring my students over from Excel?” — Under “Students” → “Import from Excel”: download the ready template or upload your own file, match its columns and review the rows before saving. Every step is in the [student import guide](/help/getting-started/import-students), and importing groups, master data and payment plans in the [guide to importing other data](/help/getting-started/import-other-data).

## 19. Books and handouts (`/features/books`) — «جديد» (2026-10-29)

«الكتب والمذكرات», phase 1 (live since 96413b86, docs/INVENTORY.md): the items and their barcodes, the labels, receiving goods
and the stock, the reception screen's «الكتب» tab and its free copies, «بيع سريع», pre-orders, returns, the reports and the
portal's «كتبي». Checked against `apps/api/src/inventory`, `features/inventory`, the POS «الكتب» tab, the portal «كتبي» and help
35–38. Phase 1 only: nothing about shipping, and no notification to guardians (`book.ready` is an app push; the app is not
offered). In both plans (no plan gate). Editor order 19.

**AR**

- **h1:** الكتب والمذكرات
- **lead:** أصناف مركزك من كتب ومذكرات برموزها الشريطية وملصقاتها: تستلمها في المخزن، وتبيعها أو تسلّم النسخ المجانية لطلاب المجموعات من شاشة الاستقبال بمسح بطاقة الطالب، والمخزون والتقارير أمامك.
- **mock:** — (a `centered` hero, «جديد»)
- **أصناف برموزها الشريطية** — كتاب أو مذكرة أو صنف آخر بسعره، ورقم ISBN أو EAN المطبوع عليه، أو رمز داخلي ينشئه النظام إن لم يكن له رمز. يرفض النظام الرقم الخاطئ، ويحوّل رقم ISBN القديم من 10 أرقام إلى 13 رقمًا. وتستورد الأصناف من ملف إكسل.
- **ملصقات تطبعها بنفسك** — اطبع ملصقات الأصناف باسمها وسعرها ورمزها الشريطي على ورق A4 (24 ملصقًا في الورقة)، أو على طابعة ملصقات 50×25 مم أو 40×30 مم، فيقرؤها قارئ الرموز في شاشة الاستقبال.
- **استلام البضاعة والمخزون** — امسح كل نسخة في «استلام بضاعة»، واكتب تكلفة الوحدة والمورد إن أردت، فيزيد الرصيد فورًا. ولكل صنف رصيده والمحجوز منه والمتاح ومتوسط تكلفته وكل حركاته، مع «تسوية» و«إعدام تالف» و«الجرد». [دليل استلام البضاعة والجرد والتقارير](/help/books/books-receiving-and-counts)
- **البيع والنسخ المجانية في شاشة الاستقبال** — امسح بطاقة الطالب ثم افتح «الكتب»: تظهر نسخه المجانية المستحقة وأصناف مجموعاته. امسح الكتاب ثم «تحصيل وطباعة». يسدد المبلغ الكتب وحدها، ولا يُستخدم رصيد الطالب فيها، والنسخة المجانية تُسلَّم مرة واحدة لكل طالب. [دليل البيع والتسليم في شاشة الاستقبال](/help/books/books-at-the-reception)
- **بيع سريع لمن يشتري من خارج المركز** — لولي أمر زائر أو أي مشترٍ: اسمه ورقم محموله اختياريان، وإيصال بيع خاص لا يدخل في حساب أي طالب، ويظهر في «ملخص اليوم» مع النسخ المجانية المسلّمة.
- **الطلبات والمرتجعات والتقارير** — اطلب للطالب صنفًا غير متوفر فيُحجز له مع البضاعة التالية، وأبلغ ولي الأمر برسالة واتساب جاهزة. وأرجع ما يعود إلى المخزن فيصبح ثمنه رصيدًا للطالب تصرفه بـ«استرداد». وتقارير المخزون وقيمته والمبيعات والنسخ المجانية لكل مجموعة، ويتابع ولي الأمر طلباته في «كتبي». [دليل الطلبات والمرتجعات](/help/books/books-orders-and-returns)
- **FAQ:** «هل أستخدم الرمز الشريطي المطبوع على الكتاب؟» — نعم: اكتب رقم ISBN أو EAN المطبوع على الصنف، أو امسحه بقارئ الرموز. وإن لم يكن للصنف رمز، مثل المذكرات التي يطبعها المركز، ينشئ النظام رمزًا داخليًا تطبعه على ملصقاته. / «هل يختلط ثمن الكتب بمستحقات الطالب؟» — لا. المبلغ الذي يُدفع في الكتب يسددها وحدها، فلا يُخصم منه شيء لمستحقات قديمة، ولا يُستخدم رصيد الطالب في سداد الكتب. ويُطبع في إيصال الطالب المعتاد «اسم الصنف × العدد». / «هل أحتاج إلى قارئ رموز؟» — لا. ابحث عن الصنف بالاسم أو الكود، أو اضغطه من أصناف مجموعات الطالب، والقارئ يجعل البيع أسرع. / «هل الكتب والمذكرات في الباقتين؟» — نعم، في «الباقة الأساسية» و«باقة التعلّم»، وفي التجربة المجانية، دون رسوم إضافية.

**EN**

- **h1:** Books and handouts
- **lead:** Your center’s books and handouts with their barcodes and labels: receive them into stock, sell them or hand free copies to your groups’ students at the reception screen with a card scan, and keep the stock and the reports in view.
- **mock:** — (a `centered` hero, «جديد»)
- **Items with their barcodes** — A book, a handout or any other item with its price, and the ISBN or EAN printed on it, or an internal code the system creates when it has none. A wrong number is refused, and an old 10-digit ISBN becomes its 13-digit one. Items import from Excel too.
- **Labels you print yourself** — Print item labels with the name, price and barcode on A4 (24 labels a sheet) or on a 50×25 mm or 40×30 mm label printer, and the reception screen’s scanner reads them.
- **Receiving goods, and the stock** — Scan each copy under “Receive goods”, add the unit cost and the supplier if you like, and the stock goes up at once. Every item has its on-hand, reserved and available copies, its average cost and all its moves, with adjustments, write-offs and stock counts. [Receiving goods, stock counts and reports](/help/books/books-receiving-and-counts)
- **Sales and free copies at the reception** — Scan the student’s card, then open “Books”: their free copies due and their groups’ items show. Scan the book, then “Collect and print”. The money pays the books only, the student’s credit is never used for them, and a free copy is handed to each student once. [Selling and handing over at the reception](/help/books/books-at-the-reception)
- **A quick sale to buyers from outside** — For a visiting parent or any buyer: their name and mobile are optional, with a sale receipt of its own that goes to no student’s account, and it shows in today’s summary with the free copies handed over.
- **Orders, returns and reports** — Pre-order an item that is out of stock and it is held for the student with the next goods, then tell the guardian with a ready WhatsApp message. Take returns back into stock and their money becomes the student’s credit, paid out with a refund. Reports of the stock and its value, sales and free copies per group, and parents follow their orders in “My books”. [Book orders and returns](/help/books/books-orders-and-returns)
- **FAQ:** “Can I use the barcode printed on the book?” — Yes: enter the ISBN or EAN printed on the item, or scan it. When an item has none, such as the handouts your center prints, the system creates an internal code that you print on its labels. / “Does book money mix with the student’s dues?” — No. What is paid for books pays the books only: none of it goes to old dues, and the student’s credit never pays for books. The student’s usual receipt prints “item name × quantity”. / “Do I need a scanner?” — No. Search for the item by name or code, or press it among the student’s group items; a scanner just makes selling faster. / “Are books and handouts in both plans?” — Yes, in the Basic plan and the Learning plan, and in the free trial, with no extra fee.


---

## 20. Accounting (`/features/accounting`) — «جديد» (2026-10-29)

«الحسابات», ACC-1 (live, docs/ACCOUNTING.md): the double-entry ledger posted from every operation, cash shifts at the
reception, the reception's «إيرادات ومصروفات أخرى», expenses with the per-cashier daily limit and approval, treasuries and
transfers, manual journals, the chart of accounts and the reports. Checked against `apps/api/src/accounting`,
`features/accounting`, the POS shift and cash panel, the i18n `accounting` / `pos` labels and help 40–45. ACC-2 (live
2026-10-30, docs/ACCOUNTING.md §16–§20) adds supplier bills and payments, aging, the balance sheet, the period lock and
opening balances. Not claimed: teacher settlements (ACC-3), VAT or tax filing, payroll. In both plans (no
plan gate). The hero is the INTERACTIVE mock screen `accounting` (the shift's close, «إيرادات ومصروفات أخرى», «قائمة
الدخل», «ميزان المراجعة» behind tabs; site-kit/mocks/accounting.ts). Editor order 20.

**AR**

- **h1:** الحسابات
- **lead:** حسابات مركزك تُسجَّل وحدها: كل تحصيل واسترداد وبيع ومصروف قيدٌ مزدوج في الدفاتر، ونقدية الاستقبال في ورديات تُغلق بعدّ الصندوق، والمصروفات بحد يومي واعتماد، وفواتير الموردين وسدادها في مكان واحد، والتقارير المالية والميزانية جاهزة متى أردتها.
- **mock:** `accounting` (interactive: four screens behind tabs, «جديد»)
- **قيد مزدوج من كل عملية** — كل إيصال واسترداد ومستحق وبيع كتاب واستلام بضاعة ومصروف وإيراد يُسجَّل قيدًا مزدوجًا تلقائيًا، مدينه يساوي دائنه، على شجرة حسابات جاهزة على النمط المصري تضيف إليها حساباتك الفرعية. ولا تُعدَّل القيود ولا تُحذف: يُصحَّح الخطأ بإلغاء المستند نفسه أو بقيد عكسي، وللمحاسب القيود اليدوية. [دليل شجرة الحسابات والقيود](/help/accounting/chart-of-accounts-and-journal)
- **وردية الصندوق في شاشة الاستقبال** — يفتح موظف الاستقبال ورديته برصيد البداية، فتُحسب على صندوقها كل نقدية يسجلها. وعند الإغلاق يكتب ما عدّه، فيعرض النظام النقدية المتوقعة والفرق زيادةً أو عجزًا بسببه، ويطبع تقرير الوردية بدل «ملخص اليوم». ويستطيع المركز أن يشترط فتح وردية قبل تحصيل النقدية. [دليل وردية الصندوق](/help/accounting/cash-shifts)
- **إيرادات ومصروفات أخرى من الاستقبال** — لوحة في شاشة الاستقبال لـ«إيراد متنوع» مثل تصوير المستندات، و«مصروف» مع صورة فاتورته، و«إيداع نقدية» و«سحب نقدية»، ولكل عملية إذن مطبوع برقمه على طابعة الإيصالات. [دليل إيرادات ومصروفات أخرى](/help/accounting/other-income-and-expenses)
- **حد يومي للمصروفات واعتماد** — لكل كاشير حد يومي للمصروفات (1000 جنيه في البداية، ويغيره المركز): ما يتجاوزه ينتظر اعتماد صاحب المركز أو المحاسب، وتخرج نقديته من الصندوق عهدةً باسم من سجّله حتى يُعتمد أو يُرفض. ولا يعتمد أحد مصروفًا سجّله بنفسه. [دليل المصروفات وحد الاعتماد](/help/accounting/expenses-and-approval)
- **الخزائن والتحويلات** — الخزينة الرئيسية وصناديق الاستقبال والحساب البنكي والمحفظة الإلكترونية، ولكل طريقة دفع خزينتها: فودافون كاش إلى المحفظة وإنستاباي إلى البنك. والتحويل بين الخزائن بإذن مطبوع، ولكل خزينة «دفتر النقدية» برصيدها بعد كل حركة. [دليل الخزائن والتحويلات](/help/accounting/treasuries-and-transfers)
- **تقارير مالية جاهزة** — «ميزان المراجعة»، و«دفتر الأستاذ»، و«دفتر النقدية»، و«تقرير النقدية اليومي»، و«قائمة الدخل» بجوار الفترة السابقة، و«المصروفات حسب البند»، و«الإيرادات حسب المصدر» لكل مجموعة أو مدرس أو مادة، مع التصدير إلى إكسل والطباعة. ويرى صاحب المركز على الصفحة الرئيسية صافي ربح الشهر والنقدية في الخزائن. [دليل التقارير المالية](/help/accounting/financial-reports)
- **FAQ:** «هل الحسابات في الباقتين؟» — نعم، في «الباقة الأساسية» و«باقة التعلّم»، وفي التجربة المجانية، دون رسوم إضافية. / «هل تغني «الحسابات» عن المحاسب؟» — لا. يسجّل النظام كل عملية قيدًا مزدوجًا ويجهّز التقارير المالية، ويبقى للمحاسب أن يراجعها، ويعتمد المصروفات، ويسجّل القيود اليدوية. وتشمل الحسابات فواتير الموردين وسدادها وأعمار الديون والميزانية و«إقفال الفترة»، ولا تشمل تسويات المدرسين ولا ضريبة القيمة المضافة والإقرارات الضريبية ولا حساب الرواتب. / «مركزي يعمل منذ مدة: هل تدخل بياناته السابقة؟» — نعم. يُرحِّل النظام المستحقات والمدفوعات والاسترداد والكتب والمخزون السابقة إلى الدفاتر بتواريخها، ثم يكتب المالك أو المحاسب الرصيد الفعلي لكل خزينة في خطوة «بدء الحسابات»، ويُسجَّل الفرق في «جاري المالك». / «هل يرى المدرس الحسابات؟» — لا. لا يرى المدرس شيئًا من الحسابات، ويسجّل موظف الاستقبال المصروفات والإيرادات على صندوق ورديته فقط، والتقارير لمن تسمح له صلاحياته.

**EN**

- **h1:** Accounting
- **lead:** Your center’s books keep themselves: every payment, refund, sale and expense is posted as a double entry, front-desk cash runs in shifts closed with a count, expenses have a daily limit and approval, supplier bills and payments sit in one place, and the reports and balance sheet are always ready.
- **mock:** `accounting` (interactive: four screens behind tabs, «جديد»)
- **A double entry from every operation** — Every receipt, refund, charge, book sale, goods receipt, expense and income is posted automatically as a double entry, its debit equal to its credit, on a ready Egyptian-style chart of accounts you add your own sub-accounts to. Entries are never edited or deleted: a mistake is corrected by voiding the document itself or with a reversal, and the accountant posts manual journals. [The chart of accounts and journal entries](/help/accounting/chart-of-accounts-and-journal)
- **Cash shifts at the reception screen** — The front desk opens its shift with the opening float, and every cash amount it records counts on that drawer. At the close it enters what it counted: the system shows the expected cash and the difference, over or short, with its reason, and prints the shift report instead of “Today’s summary”. The center can require an open shift before cash is taken. [Cash shifts at the reception screen](/help/accounting/cash-shifts)
- **Other income and expenses at the front desk** — A reception-screen panel for “Other income” such as photocopying, an “Expense” with a photo of its invoice, “Cash in” and “Cash out”, each with a numbered voucher printed on the receipt printer. [Other income and expenses at the reception](/help/accounting/other-income-and-expenses)
- **A daily expense limit, and approval** — Each cashier has a daily expense limit (1,000 pounds at first; the center changes it): anything over it waits for the owner’s or the accountant’s approval, and its cash leaves the drawer as an advance in the name of whoever recorded it until it is approved or rejected. Nobody approves an expense they recorded. [Expenses and the approval limit](/help/accounting/expenses-and-approval)
- **Treasuries and transfers** — The main treasury, the reception drawers, the bank account and the e-wallet, and a treasury for each payment method: Vodafone Cash to the wallet, InstaPay to the bank. Transfers between treasuries come with a printed voucher, and every treasury has its cash book with the balance after each movement. [Treasuries, transfers and payment methods](/help/accounting/treasuries-and-transfers)
- **Financial reports, ready** — The trial balance, the account ledger, the cash book, the daily cash report, the income statement beside the previous period, expenses by category and revenue by source for each group, teacher or subject, with Excel export and printing. The owner sees this month’s net profit and the cash in the treasuries on the home page. [Financial reports](/help/accounting/financial-reports)
- **FAQ:** “Is accounting in both plans?” — Yes, in the Basic plan and the Learning plan, and in the free trial, with no extra fee. / “Does accounting replace my accountant?” — No. The system posts every operation as a double entry and prepares the financial reports; your accountant still reviews them, approves expenses and posts the manual journals. It includes supplier bills and payments, aging, the balance sheet and the period lock, but not teacher settlements, VAT or tax filing, or payroll. / “My center has been running for a while: does its history come in?” — Yes. The system posts the past charges, payments, refunds, books and stock to the books on their own dates, then the owner or the accountant enters each treasury’s real balance in the “Start accounting” step, and the difference goes to the owner’s current account. / “Can teachers see the accounts?” — No. Teachers see nothing of the accounts, the front desk records expenses and income on its own shift’s drawer only, and the reports are for those whose permissions allow them.

---

## Related guides (every feature page, SEO-D)

Before the CTA band, a `blog-latest` block (`cards`, the newest three blog posts with the page's tag; `seo-keywords.md`
§8): the blog's guides on the page's subject. Its band is the one the FAQ's is not. One-word tags only (the site keeps
no tag with a space, `apps/api/src/site/store.ts`).

| Key | AR | EN |
|---|---|---|
| h2 | مقالات ذات صلة | Related guides |

| Page | Tag | Posts today (newest first) |
|---|---|---|
| `attendance` | attendance | attendance-register-and-absences, attendance-with-qr-cards |
| `reception` | الاستقبال | books-and-handouts-distribution, cash-drawer-shift, collecting-fees-and-receipts |
| `payments` | payments | student-dues-and-arrears, collecting-fees-and-receipts |
| `marks` | marks | results-link-for-parents, a-message-after-every-session |
| `reminders`, `whatsapp-business`, `whatsapp-chat` | whatsapp | following-up-with-parents, automatic-whatsapp-messages-to-parents, whatsapp-business-for-centers |
| `center-website`, `center-address` | website | center-website-on-google, a-website-for-your-center |
| `portal` | portal | following-up-with-parents, the-guardian-portal |
| `learning`, `lms` | learning | online-learning-platform-for-teachers, learning-plan |
| `roles` | team | running-the-center-team |
| `import-export`, `students` | excel | from-excel-to-a-center-system |
| `dashboard` | guide | private-tutoring-center-guide, accounting-for-education-centers, choosing-a-center-management-system |
| `groups-schedules` | groups | organizing-tutoring-groups |
| `books` | books | books-and-handouts-distribution |
| `accounting` | accounting | accounting-for-education-centers, cash-drawer-shift |

## CTA band (every feature page)

| Key | AR | EN |
|---|---|---|
| h2 | جرّب {{feature}} في مركزك | Try {{feature}} at your center |
| h2 (address, «قريبًا» pages and the overview) | جرّب ECMS Pro في مركزك | Try ECMS Pro at your center |
| lead | تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع. | A 14-day free trial with every feature, no payment details. |
| cta.primary | ابدأ تجربتك المجانية | Start your free trial |
| cta.secondary | احجز عرضًا توضيحيًا | Book a demo |
| wa | أو تحدّث مع فريق المبيعات عبر واتساب. | Or talk to our sales team on WhatsApp. |
| soon.primary (soon pages) | أخبرني عند الإصدار | Tell me when it ships |

`{{feature}}` per page:

| Page | AR | EN |
|---|---|---|
| `attendance` | الحضور والحضور الذاتي | attendance and self check-in |
| `reception` | شاشة الاستقبال | the reception screen |
| `payments` | المدفوعات والأقساط | payments and installments |
| `marks` | الدرجات ونتائج واتساب | marks and WhatsApp results |
| `reminders` | رسائل التذكير والإشعارات | reminders and notifications |
| `whatsapp-business` | واتساب للأعمال | WhatsApp Business |
| `whatsapp-chat` | محادثات واتساب | WhatsApp chats |
| `center-website` | موقع المركز | the center website |
| `portal` | بوابة الطلاب وأولياء الأمور | the student and guardian portal |
| `learning` | التعلّم الإلكتروني | online learning |
| `lms` | ربط المنصة التعليمية | the learning platform |
| `roles` | الأدوار والصلاحيات | roles and permissions |
| `import-export` | الاستيراد والتصدير | import and export |
| `dashboard` | لوحة المتابعة | the dashboard |
| `groups-schedules` | المجموعات والمواعيد | groups and schedules |
| `students` | إدارة الطلاب | student records |
| `books` | الكتب والمذكرات | books and handouts |

---

## Phase 7: the real screens and the how-to tour of each feature page

Every live feature page (all but the desktop app) gets two more sections, written only when the media library holds
the showcase's pictures (`cms/seed/pages/feature-shots.ts`; without them the page is as above):
- **«من داخل النظام» / “Inside the system”** (`feature-rows`, `alternate`, paper), right after the details (which stay
  right under the hero, as above, so the pictures sit beyond a phone's first screens and the hero's text stays the
  page's first paint): framed real screenshots —
  the Arabic page the Arabic shots and the Arabic loop clips, the English page the English shots —, each row its title, text and checks;
- **Phase 11: a second screens section** (`feature-rows`, `alternate`, white) after «من داخل النظام» when a page has more
  screens than one section holds (eight rows): `/features/learning`'s «أدوات المدرس» / “The teacher’s tools” (its title and
  lead in the page's table below, `tools title` / `tools lead`);
- **«كيف يعمل، خطوة بخطوة» / “How it works, step by step”** (`product-tour`, ink), after the screens: the first steps of
  the feature's help guide with the guide's numbered pictures; each tab links
  «الدليل الكامل خطوة بخطوة» / “The full step-by-step guide”. Its lead: «الخطوات الأولى من دليل «{{guide}}» في مركز المساعدة، بأرقامها في الصور.» /
  “The first steps of the “{{guide}}” guide in the help center, numbered as in the pictures.”

### `/features/attendance`

| Key | AR | EN |
|---|---|---|
| lead | كشف الحصة على الكمبيوتر والهاتف، وجهاز الحضور الذاتي عند الباب، والبطاقات المطبوعة، كما تظهر في ECMS Pro. | The session register on a computer and a phone, the self check-in device at the door and the printed cards, as they look in ECMS Pro. |
| `feat.attendance.sheet` (desk, loop `clip.absence-send`) | **الكشف أثناء الحصة** — أعلى الكشف عدد الحاضرين والمتأخرين والغائبين ومن لم يُسجَّل بعد. ولكل طالب الحالات الأربع وفوق كل حالة رقمها في لوحة المفاتيح، وبجوارها خانتا التسميع والواجب. | **The register during the session** — The top of the register counts who is present, late, absent and not marked yet. Every student has the four statuses, each with its keyboard number, beside the recitation and homework boxes. |
| ✓ | مسح البطاقة أو كتابة الكود في خانة واحدة. | Scan the card or type the code in one box. |
| ✓ | رقم الحصة وعنوان الدرس في رأس الكشف. | The lesson number and title at the top of the register. |
| ✓ | المستحق على الطالب بجوار اسمه لمن يرى المبالغ فقط. | What the student owes beside their name, only for users who see amounts. |
| ✓ | رسالة الغياب إلى ولي الأمر بضغطة من الكشف نفسه. | The absence message to the parent in one tap from the register itself. |
| `feat.attendance.kiosk` (desk) | **الحضور الذاتي عند الباب** — يمسح الطالب بطاقته، فيرحّب به الجهاز باسمه ويسجّل حضوره في حصته الحالية، دون انتظار عند الاستقبال. | **Self check-in at the door** — The student scans their card: the device greets them by name and checks them in to their current session, with no queue at the front desk. |
| ✓ | لا يعرض الجهاز أي مبالغ أو درجات. | The device never shows amounts or marks. |
| ✓ | حساب خاص بالجهاز لا يفتح إلا صفحة الحضور الذاتي. | An account of its own that opens only the self check-in page. |
| `feat.attendance.covered` (desk) | **من حضر الدرس مع مجموعة أخرى** — إذا غاب الطالب عن حصته وحضر الدرس نفسه مع مجموعة أخرى للمدرس نفسه، يظهر ذلك في صفه بكشف مجموعته، ولا يُحتسب غائبًا. | **Attended the lesson with another group** — When a student misses their session but attends the same lesson with another of the same teacher’s groups, their row on their own register says so, and they are not counted absent. |
| `feat.attendance.sheet` (phone) | **من الهاتف أيضًا** — الكشف نفسه على هاتف المدرس أو المساعد، بالحالات الأربع وخانة الكود و«الكل حاضر». | **On a phone too** — The same register on the teacher’s or the assistant’s phone, with the four statuses, the code box and “All present”. |
| `feat.attendance.cards` (desk) | **بطاقات جاهزة للطباعة** — عشر بطاقات على ورقة A4 بعلامات القص، أو بطاقة في كل صفحة لطابعة بطاقات PVC. على كل بطاقة شعار المركز واسم الطالب وكوده وصفه، ورمز QR ورمز شريطي. | **Cards ready to print** — Ten cards on an A4 sheet with crop marks, or one card per page for a PVC card printer. Each card has the center’s logo, the student’s name, code and grade, a QR code and a barcode. |
| `feat.attendance.log` (desk) | **سجل الحضور** — كل تسجيل حضور بتاريخه ومجموعته وطالبه وحالته، هنا بتصفية «هذا الأسبوع»، مع التجميع والتصدير. | **The attendance log** — Every attendance record with its date, group, student and status, here filtered on “This week”, with grouping and export. |
| guide | تسجيل الحضور من كشف الحصة | Take attendance on the session register |
| guide lead | الخطوات الأولى من دليل «تسجيل الحضور من كشف الحصة» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Take attendance on the session register” guide in the help center, numbered as in the pictures. |
| tab `help.take-attendance.step1` | افتح الحصة — **1. افتح حصة اليوم** — من «المجموعات والحضور» ← «تسجيل الحضور» تظهر حصص اليوم بحالاتها، فافتح الحصة الجارية الآن. | Open the session — **1. Open today’s session** — Under “Groups & attendance” → “Take attendance”, today’s sessions show with their state: open the one running now. |
| tab `help.take-attendance.step2` | اختر الحالة — **2. حاضر، متأخر، بعذر، غائب** — اختر الطالب واضغط 1 أو 2 أو 3 أو 4، أو اضغط الحالة نفسها. تُحفظ التعديلات تلقائيًا. | Mark each student — **2. Present, late, excused, absent** — Pick a student and press 1, 2, 3 or 4, or tap the status itself. Changes save automatically. |
| tab `help.take-attendance.step3` | امسح، ثم «الكل حاضر» — **3 و4. امسح البطاقة، أو أنهِ الكشف بضغطة** — امسح بطاقة الطالب أو اكتب كوده فيُسجَّل حاضرًا، ثم «الكل حاضر» أو «الباقون غائبون». | Scan, then “All present” — **3–4. Scan the card, or finish in one tap** — Scan the student’s card or type the code to mark them present, then “All present” or “Rest absent”. |

### `/features/reception`

| Key | AR | EN |
|---|---|---|
| lead | شاشة الاستقبال بعد مسح البطاقة، وملخص اليوم عند الإغلاق، والتحصيل من صفحة الطالب، والمسح بالكاميرا، كما تظهر في ECMS Pro. | The reception screen after a card scan, today’s summary at closing, collecting from the student page and scanning with the camera, as they look in ECMS Pro. |
| `feat.reception.card` (desk, loop `clip.reception-collect`) | **بطاقة الطالب بعد المسح** — يمسح الموظف البطاقة، فتظهر المستحقات الآن والمتأخرات والرصيد وآخر إيصال وحصص اليوم، ولوحة الأرقام جاهزة للتحصيل. | **The student’s card after a scan** — Staff scan the card: what is due now, overdue amounts, credit, the last receipt and today’s sessions show, with the keypad ready to collect. |
| ✓ | طرق الدفع التي يقبلها مركزك. | The payment methods your center accepts. |
| ✓ | «الباقي بعد الدفع» قبل التأكيد. | What remains after the payment, before you confirm. |
| ✓ | الحضور والتسميع والواجب والاختبارات على الشاشة نفسها. | Attendance, recitation, homework and exams on the same screen. |
| `feat.reception.summary` (desk) | **ملخص اليوم عند الإغلاق** — المحصَّل والمسترد والصافي حسب طريقة الدفع، وكل إيصال برقمه ووقته وطالبه ومبلغه، ثم «طباعة» ليوقّع المستلم. | **Today’s summary at closing** — Collected, refunded and net by payment method, every receipt with its number, time, student and amount, then “Print” for the receiver to sign. |
| `help.collect-and-receipts.step7` (desk) | **أو من صفحة الطالب** — «تحصيل دفعة» من صفحة الطالب، ويعرض النظام كيف سيُوزَّع المبلغ على المستحقات قبل الحفظ، وتُسجَّل أي زيادة رصيدًا للطالب. | **Or from the student’s page** — “Receive payment” on the student’s page: before saving you see how the amount is applied to the dues, and anything extra becomes the student’s credit. |
| `feat.reception.attendance` (desk) | **تبويب «الحضور»** — حصة الطالب اليوم ووقت حضوره، و«تغيير إلى متأخر»، و«حصة مجموعة أخرى» لإضافته إلى حصة غير حصته. | **The “Attendance” tab** — The student’s session today and their check-in time, “Change to late”, and “Another group’s session” to add them to a session other than their own. |
| `feat.reception.marks` (desk) | **تبويب «التسميع والواجب»** — درجتا التسميع والواجب من الدرجة العظمى لحصة اليوم، ثم «حفظ». | **The “Recitation & homework” tab** — Today’s recitation and homework marks out of their maximum, then “Save”. |
| `feat.reception.exams` (desk) | **تبويب «الاختبارات»** — اختبارات مجموعات الطالب الأخيرة بدرجته في كل منها، و«غائب» وملاحظة، و«النتائج منشورة» لما نُشرت نتيجته. | **The “Exams” tab** — The recent exams of the student’s groups with their score in each, “Absent” and a note, and “Results published” where the results are out. |
| `feat.reception.camera` (desk) | **«مسح بالكاميرا» في خانة البحث** — زر الكاميرا بجوار خانة البحث، حيث يتيح المتصفح الكاميرا: على الهاتف والجهاز اللوحي والكمبيوتر المحمول. | **“Scan with camera” in the search box** — The camera button beside the search box, wherever the browser offers a camera: on a phone, a tablet or a laptop. |
| `feat.reception.camera-scan` (phone) | **البطاقة أمام الكاميرا** — وجّه الكاميرا إلى رمز QR أو الرمز الشريطي على بطاقة الطالب، فتُفتح بطاقته. ومعها «تبديل الكاميرا» و«إلغاء». | **The card in front of the camera** — Point the camera at the QR code or the barcode on the student’s card and their card opens, with “Switch camera” and “Cancel”. |
| guide | التحصيل والإيصالات وملخص اليوم | Collecting payments, receipts and today’s summary |
| guide lead | الخطوات الأولى من دليل «التحصيل والإيصالات وملخص اليوم» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Collecting payments, receipts and today’s summary” guide in the help center, numbered as in the pictures. |
| tab `help.collect-and-receipts.step1` | امسح البطاقة — **1. بطاقة الطالب بعد المسح** — امسح بطاقة الطالب، أو اكتب الكود أو الاسم أو رقم المحمول. | Scan the card — **1. The student’s card after the scan** — Scan the student’s card, or type the code, name or mobile number. |
| tab `help.collect-and-receipts.step2` | اختر المبلغ — **2. مبلغ سريع أو لوحة الأرقام** — اضغط «المستحق» أو «إجمالي المفتوح»، أو اكتب المبلغ بلوحة الأرقام. | Pick the amount — **2. A quick amount, or the keypad** — Press “Due” or “Total open”, or type the amount on the keypad. |
| tab `help.collect-and-receipts.step3` | الطريقة والتحصيل — **3 و4. طريقة الدفع، ثم «تحصيل وطباعة»** — اختر طريقة الدفع، وراجع «الباقي بعد الدفع»، ثم اضغط «تحصيل وطباعة». | Method, then collect — **3–4. The method, then “Collect & print”** — Choose the payment method, check what remains, then press “Collect & print”. |
| tab `help.collect-and-receipts.step4` | تم التحصيل — **5. الإيصال مطبوع ومرقّم** — يظهر «تم التحصيل» ورقم الإيصال، ويُطبع الإيصال إن كانت الطباعة الصامتة مجهزة. | The payment is recorded — **5. The receipt is printed and numbered** — The payment and its receipt number are confirmed, and the receipt prints when silent printing is set up. |

### `/features/payments`

| Key | AR | EN |
|---|---|---|
| lead | حساب الطالب وخطة دفعه، والمتأخرون في السداد، وسجل المدفوعات، والاسترداد، كما تظهر في ECMS Pro. | A student’s account and payment plan, the students behind on fees, the payments register and refunds, as they look in ECMS Pro. |
| `feat.payments.student` (desk) | **حساب الطالب في صفحة واحدة** — المستحق حتى اليوم والمتأخرات والرصيد والاستحقاق القادم، وخطة الدفع لكل اشتراك، والأقساط بحالاتها، وسجل المدفوعات. | **A student’s account on one page** — Due until today, overdue, credit and the next due date, the payment plan of each enrollment, the installments with their status and the payment history. |
| `feat.payments.overdue` (desk) | **المتأخرون في السداد** — تصفية واحدة تعرض الطلاب المتأخرين في السداد، ومع كل طالب المستحق عليه، ويمكنك تصدير القائمة كما تراها. | **Who is behind on fees** — One filter lists the students behind on their fees, each with what they owe, and you can export the list as you see it. |
| `feat.payments.list` (desk) | **سجل المدفوعات** — كل دفعة برقم إيصالها وتاريخها وطالبها ومبلغها وطريقة دفعها، مع البحث والتصفية والتجميع. | **The payments register** — Every payment with its receipt number, date, student, amount and method, with search, filters and grouping. |
| `help.plans-credit-refunds.step3` (desk) | **الاسترداد بحساب واضح** — اختر البنود المدفوعة، واسحب الطالب من مجموعاته إن أردت، ويحسب النظام «الحد الأقصى للاسترداد» قبل أن تدخل أي مبلغ. | **Refunds worked out clearly** — Pick the paid items, withdraw the student from their groups if you want, and the system works out the most that can be refunded before you enter any amount. |
| guide | خطط الدفع والمستحقات والرصيد والاسترداد | Payment plans, dues, credit and refunds |
| guide lead | الخطوات الأولى من دليل «خطط الدفع والمستحقات والرصيد والاسترداد» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Payment plans, dues, credit and refunds” guide in the help center, numbered as in the pictures. |
| tab `help.plans-credit-refunds.step1` | خطط الدفع — **1. خطط مركزك** — شهري، أو بالحصة، أو الدورة كاملة، أو أقساط، بقيمتها ورسوم التسجيل ويوم الاستحقاق. | Payment plans — **1. Your center’s plans** — Monthly, per session, full course or installments, with the amount, registration fee and due day. |
| tab `help.plans-credit-refunds.step2` | المستحقات — **2. مستحقات الطالب في نظرة واحدة** — تُضاف الشهور تلقائيًا، ويصبح القسط متأخرًا بعد أيام السماح التي تحددها. | Dues — **2. A student’s dues at a glance** — Months are added automatically, and an installment becomes overdue after the grace days you set. |
| tab `help.plans-credit-refunds.step3` | الاسترداد — **4. استرداد بإيصال خاص** — اختر البنود، وأدخل المبلغ وطريقة الصرف والسبب، ثم اطبع إيصال الاسترداد. | Refunds — **4. A refund with its own voucher** — Pick the items, enter the amount, payout method and reason, then print the refund voucher. |

### `/features/marks`

| Key | AR | EN |
|---|---|---|
| lead | التسميع والواجب في الكشف، وكشف الاختبار، ورابط النتائج على هاتف ولي الأمر، كما تظهر في ECMS Pro. | Recitation and homework on the register, the exam sheet and the results link on a parent’s phone, as they look in ECMS Pro. |
| `feat.marks.scores` (desk) | **التسميع والواجب في الكشف** — خانتا التسميع والواجب لكل طالب حاضر في كشف الحصة، بالدرجة العظمى التي تحددها، ورسالة الدرجات جاهزة لولي الأمر وللطالب. | **Recitation and homework on the register** — The recitation and homework boxes for every student present on the session register, out of the maximum you set, with the marks message ready for the parent and the student. |
| `feat.marks.exam-sheet` (desk) | **كشف درجات الاختبار** — درجة كل طالب من الدرجة العظمى ونسبتها وتقديرها، ثم «نشر النتائج» متى قررت، و«إرسال للتالي» يمرّ على رسائل النتائج. | **The exam score sheet** — Each student’s score out of the maximum with its percentage and rating, then “Publish results” when you decide, and “Send the next one” walks through the result messages. |
| `feat.marks.results-phone` (phone, loop `clip.marks-results`) | **رابط النتائج على هاتف ولي الأمر** — صفحة خاصة لكل طالب تفتح دون تسجيل دخول: الحضور والتسميع والواجب والاختبارات المنشورة لكل مادة ومدرس، بالتقدير المصري. | **The results link on a parent’s phone** — A private page for every student that opens without signing in: attendance, recitation, homework and published exams per subject and teacher, with the Egyptian rating scale. |
| guide | التسميع والواجب والاختبارات ورابط النتائج | Recitation, homework, exams and the results link |
| guide lead | الخطوات الأولى من دليل «التسميع والواجب والاختبارات ورابط النتائج» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Recitation, homework, exams and the results link” guide in the help center, numbered as in the pictures. |
| tab `help.marks-exams-results.step1` | التسميع والواجب — **1. الدرجة العظمى لكل منهما** — من «إعدادات المركز» ← «الدرجات» فعّل التسميع والواجب، وحدد الدرجة العظمى لكل منهما. | Recitation and homework — **1. The maximum of each** — Under “Center settings” → “Marks”, turn recitation and homework on and set the maximum of each. |
| tab `help.marks-exams-results.step2` | اختبار جديد — **2. الاسم والتاريخ والدرجة العظمى** — أنشئ الاختبار مرة واحدة لكل مجموعاتك للمادة نفسها والصف نفسه. | A new exam — **2. Name, date and maximum mark** — Create the exam once for all your groups of the same subject and grade. |
| tab `help.marks-exams-results.step3` | الدرجات والنشر — **3 و4. ارصد الدرجات، ثم انشر** — لا يرى الطلاب وأولياء الأمور أي نتيجة قبل «نشر النتائج». | Scores, then publish — **3–4. Enter the scores, then publish** — Students and parents see no result before “Publish results”. |
| tab `help.marks-exams-results.step4` | رابط النتائج — **5. رابط خاص لكل طالب** — انسخه أو أرسله، و«إنشاء رابط جديد» يوقف الرابط القديم فورًا. | The results link — **5. A private link for every student** — Copy it or send it; “Create a new link” stops the old one at once. |

### `/features/reminders`

| Key | AR | EN |
|---|---|---|
| lead | صفحة «رسائل واتساب» بتبويبي الغياب والمستحقات، على الكمبيوتر والهاتف، كما تظهر في ECMS Pro. | The “WhatsApp reminders” page with its absences and fees tabs, on a computer and a phone, as it looks in ECMS Pro. |
| `feat.reminders.absences` (desk) | **رسائل الغياب جاهزة** — كل غائب في اليوم ومعه رسالة رسمية جاهزة إلى ولي أمره، و«إرسال إلى التالي» يمرّ على الجميع. ومع واتساب للأعمال تظهر حالة كل رسالة: تم التسليم، ثم تمت القراءة. | **Absence messages, ready** — Every absent student of the day with a formal message ready for their parent, and “Send the next one” walks through everyone. With WhatsApp Business each message shows its status: delivered, then read. |
| `feat.reminders.dues` (desk) | **رسائل المستحقات** — الطلاب المستحق عليهم، مع «كل المستحقات» أو «المتأخرات فقط»، والمبلغ في نص الرسالة. | **Fee reminders** — The students who owe money, with “All due” or “Overdue only”, and the amount in the message. |
| `feat.reminders.absences` (phone) | **من الهاتف** — الصفحة نفسها على الهاتف، وزر «إرسال إلى التالي» في أسفلها. | **From a phone** — The same page on a phone, with “Send the next one” at the bottom. |
| guide | رسائل واتساب لأولياء الأمور | WhatsApp messages to parents |
| guide lead | الخطوات الأولى من دليل «رسائل واتساب لأولياء الأمور» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “WhatsApp messages to parents” guide in the help center, numbered as in the pictures. |
| tab `help.whatsapp-messages.step1` | الغياب والمستحقات — **1 و2. تبويبان، ورسالة جاهزة في كل صف** — «الغياب» للغائبين في اليوم الذي تختاره، و«المستحقات» للطلاب المستحق عليهم. | Absences and fees — **1–2. Two tabs, a ready message on every row** — “Absences” for the absent students of the day you pick, “Fees” for the students who owe money. |
| tab `help.whatsapp-messages.step2` | حالة كل رسالة — **3. تم التسليم، ثم تمت القراءة** — مع الإرسال المباشر من رقم المركز تظهر حالة كل رسالة ووقتها. | Each message’s status — **3. Delivered, then read** — With direct sending from the center’s number, each message shows its status and time. |
| tab `help.whatsapp-messages.step3` | من كشف الحصة — **4. رسالة الغياب بضغطة** — بعد حفظ الكشف تظهر رسالة الغياب لكل غائب، ورسالة الدرجات لكل حاضر. | From the register — **4. The absence message in one tap** — Once the register is saved, the absence message shows for every absent student and the marks message for every present one. |
| tab `help.whatsapp-messages.step5` | الإرسال التلقائي — **5. تلقائيًا إن أردت** — رسائل الغياب والدرجات ونتائج الاختبارات تُرسل تلقائيًا بعد ربط رقم المركز، وكل نوع بمفتاحه. | Automatic sends — **5. Automatically, if you want** — Absence, marks and exam-result messages go out automatically once the center’s number is connected, each kind with its own switch. |

### `/features/whatsapp-business`

| Key | AR | EN |
|---|---|---|
| lead | رسالة الغياب من الكشف إلى قراءتها، والقوالب المعتمدة، وبيانات الربط، كما تظهر في ECMS Pro. | The absence message from the register until it is read, the approved templates and the connection details, as they look in ECMS Pro. |
| `feat.whatsapp-business.ticks` (desk, loop `clip.absence-send`) | **من الكشف إلى «تمت القراءة»** — تُرسل رسالة الغياب من رقم المركز مباشرة من كشف الحصة، وتظهر حالتها بجوار الطالب: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. | **From the register to “Read”** — The absence message leaves from the center’s number straight from the session register, and its status shows beside the student: sent, then delivered, then read. |
| `feat.whatsapp-business.templates` (desk) | **قوالب تعتمدها Meta** — قوالب الغياب والمستحقات والدرجات ونتائج الاختبارات ورابط البوابة وبدء المحادثة ورمز التحقق، تُرسل للمراجعة بضغطة، وتتابع حالتها حتى «معتمد». | **Templates approved by Meta** — The absence, fees, marks, exam-result, portal-link, start-a-conversation and verification-code templates go for review in one tap, and you follow their status until “Approved”. |
| `feat.whatsapp-business.settings` (desk) | **رقمك وحسابك أنت** — يربط المركز رقمه بحسابه الخاص لدى Meta، ويعرض «اختبار الاتصال» الرقم والاسم المعتمد وتقييم الجودة. ويُحفظ رمز الوصول والمفتاح السري مشفّرين. | **Your number, your account** — The center connects its number with its own Meta account, and “Test connection” shows the number, the verified name and the quality rating. The access token and the app secret are stored encrypted. |
| guide | ربط رقم المركز على واتساب للأعمال | Connect your center’s WhatsApp Business number |
| guide lead | الخطوات الأولى من دليل «ربط رقم المركز على واتساب للأعمال» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Connect your center’s WhatsApp Business number” guide in the help center, numbered as in the pictures. |
| tab `help.whatsapp-business.step5` | اختبار الاتصال — **5. أدخل البيانات واختبر الاتصال** — المعرّفات ورمز الوصول والمفتاح السري، ثم «اختبار الاتصال» و«حفظ». | Test the connection — **5. Enter the details and test the connection** — The IDs, the access token and the app secret, then “Test connection” and “Save”. |
| tab `help.whatsapp-business.step6` | الاستقبال — **6. «ضبط الاستقبال تلقائيًا»** — يستقبل النظام حالة الرسائل وردود أولياء الأمور بعد أن تتحقق Meta من الرابط. | Receiving — **6. “Set up receiving automatically”** — The system receives message statuses and parents’ replies once Meta verifies the address. |
| tab `help.whatsapp-business.step7` | القوالب — **7. «إرسال القوالب للمراجعة»** — تُرسل رسائل كل نوع مباشرة بعد اعتماد قالبه. | Templates — **7. “Submit templates for review”** — Each kind of message is sent directly once its template is approved. |
| tab `help.whatsapp-business.step8` | الإشعار — **8. إشعار معالجة البيانات** — يقبله مالك المركز وحده قبل التفعيل. | The notice — **8. The data processing notice** — Only the center’s owner accepts it, before turning it on. |
| tab `help.whatsapp-business.step9` | التفعيل — **9. «تفعيل واتساب للأعمال»** — ثم اختر الإرسال التلقائي ورموز البوابة والحد اليومي للرسائل المباشرة. | Turn it on — **9. “Enable WhatsApp Business”** — Then choose the automatic sends, the portal codes and the daily limit of direct messages. |

### `/features/whatsapp-chat`

| Key | AR | EN |
|---|---|---|
| lead | صندوق المحادثات على الكمبيوتر والهاتف، والرد على ولي أمر من رقم المركز، كما تظهر في ECMS Pro. | The inbox on a computer and a phone, and answering a parent from the center’s number, as they look in ECMS Pro. |
| `feat.whatsapp-chat.inbox` (desk, loop `clip.chat-reply`) | **صندوق واحد لكل الردود** — قائمة المحادثات، والمحادثة المفتوحة بصورها ورسائلها، وبيانات المحادثة: الطالب المرتبط بالرقم، والإسناد، والإغلاق. | **One inbox for every reply** — The conversations, the open one with its photos and messages, and the conversation details: the student linked to the number, assignment and closing. |
| `feat.whatsapp-chat.absence-reply` (desk) | **ردود على رسائل الغياب** — حين يرد ولي الأمر على رسالة الغياب، يصل رده إلى «محادثات واتساب» ومعه الطالب المرتبط بالرقم، فيرد الفريق من رقم المركز. | **Replies to absence messages** — When a parent answers the absence message, the reply reaches “WhatsApp chats” with the student linked to the number, and the team answers from the center’s number. |
| `feat.whatsapp-chat.list-phone` (phone) | **المحادثات على الهاتف** — قائمة المحادثات على هاتف السكرتير، بعدد غير المقروءة والطالب المرتبط بكل رقم. | **The chats on a phone** — The chats on the secretary’s phone, with the unread count and the student each number belongs to. |
| `feat.whatsapp-chat.thread-phone` (phone) | **رسالة صوتية ورد** — تصل الصور والمستندات والرسائل الصوتية، ويرد الفريق من الهاتف خلال نافذة الرد. | **A voice note and an answer** — Photos, documents and voice messages arrive, and the team answers from the phone within the reply window. |
| guide | محادثات واتساب: الرد على أولياء الأمور من النظام | WhatsApp chats: answering parents from the system |
| guide lead | الخطوات الأولى من دليل «محادثات واتساب: الرد على أولياء الأمور من النظام» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “WhatsApp chats: answering parents from the system” guide in the help center, numbered as in the pictures. |
| tab `help.whatsapp-chat.step1` | القائمة والتصفية — **1. الكل، وغير المقروءة، والمسندة إليّ** — تصل الرسائل الجديدة فور إرسالها، مع البحث باسم الطالب أو رقم المحمول. | The list and filters — **1. All, unread, assigned to me** — New messages arrive as they are sent, with search by student name or mobile number. |
| tab `help.whatsapp-chat.step2` | الرد والمرفقات — **2 و3. «اكتب رسالة» أو «إرفاق ملف»** — يرد الفريق برقم المركز، ويرسل صورة أو مستندًا مع تعليق. | Reply and attach — **2–3. “Type a message” or “Attach a file”** — The team answers with the center’s number, and sends a photo or a document with a caption. |
| tab `help.whatsapp-chat.step3` | نافذة الرد — **4. 24 ساعة، ثم قالب معتمد** — بعد انتهاء النافذة تتابع المحادثة بقالب اعتمدته Meta. | The reply window — **4. 24 hours, then an approved template** — Once the window closes, the conversation continues with a template Meta approved. |
| tab `help.whatsapp-chat.step5` | الإسناد والإغلاق — **5 و6. فريق يعمل معًا** — أسند المحادثة إلى زميل، وأغلقها بعد إنهائها. | Assign and close — **5–6. A team working together** — Assign the conversation to a colleague, and close it once it is done. |

### `/features/center-website`

| Key | AR | EN |
|---|---|---|
| lead | موقع المركز كما يراه الزوار على الكمبيوتر والهاتف، ومحرر الصفحات، وطلبات الالتحاق، كما تظهر في ECMS Pro. | The center’s site as visitors see it on a computer and a phone, the page editor and the inquiries, as they look in ECMS Pro. |
| `feat.center-website.public` (desk) | **موقع مركزك كما يراه الزوار** — تصميم «أكاديمي» باسم المركز وشعاره، وزرا «سجّل الآن» و«تعرّف على المجموعات»، والمجموعات المتاحة بمواعيدها. | **Your center’s site as visitors see it** — The “Academic” design with the center’s name and logo, the “Register now” and “See our courses” buttons, and the courses available with their times. |
| `feat.center-website.editor` (desk, loop `clip.website-publish`) | **تحرير ونشر بنفسك** — اختر قسمًا وعدّله بجوار معاينة حية، ثم اضغط «نشر» فيظهر التعديل للزوار. | **Edit and publish yourself** — Pick a section and edit it beside a live preview, then press “Publish” and visitors see the change. |
| `feat.center-website.courses` (desk) | **المجموعات ومواعيدها تتحدث وحدها** — صفحة المجموعات الدراسية تأخذ المادة والصف والمدرس والمواعيد من النظام، وتعرض الرسوم إن أردت، وحالة الأماكن دون أعداد. | **Courses and schedules that update themselves** — The courses page takes the subject, grade, teacher and times from the system, shows the fee if you want, and the seat status without numbers. |
| `feat.center-website.inquiries` (desk) | **طلبات الالتحاق تصل إليك** — كل طلب من نموذج الموقع بنوعه وحالته واسم الطالب ورقم المحمول والصف، وتفتح منه بضغطة نموذج الطالب ببياناته. | **Inquiries reach you** — Every request from the site’s form with its kind, status, the student’s name, mobile number and grade, and one tap opens the student form with its details. |
| `feat.center-website.public` (phone) | **على هاتف ولي الأمر** — الموقع نفسه على الهاتف، بقائمة مختصرة وزر «سجّل الآن». | **On a parent’s phone** — The same site on a phone, with a compact menu and the “Register now” button. |
| guide | إنشاء موقع المركز ونشره | Build and publish your center’s website |
| guide lead | الخطوات الأولى من دليل «إنشاء موقع المركز ونشره» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Build and publish your center’s website” guide in the help center, numbered as in the pictures. |
| tab `help.center-website.step1` | الموقع المبدئي — **1. صفحات جاهزة مسودات** — يجد كل مركز جديد صفحات موقعه المبدئي جاهزة، ولا يظهر شيء للزوار حتى تنشره. | The starter site — **1. Pages ready as drafts** — Every new center finds its starter pages ready, and nothing shows to visitors until you publish it. |
| tab `help.center-website.step2` | التصميم — **2. أربعة تصاميم، ثم الألوان والخط** — ويتحقق النظام من أن النصوص واضحة ومقروءة على الألوان التي تختارها. | The design — **2. Four designs, then colors and font** — The system checks that text stays clear and readable on the colors you pick. |
| tab `help.center-website.step3` | الصفحات — **3. حالة نشر كل صفحة** — افتح أي صفحة وحرّرها، ثم انشرها. | The pages — **3. Each page’s publishing status** — Open any page, edit it, then publish it. |
| tab `help.center-website.step7` | النشر — **7. «نشر الموقع»** — بعد التفعيل والنشر يفتح رابط مركزك موقعه للزوار، ويدخل فريقك من /admin. | Publishing — **7. “Publish the site”** — Once turned on and published, your center’s address opens its website, and your team signs in at /admin. |

### `/features/portal`

| Key | AR | EN |
|---|---|---|
| lead | البوابة على هاتف ولي الأمر، وإعداداتها، وتبويب «البوابة» في صفحة الطالب، كما تظهر في ECMS Pro. | The portal on a parent’s phone, its settings and the student page’s “Portal” tab, as they look in ECMS Pro. |
| `feat.portal.home-phone` (phone, loop `clip.portal-signin`) | **دخول برقم المحمول** — يُدخل ولي الأمر رقم محموله ورمز التحقق الذي يصله، ثم يختار ابنه من «الطلاب». | **Signing in with a mobile number** — The parent enters their mobile number and the verification code they receive, then picks their child under “Students”. |
| `feat.portal.student-phone` (phone) | **صفحة الطالب في البوابة** — نسبة الحضور والحصة القادمة، ثم الحضور والتسميع والواجب والاختبارات المنشورة والمواعيد، والمستحقات إن فعّلها المركز. | **A student in the portal** — The attendance rate and the next session, then attendance, recitation, homework, published exams and the schedule, and dues if the center turns them on. |
| `feat.portal.settings` (desk) | **المركز يقرر** — من يدخل، وما يظهر، وحالات الطلاب المسموح بها، ورمز التحقق وحده اليومي، في صفحة واحدة. | **The center decides** — Who signs in, what shows, the allowed student statuses, and the verification code with its daily limit, on one page. |
| `feat.portal.student-tab` (desk) | **رابط دخول لكل رقم** — من تبويب «البوابة» في صفحة الطالب ترى الأرقام المسموح لها، وترسل رابط دخول صالحًا 24 ساعة ولمرة واحدة. | **A sign-in link for each number** — On the student page’s “Portal” tab you see the numbers allowed in, and send a sign-in link valid for 24 hours and one use. |
| `feat.portal.learning-tab` (phone) | **«التعلّم» على هاتف ولي الأمر** — في «باقة التعلّم»: تقدّم الابن في كل مقرر بعدد الدروس المكتملة وآخر نشاط، ونتائج اختباراته الإلكترونية. | **“Learning” on a parent’s phone** — In the Learning plan: the child’s progress in each course, with the lessons completed and the last activity, and their online quiz results. |
| guide | تفعيل بوابة الطلاب وأولياء الأمور | Turn on the student and guardian portal |
| guide lead | الخطوات الأولى من دليل «تفعيل بوابة الطلاب وأولياء الأمور» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Turn on the student and guardian portal” guide in the help center, numbered as in the pictures. |
| tab `help.portal.step1` | الإشعار — **1. يقبل مالك المركز الإشعار** — من «إعدادات المركز» ← «بوابة الطلاب وأولياء الأمور». | The notice — **1. The owner accepts the notice** — Under “Center settings” → “Student & guardian portal”. |
| tab `help.portal.step2` | من يدخل وما يظهر — **2 و3. أولياء الأمور، والأقسام** — والطلاب الأكبر سنًا إن أردت، والمستحقات فقط إن فعّلتها. | Who and what — **2–3. Guardians, and the sections** — Older students if you want, and dues only if you turn them on. |
| tab `help.portal.step3` | رمز التحقق — **4. عبر واتساب، وحد يومي** — ثم «تفعيل البوابة»، وشارك رابطها مع أولياء الأمور. | The verification code — **4. On WhatsApp, with a daily limit** — Then “Enable the portal”, and share its link with parents. |
| tab `help.portal.step9` | رابط الدخول — **5. «إرسال رابط الدخول»** — لمن لا يستخدم واتساب: رابط برمز QR يمكن طباعته. | The sign-in link — **5. “Send login link”** — For parents who do not use WhatsApp: a link with a QR code that can be printed. |

### `/features/lms`

| Key | AR | EN |
|---|---|---|
| lead | ربط الدورات بالصفوف واشتراكات المنصة، كما تظهر في ECMS Pro. | Mapping courses to grades and the platform enrollments, as they look in ECMS Pro. |
| `feat.lms.mapping` (desk) | **دورة لكل صف في كل شهر** — جدول الصفوف والشهور: اختر في كل خانة دورة الشهر على منصتك، أو «بدون دورة». | **A course per grade, per month** — A grid of grades and months: pick the month’s course on your platform in every cell, or “No course”. |
| `feat.lms.subscriptions` (desk) | **اشتراكات المنصة** — حالة اشتراك كل طالب في دورة شهره: مشترك، أو قيد المزامنة، أو تحتاج متابعة، مع إعادة المحاولة. | **Platform enrollments** — Every student’s enrollment in the month’s course: subscribed, syncing or needing attention, with a retry. |
| guide | ربط المنصة التعليمية | Connecting your learning platform |
| guide lead | الخطوات الأولى من دليل «ربط المنصة التعليمية» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Connecting your learning platform” guide in the help center, numbered as in the pictures. |
| tab `help.learning-platform.step1` | المفتاحان والاختبار — **1 و2. مفاتيح منصتك** — المفتاح العام والمفتاح السري، ثم «اختبار الاتصال». | Keys and test — **1–2. Your platform keys** — The public and secret keys, then “Test connection”. |
| tab `help.learning-platform.step2` | الموقع وشهر البدء — **3 و4. الموقع التعليمي وشهر بدء المزامنة** — الشهور السابقة لا تُرسل إلى المنصة. | Site and first month — **3–4. The learning site and the first month** — Earlier months are never sent to the platform. |
| tab `help.learning-platform.step3` | ربط الدورات — **5. دورة الشهر لكل صف** — ويمكنك تخصيص دورة لمادة بعينها. | Map the courses — **5. The month’s course for each grade** — You can also set a course for a single subject. |
| tab `help.learning-platform.step5` | المتابعة — **7. «تحتاج متابعة»** — لما يحتاج إلى تدخل: لا توجد دورة مرتبطة، أو لا يوجد حساب على المنصة. | Follow up — **7. “Needs attention”** — For what needs a hand: no course mapped, or no platform account. |

### `/features/roles`

| Key | AR | EN |
|---|---|---|
| lead | مستخدمو المركز وأدوارهم، وصلاحيات كل دور، وما يراه المدرس، كما تظهر في ECMS Pro. | The center’s users and their roles, each role’s permissions and what a teacher sees, as they look in ECMS Pro. |
| `feat.roles.users` (desk) | **مستخدمو المركز** — كل مستخدم برقم محموله وآخر دخول له وحالة حسابه، وحساب مستقل لكل شاشة استقبال ولجهاز الحضور الذاتي. | **The center’s users** — Every user with their mobile number, last sign-in and account status, and an account of its own for each reception screen and the self check-in device. |
| `feat.roles.roles` (desk) | **صلاحيات كل دور** — لكل دور: العرض والإضافة والتعديل والحذف والاستيراد والتصدير لكل شاشة، وصلاحيات خاصة مثل التحصيل والاسترداد. | **Each role’s permissions** — For every role: view, add, edit, delete, import and export on each screen, plus special permissions such as collecting payments and refunds. |
| `feat.roles.teacher-view` (desk) | **ما يراه المدرس** — حصصه وطلابه ونسبة حضورهم، وقائمة جانبية مختصرة، دون أي مبلغ. | **What a teacher sees** — Their sessions, their students and the attendance rate, with a short side menu and no amounts. |
| `feat.roles.special` (desk) | **الصلاحيات الخاصة** — صلاحيات دور السكرتير الخاصة، ومنها الموقع الإلكتروني والبوابة وواتساب للأعمال ومحادثات واتساب والتعلّم. | **Special permissions** — The secretary role’s special permissions, among them the website, the portal, WhatsApp Business, WhatsApp chats and learning. |
| guide | المستخدمون والأدوار والصلاحيات | Users, roles and permissions |
| guide lead | الخطوات الأولى من دليل «المستخدمون والأدوار والصلاحيات» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Users, roles and permissions” guide in the help center, numbered as in the pictures. |
| tab `help.users-and-roles.step1` | المستخدمون — **1. «مستخدم جديد»** — من «إعدادات المركز» ← «المستخدمون». | Users — **1. “New user”** — Under “Center settings” → “Users”. |
| tab `help.users-and-roles.step2` | أضف المستخدم — **2. الاسم ورقم المحمول والأدوار** — تظهر كلمة المرور مرة واحدة لترسلها إليه. | Add the user — **2. Name, mobile and roles** — The password is shown once for you to send them. |
| tab `help.users-and-roles.step3` | الصلاحيات — **3. صلاحيات كل شاشة** — ويمكنك إنشاء دور جديد. | Permissions — **3. Permissions per screen** — You can also create a new role. |
| tab `help.users-and-roles.step4` | حساب المدرس — **4. دون أي مبالغ** — لا يرى المدرس المستحقات أو المدفوعات في أي شاشة. | A teacher’s account — **4. With no amounts** — Teachers never see dues or payments on any screen. |

### `/features/import-export`

| Key | AR | EN |
|---|---|---|
| lead | استيراد الطلاب من إكسل، وقائمة الطلاب على الكمبيوتر والهاتف، والتصدير، كما تظهر في ECMS Pro. | Importing students from Excel, the students list on a computer and a phone, and exporting, as they look in ECMS Pro. |
| `help.import-students.step3` (desk, loop `clip.import`) | **الاستيراد من إكسل** — ارفع الملف، واربط أعمدته، وراجع الصفوف السليمة والتي بها أخطاء، ثم استورد. لا يُحفظ شيء قبل المراجعة. | **Importing from Excel** — Upload the file, map its columns, review the valid rows and those with errors, then import. Nothing is saved before the review. |
| `feat.import-export.students` (desk) | **قائمة الطلاب** — الكود والصف ورقم المحمول والمستحق والحالة لكل طالب، مع البحث والتصفية والتجميع والمفضلة المحفوظة. | **The students list** — Each student’s code, grade, mobile number, amount due and status, with search, filters, grouping and saved favorites. |
| `feat.import-export.export` (desk) | **تصدير أي قائمة** — صدّر القائمة إلى ملف إكسل بالأعمدة التي تختارها، كما تراها بعد التصفية. | **Export any list** — Export the list to an Excel file with the columns you choose, as you see it after filtering. |
| `feat.import-export.students` (phone) | **القائمة على الهاتف** — القائمة نفسها على الهاتف، مع البحث والتصفية. | **The list on a phone** — The same list on a phone, with search and filters. |
| `feat.import-export.filters` (desk) | **التصفية والتجميع والمفضلة** — تصفية جاهزة مثل «متأخر في السداد» أو مخصصة، والتجميع حسب الصف أو الحالة أو غيرهما، و«حفظ البحث الحالي» في المفضلة. | **Filters, group by and favorites** — Ready-made filters such as “Overdue”, or custom ones, grouping by grade, status and more, and “Save current search” to your favorites. |
| `feat.import-export.groups` (desk) | **استيراد المجموعات أيضًا** — الخطوات الأربع نفسها للمجموعات واشتراكات الطلاب فيها وخطط الدفع والمدرسين والمواد والصفوف والقاعات، ولكل منها نموذج إكسل جاهز. | **Groups import too** — The same four steps for groups, enrollments, payment plans, teachers, subjects, grades and rooms, each with its own ready Excel template. |
| guide | استيراد الطلاب من ملف إكسل | Import students from Excel |
| guide lead | الخطوات الأولى من دليل «استيراد الطلاب من ملف إكسل» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Import students from Excel” guide in the help center, numbered as in the pictures. |
| tab `help.import-students.step1` | رفع الملف — **1. اسحب الملف أو اختره** — ملف إكسل أو CSV حتى 5 ميجابايت و10,000 صف، أو نزّل النموذج الجاهز أولًا. | Upload — **1. Drop the file or choose it** — An Excel or CSV file of up to 5 MB and 10,000 rows, or download the ready template first. |
| tab `help.import-students.step2` | ربط الأعمدة — **2. عمود في الملف ← حقل في النظام** — يربط النظام الأعمدة المعروفة تلقائيًا، ويقترح ربطًا لغيرها. | Map columns — **2. A column in the file → a field in the app** — Known columns are mapped automatically, and the others get a suggestion. |
| tab `help.import-students.step3` | المراجعة — **3. الصفوف السليمة والأخطاء** — ونزّل الأخطاء في ملف إكسل لتصحيحها. | Review — **3. Valid rows and errors** — Download the errors as an Excel file to fix them. |
| tab `help.import-students.step4` | الانتهاء — **4. تم الاستيراد** — ترى ما أُضيف وما حُدِّث وما تُخطّي. | Done — **4. The import is done** — You see what was added, updated and skipped. |

### `/features/center-address`

| Key | AR | EN |
|---|---|---|
| lead | رابط المركز الخاص ونطاقه، كما يظهران في ECMS Pro. | The center’s own address and its domain, as they look in ECMS Pro. |
| `feat.center-address.domain` (desk) | **رابطك ونطاقك** — رابط المركز الخاص على ecms.tadreb.live، وإضافة نطاقك والتحقق منه بسجلَّي DNS اللذين يظهران لك. | **Your address and your domain** — The center’s own address on ecms.tadreb.live, and adding your domain and verifying it with the two DNS records shown to you. |
| `feat.center-address.dns` (desk) | **سجلات DNS جاهزة للنسخ** — نطاق بانتظار التحقق: سجل TXT يثبت ملكيتك، وسجل CNAME يوجّه النطاق إلى رابط المركز، ولكل قيمة زر نسخ، ثم «تحقق». | **DNS records ready to copy** — A domain waiting to be verified: a TXT record that proves it is yours and a CNAME record that points it to the center address, each value with a copy button, then “Verify”. |
| guide | رابط المركز والنطاق الخاص | The center link and your own domain |
| guide lead | الخطوات الأولى من دليل «رابط المركز والنطاق الخاص» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “The center link and your own domain” guide in the help center, numbered as in the pictures. |
| tab `help.center-domain.step1` | الرابط والنطاق — **1 و2. «إعدادات المركز» ← «النطاق»** — رابط مركزك متاح دائمًا ولا يتغير، وتكتب نطاقك في «إضافة نطاق» ثم «إضافة». | Link and domain — **1–2. “Center settings” → “Domain”** — Your center link is always there and never changes; type your domain in “Add domain”, then “Add”. |
| tab `help.center-domain.step2` | سجلا DNS — **3 و4. سجل TXT وسجل CNAME** — أنشئهما في لوحة تحكم DNS كما يظهران لك، ولكل قيمة زر نسخ. | Two DNS records — **3–4. A TXT and a CNAME record** — Create them in your DNS control panel as they are shown to you; each value has a copy button. |
| tab `help.center-domain.step3` | التحقق — **5. «تحقق»** — بعد حفظ السجلين، وقد يستغرق ذلك حتى ساعة، ثم يُفتح المركز على نطاقك بـ https تلقائيًا. | Verify — **5. “Verify”** — Once both records are saved, which can take up to an hour; then the center opens on your domain over https by itself. |

### `/features/learning` (Phase 10, S6)

| Key | AR | EN |
|---|---|---|
| lead | المقرر بوحداته ودروسه، والدرس النصي بمعادلاته، والاختبارات، ودروس الفيديو المحمي، وما يراه الطالب في بوابة المركز، كما تظهر في ECMS Pro. | A course with its units and lessons, a text lesson with its formulas, the quizzes, protected video lessons and what the student sees in the center’s portal, as they look in ECMS Pro. |
| `feat.learning.course` (desk) | **مقرر بوحداته ودروسه** — المقرر وحدات، وكل وحدة دروس: دروس نصية، ومحاضرات فيديو، وملفات PDF، واختبارات إلكترونية، ولكل درس حالته: منشور أو مسودة. | **A course with its units and lessons** — A course is made of units, and each unit of lessons: text lessons, video lectures, PDF files and online quizzes, each with its state, published or draft. |
| ✓ | المدرس وعدد الدروس المنشورة وعدد المتعلمين في رأس المقرر. | The teacher, the published lessons and the number of learners at the top of the course. |
| ✓ | تحدد من يدرس المقرر: كل الطلاب، أو مجموعة، أو صف دراسي، أو من دفع الشهر. | You choose who studies the course: every student, a group, a grade, or those who paid the month. |
| `feat.learning.text-lesson` (phone) | **درس نصي بمعادلاته** — دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية، يقرؤها الطالب على هاتفه، ثم يضغط «تم» عند إنهاء الدرس. | **A text lesson with its formulas** — Text lessons with math, physics and chemistry formulas, read by the student on their phone, who then taps “Done” at the end of the lesson. |
| `feat.learning.quiz-builder` (desk) | **اختبار من بنك الأسئلة** — اختر أسئلة الاختبار من بنك الأسئلة أو اسحبها منه عشوائيًا، وحدد مدته وعدد المحاولات وما يراه الطالب بعد التسليم. | **A quiz from the question bank** — Pick the quiz’s questions from the question bank or draw them from it at random, and set its duration, the attempts and what the student sees after submitting. |
| `feat.learning.quiz-take` (phone) | **الطالب يحل الاختبار على هاتفه** — سؤال واحد في كل صفحة والوقت المتبقي ظاهر، ويُصحَّح الاختبار تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس. | **The student takes the quiz on their phone** — One question per page with the time left shown; the quiz is graded automatically, except essays, which the teacher grades. |
| `feat.learning.video-processing` (desk) | **ارفع فيديو الدرس بنفسك** — ارفع الفيديو من صفحة الدرس، فيُعالَج على خوادم المنصة وتظهر مرحلة المعالجة ونسبتها، ثم يصبح جاهزًا للنشر. | **Upload the lesson video yourself** — Upload the video on the lesson page: it is processed on the platform’s servers, with the processing stage and its progress shown, then it is ready to publish. |
| `feat.learning.player` (phone, loop `clip.learn-player`) | **المشغّل المحمي** — يشاهد الطالب المحاضرة في بوابة المركز بمشغّل محمي: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو. | **The protected player** — The student watches the lecture in the center’s portal in a protected player: encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video. |
| `feat.learning.portal` (phone) | **«التعلّم» في بوابة الطالب** — يدخل الطالب برقم محموله أو بكود الطالب ورقمه السري، فيجد مقرراته ونسبة تقدمه في كل مقرر، ويتابع من حيث توقف. | **“Learning” in the student’s portal** — The student signs in with their mobile number or with their student code and PIN, finds their courses and their progress in each, and continues where they stopped. |
| `feat.learning.storage` (desk) | **مساحة التعلّم في «باقتك»** — المساحة المستخدمة من ملفات التعلّم أمامك في صفحة «اشتراك المركز»: 5 جيجابايت في «باقة التعلّم»، وتزيدها حزم «مساحة تعلّم إضافية 5 جيجابايت». | **The learning storage in “Your plan”** — The learning storage used shows on the “Center subscription” page: 5 GB in the Learning plan, raised by packs of “Extra learning storage 5 GB”. |
| tools title | أدوات المدرس | The teacher’s tools |
| tools lead | بنك الأسئلة بأنواعه، والاختبار على الورق، وتحليل الأسئلة، والمحاولات والتصحيح، وبطاقات الدخول، وإعدادات التعلّم، كما تظهر في ECMS Pro. | The question bank and its types, the quiz on paper, item analysis, attempts and grading, the sign-in slips and the learning settings, as they look in ECMS Pro. |
| `feat.learning.question-types` (desk) | **تسعة أنواع من الأسئلة** — سؤال جديد في بنك الأسئلة: اختر نوعه، ولكل نوع وصف قصير، ثم اكتب نصه بالأدوات نفسها التي في الدروس: المعادلات والرموز والصور والرسوم. | **Nine question types** — A new question in the bank: pick its type, each with a short description, then write its text with the same tools as in lessons: equations, symbols, pictures and diagrams. |
| `feat.learning.bank` (desk) | **بنك الأسئلة** — كل سؤال بنوعه وصعوبته ونسخته وعدد الاختبارات التي يُستخدم فيها، مع البحث والتصفية، و«استيراد من Word» و«استيراد من Excel» و«تصدير إلى Excel». | **The question bank** — Every question with its type, difficulty, version and the number of quizzes it is used in, with search and filters, “Import from Word”, “Import from Excel” and “Export to Excel”. |
| `feat.learning.print` (desk) | **الاختبار على الورق** — «نموذج A» أو «نموذج B» بشعار المركز وزمن الاختبار ودرجة كل سؤال، ومعه «مفتاح الإجابة» و«ورقة الإجابة» إن أردت. | **The quiz on paper** — “Form A” or “Form B” with the center’s logo, the quiz’s time and each question’s points, with the “Answer key” and the “Answer sheet” if you want them. |
| `feat.learning.answer-sheet` (desk) | **ورقة الإجابة** — دائرة لكل اختيار يظللها الطالب، وخانتا اسمه وكوده، والأسئلة المكتوبة يُجاب عنها في ورقة الأسئلة. | **The answer sheet** — A bubble for each choice for the student to fill in, boxes for their name and code, and the written questions answered on the question paper. |
| `feat.learning.analysis` (desk) | **تحليل الأسئلة** — لكل سؤال نسبة الإجابة الصحيحة ومعامل التمييز وتوزيع الاختيارات، وتنبيهات مثل «صعب جدًا»، وتنبيه بأن النتائج تقريبية حين تقل المحاولات عن 30. | **Item analysis** — Each question’s share of correct answers, discrimination and how the choices were picked, flags such as “Too hard”, and a note that the results are approximate under 30 attempts. |
| `feat.learning.attempts` (desk) | **المحاولات والتصحيح** — كل محاولة بدرجتها ومؤشراتها، وإجابات الطالب سؤالًا سؤالًا مع «تعديل الدرجة»، و«إعادة التصحيح» و«تصدير إلى Excel». | **Attempts and grading** — Every attempt with its score and signals, the student’s answers question by question with “Change the score”, and “Regrade” and “Export to Excel”. |
| `feat.learning.pin-slips` (desk) | **بطاقات الدخول** — لكل طالب بطاقة باسم المركز واسمه وكوده ورقمه السري، ورمز QR يفتح صفحة الدخول دون الرقم السري. | **Sign-in slips** — A slip for each student with the center’s name, their name, code and PIN, and a QR code that opens the sign-in page without the PIN. |
| `feat.learning.settings` (desk) | **إعدادات التعلّم** — كيف يدخل الطالب بنفسه، وهل يفتح ولي الأمر الدروس، وحالات الطلاب التي تبقى لها الإتاحة، وتسجيل نتائج الاختبارات الإلكترونية في «الاختبارات». | **Learning settings** — How students sign in themselves, whether guardians open lessons, which student statuses keep access, and recording online quiz results in “Exams”. |

### `/features/dashboard` (Phase 11)

| Key | AR | EN |
|---|---|---|
| lead | الصفحة الرئيسية على الكمبيوتر والهاتف، وقائمة «ابدأ مركزك خطوة بخطوة» والجولة الإرشادية، والإشعارات والإعلانات، وما يراه المدرس، كما تظهر في ECMS Pro. | The home page on a computer and a phone, the step-by-step start list and the guided tours, notifications and announcements, and what a teacher sees, as they look in ECMS Pro. |
| `feat.dashboard.home` (desk, loop `clip.dashboard`) | **صورة مركزك اليوم** — المؤشرات في أعلى الصفحة، ثم حصص اليوم بحالاتها وعدد الحاضرين في كل حصة، وأكثر الطلاب تأخرًا في السداد. ومن الحصة الجارية الآن إلى كشفها بضغطة. | **Your center today** — The figures at the top, then today’s sessions with their status and how many are present in each, and the students most behind on fees. From the session running now to its register in one click. |
| ✓ | «تسجيل الحضور» بجوار كل حصة. | “Take attendance” beside every session. |
| ✓ | «تحصيل» بجوار كل طالب متأخر في السداد. | “Collect” beside every student behind on fees. |
| `help.create-your-center.step4` (desk) | **ابدأ مركزك خطوة بخطوة** — على الصفحة الرئيسية لمركز جديد سبع خطوات: الشعار، وأول مدرس، والمجموعة وحصصها، والطلاب، والبطاقات، وأول حضور، وأول تحصيل. وتكتمل كل خطوة وحدها حين يجد النظام بياناتها، وبجوار كل خطوة «أرني كيف». | **Set up your center step by step** — Seven steps on a new center’s home page: the logo, the first teacher, a group and its sessions, the students, the cards, the first attendance and the first payment. Each step ticks itself once the system finds its data, with “Show me how” beside it. |
| `help.guided-tours.step2` (desk) | **جولة في كل شاشة** — أول مرة تفتح شاشة تشرحها جولة قصيرة خطوة بخطوة، وزر «؟» في أعلى الصفحة يعيدها متى شئت. | **A tour of every screen** — The first time you open a screen, a short tour explains it step by step, and the “?” button at the top replays it whenever you like. |
| `feat.dashboard.bell` (desk) | **الإشعارات لحظة وقوعها** — جرس الإشعارات بعدد غير المقروءة: ملخص الغائبين بعد الحصة، وطلبات الالتحاق الجديدة، وما يخص اشتراك المركز، مع «تحديد الكل كمقروء» و«عرض كل الإشعارات». | **Notifications as they happen** — The bell with the unread count: the absence summary after a session, new website inquiries and news about the center’s subscription, with “Mark all as read” and “View all notifications”. |
| `feat.dashboard.announcements` (desk) | **إعلان إلى فريقك** — عنوان ونص، ثم «كل المستخدمين» أو «أدوار محددة»، و«إرسال». وتحت النموذج الإعلانات السابقة بمرسلها وعدد من قرأها. | **An announcement to your team** — A title and a message, then “All users” or “Selected roles”, and “Send”. Under the form, the earlier announcements with their sender and how many read them. |
| `feat.roles.teacher-view` (desk) | **الصفحة الرئيسية للمدرس** — حصص مجموعاته ومؤشراتها فقط، وقائمة جانبية مختصرة، دون أي مبلغ. | **A teacher’s home page** — Only their own groups’ sessions and figures, a short side menu, and no amounts. |
| `feat.dashboard.home` (phone) | **من الهاتف** — الصفحة الرئيسية نفسها على الهاتف، بمؤشراتها وحصص اليوم. | **On a phone** — The same home page on a phone, with its figures and today’s sessions. |
| guide | الصفحة الرئيسية ومؤشراتها | The home page and its figures |
| guide lead | الخطوات الأولى من دليل «الصفحة الرئيسية ومؤشراتها» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “The home page and its figures” guide in the help center, numbered as in the pictures. |
| tab `help.dashboard.step1` | المؤشرات — **1. الطلاب والحصص والحضور والتحصيل** — الطلاب المستمرون، وحصص اليوم، ونسبة الحضور في آخر 7 أيام، وصافي المحصَّل هذا الشهر، والمتأخرات. | The figures — **1. Students, sessions, attendance, collections** — Active students, today’s sessions, the attendance rate over the last 7 days, net collected this month, and the overdue amount. |
| tab `help.dashboard.step2` | حصص اليوم — **2. انتهت، جارية الآن، قادمة** — لكل حصة عدد الحاضرين من المشتركين وزر «تسجيل الحضور». | Today’s sessions — **2. Finished, live now, upcoming** — Each session with how many of those enrolled are present, and a “Take attendance” button. |
| tab `help.dashboard.step3` | المتأخرون — **3. أكثر الطلاب تأخرًا في السداد** — بالمبلغ المتأخر ورقم المحمول والكود، وزر «تحصيل» بجوار كل طالب. | Overdue students — **3. The students most behind on fees** — With the overdue amount, mobile number and code, and a “Collect” button beside each. |
| tab `help.dashboard.step4` | الاختصارات — **4. أكثر الأعمال تكرارًا بضغطة** — «تحصيل» و«طالب جديد» و«استيراد طلاب» و«تسجيل الحضور». | The shortcuts — **4. The most frequent tasks in one tap** — “Collect”, “New student”, “Import students” and “Take attendance”. |

### `/features/groups-schedules` (Phase 11)

| Key | AR | EN |
|---|---|---|
| lead | قائمة المجموعات، وصفحة المجموعة ومواعيدها الأسبوعية، والحصص، والمدرسون والصفوف الدراسية، كما تظهر في ECMS Pro. | The groups list, a group’s page and weekly schedule, the sessions, the teachers and the grades, as they look in ECMS Pro. |
| `feat.groups-schedules.list` (desk) | **كل المجموعات في قائمة** — كل مجموعة بكودها واسمها ومادتها ومدرسها وصفها وعدد المشتركين فيها وقيمتها وحالتها، مع البحث والتصفية، ومنها «بها أماكن متاحة» و«مجموعاتي». | **Every group in one list** — Each group with its code, name, subject, teacher, grade, enrolled students, fee and status, with search and filters such as “Has seats” and “My groups”. |
| `feat.groups-schedules.group` (desk) | **صفحة المجموعة** — الأماكن المشغولة من السعة، و«توليد الحصص» و«تسجيل طلاب» و«طباعة بطاقات الطلاب»، ثم بيانات المجموعة، وتحتها تبويبات الطلاب المشتركين والحصص القادمة والاختبارات. | **A group’s page** — The seats taken out of the capacity, “Generate sessions”, “Enroll students” and “Print student cards”, then the group’s details, with the enrolled students, upcoming sessions and exams tabs below. |
| `feat.groups-schedules.schedule` (desk) | **مواعيد المجموعة الأسبوعية** — لكل موعد يومه ووقت بدايته ونهايته ومدته، وفوقها المواعيد كلها في سطر واحد، ثم تاريخ البداية وخطة الدفع. | **The group’s weekly schedule** — Each slot with its day, start and end time and length, all of them summed up in one line above, then the start date and the payment plan. |
| `feat.groups-schedules.sessions` (desk) | **الحصص** — كل حصة بمجموعتها وتاريخها ووقتها وحالتها ورقمها وعنوان درسها وعدد الحاضرين والغائبين، والحصة الملغاة ظاهرة بحالتها. | **Sessions** — Every session with its group, date, time, status, lesson number and title and its present and absent counts; a cancelled session shows as such. |
| `feat.groups-schedules.teachers` (desk) | **المدرسون** — المدرسون بأكوادهم وألقابهم ورقم المحمول، وتستوردهم من إكسل أو تضيفهم من «جديد». | **Teachers** — The teachers with their codes, titles and mobile numbers, imported from Excel or added with “New”. |
| `feat.groups-schedules.grades` (desk) | **الصفوف الدراسية** — الصفوف من رياض الأطفال إلى الثالث الثانوي، ولكل صف اسمه المختصر ومرحلته. | **Grades** — The grades from kindergarten to Secondary 3, each with its short name and stage. |
| `feat.groups-schedules.list` (phone) | **من الهاتف** — قائمة المجموعات على الهاتف، بقيمة كل مجموعة وحالتها. | **On a phone** — The groups list on a phone, with each group’s fee and status. |
| guide | إعداد المجموعات والمواعيد | Set up groups and schedules |
| guide lead | الخطوات الأولى من دليل «إعداد المجموعات والمواعيد» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Set up groups and schedules” guide in the help center, numbered as in the pictures. |
| tab `help.groups-and-schedules.step1` | أنشئ المجموعة — **1. «جديد» في قائمة المجموعات** — ثم الاسم والمادة والمدرس والصف والسعة، والقاعة إن أردت. | Create the group — **1. “New” on the groups list** — Then its name, subject, teacher, grade and capacity, and the room if you like. |
| tab `help.groups-and-schedules.step2` | المواعيد — **2. يوم ووقت لكل موعد** — ثم تاريخ البداية وخطة الدفع، واحفظ: تُنشأ حصص المجموعة النشطة تلقائيًا. | The schedule — **2. A day and a time for every slot** — Then the start date and the payment plan, and save: an active group’s sessions are created automatically. |
| tab `help.groups-and-schedules.step3` | الطلاب والحصص — **3 و4. «تسجيل طلاب» و«توليد الحصص»** — وبجوارهما الأماكن المشغولة من السعة. | Students and sessions — **3–4. “Enroll students” and “Generate sessions”** — Beside them, the seats taken out of the capacity. |
| tab `help.groups-and-schedules.step5` | الحصص القادمة — **4. حصص المجموعة بعد التوليد** — كل حصة بتاريخها ووقتها وحالتها، وتظهر في «تسجيل الحضور» يوم موعدها. | Upcoming sessions — **4. The group’s sessions, once generated** — Each with its date, time and status, and under “Take attendance” on its day. |

### `/features/students` (Phase 11)

| Key | AR | EN |
|---|---|---|
| lead | صفحة الطالب وتبويباتها على الكمبيوتر والهاتف، كما تظهر في ECMS Pro. | The student page and its tabs on a computer and a phone, as they look in ECMS Pro. |
| `feat.students.profile` (desk) | **صفحة الطالب** — الكود والحالة وعدد المجموعات ونسبة الحضور والمستحق في الرأس، ثم التبويبات، وأولها «البيانات الأساسية» بالاسم ورقم المحمول والصف والشعبة والمدرسة. | **The student page** — The code, status, number of groups, attendance rate and amount due at the top, then the tabs, starting with Basic info: name, mobile, grade, track and school. |
| `feat.students.guardian` (desk) | **ولي الأمر** — اسم ولي الأمر ورقم محموله وصلة القرابة، وإلى رقمه تُرسل رسائل الغياب والمستحقات. | **The guardian** — The guardian’s name, mobile number and relation; absence and dues messages go to that number. |
| `feat.students.groups` (desk) | **مجموعات الطالب** — كل اشتراك بمجموعته ومدرسه وحالته وتاريخ بدايته، و«إضافة إلى مجموعة». | **The student’s groups** — Each enrollment with its group, teacher, status and start date, and “Add to a group”. |
| `feat.students.attendance` (desk) | **حضور الطالب** — عدد كل حالة ونسبة الحضور، ثم كل حصة بتاريخها ومجموعتها وحالتها. | **The student’s attendance** — Each status counted and the attendance rate, then every session with its date, group and status. |
| `feat.students.marks` (desk) | **درجات الطالب** — نتائج كل مادة والاختبارات، و«رابط النتائج» الخاص بالطالب. | **The student’s marks** — The results of each subject, the exams, and the student’s own results link. |
| `feat.payments.student` (desk) | **خطة الدفع والمدفوعات** — المستحق حتى اليوم والمتأخرات والرصيد، وخطة الدفع والأقساط بحالاتها وسجل المدفوعات. | **Plan & payments** — Due until today, overdue and credit, the payment plan, the installments with their status and the payment history. |
| `feat.students.profile` (phone) | **من الهاتف** — صفحة الطالب نفسها على الهاتف. | **On a phone** — The same student page on a phone. |
| guide | صفحة الطالب وتبويباتها وتسجيله في المجموعات | The student page, its tabs and enrollments |
| guide lead | الخطوات الأولى من دليل «صفحة الطالب وتبويباتها وتسجيله في المجموعات» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “The student page, its tabs and enrollments” guide in the help center, numbered as in the pictures. |
| tab `help.student-page.step1` | أعلى الصفحة — **1 و2. الاسم والكود والحالة ومربعات سريعة** — عدد المجموعات ونسبة الحضور والمستحق، و«طباعة بطاقة الطالب»، وتحتها «البيانات الأساسية». | The top of the page — **1–2. Name, code, status and quick boxes** — Groups, attendance rate and amount due, “Print student card”, and Basic info below. |
| tab `help.student-page.step3` | المجموعات — **4. «إضافة إلى مجموعة»** — مجموعات الطالب بمدرسيها، وحالة كل اشتراك وتاريخ بدايته. | Groups — **4. “Add to group”** — The student’s groups with their teachers, and each enrollment’s status and start date. |
| tab `help.student-page.step4` | التسجيل — **4. المجموعة والأماكن المتاحة** — وإذا اكتملت المجموعة: «إضافته إلى قائمة الانتظار». | Enrolling — **4. The group and its free seats** — If the group is full: “Add to the waitlist”. |
| tab `help.student-page.step8` | البوابة — **8. الأرقام التي تدخل البوابة** — رقما ولي الأمر والطالب، و«إضافة رقم محمول إضافي» حتى 4، و«إرسال رابط الدخول» لكل رقم. | Portal — **8. The numbers that sign in to the portal** — The guardian’s and the student’s mobile, “Add an extra mobile number” (up to 4), and “Send login link” for each. |

### `/features/books` (2026-10-29)

| Key | AR | EN |
|---|---|---|
| lead | الأصناف وملصقاتها، واستلام البضاعة، وتبويب «الكتب» والبيع السريع في شاشة الاستقبال، والطلبات والتقارير، و«كتبي» في البوابة، كما تظهر في ECMS Pro. | The items and their labels, receiving goods, the reception screen’s Books tab and quick sales, orders and reports, and “My books” in the portal, as they look in ECMS Pro. |
| `feat.books.items` (desk) | **كل الأصناف في قائمة** — الكتب والمذكرات بأكوادها وأنواعها ورموزها الشريطية وأسعارها وأرصدتها، والمجاني منها للمشتركين، مع البحث والتصفية والتصدير. | **Every item in one list** — Books and handouts with their codes, kinds, barcodes, prices and stock, and which are free for enrolled students, with search, filters and export. |
| `feat.books.labels` (desk) | **ملصقات برموزها الشريطية** — ورقة A4 من 24 ملصقًا، أو ملصق واحد على طابعة ملصقات، باسم الصنف وسعره ورمزه الشريطي. | **Labels with their barcodes** — An A4 sheet of 24 labels, or one label at a time on a label printer, with the item’s name, price and barcode. |
| `feat.books.receive` (desk) | **استلام بضاعة** — امسح كل نسخة أو ابحث عن الصنف، واكتب الكمية وتكلفة الوحدة ورقم فاتورة المورد، ثم احفظ الإذن فيزيد الرصيد فورًا. | **Receive goods** — Scan each copy or search for the item, enter the quantity, the unit cost and the supplier invoice number, then save the receipt and the stock goes up at once. |
| `feat.books.pos` (desk) | **تبويب «الكتب» في شاشة الاستقبال** — بعد مسح بطاقة الطالب: نسخه المجانية المستحقة، وطلباته الجاهزة بزر «تسليم»، وأصناف مجموعاته بأسعارها والمتاح منها، ثم «تحصيل وطباعة». | **The Books tab of the reception screen** — After the card scan: the student’s free copies due, their ready orders with a Hand over button, and their groups’ items with prices and stock, then “Collect and print”. |
| `feat.books.quick-sale` (desk) | **بيع سريع** — لمن يشتري من خارج المركز: اسمه ورقم محموله اختياريان، والأصناف الممسوحة، وإيصال بيع خاص. | **Quick sale** — For a buyer from outside the center: their name and mobile are optional, the scanned items, and a sale receipt of its own. |
| `feat.books.order` (desk) | **طلب جاهز للاستلام** — طلب مسبق حُجز له الصنف، و«إبلاغ بجاهزية الطلب» برسالة واتساب جاهزة لولي الأمر، و«تسليم» يُحصَّل عنده الثمن. | **An order ready for pickup** — A pre-order with its item reserved, “Notify: order ready” with a ready WhatsApp message to the guardian, and “Deliver”, where the price is collected. |
| `feat.books.reports` (desk) | **تقارير المبيعات والمخزون** — المباع والمجاني والمرتجع من كل صنف، والإيرادات والتكلفة وهامش الربح لمن يرى التقارير المالية، والمخزون وقيمته. | **Sales and stock reports** — The sold, free and returned copies of each item, the revenue, cost and margin for users who see the finance reports, and the stock and its value. |
| `feat.books.portal` (phone) | **«كتبي» على هاتف ولي الأمر** — طلبات الطالب بحالاتها والنسخ المجانية المستلمة، والأسعار فقط إذا أظهر المركز المستحقات. | **“My books” on a parent’s phone** — The student’s orders and their status and the free copies received, with prices only when the center shows dues. |
| guide | الكتب والمذكرات: الأصناف والرموز الشريطية والملصقات | Books and handouts: items, barcodes and labels |
| guide lead | الخطوات الأولى من دليل «الكتب والمذكرات: الأصناف والرموز الشريطية والملصقات» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Books and handouts: items, barcodes and labels” guide in the help center, numbered as in the pictures. |
| tab `help.books-and-handouts.step1` | الأصناف — **1. «جديد» في «الأصناف»** — تعرض القائمة كل صنف بنوعه ورمزه الشريطي وسعره ورصيده. | Items — **1. “New” on “Items”** — Each item with its kind, barcode, price and stock. |
| tab `help.books-and-handouts.step2` | الرمز الشريطي — **2. رقم ISBN أو EAN، أو رمز داخلي** — اسم الصنف ونوعه وسعره، ثم الرمز الشريطي المطبوع عليه إن وُجد. | The barcode — **2. An ISBN or EAN, or an internal code** — The item’s name, kind and price, then the barcode printed on it, if any. |
| tab `help.books-and-handouts.step3` | النسخة المجانية — **3. «نسخة مجانية للمشتركين»** — واربط الصنف بمجموعة أو مادة أو صف أو مدرس: نسخة واحدة لكل طالب مشترك. | The free copy — **3. “Free copy for enrolled students”** — Link it to a group, subject, grade or teacher: one copy for every enrolled student. |
| tab `help.books-and-handouts.step6` | الملصقات — **6. «طباعة الملصقات» من «المخزون»** — على ورق A4 أو طابعة ملصقات، باسم الصنف وسعره ورمزه الشريطي. | Labels — **6. “Print labels” from “Stock”** — On A4 or a label printer, with the item’s name, price and barcode. |

### `/features/accounting` (2026-10-29)

| Key | AR | EN |
|---|---|---|
| lead | الوردية وتقريرها في شاشة الاستقبال، و«إيرادات ومصروفات أخرى»، والمصروفات واعتمادها، والتقارير المالية، كما تظهر في ECMS Pro. | The shift and its report at the reception screen, “Other income and expenses”, expenses and their approval, and the financial reports, as they look in ECMS Pro. |
| `feat.accounting.pos-shift` (desk) | **تقرير الوردية في أي وقت** — رصيد البداية والإيصالات النقدية والإيرادات والمصروفات والإيداع والسحب حتى النقدية المتوقعة، والتحصيل حسب طريقة الدفع، وكل عملية برقمها ووقتها. | **The shift report at any time** — The opening float, cash receipts, income, expenses, cash in and out up to the expected cash, collections by payment method, and every operation with its number and time. |
| `feat.accounting.close` (desk) | **إغلاق الوردية بعدّ الصندوق** — النقدية المعدودة بجوار المتوقعة، والفرق زيادةً أو عجزًا وسببه، والمسلَّم للخزينة الرئيسية، والباقي رصيد بداية الوردية التالية. | **Closing the shift with a count** — The counted cash beside the expected, the difference over or short and its reason, the handover to the main treasury, and the rest as the next shift’s float. |
| `feat.accounting.cash-panel` (desk) | **مصروف من الاستقبال** — البند والمبلغ والمستفيد وصورة الإيصال، ويُنبَّه الموظف قبل الحفظ إن تجاوز مصروفه الحد اليومي فانتظر الاعتماد. | **An expense at the front desk** — The category, amount, payee and the receipt’s photo, and a notice before saving when the expense passes the daily limit and waits for approval. |
| `feat.accounting.expenses` (desk) | **المصروفات واعتمادها** — كل مصروف برقمه وتاريخه وبنده ومبلغه وخزينته وحالته، والمنتظر منها يعتمده صاحب المركز أو المحاسب. | **Expenses and their approval** — Every expense with its number, date, category, amount, treasury and status; the waiting ones are approved by the owner or the accountant. |
| `feat.accounting.income-statement` (desk) | **قائمة الدخل** — إيرادات الفترة ومصروفاتها حسابًا حسابًا بجوار الفترة السابقة، وصافي الربح. | **The income statement** — The period’s revenue and expenses account by account beside the previous period, and the net profit. |
| `feat.accounting.trial-balance` (desk) | **ميزان المراجعة** — رصيد أول المدة والحركة ورصيد آخر المدة لكل حساب، ومجاميع الحسابات الرئيسية، والميزان متوازن دائمًا. | **The trial balance** — Each account’s opening balance, movement and closing balance, the headings’ totals, and a balance that always balances. |
| `feat.accounting.dashboard` (desk) | **على الصفحة الرئيسية** — صافي ربح هذا الشهر بإيراداته ومصروفاته، والنقدية في الخزائن والمصروفات المنتظرة، لمن يرى التقارير المالية. | **On the home page** — This month’s net profit with its revenue and expenses, and the cash in the treasuries with the expenses awaiting approval, for whoever sees the financial reports. |
| tools title | الموردون والميزانية | Vendors and the balance sheet |
| tools lead | فواتير الموردين وسدادها، وأعمار الديون، والميزانية، و«إقفال الفترة»، والأرصدة الافتتاحية، كما تظهر في ECMS Pro. | Vendor bills and payments, aging, the balance sheet, the period lock and opening balances, as they look in ECMS Pro. |
| `feat.accounting.vendors` (desk) | **الموردون وفواتيرهم** — كل مورد برصيده المستحق وفواتيره المفتوحة وما تأخر منها ودفعاته المقدمة وأذون الاستلام التي لم تصدر لها فاتورة، مع كشف حساب لكل مورد. — [دليل الموردين وفواتيرهم](/help/accounting/vendors-and-bills) | **Vendors and their bills** — Every vendor with its balance, open bills, what is overdue, its advances and the goods receipts not billed yet, with a statement for each vendor. — [Vendors and their bills](/help/accounting/vendors-and-bills) |
| `feat.accounting.vendor-bill` (desk) | **فاتورة من إذن الاستلام أو بالآجل** — حدد أذون الاستلام واكتب مبلغ فاتورة المورد: يظهر فرق السعر ويُسجَّل في حسابه دون أن يغير متوسط التكلفة. ولما يُشترى بالآجل، بنود على حسابات المصروفات أو الأصول، مع صورة الفاتورة وتاريخ استحقاقها. | **A bill from a goods receipt, or on credit** — Tick the goods receipts and enter the vendor’s invoice amount: the price variance shows and goes to its own account, leaving the average cost alone. For what is bought on credit, lines on expense or asset accounts, with the invoice photo and its due date. |
| `feat.accounting.vendor-pay` (desk) | **سداد الموردين** — سدد من خزينة أو من صندوق ورديتك أو من «جاري المالك»، ويتوزع المبلغ على الفواتير بدءًا بالأقدم أو كما تحدد، وما يزيد يبقى دفعة مقدمة تخصمها الفاتورة التالية. وفي الأدوار الجاهزة يسدد المالك والمدير والمحاسب. — [دليل سداد الموردين](/help/accounting/vendor-payments) | **Vendor payments** — Pay from a treasury, your shift’s drawer or the owner’s current account; the amount goes to the bills oldest first or as you choose, and any excess stays as an advance the next bill takes. In the ready-made roles the owner, the administrator and the accountant pay. — [Vendor payments](/help/accounting/vendor-payments) |
| `feat.accounting.aging` (desk) | **أعمار الديون** — ما على المركز لكل مورد وما على كل طالب حسب أيام التأخير: 0–30 و31–60 و61–90 وأكثر من 90 يومًا، مع تصفية ديون الطلاب بالمجموعة والمدرس والصف، ومطابقة الإجمالي للدفاتر. | **Aging** — What the center owes each vendor and what each student owes, by days late: 0–30, 31–60, 61–90 and over 90, with receivables filtered by group, teacher and grade, and the total checked against the books. |
| `feat.accounting.balance-sheet` (phone) | **الميزانية** — الأصول والخصوم وحقوق الملكية في أي تاريخ، وصافي ربح العام حتى التاريخ، والمقارنة بتاريخ آخر، وتأكيد أن الميزانية متوازنة، مع التصدير إلى إكسل والطباعة. — [دليل أعمار الديون والميزانية](/help/accounting/aging-and-balance-sheet) | **The balance sheet** — Assets, liabilities and equity at any date, this year’s result to date, a comparison with another date and the check that it balances, with Excel export and printing. — [Aging and the balance sheet](/help/accounting/aging-and-balance-sheet) |
| `feat.accounting.period-lock` (desk) | **إقفال الفترة** — بعد مراجعة الشهر يغلقه المالك أو مدير المركز، فلا يُسجَّل فيه مستند بتاريخ قديم، وما يتولد تلقائيًا يُسجَّل في أول يوم مفتوح. وفتحه للمالك وحده بسبب يُحفظ في السجل. | **The period lock** — After reviewing a month the owner or the administrator locks it: no document can be dated in it, and what is generated automatically posts on the first open day. Reopening is the owner’s alone, with a reason kept in the history. |
| `feat.accounting.opening` (desk) | **الأرصدة الافتتاحية** — ما على المركز وما له قبل بدء حساباته: أرصدة الموردين تصبح فواتير تُسدَّد كغيرها، والأصول الثابتة ورأس المال وغيرها في قيد واحد، والفرق في حساب «أرصدة افتتاحية». — [دليل إقفال الفترة والأرصدة الافتتاحية](/help/accounting/period-lock-and-opening-balances) | **Opening balances** — What the center owed and owned before its accounting started: vendors’ balances become bills paid like any other, fixed assets, capital and the like go into one entry, and the difference onto “Opening balances”. — [The period lock and opening balances](/help/accounting/period-lock-and-opening-balances) |
| guide | وردية الصندوق في شاشة الاستقبال | Cash shifts at the reception screen |
| guide lead | الخطوات الأولى من دليل «وردية الصندوق في شاشة الاستقبال» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Cash shifts at the reception screen” guide in the help center, numbered as in the pictures. |
| tab `help.cash-shifts.step1` | افتح الوردية — **1. الصندوق ورصيد البداية** — يقترح النظام المفروض وجوده في الصندوق، وأي فرق يُكتب سببه. | Open the shift — **1. The drawer and the opening float** — The system suggests what the drawer should hold; any difference needs its reason. |
| tab `help.cash-shifts.step2` | حصّل — **2. الوردية المفتوحة في أعلى الشاشة** — رقمها والنقدية المتوقعة الآن، وكل تحصيل نقدي يُحسب عليها. | Collect — **2. The open shift at the top of the screen** — Its number and the expected cash now; every cash payment counts on it. |
| tab `help.cash-shifts.step3` | تقرير الوردية — **3. «تقرير الوردية» بدل «ملخص اليوم»** — كل بند من بنود النقدية حتى النقدية المتوقعة، وعمليات الوردية. | The shift report — **3. The shift report instead of “Today’s summary”** — Every cash line up to the expected cash, and the shift’s operations. |
| tab `help.cash-shifts.step4` | أغلق الوردية — **4. المعدود والفرق وسببه** — اكتب النقدية المعدودة وسبب الفرق، وما تسلّمه للخزينة الرئيسية. | Close the shift — **4. The count, the difference and its reason** — Enter the counted cash, the reason for any difference and what you hand to the main treasury. |
