# Builds docs/design/copy/seo.md from the table below plus the blog/help front matter, and checks the limits
# (title ≤ 60, description ≤ 160 characters), then runs lint.py over the deck and the mocks.
# Usage: python3 docs/design/copy/seo.py docs/design/copy
rows = [
# (path, ar_title, ar_desc, en_title, en_desc)
("/", "ECMS Pro | نظام إدارة المراكز التعليمية في مصر",
 "سجّل الحضور بمسح البطاقة، وحصّل الرسوم واطبع الإيصال فورًا، وأرسل الدرجات إلى أولياء الأمور عبر واتساب. جرّب ECMS Pro مجانًا لمدة 14 يومًا.",
 "ECMS Pro | Education center management for Egypt",
 "Take attendance with a card scan, collect fees and print receipts on the spot, and send marks to parents on WhatsApp. Try ECMS Pro free for 14 days."),
("/features", "مزايا ECMS Pro لإدارة المراكز التعليمية",
 "الحضور الذاتي، وشاشة الاستقبال والإيصالات، والأقساط والاسترداد، والدرجات ورسائل واتساب، والأدوار والصلاحيات، في باقة واحدة.",
 "ECMS Pro features for education centers",
 "Self check-in, the reception screen and receipts, installments and refunds, marks and WhatsApp messages, roles and permissions, all in one plan."),
("/features/attendance", "الحضور والحضور الذاتي بالبطاقة | ECMS Pro",
 "كشف حضور لكل حصة بأربع حالات واختصارات لوحة المفاتيح، وجهاز حضور ذاتي عند الباب يمسح عليه الطالب بطاقته.",
 "Attendance and card self check-in | ECMS Pro",
 "A register for every session with four statuses and keyboard shortcuts, and a self check-in device where students scan their own card."),
("/features/reception", "شاشة الاستقبال والإيصال الحراري | ECMS Pro",
 "امسح بطاقة الطالب، وحصّل بلوحة الأرقام، واطبع إيصالًا حراريًا مرقّمًا برمز QR، وراجع ملخص اليوم عند الإغلاق.",
 "Reception screen and thermal receipts | ECMS Pro",
 "Scan a student’s card, collect on the keypad, print a numbered thermal receipt with a QR code, and check today’s summary at closing."),
("/features/payments", "المدفوعات والأقساط والاسترداد | ECMS Pro",
 "خطط دفع شهرية وبالحصة وبالأقساط، وشهور تُضاف تلقائيًا، ورصيد ومتأخرات محسوبة لكل طالب، واسترداد بإيصال خاص.",
 "Payments, installments and refunds | ECMS Pro",
 "Monthly, per-session and installment plans, months added automatically, credit and overdue amounts per student, and refunds with a voucher."),
("/features/marks", "الدرجات ونتائج الطلاب عبر واتساب | ECMS Pro",
 "التسميع والواجب في كشف الحضور، واختبارات تُنشر نتائجها، ورابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب.",
 "Marks and WhatsApp results | ECMS Pro",
 "Recitation and homework on the register, exams with published results, and a private results link for every student, sent to parents on WhatsApp."),
("/features/reminders", "رسائل التذكير والإشعارات | ECMS Pro",
 "رسائل واتساب جاهزة لأولياء الأمور بالغياب والمستحقات تعدّل نصوصها بنفسك، وإشعارات فورية لفريق المركز.",
 "Reminders and notifications | ECMS Pro",
 "Ready WhatsApp messages to parents about absences and dues, with text you edit, and live notifications for your center’s team."),
("/features/lms", "ربط المنصة التعليمية على tadreb.live | ECMS Pro",
 "اشتراك تلقائي للطالب في دورة الشهر على منصتك التعليمية في tadreb.live بمجرد سداد الشهر.",
 "Learning platform on tadreb.live | ECMS Pro",
 "Students are enrolled in the month’s course on your tadreb.live learning site as soon as that month is paid."),
("/features/roles", "الأدوار والصلاحيات | ECMS Pro",
 "المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد، ولكل دور صلاحياته. المدرس يرى مجموعاته فقط دون المبالغ.",
 "Roles and permissions | ECMS Pro",
 "Owner, administrator, secretary, accountant, teacher and assistant, each with its own permissions. Teachers see their groups, never the money."),
("/features/import-export", "استيراد الطلاب من إكسل والتصدير | ECMS Pro",
 "انقل بيانات طلابك من ملف إكسل بنموذج عربي جاهز وربط للأعمدة ومراجعة قبل الحفظ، وصدّر أي قائمة.",
 "Import students from Excel, export any list | ECMS Pro",
 "Move your students from Excel with a ready Arabic template, column matching and a review before saving, and export any list."),
("/features/center-address", "رابط خاص وقاعدة بيانات لكل مركز | ECMS Pro",
 "يعمل مركزك على رابطه الخاص وبقاعدة بيانات مستقلة ونسخ احتياطية يومية، ويمكنك ربط نطاقك الخاص.",
 "Its own address and database | ECMS Pro",
 "Your center runs on its own address with its own database and daily backups, and you can connect your own domain."),
("/features/desktop", "تطبيق سطح المكتب (قريبًا) | ECMS Pro",
 "نافذة مستقلة لنظام مركزك على Windows وmacOS وLinux. قريبًا.",
 "Desktop app (coming soon) | ECMS Pro",
 "Your center’s system in its own window on Windows, macOS and Linux. Coming soon."),
("/features/center-website", "موقع المركز (قريبًا) | ECMS Pro",
 "موقع عام لمركزك تحرره بنفسك، بمواعيد المجموعات والمدرسين ونموذج تسجيل. قريبًا.",
 "Center website (coming soon) | ECMS Pro",
 "A public website you edit yourself, with group schedules, teachers and a sign-up form. Coming soon."),
("/features/portal", "بوابة الطلاب وأولياء الأمور (قريبًا) | ECMS Pro",
 "يتابع ولي الأمر حضور أبنائه ودرجاتهم ونتائجهم بدخول برقم المحمول. قريبًا.",
 "Student and parent portal (coming soon) | ECMS Pro",
 "Parents follow their children’s attendance, marks and results by signing in with their mobile number. Coming soon."),
("/pricing", "الأسعار | ECMS Pro",
 "باقة واحدة بكل المزايا بسعر ثابت لكل مركز، شهريًا أو سنويًا، شامل ضريبة القيمة المضافة 14%. ابدأ بتجربة مجانية لمدة 14 يومًا.",
 "Pricing | ECMS Pro",
 "One plan with every feature at a flat price per center, monthly or yearly, including 14% VAT. Start with a 14-day free trial."),
("/demo", "احجز عرضًا توضيحيًا | ECMS Pro",
 "عرض مجاني لمدة 30 دقيقة نعرض فيه النظام على بيانات مركز تجريبي، ونساعدك على تجهيز مركزك.",
 "Book a demo | ECMS Pro",
 "A free 30-minute walkthrough of the system on a sample center, with help planning your setup."),
("/contact", "تواصل معنا | ECMS Pro",
 "لسؤال عن النظام أو الأسعار أو اشتراك مركزك، تواصل مع فريق ECMS Pro عبر النموذج أو واتساب.",
 "Contact us | ECMS Pro",
 "Questions about the system, pricing or your center’s subscription? Reach the ECMS Pro team by form or WhatsApp."),
("/about", "من نحن | ECMS Pro",
 "صنعنا ECMS Pro للمراكز التعليمية في مصر: عربي أولًا، وسريع عند الاستقبال، وواضح في المال، وشريك لولي الأمر.",
 "About us | ECMS Pro",
 "We built ECMS Pro for education centers in Egypt: Arabic first, fast at the front desk, clear about money, and a partner to parents."),
("/blog", "المدونة | ECMS Pro",
 "أخبار ECMS Pro وأدلة عملية لإدارة المراكز التعليمية: الاستقبال والحضور والتحصيل والتواصل مع أولياء الأمور.",
 "Blog | ECMS Pro",
 "ECMS Pro news and practical guides to running an education center: front desk, attendance, payments and parents."),
("/help", "مركز المساعدة | ECMS Pro",
 "أدلة خطوة بخطوة لاستخدام ECMS Pro: إنشاء مركزك، واستيراد الطلاب، والحضور، وشاشة الاستقبال، والدرجات، والرسائل.",
 "Help center | ECMS Pro",
 "Step-by-step guides to ECMS Pro: creating your center, importing students, attendance, the reception screen, marks and messages."),
("/signin", "دخول | ECMS Pro",
 "أدخل رابط مركزك لننقلك إلى صفحة الدخول، أو استعِد رابط مركزك برقم المحمول.",
 "Sign in | ECMS Pro",
 "Enter your center’s address to reach its sign-in page, or recover the address with your mobile number."),
("/signin?find=1", "نسيت رابط مركزك؟ | ECMS Pro",
 "أدخل رقم المحمول الذي سجّلت به مركزك، وبعد التحقق منه تظهر لك روابط مراكزك.",
 "Forgot your center’s address? | ECMS Pro",
 "Enter the mobile number you registered with; once it is verified, your centers’ addresses are shown."),
("/signup", "ابدأ تجربتك المجانية | ECMS Pro",
 "أنشئ حسابًا لمركزك برقم المحمول، وجرّب كل مزايا ECMS Pro لمدة 14 يومًا دون بيانات دفع.",
 "Start your free trial | ECMS Pro",
 "Create your center’s account with your mobile number and try every ECMS Pro feature for 14 days, no payment details."),
("/legal/terms", "الشروط والأحكام | ECMS Pro",
 "شروط استخدام ECMS Pro: الحساب والفترة التجريبية واشتراك المركز والدفع وبيانات المركز ومسؤوليات الطرفين.",
 "Terms of service | ECMS Pro",
 "The terms for using ECMS Pro: accounts, the free trial, subscriptions and payment, center data and each party’s responsibilities."),
("/legal/privacy", "سياسة الخصوصية | ECMS Pro",
 "كيف نجمع البيانات الشخصية ونستخدمها ونحميها، ومدة الاحتفاظ بها، وحقوقك وفق قانون حماية البيانات الشخصية المصري.",
 "Privacy policy | ECMS Pro",
 "How we collect, use and protect personal data, how long we keep it, and your rights under Egypt’s Personal Data Protection Law."),
("/legal/refund", "سياسة الاسترداد | ECMS Pro",
 "متى يحق لك استرداد ما دفعته في اشتراك المركز، وكيف تطلبه، وكيف يُرد المبلغ.",
 "Refund policy | ECMS Pro",
 "When you can get back what you paid for your center’s subscription, how to ask for it and how the money is returned."),
("/legal/cookies", "سياسة ملفات تعريف الارتباط | ECMS Pro",
 "ملفات تعريف الارتباط التي نستخدمها في موقع ECMS Pro، والغرض منها، ومدة بقائها، وكيف تغيّر اختيارك.",
 "Cookie policy | ECMS Pro",
 "The cookies used on the ECMS Pro website, what they are for, how long they last and how to change your choice."),
("404", "الصفحة غير موجودة | ECMS Pro", "ربما تغيّر رابط هذه الصفحة أو حُذفت.", "Page not found | ECMS Pro", "This page may have moved or been removed."),
("500", "حدث خطأ | ECMS Pro", "تعذّر عرض هذه الصفحة الآن. حاول مرة أخرى بعد قليل.", "Something went wrong | ECMS Pro", "This page cannot be shown right now. Try again in a moment."),
]
import sys, re, pathlib
bad = []
def c(x):  # a table cell: escape the pipe of «{page} | ECMS Pro»
    return x.replace("|", "\\|") + f" ({len(x)})"
lines = ["# SEO titles and descriptions", "",
 "Limits: `<title>` ≤ 60 characters, meta description ≤ 160 (`docs/SAAS-DESIGN.md` §5.3, enforced by the CMS publish dialog).",
 "Counts are Unicode characters (the CMS counter). Pattern: «{page} | ECMS Pro»; the home page leads with the brand.",
 "Generated by `python3 docs/design/copy/seo.py docs/design/copy` (edit the table there, then re-run). `noindex` pages: `/signup`, `/signin?find=1` (a view of `/signin`, canonical `/signin`), 404, 500.", ""]
lines.append("| Path | AR title (n) | AR description (n) | EN title (n) | EN description (n) |")
lines.append("|---|---|---|---|---|")
for p, at, ad, et, ed in rows:
    for label, s, lim in [("ar title", at, 60), ("ar desc", ad, 160), ("en title", et, 60), ("en desc", ed, 160)]:
        if len(s) > lim: bad.append((p, label, len(s)))
    lines.append(f"| `{p}` | {c(at)} | {c(ad)} | {c(et)} | {c(ed)} |")
lines += ["", "## Blog posts and help articles", "",
 "Title: the post’s `title_*` + « | ECMS Pro» when it fits in 60 characters, otherwise the title alone; description: the `excerpt_*` (all ≤ 160).", ""]
root = pathlib.Path(sys.argv[1])
lines.append("| File | AR title (n) | AR description (n) | EN title (n) | EN description (n) |")
lines.append("|---|---|---|---|---|")
for f in sorted(list((root/'blog').glob('*.md')) + list((root/'help').glob('[0-9]*.md'))):
    t = f.read_text()
    fm = {k: v.strip().strip('"') for k, v in re.findall(r'^(title_ar|title_en|excerpt_ar|excerpt_en): (.*)$', t, re.M)}
    def ttl(x):
        s = x + ' | ECMS Pro'
        return s if len(s) <= 60 else x
    at, et = ttl(fm['title_ar']), ttl(fm['title_en'])
    ad, ed = fm['excerpt_ar'], fm['excerpt_en']
    for label, s, lim in [("ar title", at, 60), ("ar desc", ad, 160), ("en title", et, 60), ("en desc", ed, 160)]:
        if len(s) > lim: bad.append((f.name, label, len(s)))
    lines.append(f"| `{f.parent.name}/{f.name}` | {c(at)} | {c(ad)} | {c(et)} | {c(ed)} |")
(root/'seo.md').write_text('\n'.join(lines) + '\n')
print('over limit:', bad)
# the Arabic lint of the whole deck and the mocks (lint.py: «اشتراك المركز», lifecycle terms, colloquial words, hamza)
sys.dont_write_bytecode = True
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from lint import lint
found = lint(root)
print('\n'.join(found) or 'arabic lint: clean')
sys.exit(1 if bad or found else 0)
