# Home (`/`, `/en`)

Blocks in order (site-kit names): `announcement`, header, `hero`, `stats`, `feature-rows` (pairs), `feature-bento`,
`feature-rows` (the «الجديد» showcase), `feature-grid` («لمن ECMS Pro؟»), `product-tour`, `feature-grid` (trust and
security), `steps`, `testimonials`, `pricing` (teaser), `faq`, `cta-band`, footer. The M1.1 mock
(`docs/design/mock/home.html`, `home-en.html`) rendered the Phase 1 copy; Phase 6 (docs/PHASE6-MARKETING-PLAN.md
«B — content») added the new features, the showcase, «لمن ECMS Pro؟» and the trust section, and the mock-fidelity spec
lists every mock text it replaced.

**The seed is the source of truth** (`apps/api/src/cms/seed/pages/home.ts`, `globals.ts`); this file mirrors it. What
the seed publishes where this deck offers a choice: step 1 in its **instant** variant with the code boxes (production
signs up in instant mode since 2026-10-15; switch it with the mode), the testimonials **hidden** in both languages until
real quotes exist (owner decision 2026-10-16), and the CTA band's WhatsApp line **on** with the sales number
(`contact.whatsapp` = +20 11 25353363, owner decision 2026-10-16). «جديد» / “New” is the badge of the four Phase 3–5
features (WhatsApp Business, WhatsApp chats, the center website, the portal).

## Announcement bar (global, editable)

| Key | AR | EN |
|---|---|---|
| tag | جديد | New |
| text | مقررات ودروس واختبارات إلكترونية في بوابة المركز، في «باقة التعلّم». | Courses, lessons and online quizzes in your center’s portal, in the Learning plan. |
| link | تعرّف على التعلّم (← `/features/learning`) | More about Learning |

Phase 11: the bar announces «التعلّم» in the approved P1 line (`docs/design/copy/learning/claims.md`), named with its plan;
before it announced WhatsApp Business and the WhatsApp chats («واتساب للأعمال من رقم مركزك، ومحادثات واتساب.»).

## Header and navigation (global)

| Key | AR | EN |
|---|---|---|
| brand.tagline | إدارة المراكز التعليمية | Education center management |
| nav.features | المزايا | Features |
| nav.tour | جولة في النظام | Product tour |
| nav.pricing | الأسعار | Pricing |
| nav.faq | الأسئلة الشائعة | FAQ |
| nav.blog | المدونة | Blog |
| nav.help | المساعدة | Help |
| nav.lang | English | العربية |
| nav.signin | دخول | Sign in |
| nav.cta | ابدأ تجربتك المجانية | Start your free trial |
| nav.menu (aria) | القائمة | Menu |
| skip link | انتقل إلى المحتوى | Skip to content |
| seo_defaults.description (the site-wide meta description) | سجّل الحضور بمسح البطاقة، وحصّل الرسوم واطبع الإيصال فورًا، وأرسل الدرجات إلى أولياء الأمور من رقم مركزك على واتساب. جرّب ECMS Pro مجانًا 14 يومًا. | Take attendance with a card scan, collect fees and print receipts on the spot, and send marks to parents from your own WhatsApp number. Try it free for 14 days. |

## Hero

| Key | AR | EN |
|---|---|---|
| eyebrow | نظام إدارة المراكز التعليمية في مصر | Education center management for Egypt |
| h1 (SEO-D, O3: the M1.1 mock's «مركزك التعليمي في نظام واحد», recorded in mock-fidelity.spec.ts) | إدارة مركزك التعليمي في نظام واحد | Run your education center in one system |
| lead | سجّل الحضور بمسح بطاقة الطالب، وحصّل الرسوم واطبع الإيصال في ثوانٍ، وأرسل الغياب والدرجات إلى أولياء الأمور من رقم مركزك على واتساب. ومعه موقع لمركزك وبوابة لأولياء الأمور. | Take attendance with a card scan, collect fees and print the receipt in seconds, and send absences and marks to parents from your center’s own WhatsApp number. With a website for your center and a portal for parents. |
| cta.primary | ابدأ تجربتك المجانية لمدة 14 يومًا | Start your 14-day free trial |
| cta.secondary | احجز عرضًا توضيحيًا | Book a demo |
| assure.1 | كل المزايا خلال التجربة | Every feature during the trial |
| assure.2 | دون بيانات دفع | No payment details |
| assure.3 | بالعربية والإنجليزية | Arabic and English |
| flow (aria) | من مسح البطاقة إلى رسالة ولي الأمر | From the card scan to the parent’s message |
| flow.1–4 | مسح البطاقة · تسجيل الحضور · التحصيل وطباعة الإيصال · رسالة ولي الأمر | Card scan · Check-in · Payment and receipt · The parent’s message |
| toast (in the picture) | تم تسجيل الحضور: رياضيات الثالث الثانوي · حاضر | Checked in: Mathematics, Grade 12 · Present |
| figure description (screen readers) | شاشة الاستقبال في ECMS Pro بعد مسح بطاقة طالب: تم تسجيل حضوره، ويظهر المبلغ المستحق ولوحة الأرقام للتحصيل، ومعها الإيصال الحراري المطبوع ورسالة الدرجات التي وصلت إلى ولي الأمر عبر واتساب. | The ECMS Pro reception screen after a student’s card was scanned: the student is checked in, the amount due and the keypad are ready, next to the printed thermal receipt and the marks message the parent received on WhatsApp. |

## Trust bar (facts, not metrics)

| Key | AR | EN |
|---|---|---|
| aria | لماذا ECMS Pro | Why ECMS Pro |
| 1 | **قاعدة بيانات مستقلة** · لكل مركز، على رابطه الخاص | **A database of its own** · For every center, on its own address |
| 2 | **14 يومًا مجانًا** · بكل المزايا ودون بيانات دفع | **14 days free** · Every feature, no payment details |
| 3 | **من رقم مركزك** · رسائل واتساب بحالة التسليم والقراءة، والردود في صندوق واحد | **From your own number** · WhatsApp messages with delivered and read ticks, and replies in one inbox |
| 4 | **4 تصاميم لموقعك** · موقع لمركزك بالعربية والإنجليزية، تحرره بنفسك | **4 website designs** · A site for your center in Arabic and English, edited by you |

Four facts (one row at 1440). Phase 6 replaced the M1.1 facts «6 رسائل جاهزة» and «إيصال حراري» with the WhatsApp
number and the website designs; both stay true and are told on the reminders and reception pages.

## Problem → solution

| Key | AR | EN |
|---|---|---|
| h2 | ما تفعله اليوم بالورق، يتولاه النظام | What you do on paper today, the system takes over |
| lead | الكشوف الورقية ودفاتر التحصيل ومكالمات أولياء الأمور تستهلك وقت فريقك كل يوم. هذا ما يتغيّر من أول أسبوع. | Paper registers, collection notebooks and calls to parents take your team’s time every day. Here is what changes in the first week. |
| col.before | قبل ECMS Pro | Before ECMS Pro |
| col.after | مع ECMS Pro | With ECMS Pro |
| 1.before | كشف حضور ورقي لكل حصة، ثم نقله إلى دفتر في آخر اليوم. | A paper register for every session, copied into a notebook at the end of the day. |
| 1.after | **كشف حضور على الشاشة** حاضر ومتأخر وبعذر وغائب بضغطة أو بمسح البطاقة، والتعديلات تُحفظ تلقائيًا. | **An on-screen register** Present, late, excused or absent in one tap or a card scan, saved automatically. |
| 2.before | إيصالات مكتوبة باليد، وحساب يدوي للمتبقي على كل طالب. | Handwritten receipts, and every student’s balance worked out by hand. |
| 2.after | **تحصيل من شاشة الاستقبال** إيصال حراري مرقّم يُطبع فورًا، والمستحق والرصيد محسوبان لكل طالب في كل لحظة. | **Payments at the reception screen** A numbered thermal receipt prints at once, and every student’s dues and credit are always up to date. |
| 3.before | مكالمات ورسائل لأولياء الأمور واحدًا بعد الآخر. | Calls and messages to parents, one after another. |
| 3.after | **رسائل واتساب من رقم المركز** للغياب والمستحقات والدرجات، تُرسل بضغطة، ورسائل الغياب والدرجات تلقائيًا إن أردت، وتظهر حالة التسليم والقراءة. ويُسجَّل كل ما أُرسل حتى لا يتكرر دون قصد. | **WhatsApp messages from the center’s number** For absences, dues and marks, sent in one tap (absences and marks automatically too, if you want), with delivered and read ticks. Every message sent is logged, so none goes out twice by mistake. |
| 4.before | ردود أولياء الأمور تصل إلى هواتف الموظفين الشخصية، ولا يتابعها أحد. | Parents’ replies land on the staff’s personal phones, and nobody follows them up. |
| 4.after | **المحادثات في صندوق واحد** تصل ردود أولياء الأمور إلى «محادثات واتساب» داخل النظام، ومعها الطالب المرتبط بالرقم، ويرد فريقك برقم المركز. | **Chats in one inbox** Parents’ replies reach “WhatsApp chats” inside the system, with the student linked to the number, and your team answers with the center’s number. |
| 5.before | لا تعرف مَن تأخر في السداد إلا في آخر الشهر. | You find out who is behind on payments only at the end of the month. |
| 5.after | **المتأخرات أمامك دائمًا** على الصفحة الرئيسية وفي قائمة المستحقات، مع إشعار فوري بكل تحصيل. | **Overdue amounts always in view** On the home page and the dues list, with a live notification for every payment. |
| 6.before | ولي الأمر يتصل ليسأل عن الحضور والدرجات والمواعيد. | Parents call to ask about attendance, marks and the schedule. |
| 6.after | **بوابة لأولياء الأمور** يدخل ولي الأمر برقم محموله فيرى الحضور والدرجات والنتائج المنشورة والمواعيد، دون مكالمة. | **A portal for parents** Parents sign in with their mobile number to see attendance, marks, published results and the schedule, with no phone call. |
| 7.before | بيانات الطلاب موزعة بين ملفات إكسل وأوراق. | Student data scattered across Excel files and paper. |
| 7.after | **كل البيانات في مكان واحد** استيراد من إكسل بربط الأعمدة، وبحث وتصفية وتصدير في كل قائمة. | **All your data in one place** Import from Excel by matching columns, then search, filter and export every list. |

## Feature bento

Twelve tiles (the catalog's limit), rows of 7 + 5, 5 + 7, 4 + 4 + 4 twice, 7 + 5. The four new features and Phase 10's
«التعلّم» (`/features/learning`) are small icon tiles with the «جديد» badge; the desktop app («قريبًا»), the center address
and (Phase 10: «التعلّم» took its tile) the tadreb.live connection `/features/lms` stay on `/features`. Phase 11: the last
row is the dashboard (7, drawn with the `kpis` mock screen) and the groups and schedules (5, an icon tile); the roles and the
import tiles left for them — both pages stay on `/features`, whose cards carry those two tiles' texts.
2026-10-29: «الكتب والمذكرات» (`/features/books`, «جديد», an icon tile) took the reminders tile's place; `/features/reminders`
stays on `/features`, whose reminders card carries that tile's text (the M1.1 mock's).
2026-10-29 (acc-content): «الحسابات» (`/features/accounting`, «جديد», an icon tile) took the WhatsApp chats tile's place — the
least the page loses: the chats are told three more times on the home page (the pairs' «المحادثات في صندوق واحد», the
«الجديد» showcase's chat screen and the product tour's second tab); `/features/whatsapp-chat` keeps its `/features` card and
its footer link. Accounting's interactive screen is the «الجديد» showcase's first row (below).

| Key | AR | EN |
|---|---|---|
| h2 | كل ما يحتاجه المركز في يومه | Everything a center needs in a day |
| lead | من أول طالب يدخل من الباب إلى ملخص اليوم عند الإغلاق. اختر ميزة لتعرف تفاصيلها. | From the first student through the door to the day’s summary at closing. Pick a feature to learn more. |
| badge (new tiles) | جديد | New |
| attendance.title | الحضور والحضور الذاتي | Attendance and self check-in |
| attendance.text | كشف لكل حصة بأربع حالات واختصارات لوحة المفاتيح ومسح البطاقة. وعند الباب يمسح الطالب بطاقته بنفسه على جهاز الحضور الذاتي. | A register for every session with four statuses, keyboard shortcuts and card scanning. At the door, students scan their own card on the self check-in device. |
| reception.title | شاشة الاستقبال والإيصالات | Reception screen and receipts |
| reception.text | امسح البطاقة فتظهر مستحقات الطالب وحصصه. حصّل بلوحة الأرقام، واطبع إيصالًا حراريًا يحمل رمز QR لعرضه على الهاتف. | Scan a card to see the student’s dues and sessions. Collect on the keypad and print a thermal receipt with a QR code to view it on a phone. |
| payments.title | المدفوعات والأقساط والاسترداد | Payments, installments and refunds |
| payments.text | اشتراك شهري أو بالحصة أو الدورة كاملة أو بالتقسيط. تُضاف الشهور تلقائيًا، ويُحسب الرصيد والمتأخرات، وللاسترداد إيصال خاص. | Monthly, per session, full course or installments. Months are added automatically, credit and overdue amounts are tracked, and refunds get their own voucher. |
| marks.title | الدرجات ونتائج واتساب | Marks and WhatsApp results |
| marks.text | التسميع والواجب في كشف الحضور، واختبارات تُنشر نتائجها، ورابط نتائج خاص بكل طالب يصل إلى ولي الأمر عبر واتساب بعد كل حصة. | Recitation and homework on the attendance register, exams with results you publish, and a private results link for every student that reaches the parent on WhatsApp after each session. |
| whatsapp-business.title «جديد» | واتساب للأعمال | WhatsApp Business |
| whatsapp-business.text | رسائل المركز من رقمه مباشرة، بحالة التسليم والقراءة، أو تلقائيًا بعد حفظ الكشف. | The center’s messages from its own number, with delivered and read ticks, or automatically once the register is saved. |
| accounting.title «جديد» | الحسابات | Accounting |
| accounting.text | قيود تلقائية من كل عملية، ووردية الصندوق في الاستقبال، وقائمة الدخل كل شهر. | Automatic entries from every operation, cash shifts at the front desk and the income statement every month. |
| center-website.title «جديد» | موقع المركز | Center website |
| center-website.text | المجموعات ومواعيدها والمدرسون ونموذج تسجيل، بأربعة تصاميم. | Courses and their schedules, teachers and a sign-up form, in four designs. |
| portal.title «جديد» | بوابة الطلاب وأولياء الأمور | Student and guardian portal |
| portal.text | الحضور والدرجات والنتائج والمواعيد على هاتف ولي الأمر. | Attendance, marks, results and the schedule on the parent’s phone. |
| books.title «جديد» | الكتب والمذكرات | Books and handouts |
| books.text | بيع الكتب والمذكرات وتسليم النسخ المجانية من شاشة الاستقبال، والمخزون محسوب لكل صنف. | Sell books and handouts and hand over free copies at the reception screen, with the stock kept for every item. |
| learning.title «جديد» | التعلّم الإلكتروني | Online learning |
| learning.text | في باقة التعلّم: مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز. | In the Learning plan: online courses, lessons and quizzes your students study in the center’s portal. |
| dashboard.title (mock `kpis`) | لوحة المتابعة | Dashboard |
| dashboard.text | مؤشرات المركز اليوم وحصصه بحالاتها، وأكثر الطلاب تأخرًا في السداد مع التحصيل بضغطة، وإشعارات فورية لفريقك. | Today’s figures and sessions with their status, the students most behind on fees with one-tap collection, and live notifications for your team. |
| groups-schedules.title | المجموعات والمواعيد | Groups and schedules |
| groups-schedules.text | مواعيد أسبوعية لكل مجموعة، وحصص تُنشأ وحدها، والمدرسون والمواد والصفوف والقاعات. | A weekly schedule for every group, sessions created on their own, and your teachers, subjects, grades and rooms. |

## «الجديد في ECMS Pro» (showcase rows, `#new`)

Four alternating rows, each with its mock screen (`wa-status`, `chat`, `center-site`, `portal`), the «جديد» badge,
up to four checks and a link to the feature page. 2026-10-29: «الحسابات» first, five rows — its screen `accounting` is
INTERACTIVE: four screens of the app behind tabs the visitor picks (the shift's close, «إيرادات ومصروفات أخرى», «قائمة
الدخل», «ميزان المراجعة»; a radio group, no script).

| Key | AR | EN |
|---|---|---|
| h2 | الجديد في ECMS Pro | New in ECMS Pro |
| lead | الحسابات ووردية الصندوق، وواتساب للأعمال من رقم مركزك، ومحادثات واتساب، وموقع لكل مركز، وبوابة لأولياء الأمور. كلها مشمولة في الباقتين، دون رسوم إضافية. | Accounting and cash shifts, WhatsApp Business from your center’s number, WhatsApp chats, a website for every center and a portal for parents. All included in both plans, with no extra fee. |
| 0.title (mock `accounting`, interactive) | الحسابات: كل جنيه في مكانه | Accounting: every pound in its place |
| 0.text | كل تحصيل ومصروف قيدٌ مزدوج يُسجَّل وحده، ونقدية الاستقبال في ورديات تُغلق بعدّ الصندوق، والتقارير المالية جاهزة. اضغط التبويبات لترى الشاشات. | Every payment and expense is posted as a double entry by itself, the front desk’s cash runs in shifts closed with a count, and the financial reports are ready. Press the tabs to see the screens. |
| 0.points | وردية الصندوق: النقدية المتوقعة والمعدودة والفرق وسببه. / «إيرادات ومصروفات أخرى» من الاستقبال، بإذن مطبوع لكل عملية. / حد يومي لمصروفات كل كاشير، وما يتجاوزه ينتظر الاعتماد. / قائمة الدخل وميزان المراجعة ودفتر النقدية متى أردت. | Cash shifts: the expected and counted cash, and the difference with its reason. / “Other income and expenses” at the front desk, with a printed voucher for each. / A daily expense limit per cashier; anything over it waits for approval. / The income statement, the trial balance and the cash book whenever you want. |
| 0.link | تفاصيل الحسابات | More about accounting |
| 0.screen tabs (the interactive screen) | اختر شاشة: الوردية · إيرادات ومصروفات أخرى · قائمة الدخل · ميزان المراجعة | Pick a screen: The shift · Other income and expenses · Income statement · Trial balance |
| 1.title | رسائل المركز من رقمه على واتساب للأعمال | The center’s messages from its own WhatsApp Business number |
| 1.text | اربط رقم مركزك، فتُرسل رسائل الغياب والمستحقات والدرجات ونتائج الاختبارات بضغطة من رقم المركز، دون فتح واتساب على أي جهاز. | Connect your center’s number, and absence, dues, marks and exam-result messages go out in one tap from the center’s number, without opening WhatsApp on any device. |
| 1.points | حالة كل رسالة: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. / إرسال تلقائي اختياري بعد حفظ الكشف أو الدرجات أو نشر النتائج. / رموز الدخول إلى البوابة من رقم المركز نفسه. / حسابك لدى Meta باسم مركزك، ولا يضيف ECMS Pro أي رسوم على الرسائل. | Every message’s status: sent, then delivered, then read. / Optional automatic sends once the register or the marks are saved, or results published. / Portal sign-in codes from the center’s own number. / Your Meta account in your center’s name; ECMS Pro adds no fee for messages. |
| 1.link | تفاصيل واتساب للأعمال | More about WhatsApp Business |
| 2.title | محادثات واتساب: كل الردود في صندوق واحد | WhatsApp chats: every reply in one inbox |
| 2.text | تصل ردود أولياء الأمور والطلاب إلى النظام لا إلى هواتف الموظفين، فيرد فريقك برقم المركز ويعرف مع كل محادثة الطالب المرتبط بالرقم. | Replies from parents and students reach the system, not the staff’s phones: your team answers with the center’s number and sees the student linked to each conversation. |
| 2.points | غير المقروءة، والمسندة إليّ، والمغلقة، وبحث بالاسم أو الرقم. / إسناد المحادثة إلى زميل، وإغلاقها بعد إنهائها. / الصور والمستندات والرسائل الصوتية، وقوالب معتمدة بعد انتهاء نافذة الرد. / افتراضيًا لمالك المركز ومدير المركز والسكرتير، ولا تظهر للمدرسين. | Unread, assigned to me and closed, plus search by name or number. / Assign a conversation to a colleague, and close it once it is done. / Photos, documents and voice messages, and approved templates once the reply window closes. / By default for the owner, the administrator and the secretary — never teachers. |
| 2.link | تفاصيل محادثات واتساب | More about WhatsApp chats |
| 3.title | موقع لمركزك على رابطه أو نطاقك الخاص | A website for your center, on its address or your own domain |
| 3.text | موقع عام تنشئه من بيانات مركزك وتحرره بنفسك: المجموعات ومواعيدها، والمدرسون، ونموذج يصل إليك طلبَ التحاق. | A public site you build from your center’s data and edit yourself: courses and their schedules, teachers, and a form that reaches you as an inquiry. |
| 3.points | أربعة تصاميم جاهزة تعدّل ألوانها وخطها. / مواعيد المجموعات تتحدث تلقائيًا من النظام. / طلبات الالتحاق تصل إليك، وتفتح منها نموذج الطالب ببياناته بضغطة. / بالعربية والإنجليزية، على رابط مركزك أو نطاقك الخاص. | Four ready designs whose colors and font you adjust. / Course schedules update automatically from the system. / Inquiries reach you, and one tap opens the student form with their details. / In Arabic and English, on your center’s address or your own domain. |
| 3.link | تفاصيل موقع المركز | More about the center website |
| 4.title | بوابة الطلاب وأولياء الأمور | The student and guardian portal |
| 4.text | يدخل ولي الأمر برقم محموله ورمز يصله عبر واتساب، فيتابع أبناءه في المركز من هاتفه، دون مكالمة. | Parents sign in with their mobile number and a code sent on WhatsApp, and follow their children at the center from their phone, with no phone call. |
| 4.points | الحضور، والتسميع والواجب، والاختبارات والنتائج المنشورة، والمواعيد. / المستحقات والإيصالات فقط إذا فعّلها المركز. / كل رقم يرى طلابه فقط، ولا يرى بيانات غيرهم. / رابط دخول برمز QR لمن لا يستخدم واتساب. | Attendance, recitation and homework, published exams and results, and the schedule. / Dues and receipts only if the center turns them on. / Every number sees its own students only, never anyone else’s. / A login link with a QR code for parents who do not use WhatsApp. |
| 4.link | تفاصيل البوابة | More about the portal |

## «لمن ECMS Pro؟» (`#who`)

Four cards (`feature-grid`, four columns): a one-line promise and four checks each.

| Key | AR | EN |
|---|---|---|
| h2 | لمن ECMS Pro؟ | Who ECMS Pro is for |
| lead | لكل من يعمل في المركز ما يحتاجه، ولولي الأمر ما يطمئنه. | Everyone at the center gets what they need, and parents get peace of mind. |
| owner | **مالك المركز** — صورة المركز كله في نظرة واحدة، دون أن تسأل أحدًا. / المحصَّل هذا الشهر والمتأخرات على الصفحة الرئيسية. / إشعار فوري بكل تحصيل، وملخص يومي بالمتأخرات. / أدوار وصلاحيات لكل مستخدم. / اشتراك المركز وفواتيره في صفحة واحدة. | **The center owner** — The whole center at a glance, without asking anyone. / Collected this month and overdue amounts on the home page. / A live notification for every payment, and a daily overdue summary. / Roles and permissions for every user. / The center’s subscription and its invoices on one page. |
| secretary | **السكرتير وموظف الاستقبال** — التحصيل والحضور والرسائل من شاشة واحدة. / امسح البطاقة فتظهر حصص الطالب ومستحقاته. / إيصال حراري يُطبع فورًا. / رسائل الغياب والمستحقات بضغطة. / ردود أولياء الأمور في «محادثات واتساب». | **The secretary and the front desk** — Payments, attendance and messages from one screen. / Scan a card to see the student’s sessions and dues. / A thermal receipt that prints at once. / Absence and dues messages in one tap. / Parents’ replies in “WhatsApp chats”. |
| teacher | **المدرس** — حصصه ودرجات طلابه، دون المبالغ. / كشف الحضور بالأرقام أو بمسح البطاقة. / التسميع والواجب في الكشف نفسه. / اختبارات تُنشر نتائجها متى قرر. / رسائل الدرجات لمجموعاته بنفسه. | **The teacher** — Their sessions and students’ marks, never the money. / The register by number keys or card scans. / Recitation and homework on the same register. / Exams whose results they publish when they decide. / Marks messages for their own groups. |
| parent | **ولي الأمر** — يعرف كل شيء عن ابنه من هاتفه. / رسالة الغياب في يومها، والدرجات بعد الحصة. / رابط نتائج خاص لكل طالب. / بوابة بالحضور والدرجات والمواعيد. / إيصال برمز QR يفتح على الهاتف. | **The parent** — Knows how their child is doing from their phone. / The absence message on the day, marks after the session. / A private results link for every student. / A portal with attendance, marks and the schedule. / A receipt with a QR code that opens on the phone. |


## «مدرس وحدك أم صاحب مركز؟» (`#audiences`, 2026-10-30)

The three audience pages' internal links (`audiences.md`), a `feature-grid` after «لمن ECMS Pro؟»; a card's link is its title. The h1, title and description did not move.

| Key | AR | EN |
|---|---|---|
| h2 | مدرس وحدك أم صاحب مركز؟ | On your own, or running a center? |
| lead | اختر ما يشبه عملك، واقرأ ما كتبناه لك. | Pick what looks like your work, and read what we wrote for you. |
| tutors → `/features/private-tutors`, the link’s words K51’s «برنامج لمدرسي الدروس الخصوصية» / “Software for private tutors” | **مدرسو الدروس الخصوصية** — تدير مجموعاتك بنفسك من هاتفك، دون موظفين ودون قارئ رموز. | **Private tutors** — You run your own groups from your phone, with no staff and no scanner. |
| teachers → `/features/teachers`, the link’s words K52’s «برنامج للمدرسين» / “Software for teachers” | **المدرسون** — تنظّم طلابك ودرجاتهم، وتعلّمهم خارج القاعة في باقة التعلّم. | **Teachers** — You organize your students and their marks, and teach beyond the room with the Learning plan. |
| centers → `/features/tutoring-centers`, the link’s words K53’s «برنامج إدارة مراكز الدروس الخصوصية» / “Tutoring center management software” | **مراكز الدروس الخصوصية** — عدة مدرسين وموظف استقبال ومحاسب، ولكل منهم شاشته وصلاحياته. | **Tutoring centers** — Several teachers, a receptionist and an accountant, each with their own screen and permissions. |

## Product tour (6 tabs: the five daily screens and the WhatsApp inbox, second)

**Phase 7 (P7-E):** when the media library holds the showcase's pictures, each tab shows the real screen instead of its
mock — one tour per language, both anchored `#tour` (the Arabic one keeps the id `hometour`): the register
(`feat.attendance.sheet-done`, with the `clip.absence-send` loop on the Arabic page), the chats (`feat.whatsapp-chat.inbox`,
`clip.chat-reply`), the self check-in device (`feat.attendance.kiosk`), the student account (`feat.payments.student`), the
results on a phone (`feat.marks.results-phone`, `clip.marks-results`) and the home page (`feat.dashboard.home`). The texts
below do not change. The loops never play before the tour is on screen (preload none), so the hero keeps its LCP.

| Key | AR | EN |
|---|---|---|
| h2 | جولة في النظام | Product tour |
| lead | هذه هي الشاشات التي يعمل عليها فريقك كل يوم، كما تظهر في النظام. | These are the screens your team works on every day, as they appear in the system. |
| tab.1 | كشف الحضور | Attendance register |
| 1.title | كشف الحضور | Attendance register |
| 1.lead | افتح حصة اليوم، وسجّل حضور المجموعة كلها في أقل من دقيقة. | Open today’s session and take the whole group’s attendance in under a minute. |
| 1.points | حاضر ومتأخر وبعذر وغائب بضغطة، أو بالأرقام 1 إلى 4 من لوحة المفاتيح. / «الكل حاضر» و«الباقون غائبون» لإنهاء الكشف بسرعة. / درجة التسميع والواجب في الصف نفسه، ورسالة ولي الأمر جاهزة. | Present, late, excused or absent in one tap, or keys 1 to 4. / “All present” and “Rest absent” finish the register quickly. / Recitation and homework marks on the same row, and the parent’s message ready. |
| 1.link | تفاصيل تسجيل الحضور | More about attendance |
| tab.chat «جديد» | محادثات واتساب | WhatsApp chats |
| chat.title | محادثات واتساب | WhatsApp chats |
| chat.lead | ردود أولياء الأمور على رقم المركز في صندوق واحد، يرد منه فريقك دون هواتف شخصية. | Parents’ replies to the center’s number in one inbox, answered by your team without personal phones. |
| chat.points | غير المقروءة والمسندة إليّ والمغلقة في تصفية واحدة. / الطالب المرتبط بالرقم بجوار كل محادثة. / نافذة الرد 24 ساعة، ثم قوالب معتمدة. | Unread, assigned to me and closed, one filter away. / The student linked to the number beside every conversation. / A 24-hour reply window, then approved templates. |
| chat.link | تفاصيل محادثات واتساب | More about WhatsApp chats |
| tab.2 | الحضور الذاتي | Self check-in |
| 2.title | الحضور الذاتي وبطاقة الطالب | Self check-in and student cards |
| 2.lead | ضع جهازًا عند الباب، فيمسح كل طالب بطاقته ويدخل حصته دون انتظار. | Put a device at the door: every student scans their card and walks into the session without queuing. |
| 2.points | يعرض اسم الطالب وحصته فقط، دون مبالغ أو درجات. / يُحتسب الطالب متأخرًا تلقائيًا حسب إعدادات المركز. / بطاقات بشعار المركز ورمز QR ورمز شريطي، تُطبع على ورق A4 أو طابعة بطاقات. | Shows the student’s name and session only, never amounts or marks. / Late arrivals are marked late automatically, by your center’s rule. / Cards with your logo, a QR code and a barcode, printed on A4 or a card printer. |
| 2.link | تفاصيل الحضور الذاتي | More about self check-in |
| tab.3 | حساب الطالب | Student account |
| 3.title | حساب الطالب | Student account |
| 3.lead | كل ما على الطالب وما دفعه في صفحة واحدة، محسوب دائمًا. | Everything a student owes and has paid on one page, always up to date. |
| 3.points | خطة دفع لكل اشتراك: شهري، أو بالحصة، أو الدورة كاملة، أو تقسيط. / الشهور تُضاف تلقائيًا، والزيادة تبقى رصيدًا يُخصم من الشهور القادمة. / استرداد بإيصال خاص، مع سحب الطالب من مجموعاته إن أردت. | A payment plan per enrollment: monthly, per session, full course or installments. / Months are added automatically; overpayments stay as credit for the coming months. / Refunds with their own voucher, and an option to withdraw the student from their groups. |
| 3.link | تفاصيل المدفوعات والأقساط | More about payments |
| tab.4 | نتائج الطالب | Student results |
| 4.title | نتائج الطالب على هاتف ولي الأمر | Results on the parent’s phone |
| 4.lead | لكل طالب رابط نتائج خاص يفتح دون تسجيل دخول، ويصل مع رسالة الدرجات عبر واتساب. | Every student has a private results link that opens without signing in and arrives with the marks message on WhatsApp. |
| 4.points | الحضور والتسميع والواجب والاختبارات لكل مادة ومدرس. / التقدير المصري: ممتاز، جيد جدًا، جيد، مقبول، ضعيف. / لا تظهر نتائج أي اختبار حتى ينشرها المدرس. | Attendance, recitation, homework and exams per subject and teacher. / The Egyptian rating scale: excellent, very good, good, pass, weak. / No exam result shows until the teacher publishes it. |
| 4.link | تفاصيل الدرجات والنتائج | More about marks and results |
| tab.5 | الصفحة الرئيسية | Home page |
| 5.title | الصفحة الرئيسية | Home page |
| 5.lead | صورة المركز اليوم في نظرة واحدة، ومنها إلى أي عمل بضغطة. | Your center today at a glance, and any task one tap away. |
| 5.points | الطلاب المستمرون وحصص اليوم ونسبة الحضور. / المحصَّل هذا الشهر والمتأخرات، وأكثر الطلاب تأخرًا في السداد. / يرى كل مستخدم ما تسمح به صلاحياته فقط. | Active students, today’s sessions and the attendance rate. / Collected this month, overdue amounts and the students most behind on payments. / Every user sees only what their permissions allow. |
| 5.link | تفاصيل لوحة المتابعة | More about the dashboard |

## Tour video (Phase 11, under the product tour)

The ~3-minute tour (`docs/design/copy/tour.md`; the media items `tour.ar` / `tour.en`): a click-to-play file video with
its music, the Arabic tour on the Arabic page and the English one on the English page. Same section on `/features`,
before the closing band.

| Key | AR | EN |
|---|---|---|
| h2 | ECMS Pro في ثلاث دقائق | ECMS Pro in three minutes |

## Trust and security (`#trust`)

Six cards (`feature-grid`, three columns). Only what runs today: one database per center (`docs/PRIVACY.md` §8), roles
and permissions (teachers never see money or chats), the nightly backups and their encrypted off-site copy
(`docs/OPS.md` §6), TLS and sealed secrets, the processor and privacy notices (`docs/PORTAL.md` §11,
`docs/WHATSAPP.md` §9), the media CDN and no third-party trackers on center sites and the portal (`docs/SITE.md` §5.1,
`docs/PORTAL.md` §5).

| Key | AR | EN |
|---|---|---|
| h2 | بيانات مركزك في أمان | Your center’s data, kept safe |
| lead | ما نفعله لحماية بيانات طلابك وأولياء أمورهم، كما هو مطبَّق في النظام. | What we do to protect your students’ and parents’ data, as it runs in the system. |
| 1 | **قاعدة بيانات لكل مركز** — بيانات مركزك في قاعدة بيانات خاصة به، منفصلة تمامًا عن المراكز الأخرى، وتستطيع تصدير أي قائمة منها. | **A database for every center** — Your center’s data lives in a database of its own, fully separate from other centers, and you can export any list from it. |
| 2 | **لكل مستخدم ما يحتاجه فقط** — أدوار وصلاحيات لكل شاشة. المدرس لا يرى المبالغ، ولا يرى محادثات واتساب. | **Each user sees only what they need** — Roles and permissions for every screen. Teachers never see the money or the WhatsApp chats. |
| 3 | **نسخ احتياطية يومية** — نسخة احتياطية كل ليلة لكل مركز، ونسخة مشفّرة منها خارج الخادم. | **Daily backups** — A backup of every center every night, and an encrypted copy of it off the server. |
| 4 | **اتصال مشفّر ومفاتيح محمية** — كل الصفحات عبر https. ورموز واتساب للأعمال ومفاتيح المنصة التعليمية تُحفظ مشفّرة، ولا تُعرض بعد حفظها. | **Encrypted connections, protected keys** — Every page runs over https. WhatsApp Business tokens and learning-platform keys are stored encrypted and never shown after saving. |
| 5 | **إشعارات خصوصية واضحة** — يقبل مالك المركز إشعار معالجة البيانات قبل تفعيل البوابة أو واتساب للأعمال، ويوافق ولي الأمر على إشعار الخصوصية عند أول دخول. | **Clear privacy notices** — The center owner accepts a data processing notice before the portal or WhatsApp Business is turned on, and parents accept a privacy notice at their first sign-in. |
| 6 | **سريع، ومواقع المراكز دون أدوات تتبع** — صور المواقع من شبكة توصيل المحتوى (CDN)، ولا تحمّل مواقع المراكز ولا البوابة أي أدوات تتبع، ولا تُحمَّل الخريطة أو الفيديو من Google إلا بعد الضغط عليهما. | **Fast, and center sites with no trackers** — Site images come from a content delivery network (CDN), and center websites and the portal load no trackers: a Google map or video loads only after a click. |

## «كيف تبدأ» (steps)

| Key | AR | EN |
|---|---|---|
| h2 | ابدأ في ثلاث خطوات | Get started in three steps |
| lead | لا تحتاج إلى تركيب أي برنامج. يعمل النظام في المتصفح على الكمبيوتر والهاتف. | Nothing to install. It runs in the browser on a computer or a phone. |
| step label | الخطوة {{n}} | Step {{n}} |
| 1.title | أنشئ حسابك | Create your account |
| 1.text (instant, **seeded**) | أدخل اسمك ورقم المحمول، ثم رمز التأكيد الذي يصلك في رسالة. | Enter your name and mobile number, then the confirmation code we send you. |
| 1.text (assisted) | أرسل اسمك ورقم المحمول وبيانات مركزك، ويتصل بك فريقنا لتفعيل مركزك. | Send your name, mobile number and center details, and our team will call you to activate your center. |
| 1.visual | خانات رمز التأكيد (`otp`) في الوضع الفوري؛ دون رسم في وضع المراجعة | The code boxes (`otp`) in instant mode; none in assisted mode |
| 2.title | جهّز مركزك | Set up your center |
| 2.text | اختر اسم مركزك ورابطه، ثم استورد طلابك من ملف إكسل. | Choose your center’s name and address, then import your students from an Excel file. |
| 3.title | ابدأ العمل | Start working |
| 3.text | اطبع بطاقات الطلاب، وافتح شاشة الاستقبال، وسجّل حضور أول حصة. | Print the student cards, open the reception screen and take your first session’s attendance. |

## Testimonials (placeholders until real, consented quotes exist)

| Key | AR | EN |
|---|---|---|
| h2 | من أصحاب المراكز | From center owners |
| 1.quote | كنا نقضي أول ساعة من كل يوم في مراجعة الكشوف. الآن يسجّل الطالب حضوره بنفسه عند الباب. | We used to spend the first hour of every day checking registers. Now students check themselves in at the door. |
| 1.who | اسم توضيحي — مدير مركز تعليمي، الجيزة | Placeholder name — Center manager, Giza |
| 2.quote | أكثر ما يطمئنني أن لكل إيصال رقمًا، وأن ولي الأمر يستطيع أن يراه على هاتفه. | What reassures me most is that every receipt has a number, and parents can see it on their phones. |
| 2.who | اسم توضيحي — محاسب، مركز تعليمي في المنصورة | Placeholder name — Accountant, a center in Mansoura |
| 3.quote | رسالة الدرجات بعد كل حصة جعلت أولياء الأمور يتابعون معنا أسبوعًا بأسبوع. | The marks message after every session keeps parents following their children with us week by week. |
| 3.who | اسم توضيحي — مدرس رياضيات، الإسكندرية | Placeholder name — Mathematics teacher, Alexandria |

[للمراجعة: لا يُنشر هذا القسم حتى تتوفر آراء حقيقية بموافقة مكتوبة من أصحابها، تتضمن الاسم والصفة والمحافظة. إن لم
تتوفر عند الإطلاق، يُخفى القسم من المحرر.] [REVIEW: hide the section until real quotes with written consent exist.]

## Pricing teaser

Phase 10: two plans. The card is «باقة التعلّم» (`planCodes: ['learning']`: the highlighted plan the trial runs on); the
list is what both plans include; «تفاصيل الأسعار» leads to both plans on /pricing.

| Key | AR | EN |
|---|---|---|
| h2 | باقتان بسعر ثابت لكل مركز | Two plans, a flat price per center |
| lead | كل ما تراه هنا في الباقتين، وتضيف باقة التعلّم إليه المقررات والاختبارات الإلكترونية لطلابك. شهريًا أو سنويًا، شاملة ضريبة القيمة المضافة 14%، ودون رسوم على عدد الطلاب. | Everything listed here is in both plans, and the Learning plan adds online courses and quizzes for your students. Monthly or yearly, including 14% VAT, with no per-student fees. |
| list | الحضور والحضور الذاتي / شاشة الاستقبال والإيصالات / المدفوعات والاسترداد والحسابات / الدرجات والاختبارات والنتائج / واتساب للأعمال ومحادثات واتساب / موقع المركز وبوابة أولياء الأمور / رسائل التذكير والإشعارات / الأدوار والصلاحيات | Attendance and self check-in / Reception screen and receipts / Payments, refunds and accounting / Marks, exams and results / WhatsApp Business and WhatsApp chats / The center website and the parent portal / Reminders and notifications / Roles and permissions |

2026-10-29: the third line names «الحسابات» (eight lines is the list's limit: payments and accounting share one).
| plan.name | باقة التعلّم | Learning plan |
| plan.trialTag | تجربة {{days}} مجانًا | {{n}}-day free trial |
| {{days}} of plan.trialTag (rule 10 forms) | يوم واحد · يومين · {{n}} أيام (3–10) · {{n}} يومًا (11–99): «تجربة 14 يومًا مجانًا» | — |
| price (no price yet) | تواصل معنا | Contact us |
| price.note (no price yet) | يحدد فريق المبيعات السعر معك حسب مدة اشتراك المركز. | Our sales team sets the price with you based on the billing period. |
| price (with price) | {{monthly}} ج.م شهريًا | EGP {{monthly}} a month |
| cta.primary | ابدأ تجربتك المجانية | Start your free trial |
| cta.secondary | تفاصيل الأسعار | Pricing details |

## FAQ (home)

| # | AR question | AR answer | EN question | EN answer |
|---|---|---|---|---|
| 1 | هل يصلح ECMS Pro لإدارة مركز الدروس الخصوصية؟ | نعم، فقد صُمّم له، وكثيرون يسمّونه «برنامج السنتر»: نظام واحد للمجموعات ومواعيدها، والحضور بالبطاقة، والتحصيل والإيصالات، ورسائل واتساب لأولياء الأمور، سواء كان في مركزك مدرس واحد أو مدرسون كثيرون. | Does ECMS Pro suit a private tutoring center? | Yes, it is built for one, and many people call it a “center program”: one system for groups and their schedules, card attendance, fees and receipts and WhatsApp messages to parents, whether your center has one teacher or many. |
| 2 | هل أحتاج إلى بطاقة دفع لبدء التجربة؟ | لا. تبدأ التجربة دون أي بيانات دفع، وتستمر 14 يومًا بكل المزايا. وعند انتهائها تختار الباقة، والدفع الشهري أو السنوي. | Do I need a payment card to start the trial? | No. The trial starts without any payment details and lasts 14 days with every feature. When it ends, you choose your plan, and to pay monthly or yearly. |
| 3 | ماذا يحدث لبياناتي بعد انتهاء التجربة؟ | تبقى بياناتك كما هي. اشترك قبل انتهاء مهلة السداد لتكمل العمل دون انقطاع، أو بعدها في أي وقت ليعود كل شيء كما كان. ولا تُحذف قاعدة بيانات أي مركز تلقائيًا. | What happens to my data after the trial? | It stays as it is. Subscribe before the grace period ends to carry on without interruption, or at any time after that to get everything back. A center’s database is never deleted automatically. |
| 4 | كيف تصل الرسائل إلى أولياء الأمور؟ | من رقم مركزك على واتساب للأعمال إذا ربطته: تُرسل الرسالة بضغطة أو تلقائيًا، وتظهر حالة التسليم والقراءة. وإن لم تربطه، يفتح النظام محادثة واتساب من جهاز الموظف والرسالة مكتوبة. وفي الحالتين يُسجَّل كل ما أُرسل حتى لا يتكرر. | How do messages reach parents? | From your center’s WhatsApp Business number once you connect it: a message goes out in one tap or automatically, with delivered and read ticks. Until then, the system opens a WhatsApp chat on the staff member’s device with the message written. Either way, every message is logged so it isn’t sent twice. |
| 5 | هل تتقاضون رسومًا على رسائل واتساب؟ | لا يضيف ECMS Pro أي رسوم على الرسائل، وواتساب للأعمال مشمول في الباقتين. تحاسب Meta مركزك مباشرةً على رسائل القوالب حسب أسعارها، لأن الرقم وحسابه لدى Meta باسم مركزك. | Do you charge for WhatsApp messages? | ECMS Pro adds no fee for messages, and WhatsApp Business is included in both plans. Meta charges your center directly for template messages at its own prices, because the number and its Meta account are in your center’s name. |
| 6 | هل يعمل النظام على الهاتف؟ | نعم. يعمل في متصفح الهاتف والكمبيوتر دون تثبيت. وتعمل شاشة الاستقبال وجهاز الحضور الذاتي على كمبيوتر بوضع ملء الشاشة. | Does it work on a phone? | Yes. It runs in the browser on phones and computers with nothing to install. The reception screen and the self check-in device run full screen on a computer. |
| 7 | هل يمكن أن يكون لمركزي موقع إلكتروني؟ | نعم، وهو مشمول في الباقتين. تنشئه من بيانات مركزك بأربعة تصاميم جاهزة، وتنشر عليه المجموعات ومواعيدها والمدرسين ونموذج تسجيل، على رابط مركزك أو نطاقك الخاص. | Can my center have its own website? | Yes, and it is included in both plans. You build it from your center’s data in one of four ready designs, with your courses and their schedules, your teachers and a sign-up form, on your center’s address or your own domain. |
| 8 | هل يمكنني نقل بيانات طلابي من إكسل؟ | نعم. ارفع ملف إكسل أو CSV، واربط أعمدته بحقول النظام، وراجع البيانات قبل الاستيراد. ويتوفر نموذج جاهز بالعربية. | Can I bring my students over from Excel? | Yes. Upload an Excel or CSV file, match its columns to the system’s fields and review the data before importing. A ready-made Arabic template is included. |
| 9 | كيف يتابع ولي الأمر ابنه؟ | برسالة واتساب بعد الحصة، ورابط نتائج خاص لكل طالب، وبوابة الطلاب وأولياء الأمور: يدخلها برقم محموله فيرى الحضور والدرجات والنتائج المنشورة والمواعيد. | How do parents follow their child? | With a WhatsApp message after the session, a private results link for every student, and the student and guardian portal: they sign in with their mobile number to see attendance, marks, published results and the schedule. |
| 10 | هل بيانات مركزي منفصلة عن المراكز الأخرى؟ | نعم. لكل مركز قاعدة بيانات مستقلة ورابط خاص، ولا يستطيع أي مركز الوصول إلى بيانات غيره. | Is my center’s data separate from other centers? | Yes. Every center has its own database and its own address, and no center can reach another center’s data. |
| 11 | ما الأجهزة التي أحتاجها لشاشة الاستقبال؟ | كمبيوتر بنظام Windows، وطابعة إيصالات حرارية 80 مم أو 58 مم، وقارئ رموز USB. ودليل التجهيز خطوة بخطوة في مركز المساعدة. | What hardware does the reception screen need? | A Windows computer, an 80 mm or 58 mm thermal receipt printer and a USB scanner. A step-by-step setup guide is in the help center. |
| 12 | هل يرى المدرس المبالغ؟ | لا. يرى المدرس مجموعاته وحصصه ودرجات طلابه فقط، ولا تظهر له المستحقات ولا المدفوعات. | Can teachers see the money? | No. Teachers see their own groups, sessions and their students’ marks only. Dues and payments are hidden from them. |
| 13 | كيف أدفع اشتراك المركز؟ | من صفحة «اشتراك المركز» عبر صفحة دفع آمنة: ببطاقة بنكية، أو بمحفظة إلكترونية، أو برقم مرجعي في أي منفذ من منافذ فوري أو من تطبيق myFawry. وتصلك فاتورة بكل دفعة. | How do I pay for my center’s subscription? | From the “Center subscription” page, on a secure payment page: by bank card, by mobile wallet, or with a reference number at any Fawry outlet or in the myFawry app. Every payment comes with an invoice. |

SEO-D (owner decision O1 (b), 2026-10-29): question 1 quotes the searched colloquial phrase of K01 (`seo-keywords.md`) — one of the two
mentions the site allows (the other is in the pillar post), each an ALLOW entry with its reason in `lint.py` and
`scripts/test/arabic-lint.spec.ts`.

| Key | AR | EN |
|---|---|---|
| faq.h2 | الأسئلة الشائعة | Frequently asked questions |
| faq.more | لم تجد إجابتك؟ تواصل معنا | Didn’t find your answer? Contact us |

## Final CTA band

| Key | AR | EN |
|---|---|---|
| h2 | جرّب ECMS Pro في مركزك 14 يومًا مجانًا | Try ECMS Pro at your center, free for 14 days |
| lead | أنشئ حساب مركزك، واستورد طلابك، وسجّل حضور أول حصة. | Create your center’s account, import your students and take your first session’s attendance. |
| cta.primary | ابدأ تجربتك المجانية | Start your free trial |
| cta.secondary | احجز عرضًا توضيحيًا | Book a demo |
| wa (**seeded**, every CTA band; «واتساب» links to `https://wa.me/201125353363`) | أو تحدّث مع فريق المبيعات عبر واتساب. | Or talk to our sales team on WhatsApp. |

## Footer (global)

| Key | AR | EN |
|---|---|---|
| about | نظام عربي لإدارة المراكز التعليمية في مصر: الحضور والتحصيل والدرجات ورسائل أولياء الأمور. | The Arabic-first system for education centers in Egypt: attendance, payments, marks and messages to parents. |
| col.product | المنتج | Product |
| product links | المزايا، الأسعار، التعلّم الإلكتروني، لوحة المتابعة، المجموعات والمواعيد، الطلاب، الكتب والمذكرات، واتساب للأعمال، موقع المركز، بوابة أولياء الأمور، شاشة الاستقبال، المنصة التعليمية | Features, Pricing, Online learning, Dashboard, Groups and schedules, Students, Books and handouts, WhatsApp Business, Center website, Parent portal, Reception screen, Learning platform |

2026-10-29: the product column holds the globals schema's twelve links; «الكتب والمذكرات» took «الحضور الذاتي»'s place (`/features/attendance` keeps its bento tile and its `/features` card).
| col.company | الشركة | Company |
| company links | من نحن، المدونة، تواصل معنا، احجز عرضًا توضيحيًا | About us, Blog, Contact us, Book a demo |
| col.help | المساعدة | Help |
| help links | مركز المساعدة، تجهيز شاشة الاستقبال، ربط رقم المركز على واتساب للأعمال، اشتراك المركز والدفع، دخول، نسيت رابط مركزك؟ | Help center, Setting up the reception screen, Connect your WhatsApp Business number, Subscription and payment, Sign in, Forgot your center’s address? |
| col.legal | القانونية | Legal |
| legal links | الشروط والأحكام، سياسة الخصوصية، سياسة الاسترداد، سياسة ملفات تعريف الارتباط، إعدادات ملفات تعريف الارتباط | Terms of service, Privacy policy, Refund policy, Cookie policy, Cookie settings |
| copyright | © {{year}} ECMS Pro. جميع الحقوق محفوظة. | © {{year}} ECMS Pro. All rights reserved. |
| legal entity line | [للمراجعة: الاسم القانوني للشركة · السجل التجاري رقم … · الرقم الضريبي …] | [REVIEW: legal name · commercial register no. … · tax ID …] |
| powered | Powered by tadreb.live | Powered by tadreb.live |
| staff link | — removed (Phase 7, P7-A): the platform team's console lives on its own host, `admin.ecms.tadreb.live`, and the marketing site never links it | — |
