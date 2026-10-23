# Features (`/features`, `/features/:slug`)

Every claim here is in the shipped product (production cfeec92 and docs; Phase 6 checked each one against the code and
`docs/{WHATSAPP,PORTAL,BILLING,PRIVACY,OPS}.md`, `docs/CONTRACTS.md` «Phase 6 — WP-B»). Only the desktop app is marked
«قريبًا» / "Coming soon" (downloads paused). The features of Phases 3–5 — WhatsApp Business, WhatsApp chats, the center
website and the portal — carry the «جديد» / "New" tag on their page and the badge on the overview.
Each feature page uses the blocks `hero` (`mockup` with the feature's mock screen, or `centered` when there is none),
`feature-rows` (`stacked`: the blocks below, four to six), `faq`, `cta-band`. The CTA band is the same on every page
(see the end of this file). The overview is one `feature-grid` per group; a card's link is its title.
**The seed is the source of truth** (`apps/api/src/cms/seed/pages/features.ts`); this file mirrors it (the sections
below are printed from the seed, so they stay in step).

---

## Overview (`/features`)

| Key | AR | EN |
|---|---|---|
| h1 | كل مزايا ECMS Pro | Every ECMS Pro feature |
| lead | كل ما يحتاجه المركز التعليمي من الحضور حتى رسالة ولي الأمر وموقع المركز، في كلتا الباقتين ودون رسوم على عدد الطلاب. | Everything an education center needs, from attendance to the parent’s message and the center’s website, in both plans and with no per-student fees. |
| group.new | الجديد | New |
| group.daily | العمل اليومي | Day to day |
| group.families | الطلاب وأولياء الأمور | Students and parents |
| group.admin | الإدارة | Running the center |
| group.soon | قريبًا | Coming soon |
| badge (new cards) | جديد | New |

| Group | Slug | AR card (title — one line) | EN card (title — one line) |
|---|---|---|---|
| new | `whatsapp-business` | واتساب للأعمال «جديد» — رسائل المركز من رقمه مباشرة، بحالة التسليم والقراءة. | WhatsApp Business (new) — The center’s messages from its own number, with delivered and read ticks. |
| new | `whatsapp-chat` | محادثات واتساب «جديد» — ردود أولياء الأمور في صندوق واحد لفريقك. | WhatsApp chats (new) — Parents’ replies in one inbox for your team. |
| new | `center-website` | موقع المركز «جديد» — موقع عام لمركزك تحرره بنفسك، بمواعيد المجموعات ونموذج تسجيل. | Center website (new) — A public site you edit yourself, with group schedules and a sign-up form. |
| new | `portal` | بوابة الطلاب وأولياء الأمور «جديد» — دخول برقم المحمول لمتابعة الحضور والدرجات. | Student and guardian portal (new) — Sign in with a mobile number to follow attendance and marks. |
| daily | `attendance` | الحضور والحضور الذاتي — كشف لكل حصة، ومسح البطاقة عند الباب. | Attendance and self check-in — A register for every session, and card scans at the door. |
| daily | `reception` | شاشة الاستقبال والإيصالات — بحث وتحصيل وطباعة إيصال حراري في ثوانٍ. | Reception screen and receipts — Find, collect and print a thermal receipt in seconds. |
| daily | `payments` | المدفوعات والأقساط والاسترداد — خطط دفع مرنة، ورصيد ومتأخرات محسوبة دائمًا. | Payments, installments and refunds — Flexible plans, with credit and overdue amounts always up to date. |
| families | `marks` | الدرجات ونتائج واتساب — تسميع وواجب واختبارات، ورابط نتائج لكل طالب. | Marks and WhatsApp results — Recitation, homework and exams, with a results link for every student. |
| families | `reminders` | رسائل التذكير والإشعارات — رسائل جاهزة لأولياء الأمور، وتنبيهات فورية لفريقك. | Reminders and notifications — Ready messages for parents, live alerts for your team. |
| families | `learning` | التعلّم الإلكتروني «جديد» — في باقة التعلّم: مقررات ودروس واختبارات إلكترونية في بوابة المركز، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب. | Online learning (new) — In the Learning plan: online courses, lessons and quizzes in the center’s portal, and encrypted videos that do not play outside the student’s account. |
| families | `lms` | المنصة التعليمية — اشتراك تلقائي في دورة الشهر على tadreb.live عند السداد. | Learning platform — Automatic enrollment in the month’s course on tadreb.live once it is paid. |
| admin | `roles` | الأدوار والصلاحيات — لكل مستخدم ما يحتاجه فقط. | Roles and permissions — Every user gets exactly what they need. |
| admin | `import-export` | الاستيراد والتصدير — انقل بياناتك من إكسل، وصدّر أي قائمة. | Import and export — Bring your data from Excel and export any list. |
| admin | `center-address` | رابط خاص لكل مركز — رابط وقاعدة بيانات مستقلة، ونطاق خاص إن أردت. | An address for every center — Its own address and database, and your own domain if you want one. |
| soon | `desktop` | تطبيق سطح المكتب — نافذة مستقلة لنظامك على الكمبيوتر. | Desktop app — Your system in its own window on a computer. |

Phase 10: the families group shows its four cards two by two, «التعلّم» (`learning`, «باقة التعلّم» only, as its card says)
beside the tadreb.live connection (`lms`).

---

## 1. Attendance and self check-in (`/features/attendance`)

**AR**

- **h1:** الحضور والحضور الذاتي
- **lead:** سجّل حضور المجموعة كلها في أقل من دقيقة من كشف الحصة، أو دع الطلاب يسجّلون حضورهم بأنفسهم بمسح بطاقاتهم عند الباب.
- **mock:** `attendance`
- **كشف لكل حصة** — أربع حالات: حاضر، متأخر، بعذر، غائب. اختر الطالب واضغط 1 أو 2 أو 3 أو 4، وتنقّل بالأسهم، أو امسح بطاقته فيُسجَّل حاضرًا. «الكل حاضر» و«الباقون غائبون» تُنهيان الكشف بضغطة، والتعديلات تُحفظ تلقائيًا.
- **الحضور الذاتي عند الباب** — جهاز الحضور الذاتي يعرض «امسح بطاقتك»، فيمسح الطالب بطاقته ويُسجَّل حضوره في حصته الحالية. يبدأ التسجيل قبل الحصة بالمدة التي تحددها (30 دقيقة افتراضيًا)، ويُحتسب الطالب متأخرًا بعد عدد الدقائق الذي تختاره. ولا يعرض الجهاز أي مبالغ أو درجات؛ وإن لم تكن للطالب حصة ظهرت له رسالة «راجع الاستقبال».
- **طالب من مجموعة أخرى** — إن حضر طالب حصة غير حصة مجموعته، أضفه إلى الكشف بحضور مجاني. ينبّهك النظام قبل الإضافة إن كانت لديه حصة في الموعد نفسه، أو كان في صف أو مادة أخرى. وإن كان للحصتين رقم الدرس نفسه، في مجموعتين للمدرس نفسه والمادة نفسها والصف نفسه، لا يُحتسب غائبًا في مجموعته.
- **بطاقة الطالب** — اطبع بطاقات بشعار المركز واسم الطالب وكوده وصفه، مع رمز QR ورمز شريطي، على ورق A4 (10 بطاقات) أو على طابعة بطاقات PVC.
- **FAQ:** «هل أحتاج إلى قارئ رموز؟» — لا. يمكنك كتابة الكود أو اختيار الحالة بالضغط، والقارئ يجعل المسح أسرع. / «ماذا لو سجّل جهازان الحضور في الوقت نفسه؟» — يحفظ النظام كل تعديل على حدة، ولا يكتب كشف قديم فوق حضور سُجِّل عند الباب. / «هل يعمل الكشف على الهاتف؟» — نعم. يعمل النظام في المتصفح على الكمبيوتر والهاتف، والكشف نفسه بحالاته الأربع وخانة الكود على الهاتف.

**EN**

- **h1:** Attendance and self check-in
- **lead:** Take the whole group’s attendance from the session register in under a minute, or let students check themselves in by scanning their cards at the door.
- **mock:** `attendance`
- **A register for every session** — Four statuses: present, late, excused, absent. Pick a student and press 1, 2, 3 or 4, move with the arrow keys, or scan their card to mark them present. “All present” and “Rest absent” finish the register in one tap, and changes save automatically.
- **Self check-in at the door** — The self check-in device shows “Scan your card”; the student scans it and is checked in to their current session. Check-in opens before the session by the time you set (30 minutes by default), and students count as late after the number of minutes you choose. The device never shows amounts or marks; a student with no session now is told to see the front desk.
- **A student from another group** — When a student attends another group’s session, add them to that register as a free make-up. Before adding them, the system warns you about a clash with their own session, or a different grade or subject. When both sessions carry the same lesson number, in groups with the same teacher, subject and grade, the student is not counted absent in their own group.
- **Student cards** — Print cards with your logo and the student’s name, code and grade, plus a QR code and a barcode, on A4 paper (10 cards a sheet) or on a PVC card printer.
- **FAQ:** “Do I need a scanner?” — No. You can type the code or tap the status; a scanner just makes it faster. / “What if two devices take attendance at the same time?” — Every change is saved on its own, and an old register never overwrites a check-in made at the door. / “Does the register work on a phone?” — Yes. The system runs in the browser on a computer or a phone, and the same register, with its four statuses and the code box, works on a phone.

## 2. Reception screen and receipts (`/features/reception`)

**AR**

- **h1:** شاشة الاستقبال والإيصالات
- **lead:** شاشة واحدة لموظف الاستقبال: يمسح بطاقة الطالب، فيرى حصصه ومستحقاته، ويحصّل ويطبع الإيصال ويسجّل الحضور والدرجات دون أن يغادرها.
- **mock:** `pos`
- **ابحث بأي طريقة** — امسح البطاقة، أو اكتب الكود أو الاسم أو رقم المحمول أو الرقم القومي. تعمل الشاشة حتى لو كانت لغة لوحة المفاتيح عربية.
- **حصّل في ثوانٍ** — لوحة أرقام كبيرة، ومبالغ سريعة («المستحق» و«إجمالي المفتوح»)، وطرق الدفع التي يقبلها مركزك مثل النقد وفودافون كاش وإنستاباي. ترى قبل التحصيل «الباقي بعد الدفع»، وتذهب أي زيادة إلى رصيد الطالب.
- **إيصال حراري يُطبع فورًا** — على طابعة 80 مم أو 58 مم أو على ورق A5، دون نافذة الطباعة عند تجهيز المتصفح بوضع الطباعة الصامتة. كل إيصال مرقّم، ويحمل رمز QR يفتح نسخة الإيصال على هاتف الطالب أو ولي الأمر.
- **ملخص اليوم** — يرى كل موظف ما حصّله اليوم بطرق الدفع، ويطبعه عند الإغلاق.
- **أعمال الاستقبال الأخرى** — من البطاقة نفسها: تسجيل الحضور في حصة اليوم، ودرجة التسميع والواجب، ودرجات الاختبارات.
- **FAQ:** «ماذا لو انقطع الاتصال أثناء التحصيل؟» — تحتفظ الشاشة بالعملية حتى تتأكد من تسجيلها، فلا تُسجَّل الدفعة مرتين. / «هل يمكن إعادة طباعة إيصال؟» — نعم، من الشاشة نفسها أو من صفحة الطالب. / «هل أحتاج إلى طابعة حرارية؟» — لا. يُطبع الإيصال على ورق A5 بطابعة عادية أيضًا، والطابعة الحرارية 80 مم أو 58 مم أسرع عند الاستقبال.

**EN**

- **h1:** Reception screen and receipts
- **lead:** One screen for the front desk: scan a student’s card to see their sessions and dues, then collect, print the receipt and record attendance and marks without leaving it.
- **mock:** `pos`
- **Find a student any way** — Scan the card, or type the code, name, mobile number or national ID. It works even when the keyboard is set to Arabic.
- **Collect in seconds** — A large keypad, quick amounts (“Due” and “Total open”) and the payment methods your center accepts, such as cash, Vodafone Cash and InstaPay. Before you collect you see what remains after the payment, and any extra goes to the student’s credit.
- **A thermal receipt, printed at once** — On an 80 mm or 58 mm printer or on A5 paper, with no print dialog once the browser is set up for silent printing. Every receipt is numbered and carries a QR code that opens a copy on the student’s or parent’s phone.
- **Today’s summary** — Each staff member sees what they collected today by payment method, and prints it at closing.
- **More at the front desk** — From the same card: check the student in to today’s session, enter recitation and homework marks, and record exam scores.
- **FAQ:** “What if the connection drops while collecting?” — The screen keeps the payment until it confirms it was recorded, so it is never recorded twice. / “Can I reprint a receipt?” — Yes, from the reception screen or the student’s page. / “Do I need a thermal printer?” — No. Receipts also print on A5 paper on an office printer; an 80 mm or 58 mm thermal printer is faster at the front desk.

## 3. Payments, installments and refunds (`/features/payments`)

**AR**

- **h1:** المدفوعات والأقساط والاسترداد
- **lead:** خطة دفع لكل اشتراك، وشهور تُضاف وحدها، ورصيد ومتأخرات محسوبة لكل طالب في كل لحظة.
- **mock:** `student-account`
- **خطط تناسب مركزك** — اشتراك شهري، أو بالحصة، أو الدورة كاملة، أو تقسيط على دفعات، مع رسوم التسجيل والخصم ويوم الاستحقاق.
- **الشهور تُضاف تلقائيًا** — يُضاف مستحق كل شهر في بدايته، ولا تُحسب شهور مستقبلية قبل موعدها. وما يدفعه الطالب زيادةً يبقى رصيدًا يُخصم تلقائيًا من الشهور القادمة.
- **المتأخرات أمامك** — يُعد القسط متأخرًا بعد أيام السماح التي تحددها، ويظهر الطلاب المتأخرون على الصفحة الرئيسية وفي قائمة المستحقات.
- **استرداد بإيصال خاص** — استرد من رصيد الطالب أو من بنود مدفوعة تختارها، مع مبلغ مستقطع اختياري يحتفظ به المركز، وإيصال استرداد مرقّم. ويمكنك سحب الطالب من جميع المجموعات في الخطوة نفسها. تُمنح صلاحية الاسترداد للمالك ومدير المركز والمحاسب.
- **FAQ:** «هل يمكن إلغاء دفعة سُجِّلت بالخطأ؟» — نعم، بإلغاء الدفعة، ويبقى أثرها في السجل. / «هل تُسترد رسوم التسجيل؟» — لا؛ رسوم التسجيل لا تُسترد.

**EN**

- **h1:** Payments, installments and refunds
- **lead:** A payment plan per enrollment, months added on their own, and every student’s credit and overdue amounts always up to date.
- **mock:** `student-account`
- **Plans that fit your center** — Monthly, per session, full course or installments, with a registration fee, discounts and a due day.
- **Months are added automatically** — Each month’s fee is added at its start, and future months are never charged early. Anything a student overpays stays as credit and is applied to the coming months automatically.
- **Overdue amounts in view** — An installment becomes overdue after the grace days you set, and overdue students show on the home page and the dues list.
- **Refunds with their own voucher** — Refund from the student’s credit or from paid items you pick, with an optional deduction the center keeps and a numbered refund voucher. You can withdraw the student from all their groups in the same step. Refunds are allowed for the owner, the administrator and the accountant.
- **FAQ:** “Can I cancel a payment recorded by mistake?” — Yes, by voiding it; the record keeps a trace. / “Are registration fees refundable?” — No, registration fees are not refunded.

## 4. Marks and WhatsApp results (`/features/marks`)

**AR**

- **h1:** الدرجات ونتائج واتساب
- **lead:** التسميع والواجب في كشف الحضور، والاختبارات بنتائج تنشرها متى أردت، ورابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب.
- **mock:** `results`
- **التسميع والواجب في الكشف** — خانتان لكل طالب في كشف الحصة، بدرجة عظمى تحددها (10 افتراضيًا)، وتقدير تلقائي: ممتاز، جيد جدًا، جيد، مقبول، ضعيف.
- **اختبارات لكل مجموعة** — أنشئ الاختبار مرة واحدة لكل مجموعات المدرس في المادة نفسها والصف نفسه، وارصد الدرجات في كشفه. لا يرى الطلاب وأولياء الأمور النتائج حتى تنشرها.
- **رابط نتائج لكل طالب** — صفحة خاصة تعرض الحضور والتسميع والواجب والاختبارات لكل مادة ومدرس، تفتح دون تسجيل دخول، ويمكنك إنشاء رابط جديد يوقف الرابط القديم فورًا.
- **إرسال الدرجات عبر واتساب** — بعد الحصة أو بعد نشر النتائج، رسالة جاهزة إلى ولي الأمر وأخرى إلى الطالب، و«إرسال للتالي» يمرّ على الجميع بضغطة لكل رسالة. ومع واتساب للأعمال تُرسل من رقم المركز مباشرة، أو تلقائيًا عند حفظ الدرجات ونشر النتائج. ويرسل المدرس رسائل مجموعاته بنفسه.
- **FAQ:** «هل يمكن إيقاف التسميع أو الواجب؟» — نعم، من إعدادات المركز «الدرجات». / «هل يرصد المساعد درجات الاختبارات؟» — نعم، فرصد درجات الاختبارات من صلاحيات دور المساعد، ويمكنك تعديلها من «الأدوار والصلاحيات».

**EN**

- **h1:** Marks and WhatsApp results
- **lead:** Recitation and homework on the attendance register, exams with results you publish when you choose, and a private results link for every student that reaches the parent on WhatsApp.
- **mock:** `results`
- **Recitation and homework on the register** — Two boxes per student on the session register, with a maximum you set (10 by default) and an automatic rating: excellent, very good, good, pass, weak.
- **Exams per group** — Create an exam once for all of a teacher’s groups of the same subject and grade, and enter the scores on its sheet. Students and parents see nothing until you publish the results.
- **A results link for every student** — A private page with attendance, recitation, homework and exams for each subject and teacher. It opens without signing in, and a new link stops the old one at once.
- **Marks on WhatsApp** — After a session or once results are published, a ready message to the parent and another to the student, and “Send the next one” walks through everyone one tap at a time. With WhatsApp Business they go straight from the center’s number, or automatically when marks are saved and results published. Teachers send their own groups’ messages.
- **FAQ:** “Can recitation or homework be turned off?” — Yes, in the center settings under “Marks”. / “Can an assistant enter exam scores?” — Yes. Entering exam scores is part of the assistant role, and you can change that under “Roles and permissions”.

## 5. Reminders and notifications (`/features/reminders`)

**AR**

- **h1:** رسائل التذكير والإشعارات
- **lead:** رسائل واتساب جاهزة لأولياء الأمور بالغياب والمستحقات، تُرسل بضغطة من رقم مركزك إن ربطته على واتساب للأعمال، وإشعارات لفريقك بما يحدث في المركز.
- **mock:** `whatsapp`
- **رسائل الغياب والمستحقات** — صفحة «رسائل واتساب» تعرض الغائبين في كل يوم والطلاب المستحق عليهم، ومع كل صف رسالة رسمية جاهزة. و«إرسال إلى التالي» يمرّ على الجميع: بضغطة من رقم المركز إن ربطته، وإلا تفتح كل ضغطة محادثة ولي أمر واحد في واتساب.
- **من رقم المركز، بحالة كل رسالة** — مع واتساب للأعمال تُرسل الرسالة من رقم المركز دون فتح واتساب، وتظهر حالتها: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. ويمكن أن تُرسل رسائل الغياب تلقائيًا عند حفظ كشف الحضور.
- **نصوص تعدّلها بنفسك** — ستة قوالب: الغياب، والمستحقات، ودرجات الحصة لولي الأمر وللطالب، ونتيجة الاختبار لولي الأمر وللطالب، بمتغيرات مثل اسم الطالب والمجموعة والمبلغ.
- **سجل لكل رسالة** — يُسجَّل كل ما أُرسل ومَن أرسله ومتى، ويتخطى «إرسال إلى التالي» مَن وصلته رسالته، فلا يُرسل التذكير نفسه مرتين دون قصد.
- **إشعارات فورية** — جرس الإشعارات يعرض كل تحصيل وأحداث المجموعات لحظة وقوعها، وملخص الغياب بعد كل حصة، وملخصًا يوميًا بالمتأخرات، مع تنبيهات سطح المكتب إن أردت، وإعلانات يرسلها المركز إلى فريقه.
- **FAQ:** «هل تُرسل الرسائل تلقائيًا؟» — إن أردت. بعد ربط رقم مركزك على واتساب للأعمال يمكنك تفعيل الإرسال التلقائي لرسائل الغياب والدرجات ونتائج الاختبارات. ودون ربط، تُرسل كل رسالة بضغطة من واتساب الموظف. / «هل يرسل المدرس رسائل المستحقات؟» — لا؛ يرسل المدرس رسائل الغياب والدرجات لمجموعاته فقط.

**EN**

- **h1:** Reminders and notifications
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

- **h1:** واتساب للأعمال من رقم مركزك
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

- **h1:** WhatsApp Business from your center’s number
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

- **h1:** محادثات واتساب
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

- **h1:** WhatsApp chats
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

- **h1:** موقع المركز
- **tag:** جديد
- **lead:** موقع عام لمركزك تنشئه من بيانات النظام وتحرره بنفسك: المجموعات ومواعيدها، والمدرسون، ونموذج يصل إليك طلبَ التحاق. بأربعة تصاميم جاهزة، على رابط مركزك أو نطاقك الخاص.
- **mock:** `center-site`
- **موقع مبدئي من بياناتك** — عند إنشاء مركزك تُنشأ مسودات صفحات موقعه من اسمه وشعاره وعنوانه وأرقامه، وتعرض أقسام المجموعات والمدرسين ما تنشره منها. لا يُنشر شيء قبل مراجعتك.
- **أربعة تصاميم تناسب مركزك** — إشارة، وأكاديمي، ونضارة، وهادئ. عدّل الألوان والخط وشكل الزوايا، ويتحقق النظام من أن النصوص تبقى واضحة ومقروءة.
- **صفحات تحررها بنفسك** — الرئيسية، والمجموعات الدراسية، والمدرسون، والمواعيد، وعن المركز، وتواصل معنا، والتسجيل، ومعرض الصور، والنتائج والإنجازات، والأخبار، وصفحات إضافية. بالعربية، ومعها نسخة إنجليزية إن أردت.
- **مواعيد تتحدث وحدها** — المجموعات المنشورة تأخذ مواعيدها ومدرسها وصفها من النظام، وتتحدث تلقائيًا. وتختار إظهار الرسوم، وحالة الأماكن: متاح، أو أماكن محدودة، أو مكتمل، دون أعداد.
- **طلبات الالتحاق تصل إليك** — كل طلب من نموذج الموقع يصل إلى «طلبات الالتحاق» بحالته، فتتواصل مع صاحبه عبر واتساب، وتسجّله بضغطة «تسجيل طالب جديد بهذه البيانات».
- **خصوصية الطلاب** — لا تظهر أسماء الطلاب ولا القاعات ولا الأعداد. ولا تُنشر صورة طالب قبل تأكيد موافقة ولي الأمر، ولا صورة مدرس دون موافقته. ولا تُحمَّل الخريطة إلا عند الضغط عليها.
- **FAQ:** «هل يعمل الموقع على نطاقي الخاص؟» — نعم. أضف نطاقك وتحقق منه من «إعدادات المركز» ← «النطاق»، ثم اجعله النطاق الأساسي للموقع. ويبقى رابط المركز يعمل دائمًا. / «كيف يدخل فريقي إلى النظام بعد نشر الموقع؟» — من /admin على رابط مركزك، وتبقى شاشة الاستقبال والحضور الذاتي والإيصالات على روابطها. / «هل للموقع رسوم إضافية؟» — لا، الموقع مشمول في الباقة.

**EN**

- **h1:** Center website
- **tag:** New
- **lead:** A public site for your center that you build from the system’s data and edit yourself: courses and their schedules, teachers, and a form that reaches you as an inquiry. Four ready designs, on your center’s address or your own domain.
- **mock:** `center-site`
- **A starter site from your data** — When your center is created, its site’s pages are drafted from its name, logo, address and phones, and the courses and teachers sections show what you publish of them. Nothing is published before you review it.
- **Four designs to suit your center** — Signal, Academic, Fresh and Minimal. Adjust the colors, font and corners, and the system checks that text stays clear and readable.
- **Pages you edit yourself** — Home, Courses, Teachers, Schedule, About, Contact, Register, Gallery, Results, News and more pages of your own. In Arabic, with an English version if you want one.
- **Schedules that update themselves** — Published groups take their schedule, teacher and grade from the system and update automatically. You choose whether to show fees, and the seat status — places available, limited places or full — without numbers.
- **Inquiries reach you** — Every request from the site’s form reaches “Inquiries” with its status: you contact the sender on WhatsApp and register them with “Register a new student with these details”.
- **Students’ privacy** — Students’ names, rooms and numbers never show. A student’s photo is never published before the guardian’s consent is confirmed, nor a teacher’s photo without their consent. The map loads only when clicked.
- **FAQ:** “Can the site run on my own domain?” — Yes. Add and verify your domain under “Center settings” → “Domain”, then make it the website’s main domain. The center address keeps working. / “How does my team sign in once the site is live?” — At /admin on your center’s address; the reception screen, self check-in and receipts keep their addresses. / “Is there an extra fee for the website?” — No, the website is included in the plan.

## 9. Student and guardian portal (`/features/portal`) — «جديد»

**AR**

- **h1:** بوابة الطلاب وأولياء الأمور
- **tag:** جديد
- **lead:** يدخل ولي الأمر برقم محموله ورمز تحقق يصله عبر واتساب، فيتابع حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم في مكان واحد. يفعّلها المركز ويختار ما يظهر فيها.
- **mock:** `portal`
- **كل ما يسأل عنه ولي الأمر** — نسبة الحضور والحصة القادمة، ثم الحضور، والتسميع والواجب، والاختبارات والنتائج بعد نشرها، والمواعيد، واشتراك المنصة التعليمية. والمستحقات والإيصالات فقط إذا فعّلها المركز.
- **دخول بلا كلمة مرور** — رقم المحمول المسجّل لدى المركز ورمز تحقق عبر واتساب، أو برسالة نصية إذا أتاحها المركز. ومن صفحة الطالب يرسل المركز رابط دخول صالحًا 24 ساعة ولمرة واحدة، مع رمز QR يمكن طباعته.
- **كل رقم يرى طلابه فقط** — يرى ولي الأمر أبناءه المرتبطين برقمه فقط، ولا تظهر أرقام المحمول ولا الرقم القومي ولا العنوان. وإذا صحّح المركز رقمًا، يفقد الرقم القديم الوصول فورًا.
- **المركز يقرر** — اختر من يدخل (أولياء الأمور، والطلاب الأكبر سنًا إن أردت)، والأقسام التي تظهر، وحالات الطلاب المسموح بها. أضف رقمًا لولي أمر آخر، أو امنع رقمًا من عرض بيانات طالب، أو أوقف البوابة في أي وقت.
- **على هاتف ولي الأمر** — تفتح على رابط مركزك، ويضيفها ولي الأمر إلى الشاشة الرئيسية كأي تطبيق، ويظهر رابطها في رأس موقع المركز إن أردت.
- **FAQ:** «هل يستطيع ولي الأمر تعديل أي بيانات؟» — لا. البوابة للاطلاع فقط: يوافق على إشعار الخصوصية ويدير أجهزته، ولا يغيّر أي بيانات. / «ماذا لو لم يصل رمز التحقق؟» — يصل الرمز فقط إلى رقم مسجّل لطالب في المركز. تأكد من الرقم في بيانات الطالب، أو أرسل رابط الدخول من تبويب «البوابة» في صفحة الطالب. / «هل للبوابة رسوم إضافية؟» — لا، البوابة مشمولة في الباقة.

**EN**

- **h1:** Student and guardian portal
- **tag:** New
- **lead:** Parents sign in with their mobile number and a verification code sent on WhatsApp to follow their children’s attendance, marks, results and schedule in one place. The center turns it on and chooses what it shows.
- **mock:** `portal`
- **Everything parents ask about** — The attendance rate and the next session, then attendance, recitation and homework, exams and results once published, the schedule and the learning-platform enrollment. Dues and receipts only if the center turns them on.
- **Signing in without a password** — The mobile number the center has on record and a verification code on WhatsApp, or by SMS if the center allows it. From the student page, the center sends a login link valid for 24 hours and one use, with a QR code that can be printed.
- **Every number sees its own students** — Parents see only the children linked to their number, and mobile numbers, national IDs and addresses never show. When the center corrects a number, the old one loses access at once.
- **The center decides** — Choose who signs in (guardians, and older students if you wish), which sections show and which student statuses are allowed. Add a number for another guardian, block a number from a student’s data, or switch the portal off at any time.
- **On the parent’s phone** — It opens on your center’s address, parents add it to their home screen like any app, and its link can show in your center website’s header.
- **FAQ:** “Can parents change any data?” — No. The portal is read-only: they accept the privacy notice and manage their devices, and change no data. / “What if the code does not arrive?” — A code reaches only a number on a student’s record at the center. Check the number on the student’s record, or send a login link from the “Portal” tab of the student page. / “Is there an extra fee for the portal?” — No, the portal is included in the plan.

## 10. Learning platform (`/features/lms`)

**AR**

- **h1:** المنصة التعليمية
- **lead:** إذا كان لمركزك موقع تعليمي على tadreb.live، يشترك الطالب في دورة الشهر تلقائيًا بمجرد سداد ذلك الشهر، ويُلغى اشتراكه أو يُوقف إذا لم يعد الشهر مسددًا.
- **ربط الدورات بالصفوف** — لكل صف دراسي دورة لكل شهر، ويمكنك تخصيص دورة لمادة بعينها.
- **حساب الطالب على المنصة** — يتعرف النظام على حساب الطالب برقم محموله ثم برقم محمول ولي الأمر، ويمكنك إدخال رقم حساب المنصة يدويًا.
- **متابعة كل اشتراك** — صفحة «اشتراكات المنصة» تعرض حالة كل طالب: مشترك، أو قيد المزامنة، أو يحتاج إلى متابعة، مع «إعادة المحاولة» عند الحاجة.
- **مفاتيحك محمية** — يدخل كل مركز مفاتيح منصته بنفسه، ولا يظهر المفتاح السري بعد حفظه.
- **FAQ:** «هل أحتاج إلى منصة على tadreb.live؟» — نعم، هذه الميزة تعمل مع المنصات التعليمية على tadreb.live فقط. / «ماذا يحدث إذا أُلغيت دفعة الشهر؟» — يُلغى اشتراك الطالب في دورة ذلك الشهر تلقائيًا، أو يُوقف إذا مضى على اشتراكه في الدورة أكثر من 7 أيام.

**EN**

- **h1:** Learning platform
- **lead:** If your center has a learning site on tadreb.live, a student is enrolled in the month’s course as soon as that month is paid, and removed or suspended if it stops being paid.
- **Courses mapped to grades** — Every grade has a course for each month, and you can set a course for a single subject.
- **The student’s platform account** — The system finds the student’s account by their mobile number, then the guardian’s, and you can enter the platform account number by hand.
- **Every enrollment tracked** — The “Platform subscriptions” page shows each student’s status: subscribed, syncing or needing attention, with a retry when needed.
- **Your keys stay protected** — Each center enters its own platform keys, and the secret key is never shown after it is saved.
- **FAQ:** “Do I need a site on tadreb.live?” — Yes. This feature works with learning sites on tadreb.live only. / “What if the month’s payment is voided?” — The student’s enrollment in that month’s course is removed automatically, or suspended once it is more than 7 days old.

## 11. Roles and permissions (`/features/roles`)

**AR**

- **h1:** الأدوار والصلاحيات
- **lead:** لكل مستخدم في مركزك دوره، ولكل دور ما يحتاجه فقط، من المالك حتى جهاز الحضور الذاتي.
- **أدوار جاهزة** — المالك، ومدير المركز، والسكرتير، والمحاسب، والمدرس، والمساعد، وجهاز الحضور الذاتي.
- **صلاحيات لكل شاشة** — عرض، وإضافة، وتعديل، وحذف، واستيراد، وتصدير لكل شاشة، وصلاحيات خاصة مثل التحصيل والاسترداد وإرسال الرسائل. ويمكنك إنشاء أدوار جديدة.
- **المدرس يرى مجموعاته فقط** — يسجّل المدرس الحضور والدرجات لمجموعاته، ولا تظهر له المستحقات ولا المدفوعات في أي شاشة.
- **حساب لكل جهاز** — حساب مستقل لكل شاشة استقبال، وحساب لجهاز الحضور الذاتي لا يفتح إلا صفحة الحضور الذاتي.
- **FAQ:** «كيف أضيف مستخدمًا؟» — من «إعدادات المركز» ← «المستخدمون»؛ تظهر كلمة المرور مرة واحدة لترسلها إليه. / «هل يمكن إيقاف حساب مؤقتًا؟» — نعم، بـ«إيقاف الحساب»، ثم «تفعيل الحساب» متى أردت.

**EN**

- **h1:** Roles and permissions
- **lead:** Every user at your center gets a role, and every role gets only what it needs, from the owner to the self check-in device.
- **Ready-made roles** — Owner, administrator, secretary, accountant, teacher, assistant and self check-in device.
- **Permissions per screen** — View, add, edit, delete, import and export on every screen, plus special permissions such as collecting payments, refunds and sending messages. You can also create your own roles.
- **Teachers see their own groups** — Teachers take attendance and enter marks for their groups, and never see dues or payments on any screen.
- **An account per device** — A separate account for each reception screen, and a self check-in account that can open only the self check-in page.
- **FAQ:** “How do I add a user?” — From “Center settings” → “Users”; the password is shown once for you to send them. / “Can I suspend an account?” — Yes, with “Disable account”, then “Enable account” whenever you like.

## 12. Import and export (`/features/import-export`)

**AR**

- **h1:** الاستيراد والتصدير
- **lead:** انقل بيانات مركزك من ملفات إكسل في دقائق، وصدّر أي قائمة بالتصفية التي تختارها.
- **أربع خطوات واضحة** — رفع الملف، وربط الأعمدة، والمراجعة، والانتهاء. ملف إكسل (.xlsx) أو CSV حتى 5 ميجابايت و10,000 صف.
- **نموذج جاهز بالعربية** — يتضمن الأعمدة بالعربية ومثالًا وقوائم اختيار جاهزة، ويربط النظام الأعمدة المعروفة تلقائيًا، ويمكنك حفظ الربط قالبًا لاستخدامه مرة أخرى.
- **لا شيء يُحفظ قبل المراجعة** — ترى الصفوف السليمة والصفوف التي بها أخطاء قبل الاستيراد، وتختار تحديث السجلات الموجودة أو تركها، وتنزّل الأخطاء في ملف إكسل لتصحيحها.
- **بحث وتصفية وتصدير في كل قائمة** — تصفية وتجميع ومفضلة محفوظة، ثم تصدير القائمة كما تراها.
- **FAQ:** «ما صيغة التاريخ المقبولة؟» — يوم/شهر/سنة أو سنة-شهر-يوم أو شهر/يوم/سنة؛ تختارها قبل المراجعة. / «هل يمكن استيراد الصفوف السليمة فقط؟» — نعم، أو إلغاء الاستيراد كله إن وُجد خطأ، حسب اختيارك.

**EN**

- **h1:** Import and export
- **lead:** Move your center’s data over from Excel files in minutes, and export any list with the filters you choose.
- **Four clear steps** — Upload, match columns, review, done. An Excel (.xlsx) or CSV file of up to 5 MB and 10,000 rows.
- **A ready-made Arabic template** — With Arabic column names, an example row and ready drop-down lists. Known columns are matched automatically, and you can save your matching as a template to reuse.
- **Nothing is saved before you review it** — You see the valid rows and the rows with errors before importing, choose whether existing records are updated or left alone, and download the errors as an Excel file to fix them.
- **Search, filter and export every list** — Filters, grouping and saved favorites, then export the list exactly as you see it.
- **FAQ:** “Which date formats work?” — Day/month/year, year-month-day or month/day/year; you pick it before the review. / “Can I import only the valid rows?” — Yes, or cancel the whole import when any row has an error, as you prefer.

## 13. An address for every center (`/features/center-address`)

**AR**

- **h1:** رابط خاص لكل مركز
- **lead:** يعمل مركزك على رابطه الخاص، مثل alnour.ecms.tadreb.live، وبقاعدة بيانات مستقلة لا يصل إليها أي مركز آخر.
- **رابط تختاره عند التسجيل** — بالأحرف الإنجليزية، ويعمل فورًا بشهادة أمان (https).
- **قاعدة بيانات لكل مركز** — بيانات طلابك ومدفوعاتك في قاعدة بيانات خاصة بمركزك، منفصلة تمامًا عن غيرها.
- **نطاقك الخاص** — أضف نطاقك (مثل example.com)، وأنشئ سجلَّي DNS اللذين يظهران لك، ثم اضغط «تحقق»؛ ويبقى رابط المركز الأصلي يعمل دائمًا.
- **نسيت الرابط؟** — أدخل رقم محمولك في صفحة «نسيت رابط مركزك؟»، وبعد التحقق تظهر لك مراكزك.
- **FAQ:** «هل يمكن تغيير رابط المركز لاحقًا؟» — رابط المركز ثابت، ويمكنك إضافة نطاق خاص في أي وقت. / «هل تُحفظ نسخ احتياطية؟» — نعم، نسخة احتياطية يومية لكل مركز.

**EN**

- **h1:** An address for every center
- **lead:** Your center runs on its own address, such as alnour.ecms.tadreb.live, with its own database that no other center can reach.
- **An address you choose at sign-up** — In English letters, working at once with a security certificate (https).
- **A database per center** — Your students and payments live in a database of their own, completely separate from everyone else’s.
- **Your own domain** — Add your domain (such as example.com), create the two DNS records shown to you and press “Verify”; your original center address keeps working.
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

**AR**

- **h1:** التعلّم الإلكتروني لطلاب مركزك
- **tag:** جديد
- **lead:** مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز على الهاتف أو الكمبيوتر، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب. «التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية.
- **mock:** — (a `centered` hero: no mock screen shows «التعلّم» yet)
- **مقررات بوحداتها ودروسها** — المقرر وحدات، وكل وحدة دروس: دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية، وملفات PDF، ودروس فيديو من YouTube وVimeo وGoogle Drive وFacebook ومنصات أخرى، واختبارات إلكترونية. ولا يُحمَّل مشغّل المنصة إلا عند الضغط على زر التشغيل.
- **اختبارات إلكترونية بتصحيح تلقائي** — اكتب أسئلتك في بنك الأسئلة بأنواع منها «اختيار من متعدد (إجابة واحدة)» و«صواب أو خطأ» و«إجابة رقمية» و«سؤال مقالي»، ثم أنشئ الاختبار من أسئلة تختارها أو تُسحب عشوائيًا من البنك، وحدد مدته ومواعيده. يُصحَّح الاختبار تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس، ويمكن ربطه باختبار في «الاختبارات» فتنتقل درجاته إليه.
- **دروس الفيديو المحمي** — ارفع فيديو الدرس بنفسك، فيُعالَج على خوادم المنصة ويشاهده طلابك في بوابة المركز بمشغّل محمي: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو.
- **يدخل الطالب بنفسه، ويتابع ولي الأمر** — يدخل الطالب برقم محموله المسجّل لدى المركز، أو بكود الطالب ورقم سري يسلّمه له المركز، ويدرس من البوابة على الهاتف أو الكمبيوتر. ويتابع ولي الأمر تقدّم أبنائه ونتائجهم.
- **أنت تحدد من يدرس كل مقرر** — تتيح المقرر لكل طلاب المركز، أو لطلاب مجموعة، أو لصف دراسي، أو لمن دفع الشهر أو الدورة كاملة، أو لطالب بعينه. وتتحدث الإتاحة من بيانات المركز نفسها: إذا انتقل الطالب إلى مجموعة أخرى، أو دفع الشهر، أو أُلغيت دفعته، تغيّر ما يراه في الحال.
- **5 جيجابايت لملفات التعلّم** — تشمل «باقة التعلّم» 5 جيجابايت للملفات التي ترفعها إلى «التعلّم»: ملفات PDF والصور والرسوم في الدروس، والفيديوهات بعد تحويلها بكل جوداتها. ولا يُحسب الملف الأصلي للفيديو الذي يُحفظ 30 يومًا لإعادة المعالجة، ولا دروس الفيديو من YouTube والمنصات الأخرى. ويزيد مالك المركز المساحة بحزم «مساحة تعلّم إضافية 5 جيجابايت»، وإذا امتلأت المساحة لا يُحذف شيء. [أسعار الباقتين والمساحة الإضافية](/pricing)
- **FAQ:** «هل «التعلّم» مشمول في الباقتين؟» — لا. «التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية، ولا تشمله «الباقة الأساسية». وينتقل مالك المركز من «الباقة الأساسية» إلى «باقة التعلّم» من صفحة «اشتراك المركز» في أي يوم من الفترة المدفوعة، ويدفع فرق السعر بين الباقتين عن الأيام المتبقية منها فقط. تجد الأسعار في صفحة [الأسعار](/pricing). / «هل يستطيع الطالب تسجيل الفيديو؟» — لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب. / «ماذا يحدث لمقرراتي إذا عدت إلى «الباقة الأساسية»؟» — يتوقف «التعلّم» لطلابك وفريقك من التجديد التالي دون أن يُحذف شيء، فتبقى المقررات والاختبارات والملفات محفوظة وتعود عند الترقية. / «من يرى بيانات الطالب في «التعلّم»؟» — المركز هو المسؤول عن بيانات طلابه في «التعلّم»، والمنصة تعالجها نيابةً عنه. يرى الطالب تقدّمه ونتائجه، ويرى ولي الأمر تقدّم أبنائه ونتائجهم، ويرى المدرس طلاب مقرراته فقط.

**EN**

- **h1:** Online learning for your students
- **tag:** New
- **lead:** Online courses, lessons and quizzes your students study in the center’s portal on a phone or a computer, with encrypted videos that do not play outside the student’s account. “Learning” is included in the Learning plan and in the free trial.
- **mock:** — (a `centered` hero: no mock screen shows «التعلّم» yet)
- **Courses with their units and lessons** — A course is made of units, and each unit of lessons: text lessons with math, physics and chemistry formulas, PDF files, video lessons from YouTube, Vimeo, Google Drive, Facebook and other platforms, and online quizzes. A platform’s player loads only when the learner presses play.
- **Online quizzes, graded automatically** — Write your questions in the question bank, in types such as “Multiple choice (one answer)”, “True or false”, “Numeric answer” and “Essay”, then build a quiz from questions you pick or that are drawn at random from the bank, and set its duration and dates. The quiz is graded automatically, except essays, which the teacher grades, and it can be linked to an exam in “Exams” so that its marks go there.
- **Protected video lessons** — Upload a lesson video yourself: it is processed on the platform’s servers, and your students watch it in your center’s portal in a protected player, with encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video.
- **Students sign in themselves; guardians follow** — A student signs in with their own mobile number registered at the center, or with their student code and a PIN the center gives them, and studies in the portal on a phone or a computer. Guardians follow their children’s progress and results.
- **You choose who studies each course** — Open a course to all the center’s students, a group’s students, a grade, those who paid the month or the full course, or one student. Access follows the center’s own data: when a student moves to another group, pays the month or has a payment cancelled, what they see changes at once.
- **5 GB for learning files** — The Learning plan includes 5 GB for the files you upload to “Learning”: the PDFs, pictures and diagrams in your lessons, and videos once converted, in all their qualities. A video’s original file, kept for 30 days for reprocessing, does not count, nor do video lessons from YouTube and other platforms. The center’s owner adds space with packs of “Extra learning storage 5 GB”, and if the space fills up, nothing is deleted. [Plan and extra storage prices](/pricing)
- **FAQ:** “Is “Learning” in both plans?” — No. “Learning” is included in the Learning plan and in the free trial, not in the Basic plan. The center owner moves from the Basic plan to the Learning plan on the “Center subscription” page on any day of the paid period, and pays the price difference for the days left in it only. The prices are on the [pricing page](/pricing). / “Can a student record a video?” — Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder. / “What happens to my courses if I go back to the Basic plan?” — “Learning” stops for your students and staff from the next renewal, but nothing is deleted: courses, quizzes and files are kept and come back when you upgrade. / “Who sees a student’s data in “Learning”?” — The center is the controller of its students’ data in “Learning”, and the platform processes it on the center’s behalf. The student sees their own progress and results, guardians see their children’s, and a teacher sees only the students of their own courses.


---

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

---

## Phase 7: the real screens and the how-to tour of each feature page

Every live feature page (all but the desktop app) gets two more sections, written only when the media library holds
the showcase's pictures (`cms/seed/pages/feature-shots.ts`; without them the page is as above):
- **«من داخل النظام» / “Inside the system”** (`feature-rows`, `alternate`, paper), right after the details (which stay
  right under the hero, as above, so the pictures sit beyond a phone's first screens and the hero's text stays the
  page's first paint): framed real screenshots —
  the Arabic page the Arabic shots and the Arabic loop clips, the English page the English shots —, each row its title, text and checks;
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
| guide | تسجيل الحضور من كشف الحصة | Take attendance on the session register |
| guide lead | الخطوات الأولى من دليل «تسجيل الحضور من كشف الحصة» في مركز المساعدة، بأرقامها في الصور. | The first steps of the “Take attendance on the session register” guide in the help center, numbered as in the pictures. |
| tab `help.take-attendance.step1` | افتح الحصة — **1. افتح حصة اليوم** — من «المجموعات والحضور» ← «تسجيل الحضور» تظهر حصص اليوم بحالاتها، فافتح الحصة الجارية الآن. | Open the session — **1. Open today’s session** — Under “Groups & attendance” → “Take attendance”, today’s sessions show with their state: open the one running now. |
| tab `help.take-attendance.step2` | اختر الحالة — **2. حاضر، متأخر، بعذر، غائب** — اختر الطالب واضغط 1 أو 2 أو 3 أو 4، أو اضغط الحالة نفسها. تُحفظ التعديلات تلقائيًا. | Mark each student — **2. Present, late, excused, absent** — Pick a student and press 1, 2, 3 or 4, or tap the status itself. Changes save automatically. |
| tab `help.take-attendance.step3` | امسح، ثم «الكل حاضر» — **3 و4. امسح البطاقة، أو أنهِ الكشف بضغطة** — امسح بطاقة الطالب أو اكتب كوده فيُسجَّل حاضرًا، ثم «الكل حاضر» أو «الباقون غائبون». | Scan, then “All present” — **3–4. Scan the card, or finish in one tap** — Scan the student’s card or type the code to mark them present, then “All present” or “Rest absent”. |

### `/features/reception`

| Key | AR | EN |
|---|---|---|
| lead | شاشة الاستقبال بعد مسح البطاقة، وملخص اليوم عند الإغلاق، والتحصيل من صفحة الطالب، كما تظهر في ECMS Pro. | The reception screen after a card scan, today’s summary at closing and collecting from the student page, as they look in ECMS Pro. |
| `feat.reception.card` (desk, loop `clip.reception-collect`) | **بطاقة الطالب بعد المسح** — يمسح الموظف البطاقة، فتظهر المستحقات الآن والمتأخرات والرصيد وآخر إيصال وحصص اليوم، ولوحة الأرقام جاهزة للتحصيل. | **The student’s card after a scan** — Staff scan the card: what is due now, overdue amounts, credit, the last receipt and today’s sessions show, with the keypad ready to collect. |
| ✓ | طرق الدفع التي يقبلها مركزك. | The payment methods your center accepts. |
| ✓ | «الباقي بعد الدفع» قبل التأكيد. | What remains after the payment, before you confirm. |
| ✓ | الحضور والتسميع والواجب والاختبارات على الشاشة نفسها. | Attendance, recitation, homework and exams on the same screen. |
| `feat.reception.summary` (desk) | **ملخص اليوم عند الإغلاق** — المحصَّل والمسترد والصافي حسب طريقة الدفع، وكل إيصال برقمه ووقته وطالبه ومبلغه، ثم «طباعة» ليوقّع المستلم. | **Today’s summary at closing** — Collected, refunded and net by payment method, every receipt with its number, time, student and amount, then “Print” for the receiver to sign. |
| `help.collect-and-receipts.step7` (desk) | **أو من صفحة الطالب** — «تحصيل دفعة» من صفحة الطالب، ويعرض النظام كيف سيُوزَّع المبلغ على المستحقات قبل الحفظ، وتُسجَّل أي زيادة رصيدًا للطالب. | **Or from the student’s page** — “Receive payment” on the student’s page: before saving you see how the amount is applied to the dues, and anything extra becomes the student’s credit. |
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
