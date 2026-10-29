# Builds docs/design/copy/seo.md from the table below plus the blog/help front matter, and checks the limits
# (the rendered <title> ≤ 60, description ≤ 160 characters), then runs lint.py over the deck and the mocks.
# A title here is the page's own part, as the CMS stores it in `seo.title`: the renderer appends « | ECMS Pro»
# (packages/shared/src/site/seo.ts seoTitle()), so the part never names the brand itself.
# Usage: python3 docs/design/copy/seo.py docs/design/copy
rows = [
# (path, ar_title, ar_desc, en_title, en_desc)
("/", "برنامج إدارة المراكز التعليمية في مصر",
 "برنامج عربي لإدارة المراكز التعليمية والدروس الخصوصية: الحضور بالبطاقة، والتحصيل والإيصالات، ورسائل واتساب لأولياء الأمور، وموقع وبوابة. جرّبه 14 يومًا مجانًا.",
 "Education center management software, Egypt",
 "Card attendance, fees and receipts, WhatsApp messages to parents from your own number, a website and a parent portal for your center. Try it free for 14 days."),
("/features", "برنامج إدارة الدروس الخصوصية: كل المزايا",
 "كل ما يحتاجه مركز الدروس الخصوصية: المجموعات ومواعيدها، والحضور بالبطاقة، والتحصيل والأقساط، ورسائل واتساب لأولياء الأمور، والموقع والبوابة والتعلّم الإلكتروني.",
 "Tuition center management system: features",
 "Groups and schedules, card attendance, fees and installments, WhatsApp messages to parents, a center website, a parent portal, and online learning in its plan."),
("/features/attendance", "برنامج حضور وغياب الطلاب بالبطاقة وQR",
 "كشف حضور وغياب لكل حصة بأربع حالات، ومسح بطاقة الطالب برمز QR أو الرمز الشريطي، وجهاز حضور ذاتي عند الباب، وسجل حضور تصفّيه وتصدّره إلى إكسل.",
 "Student attendance system with QR cards",
 "A register for every session with four statuses, student cards with a QR code and a barcode, a self check-in device at the door, and a log you can export."),
("/features/reception", "برنامج طباعة إيصالات الطلاب وشاشة الاستقبال",
 "امسح بطاقة الطالب بقارئ الرموز أو بالكاميرا فترى حصصه ومستحقاته، وحصّل بطريقة الدفع التي يقبلها مركزك، واطبع إيصالًا حراريًا مرقّمًا برمز QR، وراجع ملخص اليوم.",
 "Front desk screen and student receipt printing",
 "Scan a student’s card to see their sessions and dues, collect by the methods you accept, print a numbered thermal receipt with a QR code, and close the day."),
("/features/payments", "برنامج تحصيل رسوم الطلاب والأقساط",
 "خطط دفع شهرية وبالحصة وبالأقساط، وشهور تُضاف تلقائيًا، ومستحقات ومتأخرات ورصيد محسوبة لكل طالب، واسترداد بإيصال خاص. والمدرس لا يرى أي مبالغ.",
 "Tuition fee management: plans, dues, refunds",
 "Monthly, per-session and installment plans, months added automatically, dues, overdue amounts and credit per student, and refunds with their own voucher."),
("/features/marks", "برنامج رصد درجات الطلاب ونتائجهم",
 "التسميع والواجب في كشف الحصة بتقدير تلقائي، واختبارات تنشر نتائجها متى أردت، ورابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب.",
 "Student marks and results software",
 "Recitation and homework on the register with a rating, exams you publish when ready, and a private results link per student, sent to parents on WhatsApp."),
("/features/reminders", "رسائل الغياب والمستحقات لأولياء الأمور",
 "رسالة غياب جاهزة لكل غائب بعد حفظ الكشف، ورسالة مستحقات للمتأخرين في السداد، بنصوص تعدّلها بنفسك وسجل لكل رسالة، وإشعارات فورية لفريق المركز.",
 "Absence and fee reminders to parents",
 "A ready absence message for every absent student, fee reminders for overdue ones, with text you edit and a log of every message, plus live alerts for your team."),
("/features/whatsapp-business", "رسائل واتساب لأولياء الأمور من رقم المركز",
 "أرسل رسائل الغياب والدرجات والمستحقات لأولياء الأمور من رقم مركزك على واتساب للأعمال، بحالة التسليم والقراءة، بضغطة أو تلقائيًا بعد حفظ الكشف.",
 "WhatsApp messages to parents from your number",
 "Send absence, marks and dues messages to parents from your center’s WhatsApp Business number, with delivered and read ticks, in one tap or automatically."),
("/features/whatsapp-chat", "واتساب للأعمال لأكثر من موظف في المركز",
 "ردود أولياء الأمور على رقم مركزك في صندوق واحد يعمل عليه فريقك: إسناد المحادثة، والطالب المرتبط بكل رقم، والصور والمستندات، ولا تظهر للمدرسين.",
 "A shared WhatsApp inbox for your center’s team",
 "Parents’ replies to your center’s number in one inbox your team shares: assignment, the student behind each number, photos and documents. Never for teachers."),
("/features/center-website", "موقع إلكتروني لمركز تعليمي من بيانات النظام",
 "موقع لمركزك يأخذ المجموعات ومواعيدها والمدرسين من النظام، ونموذج التحاق يصل إليك، بأربعة تصاميم وبالعربية والإنجليزية، على رابطك أو نطاقك، دون رسوم إضافية.",
 "A website for your education center",
 "A site built from your system: courses, schedules and teachers, a form that reaches you as an inquiry, four designs, Arabic and English, on your link or domain."),
("/features/portal", "بوابة أولياء الأمور لمتابعة الطالب",
 "يتابع ولي الأمر حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم من هاتفه، بدخول برقم المحمول ورمز عبر واتساب، ويرى طلابه فقط. مشمولة في الباقة.",
 "Parent portal to follow each student",
 "Parents follow their children’s attendance, marks, results and schedule on their phone, signing in with a mobile number and a WhatsApp code. In every plan."),
("/features/learning", "منصة تعليمية للمراكز بفيديو محمي واختبارات",
 "مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي في بوابة مركزك، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو.",
 "Online learning platform for your center",
 "Courses, auto-graded quizzes, encrypted videos that do not play outside the student’s account, and a moving watermark that reveals who leaked the video."),
("/features/lms", "اشتراك تلقائي في دورات tadreb.live",
 "يشترك الطالب تلقائيًا في دورة الشهر على موقعك التعليمي في tadreb.live بمجرد سداد الشهر، دون إدخال يدوي.",
 "Automatic enrollment on tadreb.live",
 "Students are enrolled in the month’s course on your tadreb.live learning site as soon as that month is paid, with no manual entry."),
("/features/roles", "صلاحيات المستخدمين والأدوار في المركز",
 "المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد، ولكل دور صلاحيات تحددها لكل شاشة. والمدرس يرى مجموعاته فقط دون أي مبالغ.",
 "User roles and permissions for your center",
 "Owner, administrator, secretary, accountant, teacher and assistant, with permissions you set per screen. Teachers see their own groups and never the money."),
("/features/import-export", "استيراد بيانات الطلاب من إكسل وتصديرها",
 "انقل طلابك ومجموعاتهم ومتأخراتهم السابقة من ملف إكسل بنموذج عربي جاهز وربط للأعمدة ومراجعة قبل الحفظ، وصدّر أي قائمة.",
 "Import students from Excel, export any list",
 "Move your students, their groups and past dues from Excel with a ready Arabic template, column matching and a review before saving, and export any list."),
("/features/center-address", "رابط ونطاق وقاعدة بيانات مستقلة لكل مركز",
 "يعمل مركزك على رابطه الخاص وبقاعدة بيانات مستقلة ونسخ احتياطية يومية، ويمكنك ربط نطاقك الخاص بشهادة أمان تصدر تلقائيًا.",
 "Its own address, domain and database",
 "Your center runs on its own address with its own database and daily backups, and you can connect your own domain with an automatic security certificate."),
("/features/dashboard", "لوحة متابعة المركز التعليمي ومؤشراته",
 "مؤشرات المركز اليوم: الطلاب المستمرون وحصص اليوم ونسبة الحضور والمحصَّل والمتأخرات، وإشعارات فورية لفريقك، وقائمة «ابدأ مركزك خطوة بخطوة».",
 "Education center dashboard and daily figures",
 "Today’s figures at a glance: active students, today’s sessions, attendance rate, collections and overdue amounts, live team notifications and a guided start."),
("/features/groups-schedules", "برنامج مواعيد المجموعات والحصص",
 "مجموعات بمادتها ومدرسها وصفها ومواعيدها الأسبوعية، وحصص تُنشأ تلقائيًا، وتسجيل الطلاب بالسعة وقائمة الانتظار، والمدرسون والمواد والصفوف والقاعات.",
 "Group schedules and sessions software",
 "Groups with their subject, teacher, grade and weekly schedule, sessions created automatically, enrollments with capacity and a waitlist, and your master data."),
("/features/students", "برنامج إدارة بيانات الطلاب وأولياء الأمور",
 "صفحة لكل طالب: بياناته وولي أمره ومجموعاته وحضوره ودرجاته ومدفوعاته، وقائمة طلاب بالتصفية والتجميع والتصدير، واستيراد الطلاب من إكسل.",
 "Student and guardian records software",
 "A page for every student: details, guardian, groups, attendance, marks and payments, a students list with filters, grouping and export, and Excel import."),
("/features/books", "الكتب والمذكرات: المخزون والبيع في مركزك",
 "أصناف برموزها الشريطية وملصقاتها، واستلام البضاعة والجرد، والبيع وتسليم النسخ المجانية من شاشة الاستقبال، والبيع السريع، والمرتجعات والتقارير.",
 "Books and handouts: stock and sales",
 "Items with barcodes and labels, receiving goods and stock counts, sales and free copies at the reception, quick sales, returns and reports."),
("/features/accounting", "برنامج حسابات المراكز التعليمية",
 "قيود مزدوجة تلقائية من كل عملية، ووردية الصندوق في شاشة الاستقبال، والمصروفات بحد يومي واعتماد، والخزائن، وقائمة الدخل وميزان المراجعة، في الباقتين.",
 "Accounting for education centers",
 "Automatic double entries from every operation, cash shifts at the front desk, expenses with a daily limit and approval, the income statement and trial balance."),
("/features/desktop", "تطبيق سطح المكتب (قريبًا)",
 "نافذة مستقلة لنظام مركزك على Windows وmacOS وLinux. قريبًا.",
 "Desktop app (coming soon)",
 "Your center’s system in its own window on Windows, macOS and Linux. Coming soon."),
("/pricing", "أسعار برنامج إدارة المراكز التعليمية",
 "باقتان بسعر ثابت لكل مركز شامل الضريبة، دون رسوم على عدد الطلاب: الأساسية لإدارة مركزك، وباقة التعلّم معها. ادفع عبر فوري، وجرّب 14 يومًا مجانًا.",
 "Tuition center software pricing",
 "Two plans at a flat price per center with VAT and no per-student fees: Basic runs your center, Learning adds online courses. Pay with Fawry; 14 days free."),
("/p/whatsapp-messages", "رسائل واتساب لأولياء الأمور من رقم المركز",
 "أرسل رسائل الغياب والمستحقات والدرجات لأولياء الأمور من رقم مركزك على واتساب للأعمال، بحالة التسليم والقراءة، بضغطة واحدة أو تلقائيًا.",
 "WhatsApp messages to parents, from your number",
 "Send absence, fees and marks messages to parents from your center’s WhatsApp Business number, with delivered and read ticks, in one tap or automatically."),
("/p/attendance-reception", "الحضور بالبطاقة والتحصيل بالإيصال الحراري",
 "سجّل حضور الحصة بمسح بطاقة الطالب أو على جهاز الحضور الذاتي، وحصّل الرسوم واطبع إيصالًا حراريًا مرقّمًا من شاشة الاستقبال.",
 "Card attendance and thermal receipts",
 "Take attendance with a card scan or a self check-in device, and collect fees with a numbered thermal receipt at the reception screen."),
("/p/fees-receipts", "تحصيل الرسوم والإيصالات والمتأخرات",
 "خطط دفع وأقساط وشهور تُضاف تلقائيًا، ومتأخرات محسوبة لكل طالب، وإيصال حراري مرقّم برمز QR، ورسالة المستحقات لولي الأمر بضغطة.",
 "Fees, receipts and overdue amounts",
 "Payment plans, installments, months added automatically, overdue amounts per student, numbered thermal receipts and the fees message in one tap."),
("/p/center-website", "موقع لمركزك بمواعيد المجموعات ونموذج تسجيل",
 "موقع عام لمركزك من بيانات النظام: المجموعات ومواعيدها والمدرسون ونموذج تسجيل، بأربعة تصاميم وبالعربية والإنجليزية، مشمول في الباقة.",
 "A website for your center, with sign-ups",
 "A public site built from your data: courses and times, teachers and a sign-up form, in four designs, in Arabic and English, included in the plan."),
("/p/learning-video", "مقررات واختبارات وفيديو محمي لطلاب مركزك",
 "مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي في بوابة مركزك، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب. في باقة التعلّم، جرّبها 14 يومًا مجانًا.",
 "Courses, quizzes and protected video for students",
 "Courses, lessons and auto-graded quizzes in your center’s portal, and encrypted videos that do not play outside the student’s account. 14 days free."),
("/p/books", "بيع الكتب والمذكرات من شاشة الاستقبال",
 "سجّل الكتب والمذكرات برموزها الشريطية، واستلمها في المخزن، وبِعها أو سلّم النسخ المجانية لطلاب المجموعات بمسح بطاقة الطالب. جرّبه 14 يومًا مجانًا.",
 "Sell books and handouts at the front desk",
 "Add books and handouts with their barcodes, receive them into stock, and sell them or hand free copies to your groups’ students with a card scan. 14 days free."),
("/p/accounting", "حسابات مركزك التعليمي تُسجَّل وحدها",
 "قيود تلقائية من كل تحصيل ومصروف، ووردية الصندوق في الاستقبال، وحد يومي للمصروفات، وقائمة الدخل وميزان المراجعة. جرّبه 14 يومًا مجانًا.",
 "Your center’s accounts, posted for you",
 "Automatic entries from every payment and expense, cash shifts at the front desk, a daily expense limit, the income statement and trial balance. 14 days free."),
("/demo", "احجز عرضًا توضيحيًا",
 "عرض مجاني لمدة 30 دقيقة نعرض فيه النظام على بيانات مركز تجريبي، ونساعدك على تجهيز مركزك.",
 "Book a demo",
 "A free 30-minute walkthrough of the system on a sample center, with help planning your setup."),
("/contact", "تواصل معنا",
 "لسؤال عن النظام أو الأسعار أو اشتراك مركزك، تواصل مع فريق ECMS Pro عبر النموذج أو واتساب.",
 "Contact us",
 "Questions about the system, pricing or your center’s subscription? Reach the ECMS Pro team by form or WhatsApp."),
("/about", "من نحن",
 "صنعنا ECMS Pro للمراكز التعليمية في مصر: عربي أولًا، وسريع عند الاستقبال، وواضح في المال، ويتواصل مع ولي الأمر من رقم المركز.",
 "About us",
 "We built ECMS Pro for education centers in Egypt: Arabic first, fast at the front desk, clear about money, and in touch with parents from the center’s number."),
("/blog", "أدلة عملية لإدارة المراكز التعليمية",
 "مقالات عملية لأصحاب المراكز التعليمية والمدرسين: الحضور والغياب، والتحصيل والمتأخرات، والتواصل مع أولياء الأمور، والمجموعات، وموقع المركز، والتعلّم الإلكتروني.",
 "Guides to running an education center",
 "Practical guides for center owners and teachers: attendance and absences, fees and arrears, parents, groups and schedules, your website and online learning."),
("/help", "مركز المساعدة: شرح النظام خطوة بخطوة",
 "أدلة خطوة بخطوة بالصور: إنشاء مركزك، واستيراد الطلاب من إكسل، والحضور، وشاشة الاستقبال، والمدفوعات، والدرجات، ورسائل واتساب، والموقع والبوابة والتعلّم.",
 "Help center: step-by-step guides",
 "Step-by-step guides with pictures: creating your center, importing students from Excel, attendance, the front desk, payments, marks, WhatsApp, website, portal."),
("/signin", "الدخول إلى مركزك",
 "أدخل رابط مركزك لننقلك إلى صفحة الدخول، أو استعِد رابط مركزك برقم المحمول.",
 "Sign in to your center",
 "Enter your center’s address to reach its sign-in page, or recover the address with your mobile number."),
("/signin?find=1", "نسيت رابط مركزك؟",
 "أدخل رقم المحمول الذي سجّلت به مركزك، وبعد التحقق منه تظهر لك روابط مراكزك.",
 "Forgot your center’s address?",
 "Enter the mobile number you registered with; once it is verified, your centers’ addresses are shown."),
("/signup", "إنشاء حساب",
 "أنشئ حسابًا لمركزك برقم المحمول، وجرّب كل مزايا ECMS Pro لمدة 14 يومًا دون بيانات دفع.",
 "Create your account",
 "Create your center’s account with your mobile number and try every ECMS Pro feature for 14 days, no payment details."),
("/legal/terms", "الشروط والأحكام",
 "شروط استخدام ECMS Pro: الحساب والفترة التجريبية واشتراك المركز والدفع وبيانات المركز ومسؤوليات الطرفين.",
 "Terms of service",
 "The terms for using ECMS Pro: accounts, the free trial, subscriptions and payment, center data and each party’s responsibilities."),
("/legal/privacy", "سياسة الخصوصية",
 "كيف نجمع البيانات الشخصية ونستخدمها ونحميها، ومدة الاحتفاظ بها، وحقوقك وفق قانون حماية البيانات الشخصية المصري.",
 "Privacy policy",
 "How we collect, use and protect personal data, how long we keep it, and your rights under Egypt’s Personal Data Protection Law."),
("/legal/refund", "سياسة الاسترداد",
 "متى يحق لك استرداد ما دفعته في اشتراك المركز، وكيف تطلبه، وكيف يُرد المبلغ.",
 "Refund policy",
 "When you can get back what you paid for your center’s subscription, how to ask for it and how the money is returned."),
("/legal/cookies", "سياسة ملفات تعريف الارتباط",
 "ملفات تعريف الارتباط التي نستخدمها في موقع ECMS Pro، والغرض منها، ومدة بقائها، وكيف تغيّر اختيارك.",
 "Cookie policy",
 "The cookies used on the ECMS Pro website, what they are for, how long they last and how to change your choice."),
("404", "الصفحة غير موجودة", "ربما تغيّر رابط هذه الصفحة أو حُذفت.", "Page not found", "This page may have moved or been removed."),
("500", "حدث خطأ", "تعذّر عرض هذه الصفحة الآن. حاول مرة أخرى بعد قليل.", "Something went wrong", "This page cannot be shown right now. Try again in a moment."),
]
import sys, re, pathlib
bad = []
BRAND = ' | ECMS Pro'
def c(x):  # a table cell: escape a pipe
    return x.replace("|", "\\|") + f" ({len(x)})"
def ct(x):  # a title cell: the stored part, and the length of the rendered <title>
    return x.replace("|", "\\|") + f" ({len(x + BRAND)})"
lines = ["# SEO titles and descriptions", "",
 "Limits: `<title>` ≤ 60 characters, meta description ≤ 160 (`docs/SAAS-DESIGN.md` §5.3, enforced by the CMS publish dialog).",
 "Counts are Unicode characters (the CMS counter). A title is the page's own part, as the CMS stores it in `seo.title`; the renderer adds « | ECMS Pro» (`seoTitle()`, `packages/shared/src/site/seo.ts`), and the count in brackets is the whole `<title>`'s.",
 "Generated by `python3 docs/design/copy/seo.py docs/design/copy` (edit the table there, then re-run). `noindex` pages: `/signup`, `/signin?find=1` (a view of `/signin`, canonical `/signin`), 404, 500, the four `/legal/*` pages while they are drafts (the seed publishes them `noindex` until the lawyer's review), and `/features/desktop` until the desktop app ships (SEO-D, owner decision O2). The titles, descriptions and H1s follow the keyword map (`seo-keywords.md` §4, §6): one primary search term per page, never shared.",
 "The CMS seed (`apps/api/src/cms/seed/**`) stores these as each page's and post's `seo.title` / `seo.description`; `seo_defaults.titleTemplate` is «{{page}} | {{site}}» (`{{site}}` = the brand's product name, ECMS Pro), the same pattern.",
 "The site's own views are not CMS pages: `/blog`, `/help`, `/signin` and `/signin?find=1` render the texts of `apps/api/src/site-kit/i18n.ts` (`blogSeo*`, `helpSeo*`, `signinSeo*`, `findSeoDescription`); `/signup` is the app's page (`apps/web/public/i18n/signup/*.json` `docTitle` — «إنشاء حساب — ECMS Pro», the app's own separator — and `docDescription`). `apps/api/test/site/seo-chrome.spec.ts` keeps these rows equal to what renders.", ""]
lines.append("| Path | AR title (n) | AR description (n) | EN title (n) | EN description (n) |")
lines.append("|---|---|---|---|---|")
for p, at, ad, et, ed in rows:
    for label, s, lim in [("ar title", at + BRAND, 60), ("ar desc", ad, 160), ("en title", et + BRAND, 60), ("en desc", ed, 160)]:
        if len(s) > lim: bad.append((p, label, len(s)))
    if 'ECMS Pro' in at + et: bad.append((p, 'title names the brand', 0))
    lines.append(f"| `{p}` | {ct(at)} | {c(ad)} | {ct(et)} | {c(ed)} |")
lines += ["", "## Blog posts and help articles", "",
 "Title: the post’s `seo_title_*` when its front matter has one (a title that would pass 60 characters with « | ECMS Pro», that names the brand, or — SEO-D, owner decision O4 — that would compete with a feature page’s search term: posts 05 and 06, help 02 and 09), otherwise its `title_*`; description: the `excerpt_*` (all ≤ 160).", ""]
root = pathlib.Path(sys.argv[1])
lines.append("| File | AR title (n) | AR description (n) | EN title (n) | EN description (n) |")
lines.append("|---|---|---|---|---|")
for f in sorted(list((root/'blog').glob('*.md')) + list((root/'help').glob('[0-9]*.md'))):
    t = f.read_text()
    fm = {k: v.strip().strip('"') for k, v in re.findall(r'^(title_ar|title_en|seo_title_ar|seo_title_en|excerpt_ar|excerpt_en): (.*)$', t, re.M)}
    at, et = fm.get('seo_title_ar', fm['title_ar']), fm.get('seo_title_en', fm['title_en'])
    ad, ed = fm['excerpt_ar'], fm['excerpt_en']
    for label, s, lim in [("ar title", at + BRAND, 60), ("ar desc", ad, 160), ("en title", et + BRAND, 60), ("en desc", ed, 160)]:
        if len(s) > lim: bad.append((f.name, label, len(s)))
    if 'ECMS Pro' in at + et: bad.append((f.name, 'title names the brand', 0))
    lines.append(f"| `{f.parent.name}/{f.name}` | {ct(at)} | {c(ad)} | {ct(et)} | {c(ed)} |")
(root/'seo.md').write_text('\n'.join(lines) + '\n')
print('over limit:', bad)
# the Arabic lint of the whole deck and the mocks (lint.py: «اشتراك المركز», lifecycle terms, colloquial words, hamza)
sys.dont_write_bytecode = True
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from lint import lint
found = lint(root)
print('\n'.join(found) or 'arabic lint: clean')
sys.exit(1 if bad or found else 0)
