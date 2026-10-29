# The ECMS Pro tour: about 3 minutes, every feature

The deck of the tour video (docs/PHASE11-PLAN.md «K», the owner's request of 2026-10-24): one video of about three
minutes that walks through every feature, an Arabic version with Arabic captions and an English version with English
captions, with its licensed music (`scripts/campaign/music/tracks.json`, role `tour`). The site plays it click-to-play
with its sound (the integrator's section on the home page and `/features`); YouTube and Meta take the 1080p files.

**This file is the source of the captions.** `scripts/campaign/tour-deck.ts` reads every `## <n>.` chapter below — its
`title` row and its numbered captions — and `scripts/campaign/tour.ts` shows them on the storyboard's screens at the
storyboard's times (and writes the `.srt` files from them). `scripts/campaign/check.ts` runs every caption through the
kit's text rules: Egyptian MSA (docs/ARABIC-STYLE.md), the claims guard and the allowed numbers, protection only in the
approved P2 lines (docs/design/copy/learning/claims.md), «التعلّم» only with «باقة التعلّم». Prices are never typed:
`{{basic.month}}` and `{{learning.month}}` are the shared data's (`scripts/campaign/prices.ts`).

**Screens:** the showcase's real shots and clips (docs/SHOWCASE.md) on the fictitious «مركز النور التعليمي». The Arabic
version uses the Arabic clips where one exists; the English version the English screenshots. Since W1's and W2's merge
the chapters show their new screens too (`feat.groups-schedules.*`, `feat.students.*`, `feat.dashboard.bell`, the
reception's tabs, the attendance log, the question bank, the DNS records; docs/CAMPAIGNS.md §3.3).

**Picture and sound:** 1920 × 1080, 30 fps, the kit's stage (device frames, the eased camera, the captions) in a
calm layout: the chapter's number and title above its captions on the reading side, the screen beside them. Each
chapter fades in from the page and out to it. The 1080p master is −14 LUFS (AAC 160k); the site's copy 1280 × 720,
−16 LUFS (AAC 128k), ≤ 24 MB.

| # | Chapter | s |
|---|---|---|
| 0 | the name and the promise | 6 |
| 1 | the dashboard and «ابدأ مركزك» | 12 |
| 2 | groups, schedules, master data | 12 |
| 3 | students, enrolment, import | 12 |
| 4 | attendance: the register, QR cards, self check-in | 14 |
| 5 | the reception screen and receipts | 12 |
| 6 | plans, dues, refunds | 12 |
| 7 | marks, exams, the results link | 12 |
| 8 | WhatsApp messages and reminders, notifications | 12 |
| 9 | WhatsApp Business and the chats | 12 |
| 10 | the center's website and its domain | 12 |
| 11 | the student and guardian portal | 12 |
| 12 | «باقة التعلّم»: courses, quizzes, protected video | 16 |
| 13 | roles, permissions, import and export | 10 |
| 14 | the two plans and the free trial | 10 |
| 15 | the address and the call to action | 6 |

## 0. Intro (6 s)

Screens: the title card (the brand, the promise, the tour's line).

| # | AR | EN |
|---|---|---|
| title | إدارة مركزك التعليمي في نظام واحد | Run your education center in one system |
| 1 | جولة في كل مزايا ECMS Pro | A tour of every ECMS Pro feature |

## 1. The dashboard (12 s)

Screens: `feat.dashboard.home`; then `help.create-your-center.step4` (the start checklist: seven steps and «أرني كيف» since
the guided tours, re-shot 2026-10-29). **Not re-rendered yet:** the published video still shows the five-step list and its
old caption; the line below is the next render's.

| # | AR | EN |
|---|---|---|
| title | لوحة المتابعة | The dashboard |
| 1 | صورة مركزك اليوم في نظرة واحدة | Your center today at a glance |
| 2 | الحضور والتحصيل والمتأخرات وحصص اليوم | Attendance, collections, overdue fees and today’s sessions |
| 3 | و«ابدأ مركزك خطوة بخطوة» للبداية | And “Set up your center step by step” to begin |

## 2. Groups and schedules (12 s)

Screens: `feat.groups-schedules.group` (a group, its data and weekly schedule), `feat.groups-schedules.sessions` (the
sessions), `feat.groups-schedules.teachers` (the master data's teachers).

| # | AR | EN |
|---|---|---|
| title | المجموعات والمواعيد | Groups and schedules |
| 1 | لكل مجموعة مادتها ومدرسها وصفها ومواعيدها الأسبوعية | Every group has its subject, teacher, grade and weekly schedule |
| 2 | فتُنشأ حصصها تلقائيًا من مواعيدها | and its sessions are created from that schedule |
| 3 | والمدرسون والمواد والصفوف والقاعات في «البيانات الأساسية» | Teachers, subjects, grades and rooms live in the master data |

## 3. Students (12 s)

Screens: `feat.students.profile` (the student page and its tabs), `help.groups-and-schedules.step4` (enrolling), AR
the `import` clip, EN `help.import-students.step2`; then `feat.import-export.filters`.

| # | AR | EN |
|---|---|---|
| title | الطلاب | Students |
| 1 | صفحة لكل طالب: بياناته وولي أمره ومجموعاته | A page for every student: details, guardian and groups |
| 2 | سجّل الطلاب في المجموعات بخطة دفع وخصم لكل طالب | Enroll students in groups, each with a payment plan and a discount |
| 3 | أو استوردهم من ملف إكسل وراجعهم قبل الحفظ | or import them from an Excel file and review them before saving |
| 4 | وكل قائمة تُصفّى وتُصدَّر كما تراها | and filter and export every list just as you see it |

## 4. Attendance (14 s)

Screens: `feat.attendance.sheet-done` (the register), `feat.attendance.log`, `feat.attendance.cards`, AR the
`kiosk-scan` clip (its real-time clock masked), EN `feat.attendance.kiosk`.

| # | AR | EN |
|---|---|---|
| title | الحضور | Attendance |
| 1 | كشف لكل حصة بأربع حالات: حاضر، متأخر، بعذر، غائب | A register for every session: present, late, excused, absent |
| 2 | و«سجل الحضور» لكل الحصص | and the attendance log of every session |
| 3 | وبطاقات طلاب برمز QR ورمز شريطي | Student cards with a QR code and a barcode |
| 4 | وجهاز حضور ذاتي عند الباب يمسح عليه الطالب بطاقته | and a self check-in device where students scan their card |

## 5. The reception screen (12 s)

Screens: AR the `reception-collect` clip, EN `feat.reception.card`; `feat.reception.receipt`; `feat.reception.marks`
(the recitation and homework tab); `feat.reception.summary`.

| # | AR | EN |
|---|---|---|
| title | شاشة الاستقبال والإيصالات | The reception screen and receipts |
| 1 | امسح بطاقة الطالب فيظهر المستحق | Scan a student’s card to see what is due |
| 2 | حصّل واطبع إيصالًا حراريًا مرقّمًا برمز QR | Collect and print a numbered thermal receipt with a QR code |
| 3 | ومن الشاشة نفسها: الحضور والتسميع والواجب والاختبارات | and from the same screen: attendance, recitation, homework and exams |
| 4 | وملخص اليوم لكل موظف | and the day’s summary for every user |

## 6. Payments (12 s)

Screens: `feat.payments.student`, `feat.payments.overdue`, `feat.payments.refund` (the refund receipt).

| # | AR | EN |
|---|---|---|
| title | المدفوعات والأقساط والاسترداد | Payments, installments and refunds |
| 1 | خطة دفع لكل طالب: شهري أو بالحصة أو الدورة كاملة أو تقسيط | A payment plan for every student: monthly, per session, the whole course or installments |
| 2 | والمتأخرات محسوبة دائمًا | with overdue amounts always up to date |
| 3 | وإيصال استرداد مرقّم عند الانسحاب | and a numbered refund receipt when a student withdraws |

## 7. Marks and results (12 s)

Screens: `feat.marks.scores`, `feat.marks.exam-sheet`, AR the `marks-results` clip (the results page), EN
`feat.marks.results-phone`.

| # | AR | EN |
|---|---|---|
| title | الدرجات والنتائج | Marks and results |
| 1 | التسميع والواجب في كشف الحصة، بتقدير تلقائي | Recitation and homework on the register, rated automatically |
| 2 | واختبارات لا تظهر نتائجها حتى تنشرها | Exams whose results stay hidden until you publish them |
| 3 | ورابط نتائج خاص لكل طالب | and a private results link for every student |

## 8. WhatsApp messages and notifications (12 s)

Screens: AR the `absence-send` clip, EN `feat.reminders.absences`; then `feat.dashboard.bell` (the notifications).

| # | AR | EN |
|---|---|---|
| title | رسائل واتساب والإشعارات | WhatsApp messages and notifications |
| 1 | رسائل الغياب والمستحقات والدرجات إلى أولياء الأمور بضغطة | Absence, fee and marks messages to parents in one tap |
| 2 | من رقم مركزك، بحالة التسليم والقراءة | from your center’s number, with delivered and read ticks |
| 3 | وإشعارات فورية لفريقك | and live notifications for your team |

## 9. WhatsApp Business and the chats (12 s)

Screens: `feat.whatsapp-business.settings`; AR the `chat-reply` clip, EN `feat.whatsapp-chat.inbox`;
`feat.whatsapp-chat.thread-phone`.

| # | AR | EN |
|---|---|---|
| title | واتساب للأعمال والمحادثات | WhatsApp Business and chats |
| 1 | اربط رقم مركزك على واتساب للأعمال | Connect your center’s WhatsApp Business number |
| 2 | فتصل ردود أولياء الأمور إلى صندوق واحد | and parents’ replies reach one inbox |
| 3 | ويرد فريقك برقم المركز، ولا تظهر المحادثات للمدرسين | Your team answers with the center’s number; teachers never see the chats |

## 10. The center's website (12 s)

Screens: AR the `website-publish` clip, EN `feat.center-website.editor`; `feat.center-website.public`;
`feat.center-address.dns` (your own domain and its DNS records).

| # | AR | EN |
|---|---|---|
| title | موقع المركز ورابطه | The center’s website and address |
| 1 | موقع لمركزك تحرره بنفسك، بأربعة تصميمات جاهزة | A website you edit yourself, with four ready designs |
| 2 | مواعيد المجموعات والمدرسون ونموذج تسجيل يصل إليك | Group schedules, teachers and a sign-up form that reaches you |
| 3 | على رابط مركزك أو نطاقك الخاص | on your center’s address or your own domain |

## 11. The portal (12 s)

Screens: AR the `portal-signin` clip, EN `help.portal.step4`; `feat.portal.student-phone`; `feat.portal.settings`.

| # | AR | EN |
|---|---|---|
| title | بوابة الطلاب وأولياء الأمور | The student and guardian portal |
| 1 | يدخل ولي الأمر برقم محموله ورمز تحقق عبر واتساب | Parents sign in with their mobile number and a code on WhatsApp |
| 2 | فيتابع الحضور والدرجات والنتائج والمواعيد | to follow attendance, marks, results and the schedule |
| 3 | ويختار المركز ما يظهر في البوابة | and your center chooses what the portal shows |

## 12. The Learning plan (16 s)

Screens: `feat.learning.course`, `feat.learning.bank` (the question bank), AR the `learn-player` clip, EN
`feat.learning.player` (a phone). Captioned «في باقة التعلّم»; captions 1–2 are claims.md's P1 lines, 3–4 its P2 lines, verbatim.

| # | AR | EN |
|---|---|---|
| title | باقة التعلّم | The Learning plan |
| 1 | في باقة التعلّم: مقررات ودروس واختبارات إلكترونية في بوابة المركز | In the Learning plan: courses, lessons and online quizzes in your center’s portal |
| 2 | بنك أسئلة واختبارات إلكترونية بتصحيح تلقائي | A question bank and automatically graded online quizzes |
| 3 | فيديوهات مشفّرة لا تعمل خارج حساب الطالب | Encrypted videos that do not play outside the student’s account |
| 4 | علامة مائية متحركة تكشف من سرّب الفيديو | A moving watermark that reveals who leaked the video |

## 13. Roles and import (10 s)

Screens: `feat.roles.roles`, `feat.import-export.groups` (importing groups from Excel).

| # | AR | EN |
|---|---|---|
| title | الأدوار والصلاحيات | Roles and permissions |
| 1 | أدوار وصلاحيات لكل شاشة، والمدرس لا يرى المبالغ | Roles and permissions for every screen; teachers never see the money |
| 2 | واستيراد وتصدير بملفات إكسل | and import and export with Excel files |

## 14. The plans and the free trial (10 s)

Screens: `feat.subscription.checkout` (the two plans). The prices are the shared data's.

| # | AR | EN |
|---|---|---|
| title | الباقتان والتجربة المجانية | Two plans and a free trial |
| 1 | الباقة الأساسية: {{basic.month}} ج.م شهريًا، شاملة الضريبة | The Basic plan: EGP {{basic.month}} a month, VAT included |
| 2 | وباقة التعلّم: {{learning.month}} ج.م شهريًا | The Learning plan: EGP {{learning.month}} a month |
| 3 | تجربة مجانية 14 يومًا بكل المزايا، دون بيانات دفع | A 14-day free trial with every feature, no payment details |

## 15. Outro (6 s)

Screens: the end card (the brand, the call to action, the address `ecms.tadreb.live`).

| # | AR | EN |
|---|---|---|
| title | جرّب ECMS Pro مجانًا 14 يومًا | Try ECMS Pro free for 14 days |
| 1 | دون بيانات دفع · بالعربية والإنجليزية | No payment details · Arabic and English |
