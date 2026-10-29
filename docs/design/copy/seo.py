# Builds docs/design/copy/seo.md from the table below plus the blog/help front matter, and checks the limits
# (the rendered <title> ≤ 60, description ≤ 160 characters), then runs lint.py over the deck and the mocks.
# A title here is the page's own part, as the CMS stores it in `seo.title`: the renderer appends « | ECMS Pro»
# (packages/shared/src/site/seo.ts seoTitle()), so the part never names the brand itself.
# Usage: python3 docs/design/copy/seo.py docs/design/copy
rows = [
# (path, ar_title, ar_desc, en_title, en_desc)
("/", "نظام إدارة المراكز التعليمية في مصر",
 "برنامج إدارة المراكز التعليمية: حضور الطلاب بالبطاقة، والتحصيل والإيصالات، ورسائل واتساب لأولياء الأمور من رقم مركزك، وموقع وبوابة. جرّبه 14 يومًا مجانًا.",
 "Education center management for Egypt",
 "Card attendance, fees and receipts, WhatsApp messages to parents from your own number, a website and a parent portal for your center. Try it free for 14 days."),
("/features", "مزايا نظام إدارة المراكز التعليمية",
 "المجموعات والحضور بالبطاقة، والتحصيل والإيصالات، ورسائل واتساب لأولياء الأمور من رقم مركزك، وموقع المركز وبوابة أولياء الأمور، و«التعلّم» في باقة التعلّم.",
 "Features for running an education center",
 "Groups, card attendance, payments and receipts, WhatsApp messages to parents from your own number, a center website, a parent portal, and Learning in its plan."),
("/features/attendance", "برنامج حضور وغياب الطلاب بالبطاقة",
 "كشف حضور وغياب لكل حصة بأربع حالات واختصارات لوحة المفاتيح، وجهاز حضور ذاتي عند الباب يمسح عليه الطالب بطاقته.",
 "Student attendance with card scans",
 "A register for every session with four statuses and keyboard shortcuts, and a self check-in device where students scan their own card."),
("/features/reception", "شاشة الاستقبال والإيصال الحراري",
 "امسح بطاقة الطالب، وحصّل بلوحة الأرقام، واطبع إيصالًا حراريًا مرقّمًا برمز QR، وراجع ملخص اليوم عند الإغلاق.",
 "Reception screen and thermal receipts",
 "Scan a student’s card, collect on the keypad, print a numbered thermal receipt with a QR code, and check today’s summary at closing."),
("/features/payments", "المدفوعات والأقساط والاسترداد",
 "خطط دفع شهرية وبالحصة وبالأقساط، وشهور تُضاف تلقائيًا، ورصيد ومتأخرات محسوبة لكل طالب، واسترداد بإيصال خاص.",
 "Payments, installments and refunds",
 "Monthly, per-session and installment plans, months added automatically, credit and overdue amounts per student, and refunds with a voucher."),
("/features/marks", "الدرجات ونتائج الطلاب عبر واتساب",
 "التسميع والواجب في كشف الحضور، واختبارات تُنشر نتائجها، ورابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب.",
 "Marks and WhatsApp results",
 "Recitation and homework on the register, exams with published results, and a private results link for every student, sent to parents on WhatsApp."),
("/features/reminders", "رسائل تذكير واتساب بالغياب والمستحقات",
 "رسائل واتساب جاهزة لأولياء الأمور بالغياب والمستحقات تعدّل نصوصها بنفسك، تُرسل من رقم مركزك إن ربطته، وإشعارات فورية لفريق المركز.",
 "WhatsApp reminders for absences and dues",
 "Ready WhatsApp messages to parents about absences and dues, with text you edit, sent from your own number once connected, and live team notifications."),
("/features/whatsapp-business", "رسائل واتساب لأولياء الأمور من رقم مركزك",
 "أرسل رسائل الغياب والدرجات والمستحقات لأولياء الأمور من رقم مركزك على واتساب للأعمال، بحالة التسليم والقراءة، أو تلقائيًا بعد حفظ الكشف.",
 "WhatsApp messages to parents from your number",
 "Send absence, marks and dues messages to parents from your center’s WhatsApp Business number, with delivered and read ticks, or automatically."),
("/features/whatsapp-chat", "محادثات واتساب للمراكز التعليمية",
 "ردود أولياء الأمور على رقم مركزك في صندوق واحد: إسناد للفريق، والطالب المرتبط بكل رقم، ونافذة الرد والقوالب، ولا تظهر للمدرسين.",
 "WhatsApp chats for education centers",
 "Parents’ replies to your center’s number in one inbox: assignment, the student linked to each number, the reply window and templates. Never for teachers."),
("/features/center-website", "موقع إلكتروني لمركزك التعليمي",
 "أنشئ موقعًا لمركزك من بيانات النظام: المجموعات ومواعيدها والمدرسون ونموذج تسجيل، بأربعة تصاميم وبالعربية والإنجليزية، على رابطك أو نطاقك.",
 "A website for your education center",
 "Build a site for your center from the system’s data: courses and schedules, teachers and a sign-up form, in four designs, in Arabic and English."),
("/features/portal", "بوابة أولياء الأمور لمتابعة الطلاب",
 "يتابع ولي الأمر حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم من هاتفه، بدخول برقم المحمول ورمز عبر واتساب، ويرى طلابه فقط.",
 "Guardian portal to follow each student",
 "Parents follow their children’s attendance, marks, results and schedule from their phone, signing in with a mobile number and a WhatsApp code."),
("/features/learning", "التعلّم الإلكتروني لطلاب مركزك التعليمي",
 "مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي في بوابة مركزك، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب، في باقة التعلّم.",
 "Online learning for your center’s students",
 "Online courses, lessons and auto-graded quizzes in your portal, and encrypted videos that do not play outside the student’s account. In the Learning plan."),
("/features/lms", "ربط المنصة التعليمية على tadreb.live",
 "اشتراك تلقائي للطالب في دورة الشهر على منصتك التعليمية في tadreb.live بمجرد سداد الشهر.",
 "Learning platform on tadreb.live",
 "Students are enrolled in the month’s course on your tadreb.live learning site as soon as that month is paid."),
("/features/roles", "الأدوار والصلاحيات",
 "المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد، ولكل دور صلاحياته. المدرس يرى مجموعاته فقط دون المبالغ.",
 "Roles and permissions",
 "Owner, administrator, secretary, accountant, teacher and assistant, each with its own permissions. Teachers see their groups, never the money."),
("/features/import-export", "استيراد الطلاب من إكسل والتصدير",
 "انقل بيانات طلابك من ملف إكسل بنموذج عربي جاهز وربط للأعمدة ومراجعة قبل الحفظ، وصدّر أي قائمة.",
 "Import students from Excel, export any list",
 "Move your students from Excel with a ready Arabic template, column matching and a review before saving, and export any list."),
("/features/center-address", "رابط خاص وقاعدة بيانات لكل مركز",
 "يعمل مركزك على رابطه الخاص وبقاعدة بيانات مستقلة ونسخ احتياطية يومية، ويمكنك ربط نطاقك الخاص.",
 "Its own address and database",
 "Your center runs on its own address with its own database and daily backups, and you can connect your own domain."),
("/features/dashboard", "لوحة متابعة المركز التعليمي",
 "مؤشرات المركز اليوم: الطلاب المستمرون وحصص اليوم ونسبة الحضور والمحصَّل والمتأخرات، وإشعارات فورية لفريقك، وقائمة «ابدأ مركزك خطوة بخطوة».",
 "Education center dashboard",
 "Today’s figures at a glance: active students, today’s sessions, attendance rate, collections and overdue amounts, live team notifications and a guided start."),
("/features/groups-schedules", "إدارة المجموعات ومواعيد الحصص",
 "مجموعات بمادتها ومدرسها وصفها ومواعيدها الأسبوعية، وحصص تُنشأ تلقائيًا، وتسجيل الطلاب بالسعة وقائمة الانتظار، والمدرسون والمواد والصفوف والقاعات.",
 "Groups, schedules and sessions",
 "Groups with their subject, teacher, grade and weekly schedule, sessions created automatically, enrollments with capacity and a waitlist, and your master data."),
("/features/students", "إدارة بيانات الطلاب وأولياء الأمور",
 "صفحة لكل طالب: بياناته وولي أمره ومجموعاته وحضوره ودرجاته ومدفوعاته، وقائمة طلاب بالتصفية والتجميع والتصدير، واستيراد الطلاب من إكسل.",
 "Student records and guardians",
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
("/pricing", "الأسعار",
 "باقتان بسعر ثابت شامل الضريبة: الأساسية لإدارة مركزك، وباقة التعلّم ومعها المقررات والاختبارات الإلكترونية. ادفع عبر فوري، وجرّب 14 يومًا مجانًا.",
 "Pricing",
 "Two plans at a flat price with VAT: Basic runs your center, Learning adds online courses and quizzes. Pay with Fawry, and try it free for 14 days."),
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
("/blog", "مدونة إدارة المراكز التعليمية",
 "أخبار ECMS Pro وأدلة عملية لإدارة المراكز التعليمية: الاستقبال والحضور والتحصيل والتواصل مع أولياء الأمور.",
 "Education center management blog",
 "ECMS Pro news and practical guides to running an education center: front desk, attendance, payments and parents."),
("/help", "مركز المساعدة: أدلة الاستخدام خطوة بخطوة",
 "أدلة خطوة بخطوة لاستخدام ECMS Pro: إنشاء مركزك، واستيراد الطلاب، والحضور، وشاشة الاستقبال، والدرجات، والرسائل.",
 "Help center: step-by-step guides",
 "Step-by-step guides to ECMS Pro: creating your center, importing students, attendance, the reception screen, marks and messages."),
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
 "Generated by `python3 docs/design/copy/seo.py docs/design/copy` (edit the table there, then re-run). `noindex` pages: `/signup`, `/signin?find=1` (a view of `/signin`, canonical `/signin`), 404, 500, and the four `/legal/*` pages while they are drafts (the seed publishes them `noindex` until the lawyer's review).",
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
 "Title: the post’s `seo_title_*` when its front matter has one (a title that would pass 60 characters with « | ECMS Pro», or that names the brand), otherwise its `title_*`; description: the `excerpt_*` (all ≤ 160).", ""]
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
