# Pricing (`/pricing`, `/en/pricing`)

Bound to `plans` / `plan_prices` (`docs/SAAS-DESIGN.md` §2.1, §5.1). Prices are VAT-inclusive (`amount_gross`), shown
through `num()` with «ج.م» / "EGP". Until a price row exists the page shows the «تواصل معنا» state. The saving is
computed: `round((1 − yearly ÷ (monthly × 12)) × 100)`. The M1.1 mock (`docs/design/mock/pricing.html`) shows both
states with the illustrative prices 1,140 ج.م a month and 11,400 ج.م a year (saving 17%).

**The seed is the source of truth** (`apps/api/src/cms/seed/pages/pricing.ts`, the plan texts in `seed/plans.ts`); this
file mirrors it.

**Phase 10 (2026-10-23, `docs/PHASE10-PLANS-PLAN.md`):** two public plans side by side — «الباقة الأساسية» (`standard`,
1,140 ج.م a month / 11,400 a year) and «باقة التعلّم» (`learning`, 1,640 / 16,400, highlighted: the owner's answer 8),
VAT included — and under the Learning plan's prices the storage pack's line, bound to the add-on and its price
(«مساحة تعلّم إضافية 5 جيجابايت: 150 ج.م شهريًا» / 1,500 a year). Gone: «سعر واحد»، «باقة واحدة»، «لا توجد إضافات
مدفوعة». The feature grid is what BOTH plans include; six questions join the FAQ (the difference, the trial plan, upgrading
mid-period, extra storage, what counts, moving back to Basic). No price or pack limit is written in the page. Protected
video is offered to every learning center since 2026-10-23 (the owner approved the P2 copy on 2026-10-22): the
difference and the Learning plan's features use the approved P2 lines (`learning/claims.md`), and the storage answer
counts the converted videos, never a video's original kept 30 days (`docs/LEARNING.md` §8). Online payment is live (billing and enforcement on since 2026-10-15, `docs/BILLING.md`), so Phase 6
publishes everything below: the five timeline steps (the lifecycle defaults), the payment-methods band, the «اشتراك
المركز» mock screen and every billing question, plus the WhatsApp costs question (`docs/WHATSAPP.md` §1: the center
contracts with Meta and pays Meta for template messages). «كل شيء مشمول» has nine groups; the three Phase 3–5 ones carry
the «جديد» badge.

## Page head and toggle

| Key | AR | EN |
|---|---|---|
| h1 (SEO-D, O3) | أسعار الباقتين: سعر ثابت لكل مركز | Pricing: two plans, one flat price per center |
| lead | الباقة الأساسية لإدارة مركزك من الحضور حتى رسالة ولي الأمر، وباقة التعلّم تضيف إليها المقررات والاختبارات الإلكترونية لطلابك. شهريًا أو سنويًا، دون رسوم على عدد الطلاب. | The Basic plan runs your center, from attendance to the parent’s message; the Learning plan adds online courses and quizzes for your students. Monthly or yearly, with no per-student fees. |
| toggle (aria) | مدة اشتراك المركز | Billing period |
| toggle.month | شهري | Monthly |
| toggle.year | سنوي | Yearly |
| toggle.saving | التوفير: {{n}}% | Save {{n}}% |

## Plan cards

One card per public plan, in the plans' order (Basic, then Learning); the Learning card is highlighted (`plans.highlight`).

| Key | AR | EN |
|---|---|---|
| name (editable) | الباقة الأساسية | Basic plan |
| tagline (editable) | كل ما يحتاجه مركزك لإدارة الطلاب والحضور والتحصيل والتواصل | Everything your center needs to run students, attendance, payments and messages |
| learning.name (editable) | باقة التعلّم | Learning plan |
| learning.tagline (editable) | كل ما في الباقة الأساسية، ومعها التعلّم الإلكتروني لطلاب مركزك | Everything in the Basic plan, plus online learning for your students |
| learning.includes (editable `features`) | كل ما في الباقة الأساسية / مقررات ودروس واختبارات إلكترونية في بوابة المركز / دروس نصية بمعادلات رياضية ورموز كيميائية / ملفات PDF، ودروس فيديو من YouTube وVimeo وGoogle Drive وFacebook ومنصات أخرى / فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو / اختبارات بتصحيح تلقائي / يدخل الطالب برقم محموله أو بكوده ورقمه السري / 5 جيجابايت لملفات التعلّم، ويمكن زيادتها بمساحة إضافية | Everything in the Basic plan / Online courses, lessons and quizzes in the center’s portal / Text lessons with math equations and chemistry notation / PDF files, and video lessons from YouTube, Vimeo, Google Drive, Facebook and other platforms / Encrypted videos that do not play outside the student’s account; a moving watermark that reveals who leaked the video / Auto-graded quizzes / Students sign in with their own mobile number or their code and PIN / 5 GB for learning files, with extra storage when you need it |
| addon.line (bound: the add-on's name and price, under the prices of a plan whose entitlements the add-on requires) | {{name}}: {{amount}} ج.م شهريًا · {{name}}: {{amount}} ج.م سنويًا — «مساحة تعلّم إضافية 5 جيجابايت: 150 ج.م شهريًا» | {{name}}: EGP {{amount}} a month · {{name}}: EGP {{amount}} a year |
| addon.name (editable, «الإضافات») | مساحة تعلّم إضافية 5 جيجابايت | Extra learning storage 5 GB |
| price.month | {{amount}} ج.م · شهريًا | EGP {{amount}} · a month |
| price.year | {{amount}} ج.م · سنويًا | EGP {{amount}} · a year |
| note.month | يُجدَّد كل شهر، ويمكنك التحويل إلى السنوي عند التجديد. | Renews every month; switch to yearly at renewal. |
| note.year | يعادل {{perMonth}} ج.م شهريًا. التوفير: {{n}}% مقارنة بالدفع الشهري. | Works out at EGP {{perMonth}} a month. You save {{n}}% compared with monthly. |
| vat | الأسعار شاملة ضريبة القيمة المضافة 14% | Prices include 14% VAT |
| contact.price (no price yet) | تواصل معنا | Contact us |
| contact.note | يحدد فريق المبيعات السعر معك حسب مدة اشتراك المركز. | Our sales team sets the price with you based on the billing period. |
| cta.primary | ابدأ تجربتك المجانية | Start your free trial |
| cta.secondary | احجز عرضًا توضيحيًا | Book a demo |
| trial.line | تجربة مجانية {{days}}، دون بيانات دفع | {{n}}-day free trial, no payment details |
| {{days}} of trial.line (rule 10 forms) | يومًا واحدًا · يومين · {{n}} أيام (3–10) · {{n}} يومًا (11–99): «تجربة مجانية 14 يومًا، دون بيانات دفع» | — |
| includes.title | تشمل الباقة | The plan includes |
| includes (editable `features`) | الحضور والحضور الذاتي وبطاقات الطلاب / شاشة الاستقبال والإيصالات الحرارية / الكتب والمذكرات: المخزون والبيع والنسخ المجانية / المدفوعات والأقساط والاسترداد / الحسابات: قيود تلقائية ووردية الصندوق وقائمة الدخل / الدرجات والاختبارات ورابط النتائج / رسائل واتساب والإشعارات / واتساب للأعمال من رقم مركزك ومحادثات واتساب / موقع المركز وبوابة الطلاب وأولياء الأمور / كل المستخدمين والأدوار التي يحتاجها مركزك | Attendance, self check-in and student cards / The reception screen and thermal receipts / Books and handouts: stock, sales and free copies / Payments, installments and refunds / Accounting: automatic entries, cash shifts and the income statement / Marks, exams and the results link / WhatsApp messages and notifications / WhatsApp Business from your own number, and WhatsApp chats / The center website and the student and guardian portal / All the users and roles your center needs |
| mock-only label | سعر توضيحي | Illustrative price |

[للمراجعة: «كل المستخدمين والأدوار التي يحتاجها مركزك» تعني عدم وجود حد للمستخدمين. حدود الباقة (`limits`) تُطبَّق منذ
Phase 9 على ملفات موقع المركز وملفات التعلّم وحدها، ولا حد فيها للطلاب أو المستخدمين.] [REVIEW: no published limit on
students or users; since Phase 9 `limits` are enforced on the website's media and the learning files only.]

## Everything included

| Key | AR | EN |
|---|---|---|
| h2 | كل هذا في الباقتين | All of this in both plans |
| lead | كل ما تراه هنا في الباقة الأساسية وفي باقة التعلّم، ومتاح لمركزك من أول يوم في التجربة، دون رسوم على عدد الطلاب. | Everything here is in both the Basic and the Learning plan, yours from the first day of the trial, with no per-student fees. |
| dashboard (Phase 11; the guided tours) | **لوحة المتابعة** — مؤشرات المركز اليوم في صفحة واحدة / حصص اليوم بحالاتها / أكثر الطلاب تأخرًا في السداد / بداية خطوة بخطوة وجولة في كل شاشة | **Dashboard** — Today’s figures on one page / Today’s sessions and their status / The students most behind on fees / A step-by-step start and a tour of every screen |
| groups (Phase 11) | **المجموعات والمواعيد** — مواعيد أسبوعية لكل مجموعة / حصص تُنشأ تلقائيًا من المواعيد / السعة وقائمة الانتظار / المدرسون والمواد والصفوف والقاعات | **Groups and schedules** — A weekly schedule for every group / Sessions created from the schedule / Capacity and a waitlist / Teachers, subjects, grades and rooms |
| students (Phase 11) | **الطلاب** — صفحة لكل طالب بتبويباتها / ولي الأمر ورقم محموله / الحضور والدرجات والمدفوعات في الصفحة نفسها / قائمة بالتصفية والتجميع والمفضلة | **Students** — A page for every student, with its tabs / The guardian and their mobile number / Attendance, marks and payments on the same page / A list with filters, grouping and favorites |
| attendance | **الحضور** — كشف حضور لكل حصة بأربع حالات / مسح بطاقة الطالب واختصارات لوحة المفاتيح / جهاز الحضور الذاتي عند الباب / حضور طالب من مجموعة أخرى | **Attendance** — A register for every session with four statuses / Card scanning and keyboard shortcuts / The self check-in device at the door / A student from another group |
| reception | **شاشة الاستقبال** — بحث بالبطاقة أو الكود أو الاسم أو رقم المحمول / تحصيل بلوحة الأرقام وطباعة صامتة / إيصال حراري 80 مم أو 58 مم برمز QR / ملخص اليوم لكل موظف / بيع الكتب والمذكرات وتسليم النسخ المجانية / وردية الصندوق و«إيرادات ومصروفات أخرى» | **Reception screen** — Find by card, code, name or mobile / Keypad collection and silent printing / An 80 mm or 58 mm thermal receipt with a QR code / Today’s summary for every staff member / Selling books and handouts, and handing over free copies / Cash shifts and “Other income and expenses” |
| payments | **المدفوعات** — خطط شهرية وبالحصة والدورة كاملة والتقسيط / رصيد يُخصم تلقائيًا من الشهور القادمة / المستحقات والمتأخرات لكل طالب / الاسترداد بإيصال خاص / الحسابات: قيود تلقائية وقائمة الدخل وميزان المراجعة والميزانية | **Payments** — Monthly, per-session, full-course and installment plans / Credit applied automatically to the coming months / Dues and overdue amounts per student / Refunds with their own voucher / Accounting: automatic entries, the income statement, the trial balance and the balance sheet |
| marks | **الدرجات والنتائج** — التسميع والواجب في كشف الحضور / اختبارات تُنشر نتائجها عند اعتمادها / رابط نتائج خاص لكل طالب / التقدير: ممتاز إلى ضعيف | **Marks and results** — Recitation and homework on the register / Exams with results you publish / A private results link for every student / Ratings from excellent to weak |
| messages | **التواصل** — رسائل واتساب للغياب والمستحقات والدرجات / نصوص رسائل تعدّلها بنفسك / إشعارات فورية داخل النظام / إعلانات لفريق المركز | **Communication** — WhatsApp messages for absences, dues and marks / Message text you edit yourself / Live in-app notifications / Announcements to your team |
| whatsapp «جديد» | **واتساب للأعمال** — الإرسال من رقم مركزك بضغطة / حالة التسليم والقراءة لكل رسالة / إرسال تلقائي للغياب والدرجات والنتائج / محادثات واتساب لفريقك | **WhatsApp Business** — One-tap sends from your center’s number / Delivered and read ticks on every message / Automatic absence, marks and results messages / WhatsApp chats for your team |
| website «جديد» | **موقع المركز** — أربعة تصاميم بالعربية والإنجليزية / المجموعات ومواعيدها والمدرسون / طلبات الالتحاق من الموقع / رابط مركزك أو نطاقك الخاص | **Center website** — Four designs, in Arabic and English / Courses, schedules and teachers / Inquiries from the site / Your center’s address or your own domain |
| portal «جديد» | **بوابة الطلاب وأولياء الأمور** — دخول برقم المحمول ورمز عبر واتساب / الحضور والدرجات والنتائج والمواعيد / رابط دخول برمز QR / المستحقات والإيصالات إن أردت | **Student and guardian portal** — Sign-in with a mobile number and a WhatsApp code / Attendance, marks, results and the schedule / A login link with a QR code / Dues and receipts if you choose |
| admin | **الإدارة والبيانات** — أدوار وصلاحيات لكل مستخدم / استيراد من إكسل وتصدير لكل قائمة / رابط خاص وقاعدة بيانات مستقلة / ربط المنصة التعليمية على tadreb.live | **Administration and data** — Roles and permissions for every user / Excel import and export of every list / Your own address and database / Connection to your learning platform on tadreb.live |

## How the free trial works (timeline)

Defaults from `docs/SAAS-DESIGN.md` §4 (editable lifecycle timers); the texts read the values.

| Step | AR (when — title — text) | EN (when — title — text) |
|---|---|---|
| 1 | اليوم 1 — تبدأ التجربة — كل مزايا باقة التعلّم لمدة 14 يومًا، دون بيانات دفع. | Day 1 — Your trial starts — Everything in the Learning plan for 14 days, no payment details. |
| 2 | قبل نهايتها — نذكّرك — قبل انتهاء التجربة بسبعة أيام ثم بثلاثة ثم بيوم واحد، فتختار الباقة والدفع الشهري أو السنوي. | Before it ends — We remind you — Seven days, three days and one day before the trial ends, so you can choose your plan, monthly or yearly. |
| 3 | بعد اليوم 14 — مهلة سداد 3 أيام — إن لم تشترك بعد، يعمل مركزك كالمعتاد ثلاثة أيام أخرى. | After day 14 — 3 days to pay — If you have not subscribed yet, your center works as usual for three more days. |
| 4 | ثم 7 أيام — للقراءة فقط — تتصفح بياناتك وتصدّرها، دون إضافة أو تعديل. | Then 7 days — Read-only — You can browse and export your data, but not add or change anything. |
| 5 | حتى تشترك — يُغلق المركز — ويبقى بإمكان مالك المركز الدخول والدفع في أي وقت، وتبقى قاعدة بيانات مركزك محفوظة، فلا تُحذف تلقائيًا. | Until you subscribe — The center is locked — The center owner can still sign in and pay at any time, and your center’s database is kept: it is never deleted automatically. |

| Key | AR | EN |
|---|---|---|
| h2 | كيف تعمل التجربة المجانية | How the free trial works |
| lead | تبدأ دون بيانات دفع، ولا تدفع شيئًا قبل أن تقرر. | You start with no payment details, and you pay nothing until you decide. |

Step 5 says «يُغلق المركز» and not «… وتصدير البيانات»: a locked (`billing_only`) center's owner reaches only the
«اشتراك المركز» page (`apps/web/src/app/core/layout/paywall-shell.ts`), so the export is offered in the read-only step
only.

## Payment methods

| Key | AR | EN |
|---|---|---|
| h2 | ادفع بالطريقة التي تناسبك | Pay the way that suits you |
| lead | تدفع من صفحة الدفع الآمنة عبر فوري، وتصلك فاتورة بكل دفعة. | You pay on a secure payment page through Fawry and get an invoice for every payment. |
| chip.cards | البطاقات البنكية | Bank cards |
| chip.fawry | الدفع في منافذ فوري | Pay at any Fawry outlet |
| chip.wallets | المحافظ الإلكترونية | Mobile wallets |
| chip.myfawry | تطبيق myFawry | The myFawry app |
| note | لا نحفظ بيانات بطاقتك، ولا نخصم أي مبلغ تلقائيًا. تصلك فاتورة التجديد قبل نهاية المدة ومعها رابط الدفع. | We never store your card details or charge you automatically. The renewal invoice reaches you before the period ends, with a payment link. |

The four methods are those of the mediafish pay page with Fawry (`docs/BILLING.md` §1: Fawry card, Pay at Fawry, wallet,
myFawry).

## «اشتراك المركز» mock screen (`mock-screen`, `subscription`, laptop)

| Key | AR | EN |
|---|---|---|
| title | اشتراك مركزك في صفحة واحدة | Your center’s subscription on one page |
| caption | الباقة وموعد التجديد والفواتير، و«الدفع الآن» بطرق فوري. يراها مالك المركز وحده. | The plan, the next renewal and the invoices, with “Pay now” and the Fawry methods. Only the center owner sees it. |

## Billing FAQ

| # | AR question | AR answer | EN question | EN answer |
|---|---|---|---|---|
| 0a | ما الفرق بين الباقتين؟ | تشمل الباقتان كل ما يحتاجه مركزك لإدارة الطلاب والحضور والتحصيل والتواصل: شاشة الاستقبال، والمدفوعات، والدرجات، وواتساب للأعمال، وموقع المركز، وبوابة الطلاب وأولياء الأمور. وتضيف «باقة التعلّم» إليها «التعلّم»: مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومعها 5 جيجابايت لملفات التعلّم. | What is the difference between the two plans? | Both plans include everything your center needs to run students, attendance, payments and messages: the reception screen, payments, marks, WhatsApp Business, the center website and the student and guardian portal. The Learning plan adds “Learning”: online courses, lessons and quizzes your students study in the center’s portal, encrypted videos that do not play outside the student’s account, and 5 GB for learning files. |
| 0b | ما الباقة التي أجرّبها؟ | تبدأ التجربة المجانية على «باقة التعلّم» بكل مزاياها لمدة 14 يومًا. وعند اشتراك مركزك تختار «الباقة الأساسية» أو «باقة التعلّم»، شهريًا أو سنويًا. وإذا اخترت «الباقة الأساسية» تبقى مقرراتك واختباراتك الإلكترونية محفوظة، وتعود إليها متى رقّيت باقتك. | Which plan do I try? | The free trial runs on the Learning plan, with everything in it, for 14 days. When you subscribe, you choose the Basic or the Learning plan, monthly or yearly. If you choose the Basic plan, your online courses and quizzes are kept, and they come back whenever you upgrade. |
| 1 | هل الأسعار شاملة الضريبة؟ | نعم. كل الأسعار المعروضة شاملة ضريبة القيمة المضافة 14%، والمبلغ الذي تراه هو ما تدفعه. | Do prices include tax? | Yes. Every price shown includes 14% VAT; the amount you see is the amount you pay. |
| 2 | ما الفرق بين الدفع الشهري والسنوي؟ | لكل باقة المزايا نفسها في الحالتين. يُدفع السنوي مرة واحدة كل عام بسعر أقل من مجموع اثني عشر شهرًا، والتوفير ظاهر بجوار زر «سنوي». | What is the difference between monthly and yearly? | Each plan has the same features either way. Yearly is paid once a year for less than twelve monthly payments; the saving is shown next to “Yearly”. |
| 3 | كيف أدفع؟ | من صفحة «اشتراك المركز» يفتح لك رابط دفع آمن عبر فوري: ببطاقة بنكية، أو بمحفظة إلكترونية، أو برقم مرجعي تدفعه في أي منفذ من منافذ فوري أو من تطبيق myFawry. | How do I pay? | The “Center subscription” page opens a secure Fawry payment link: pay by bank card, by mobile wallet, or with a reference number at any Fawry outlet or in the myFawry app. |
| 4 | متى يبدأ اشتراك مركزي المدفوع؟ | إذا اشتركت أثناء التجربة يبدأ اشتراك مركزك المدفوع بعد نهايتها، بالباقة والمساحة الإضافية التي اخترتها، فلا تخسر أي يوم منها. | When does my center’s paid subscription start? | If you subscribe during the trial, the paid period starts when the trial ends, with the plan and the extra storage you chose, so you lose none of it. |
| 4a | هل أستطيع الترقية في منتصف الشهر؟ | نعم. ينتقل مالك المركز من «الباقة الأساسية» إلى «باقة التعلّم» من صفحة «اشتراك المركز» في أي يوم من الفترة المدفوعة، ويدفع فرق السعر بين الباقتين عن الأيام المتبقية منها فقط، وتعمل الباقة الجديدة فور الدفع. وإذا كان التجديد التالي مدفوعًا مقدمًا، تصبح الترقية متاحة من أول يوم في الفترة الجديدة. | Can I upgrade in the middle of the month? | Yes. The center owner moves from the Basic plan to the Learning plan on the “Center subscription” page on any day of the paid period, and pays the price difference for the days left in it only; the new plan works as soon as it is paid. If the next renewal is already paid, the upgrade becomes available from the first day of the new period. |
| 4b | ماذا لو احتجت إلى مساحة أكبر لملفات التعلّم؟ | أضف «مساحة تعلّم إضافية 5 جيجابايت» إلى «باقة التعلّم» من صفحة «اشتراك المركز»، بالسعر المعروض تحت الباقة. تُضاف المساحة فور الدفع، وتدفع عنها في الفترة الحالية للأيام المتبقية منها فقط، ثم تتجدد مع اشتراك المركز. ويمكنك إضافة أكثر من حزمة. | What if I need more space for learning files? | Add “Extra learning storage 5 GB” to the Learning plan on the “Center subscription” page, at the price shown under the plan. The space is added as soon as it is paid — for the current period you pay for the days left only — and then renews with the center’s subscription. You can add more than one pack. |
| 4c | ماذا يُحسب من مساحة ملفات التعلّم؟ | ملفات «التعلّم» كلها: ملفات PDF والصور والرسوم في الدروس، والفيديوهات التي ترفعها بعد تحويلها بكل جوداتها. ولا يُحسب الملف الأصلي للفيديو الذي يُحفظ 30 يومًا لإعادة المعالجة، ولا دروس الفيديو من YouTube والمنصات الأخرى لأنها تبقى على تلك المنصات، ولا صور موقع المركز. وإذا امتلأت المساحة لا يُحذف شيء: تبقى الدروس كما هي، ويتوقف رفع ملفات جديدة حتى تزيد المساحة. | What counts toward the learning storage? | Every file of “Learning”: the PDFs, pictures and diagrams in your lessons, and the videos you upload once they are converted, in all their qualities. A video’s original file, kept for 30 days for reprocessing, does not count, nor do video lessons from YouTube and other platforms, because they stay on those platforms, nor your center website’s pictures. If the space fills up, nothing is deleted: your lessons stay as they are, and new uploads stop until you add space. |
| 4d | هل أستطيع العودة إلى الباقة الأساسية؟ | نعم، ويسري ذلك من التجديد التالي: اختر «الباقة الأساسية» للتجديد من صفحة «اشتراك المركز»، وتبقى «باقة التعلّم» حتى نهاية الفترة المدفوعة. بعدها يتوقف «التعلّم» لطلابك وفريقك دون أن يُحذف شيء، فتبقى المقررات والاختبارات والملفات محفوظة وتعود عند الترقية. وبالطريقة نفسها تقلّل المساحة الإضافية أو تزيلها من التجديد التالي. | Can I go back to the Basic plan? | Yes, from the next renewal: choose the Basic plan for the renewal on the “Center subscription” page, and the Learning plan stays until the end of the paid period. Then “Learning” stops for your students and staff, but nothing is deleted: courses, quizzes and files are kept and come back when you upgrade. You reduce or remove extra storage from the next renewal the same way. |
| 5 | هل يتجدد اشتراك المركز تلقائيًا؟ | لا نخصم أي مبلغ تلقائيًا. تصلك فاتورة التجديد قبل نهاية المدة بسبعة أيام إذا كان الدفع شهريًا، وبأربعة عشر يومًا إذا كان سنويًا، ومعها رابط الدفع. | Does my center’s subscription renew automatically? | We never charge you automatically. The renewal invoice reaches you seven days before a monthly period ends, or fourteen days before a yearly one, with a payment link. |
| 6 | ماذا لو تأخرت في دفع التجديد؟ | يعمل مركزك كالمعتاد سبعة أيام بعد نهاية المدة، ثم يصبح للقراءة فقط، ولا يُغلق إلا بعد ذلك. ويستطيع مالك المركز الدفع في أي وقت ليعود كل شيء كما كان. | What if I pay the renewal late? | Your center works as usual for seven days after the period ends, then becomes read-only, and is closed only after that. The center owner can pay at any time to restore everything. |
| 7 | هل يمكنني التحويل من الشهري إلى السنوي؟ | نعم، ويسري التغيير من التجديد التالي: عند صدور فاتورة التجديد اضغط «تغيير دورة الدفع إلى …» عليها، فتصدر فاتورة جديدة للدورة التي تختارها، دون حساب فروق عن المدة الحالية. | Can I switch from monthly to yearly? | Yes, from the next renewal: once the renewal invoice is issued, press “Change the billing period to …” on it, and a new invoice is issued for the period you choose, with no proration for the current period. |
| 8 | كيف ألغي اشتراك مركزي؟ | يسري الإلغاء في نهاية المدة المدفوعة. بعدها تبقى بياناتك متاحة للعرض والتصدير ثلاثين يومًا. | How do I cancel? | Cancellation takes effect at the end of the paid period. After that your data stays available to view and export for thirty days. |
| 9 | هل يمكن استرداد ما دفعته؟ | تشرح سياسة الاسترداد متى يحق لك استرداد ما دفعته وكيف تطلبه. | Can I get a refund? | The refund policy explains when you can get your money back and how to ask for it. |
| 10 | هل يتغير السعر بعدد الطلاب أو المستخدمين؟ | لا. سعر كل باقة ثابت لكل مركز، مهما كان عدد طلابه. | Does the price depend on students or users? | No. Each plan has a flat price per center, whatever its size. |
| 10a | هل تشمل الباقتان واتساب للأعمال؟ ومن يدفع تكلفة الرسائل؟ | نعم، واتساب للأعمال ومحادثات واتساب مشمولان في الباقتين، ولا يضيف ECMS Pro أي رسوم على الرسائل. يربط مركزك رقمه من خلال حسابه الخاص لدى Meta، وتحاسبه Meta مباشرةً على رسائل القوالب حسب أسعارها. وإن لم تربط رقمك، تُرسل الرسائل عبر واتساب على جهاز الموظف كما هي الآن. | Do both plans include WhatsApp Business, and who pays for the messages? | Yes. WhatsApp Business and WhatsApp chats are included in both plans, and ECMS Pro adds no fee for messages. Your center connects its number through its own Meta account, and Meta charges it directly for template messages at its own prices. Without a connected number, messages go through WhatsApp on the staff member’s device, as they do today. |
| 10b | هل توجد رسوم إضافية على موقع المركز أو البوابة؟ | لا. موقع المركز وبوابة الطلاب وأولياء الأمور مشمولان في الباقتين. | Is there an extra fee for the website or the portal? | No. The center website and the student and guardian portal are included in both plans. |
| 11 | هل أحصل على فاتورة؟ | نعم، تصلك فاتورة بكل دفعة باسم مركزك، شاملة ضريبة القيمة المضافة. | Do I get an invoice? | Yes. Every payment comes with an invoice in your center’s name, including VAT. |
| 12 | مَن يستطيع الدفع وإدارة اشتراك المركز؟ | مالك المركز وحده؛ يرى صفحة «اشتراك المركز» ويدفع منها. | Who can pay and manage the center’s subscription? | The center owner only; they see the “Center subscription” page and pay from it. |

| Key | AR | EN |
|---|---|---|
| h2 | أسئلة اشتراك المركز والدفع | Subscription and payment questions |
| more | لم تجد إجابتك؟ تواصل معنا | Didn’t find your answer? Contact us |

## CTA band

| Key | AR | EN |
|---|---|---|
| h2 | ابدأ بالتجربة، وقرّر بعد أن تراه في مركزك | Start with the trial and decide once you see it at your center |
| lead | 14 يومًا على باقة التعلّم بكل مزاياها. لا تحتاج إلى بيانات دفع للبدء. | 14 days of the Learning plan with everything in it. No payment details needed to start. |
| cta.primary | ابدأ تجربتك المجانية | Start your free trial |
| cta.secondary | احجز عرضًا توضيحيًا | Book a demo |
