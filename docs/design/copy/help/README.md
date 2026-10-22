# Help center: categories and articles

Seeded as `cms_posts` with `kind = 'help'` (`docs/SAAS-DESIGN.md` §2.1, §5.1). Each article file holds the Arabic
article, then the English one, in Markdown (`markdown-it`, `html:false`). Menu paths and button names are the app’s
own labels (`public/i18n/**`), quoted with «» in Arabic and “” in English.

| Category (slug) | AR | EN | Icon |
|---|---|---|---|
| `getting-started` | البدء | Getting started | `rocket` |
| `attendance` | الحضور | Attendance | `clipboard-check` |
| `reception` | الاستقبال والتحصيل | Front desk and payments | `scan-line` |
| `payments` | المدفوعات | Payments | `banknote` |
| `marks` | الدرجات والنتائج | Marks and results | `graduation-cap` |
| `messages` | رسائل أولياء الأمور | Messages to parents | `message-circle` |
| `website` | موقع المركز | Center website | `globe` |
| `portal` | بوابة الطلاب وأولياء الأمور | Student and guardian portal | `smartphone` |
| `subscription` | اشتراك المركز | Center subscription | `credit-card` |
| `admin` | الإدارة | Administration | `shield-check` |

| # | File | Category | AR title | EN title |
|---|---|---|---|---|
| 1 | `01-create-your-center.md` | getting-started | إنشاء حسابك وتجهيز مركزك | Create your account and set up your center |
| 2 | `02-import-students.md` | getting-started | استيراد الطلاب من ملف إكسل | Import students from Excel |
| 3 | `03-take-attendance.md` | attendance | تسجيل الحضور من كشف الحصة | Take attendance on the session register |
| 4 | `04-self-check-in-and-cards.md` | attendance | جهاز الحضور الذاتي وبطاقات الطلاب | The self check-in device and student cards |
| 5 | `05-set-up-reception-screen.md` | reception | تجهيز شاشة الاستقبال والطابعة الحرارية وقارئ الرموز | Set up the reception screen, thermal printer and scanner |
| 6 | `06-collect-and-receipts.md` | reception | التحصيل والإيصالات وملخص اليوم | Collecting payments, receipts and today’s summary |
| 7 | `07-plans-credit-refunds.md` | payments | خطط الدفع والمستحقات والرصيد والاسترداد | Payment plans, dues, credit and refunds |
| 8 | `08-marks-exams-results.md` | marks | التسميع والواجب والاختبارات ورابط النتائج | Recitation, homework, exams and the results link |
| 9 | `09-whatsapp-messages.md` | messages | رسائل واتساب لأولياء الأمور | WhatsApp messages to parents |
| 10 | `10-users-and-roles.md` | admin | المستخدمون والأدوار والصلاحيات | Users, roles and permissions |
| 11 | `11-learning-platform.md` | admin | ربط المنصة التعليمية | Connecting your learning platform |
| 12 | `12-whatsapp-business.md` | messages | ربط رقم المركز على واتساب للأعمال | Connect your center’s WhatsApp Business number |
| 13 | `13-center-website.md` | website | إنشاء موقع المركز ونشره | Build and publish your center’s website |
| 14 | `14-portal.md` | portal | تفعيل بوابة الطلاب وأولياء الأمور | Turn on the student and guardian portal |
| 15 | `15-whatsapp-chat.md` | messages | محادثات واتساب: الرد على أولياء الأمور من النظام | WhatsApp chats: answering parents from the system |
| 16 | `16-subscription-and-payment.md` | subscription | اشتراك المركز والدفع عبر فوري | Your center’s subscription and paying with Fawry |
| 17 | `17-groups-and-schedules.md` | getting-started | إعداد المجموعات والمواعيد | Set up groups and schedules |
| 18 | `18-notifications.md` | admin | الإشعارات والإعلانات | Notifications and announcements |
| 19 | `19-dashboard.md` | getting-started | الصفحة الرئيسية ومؤشراتها | The home page and its figures |
| 20 | `20-center-settings.md` | admin | إعدادات المركز: الهوية والشعار والإيصال | Center settings: identity, logo and receipt |
| 21 | `21-learning.md` | portal | التعلّم: المقررات والاختبارات الإلكترونية | Learning: online courses and quizzes |
| 22 | `22-kiosk-tablet.md` | attendance | جهاز لوحي للحضور الذاتي بتطبيق المحمول | A self check-in tablet with the mobile app |
| 24 | `24-quiz-questions-and-grading.md` | portal | الاختبارات الإلكترونية: أنواع الأسئلة والتصحيح | Online quizzes: question types and grading |
| 25 | `25-lesson-content-tools.md` | portal | أدوات كتابة الدروس: الإطارات والرسوم والصيغ | Lesson tools: boxes, diagrams and formulas |

**Held until the app ships (R5, 2026-10-22):** article 22 describes the mobile app, which the owner paused. Its front
matter says `requires: apps` (`cms/seed/content/help.ts`, `cms/seed/gates.ts`): the fresh seed leaves it out and
`cms-sync` plans it `held (app not offered)` until the platform setting `apps.mobile` lists a center or the run says
`--include-app-content` (docs/OPS.md §14).

**Pictures (Phase 7):** every article shows the numbered screenshots of its steps (`help.<slug>.step<n>`, docs/SHOWCASE.md
§3): the Arabic text the Arabic shots, the English text the English ones, each step's number the number on the shot's
red ring. A figure is `![alt](media:<key> "browser: caption")` alone in its paragraph (`"phone: …"` for a phone shot, no
frame for the signup's platform pages and the printed receipts); the alt says what the picture shows, the caption the
step.

**«التعلّم» (Phase 9, article 21):** no pictures yet — the showcase takes its shots once the staff screens ship (P1's
W2 / W3); its protection paragraphs say only P1's limits (`docs/LEARNING.md` §2, `learning/claims.md`). The menu label
«التعلّم» and the permission, notice, access-rule and question-type names are the app's own (`@ecms/shared`); the
settings' own labels are matched to the staff screens at the claims audit.
