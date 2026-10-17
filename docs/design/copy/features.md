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
| lead | كل ما يحتاجه المركز التعليمي من الحضور حتى رسالة ولي الأمر وموقع المركز، في باقة واحدة ودون إضافات مدفوعة. | Everything an education center needs, from attendance to the parent’s message and the center’s website, in one plan with no paid add-ons. |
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
| families | `lms` | المنصة التعليمية — اشتراك تلقائي في دورة الشهر على tadreb.live عند السداد. | Learning platform — Automatic enrollment in the month’s course on tadreb.live once it is paid. |
| admin | `roles` | الأدوار والصلاحيات — لكل مستخدم ما يحتاجه فقط. | Roles and permissions — Every user gets exactly what they need. |
| admin | `import-export` | الاستيراد والتصدير — انقل بياناتك من إكسل، وصدّر أي قائمة. | Import and export — Bring your data from Excel and export any list. |
| admin | `center-address` | رابط خاص لكل مركز — رابط وقاعدة بيانات مستقلة، ونطاق خاص إن أردت. | An address for every center — Its own address and database, and your own domain if you want one. |
| soon | `desktop` | تطبيق سطح المكتب — نافذة مستقلة لنظامك على الكمبيوتر. | Desktop app — Your system in its own window on a computer. |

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
- **FAQ:** «هل أحتاج إلى قارئ رموز؟» — لا. يمكنك كتابة الكود أو اختيار الحالة بالضغط، والقارئ يجعل المسح أسرع. / «ماذا لو سجّل جهازان الحضور في الوقت نفسه؟» — يحفظ النظام كل تعديل على حدة، ولا يكتب كشف قديم فوق حضور سُجِّل عند الباب.

**EN**

- **h1:** Attendance and self check-in
- **lead:** Take the whole group’s attendance from the session register in under a minute, or let students check themselves in by scanning their cards at the door.
- **mock:** `attendance`
- **A register for every session** — Four statuses: present, late, excused, absent. Pick a student and press 1, 2, 3 or 4, move with the arrow keys, or scan their card to mark them present. “All present” and “Rest absent” finish the register in one tap, and changes save automatically.
- **Self check-in at the door** — The self check-in device shows “Scan your card”; the student scans it and is checked in to their current session. Check-in opens before the session by the time you set (30 minutes by default), and students count as late after the number of minutes you choose. The device never shows amounts or marks; a student with no session now is told to see the front desk.
- **A student from another group** — When a student attends another group’s session, add them to that register as a free make-up. Before adding them, the system warns you about a clash with their own session, or a different grade or subject. When both sessions carry the same lesson number, in groups with the same teacher, subject and grade, the student is not counted absent in their own group.
- **Student cards** — Print cards with your logo and the student’s name, code and grade, plus a QR code and a barcode, on A4 paper (10 cards a sheet) or on a PVC card printer.
- **FAQ:** “Do I need a scanner?” — No. You can type the code or tap the status; a scanner just makes it faster. / “What if two devices take attendance at the same time?” — Every change is saved on its own, and an old register never overwrites a check-in made at the door.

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
- **FAQ:** «ماذا لو انقطع الاتصال أثناء التحصيل؟» — تحتفظ الشاشة بالعملية حتى تتأكد من تسجيلها، فلا تُسجَّل الدفعة مرتين. / «هل يمكن إعادة طباعة إيصال؟» — نعم، من الشاشة نفسها أو من صفحة الطالب.

**EN**

- **h1:** Reception screen and receipts
- **lead:** One screen for the front desk: scan a student’s card to see their sessions and dues, then collect, print the receipt and record attendance and marks without leaving it.
- **mock:** `pos`
- **Find a student any way** — Scan the card, or type the code, name, mobile number or national ID. It works even when the keyboard is set to Arabic.
- **Collect in seconds** — A large keypad, quick amounts (“Due” and “Total open”) and the payment methods your center accepts, such as cash, Vodafone Cash and InstaPay. Before you collect you see what remains after the payment, and any extra goes to the student’s credit.
- **A thermal receipt, printed at once** — On an 80 mm or 58 mm printer or on A5 paper, with no print dialog once the browser is set up for silent printing. Every receipt is numbered and carries a QR code that opens a copy on the student’s or parent’s phone.
- **Today’s summary** — Each staff member sees what they collected today by payment method, and prints it at closing.
- **More at the front desk** — From the same card: check the student in to today’s session, enter recitation and homework marks, and record exam scores.
- **FAQ:** “What if the connection drops while collecting?” — The screen keeps the payment until it confirms it was recorded, so it is never recorded twice. / “Can I reprint a receipt?” — Yes, from the reception screen or the student’s page.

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
- **فريق يعمل معًا** — أسند المحادثة إلى زميل، وأغلقها بعد إنهائها، وأعد فتحها عند الحاجة. تظهر المحادثات لمالك المركز ومدير المركز والسكرتير، ولا تظهر للمدرسين أبدًا.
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
- **A team working together** — Assign a conversation to a colleague, close it once it is done and reopen it when needed. Chats show to the center’s owner, its administrator and the secretary — never to teachers.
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
- **موقع مبدئي من بياناتك** — اضغط «إنشاء موقع مبدئي» واختر تصميمًا، فتُنشأ مسودات الصفحات من اسم المركز وشعاره وعنوانه وأرقامه ومجموعاته ومدرسيه. لا يُنشر شيء قبل مراجعتك.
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
- **A starter site from your data** — Press “Create a starter site” and pick a design: the pages are drafted from the center’s name, logo, address, phones, groups and teachers. Nothing is published before you review it.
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
| `lms` | ربط المنصة التعليمية | the learning platform |
| `roles` | الأدوار والصلاحيات | roles and permissions |
| `import-export` | الاستيراد والتصدير | import and export |
