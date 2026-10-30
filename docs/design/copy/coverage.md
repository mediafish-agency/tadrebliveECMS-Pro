# Coverage: every feature on the site, in help, in the kit and in the tour

This file is Phase 11's checklist (docs/PHASE11-PLAN.md). A row is closed when each column it names is live in the seed,
the kit or the tour. Status values: **have** (already there), **new**, **expand** (the page or article is there but
must say more), **—** (deliberately not covered; the reason is in the row).

**Closed 2026-10-24:** every row is live in production — the site and help in deploy 21333b09, the re-rendered tour in
bf4c6046; the kit (12 concepts × AR/EN with music) is the owner's zip `ECMS-Pro-campaign-kit-2026-10-24.zip`.

| # | Feature (UI name) | Site page | Help article(s) | Kit concept | Tour ch. | Status |
|---|---|---|---|---|---|---|
| 1 | Dashboard and onboarding («الرئيسية»، «ابدأ مركزك خطوة بخطوة»: seven steps with «أرني كيف» since the guided tours, five before) | `/features/dashboard` **new** (the list's row reworded with the tours) | 19, 01 have (01 step 4 re-shot and 19 updated with the tours) | `trial`, `allinone` | 1 (its caption reworded in tour.md; the video still shows the five steps) | closed |
| 2 | Notifications and announcements («الإشعارات»، «الإعلانات») | `dashboard` new, `reminders` have | 18 have | `allinone` | 8 | closed |
| 3 | Groups, schedules, sessions («المجموعات»، «الحصص») | `/features/groups-schedules` **new** | 17 have | `groups` **new** | 2 | closed |
| 4 | Master data («المدرسون»، «المواد»، «الصفوف»، «القاعات») | `groups-schedules` new | 26 `master-data` have (W2) | `groups` | 2 | closed |
| 5 | Student record and enrolments («الطلاب») | `/features/students` **new** | 27 `student-page` have (W2), 02 have | `allinone` | 3 | closed |
| 6 | Lists, export, favorites, menu pins | `import-export` **expand**, `students` new | 28 `lists-filters-export` have (W2) | `team` | 3 | closed |
| 7 | Import from Excel (students, groups, master data, plans) | `import-export` **expand** | 02 have, 29 `import-other-data` have (W2) | `team` | 3, 13 | closed |
| 8 | Attendance register and log («تسجيل الحضور»، «سجل الحضور») | `attendance` **expand** (the log) | 03 have | `attendance` | 4 | closed |
| 9 | Self check-in and student cards | `attendance` have | 04 have; 22 held (mobile app) | `attendance` | 4 | closed |
| 10 | Reception screen, every tab | `reception` **expand** | 05, 06 have; 30 `reception-tabs` have (W2) | `fees` | 5 | closed |
| 11 | Payments, plans, dues, refunds | `payments` have | 07 have | `fees` | 6 | closed |
| 12 | Printouts (receipt, refund receipt, card, results link, PIN slips) | `reception`, `payments`, `marks`, `learning` | 04, 06, 07, 08 have; 21 have (its step 7 prints the PIN slips, W2) | `fees` | 5 | closed |
| 13 | Marks, exams, results link | `marks` have | 08 have | `marks` **new** | 7 | closed |
| 14 | WhatsApp messages (absences, dues) | `reminders` have | 09 have | `whatsapp` | 8 | closed |
| 15 | WhatsApp Business | `whatsapp-business` have | 12 have | `whatsapp`, `chat` | 9 | closed |
| 16 | WhatsApp chats | `whatsapp-chat` have | 15 have | `chat` **new** | 9 | closed |
| 17 | Center website (and its `/learn` catalog) | `center-website` **expand** (`/learn`) | 13 have; SEO-B: 13 **expand** (a pointer), 49 `center-website-google` **new** («جاهزية محركات البحث», the courses' and teachers' «محركات البحث», verification codes, Search Console, Bing, Google Business Profile; no pictures yet) | `website` | 10 | closed (SEO-B's 13 and 49 on `seo-centers`: 40 articles, 52 posts with the books' 35–38 and the tours' 39) |
| 18 | Center address and custom domain | `center-address` **expand** (+ help tour) | 01 have, 31 `center-domain` have (W2) | `team` | 10 | closed |
| 19 | Student and guardian portal | `portal` **expand** (the «التعلّم» tab) | 14 have, 33 have (W2) | `portal` (videos **new**) | 11 | closed |
| 20 | «التعلّم», staff side (courses, question bank, quizzes, grading, item analysis, lesson tools) | `learning` **expand** | 21, 24, 25 have (steps and pictures, W2), category `learning` have (W2: 301s from `/help/portal/…`) | `learning` | 12 | closed |
| 21 | Protected video | `learning`, `/p/learning-video` have | 23 have (pictures, W2; live since 2026-10-23) | `learning` | 12 | closed |
| 22 | «التعلّم», learner and guardian side | `learning`, `portal` | 33 `learning-for-students-and-guardians` have (W2) | `learning` | 12 | closed |
| 23 | tadreb.live connection («المنصة التعليمية») | `lms` **expand** (not «التعلّم») | 11 have | — (a niche connection; site and help only) | — | closed |
| 24 | Users, roles, permissions | `roles` **expand** (newer permissions) | 10 have | `team` **new** | 13 | closed |
| 25 | Center settings (identity, contact, finance, study, marks, messages) | overview card only | 20 have (every section linked to its guide, 31 for «النطاق», W2) | — (setup, not a selling point) | — | closed |
| 26 | My settings, devices, passwords | — (help only: personal settings) | 32 `my-settings-and-devices` have (W2) | — | — | closed |
| 27 | Center subscription and payment (Fawry, upgrade, extra storage) | `/pricing` have | 16 have | price chips | 14 | closed |
| 28 | Sign-up and the 14-day trial | home have | 01 have | `trial` | 14, 15 | closed |
| 29 | Desktop app | `desktop` «قريبًا» have, unchanged | — | — (not released) | — | excluded |
| 30 | Mobile app | — | 22 held (`apps` gate) | — (paused by the owner, 2026-10-22) | — | excluded |
| 31 | Platform console | — | — | — (internal) | — | excluded |
| 32 | «تعديل جماعي» on enrollments (the start date «من» on the selection or every match, ≤ 500; an active enrollment's unpaid dues re-planned) | `students` **expand** (one line) | 28 **expand** (steps 7–8), 27 and 07 **expand** | — (R6: site and help only) | — | closes with R6 (`site-help-r6`) |
| 33 | Staff name and profile photo («إعداداتي»، «الملف الشخصي»، avatars; the teacher's photo in the portal only with consent, never on `/s/<token>`) | `roles` **expand** (FAQ), `portal` **expand** (one line) | 32 **expand** (step 7; steps 8–9 re-shot), 10, 14, 33 **expand** | — | — | closes with R6 (`site-help-r6`) |
| 34 | The owner's «إعادة تهيئة بيانات المركز» (`centerReset.owner`) | `import-export` **expand** (FAQ) | 34 `center-reset` **new**, 20 **expand** (link) | — | — | closes with R6 (`site-help-r6`) |
| 35 | «الكتب والمذكرات» (inventory, phase 1: items and barcodes, labels, «استلام بضاعة»، «تسوية»، «الجرد»، the POS «الكتب» tab and «بيع سريع»، pre-orders, returns → «استرداد»، «التقارير»، the portal «كتبي») | `/features/books` **new** («جديد»: rows, real screens, help 35's tour), its «جديد» card on `/features`, the home bento tile (the reminders tile's place), the footer link, `/pricing`'s reception line, the Basic plan's line (fresh installs; production's in `/admin/plans`), `/p/books` **new** (the ads' landing) | category `books` **new**; 35 `books-and-handouts` **moved** from `reception` (301s by cms-sync) and rewritten; 36 `books-receiving-and-counts`, 37 `books-at-the-reception`, 38 `books-orders-and-returns` **new**; every step with its picture (`e2e/showcase/shots/books.ts`) | `books` **new** (AR + EN, 5 pictures, 4 videos 15 s / 30 s, music; Meta §13.5) | — (the tour is unchanged) | closes with `books-content` (2026-10-29; phase 1 only: no shipping, no POS camera, no guardian notification) |
| 36 | «الشحن (بوسطة)» (inventory, phase 2) | with phase 2 | with phase 2 | — | — | pending (phase 2) |
| 37 | «الجولة الإرشادية» (the welcome tour, each screen's tour the first time — the books screens' included —, «؟», «تشغيل الجولات تلقائيًا», the older accounts' invitation, «أرني كيف», the portal's tours) | `dashboard` **expand** (a row with a picture, an FAQ), `/pricing` (the dashboard group's last line) | 39 `guided-tours` **new**; 01, 19, 14, 33 **expand** | `start` **new** (with «ابدأ مركزك خطوة بخطوة»; AR + EN, 5 pictures, 4 videos 15 s / 30 s, music; Meta §13.6.3) | — (the tour video is not re-rendered) | closes with the tours release (`tour-int`); the kit's `start` with `acc-content` (2026-10-29) |
| 38 | «الحسابات» (ACC-1: the double-entry ledger posted from every operation, «وردية الصندوق», the reception's «إيرادات ومصروفات أخرى», expenses with the per-cashier daily limit and approval, other income, treasuries and transfers, manual journals, the chart of accounts, the reports, «بدء الحسابات»; ACC-2, live 2026-10-30: supplier bills and payments, aging, the balance sheet, the period lock, opening balances; no teacher settlements, VAT or tax filing, or payroll) | `/features/accounting` **new** («جديد»: the site's first INTERACTIVE mock screen in its hero — the shift's close, «إيرادات ومصروفات أخرى», «قائمة الدخل», «ميزان المراجعة» behind tabs —, rows, real screens, help 40's tour, FAQ), its «جديد» card on `/features`, the home bento tile (the WhatsApp chats tile's place) and the «الجديد» showcase's first row (the interactive screen), the home teaser's line, `/pricing`'s reception and payments lines, the Basic plan's line (fresh installs; production's in `/admin/plans`), `/p/accounting` **new** (the ads' landing); blog 13 and 14 **new** | category `accounting` have (ACC-1); 40–45 **expand**: every numbered section's picture (44's rule and closed-period sections aside; `e2e/showcase/shots/accounting.ts`) | `accounting` **new** (AR + EN, 5 pictures, 4 videos 15 s / 30 s, music; Meta §13.6.1) | — (the tour video is not re-rendered) | closes with `acc-content` (2026-10-29) |
| 39 | «مسح بالكاميرا» (the reception screen's scan bar and its «الكتب» tab: the student card's QR / Code 128, the books' EAN / UPC / Code 128, the phone's, tablet's or laptop's camera, «تبديل الكاميرا», the torch; https, a current Chrome or Safari) | `reception` **expand** (a row, an FAQ, two real screens: the button, and the scanner on a phone — the showcase's camera is Chrome's fake one, a student card on a desk) | 05 (the scan) have; the in-app tour's «مسح بالكاميرا» step have | `camera` **new** (AR + EN, 5 pictures, 4 videos 15 s / 30 s, music; Meta §13.6.2) | — | closes with `acc-content` (2026-10-29) |
| 40 | «الحسابات» ACC-2 (vendors and their bills from goods receipts / on credit / opening, vendor payments with allocations and advances, AP / AR aging, the balance sheet, the opening-balances wizard, the period lock, AP + GRNI reconciliation, the home tile; no teacher settlements, VAT or tax filing, or payroll) | `/features/accounting`: its second screens section «الموردون والميزانية» (7 rows, real screens), the lead and SEO description; `/pricing`'s payments line; the false FAQ sentences fixed on `/features/accounting`, `/p/accounting` and blog 13 + 14; the interactive mock left at its four tabs | 46, 47, 48, 50 **new** (every numbered section's picture); 44 and 45 link and name the checks; 03 and 10 corrected; `ACC2_HELP` in the tours | — (`CAMPAIGNS.md`'s «Never» lists corrected; no new ad) | — | closes with `acc2-content` (2026-10-30) |

## K: the kit and tour columns (package K, 2026-10-24)

Closed on `p11-k` (the integrator ticked the rows on 2026-10-24): every kit concept named above has its
pictures (5 sizes) and its videos (4 formats, 15 s and 30 s) in Arabic AND English, with the licensed music
(`scripts/campaign/music/tracks.json`), and every tour chapter is in `docs/design/copy/tour.md` and rendered by
`scripts/campaign/tour.ts`.

| Kit concept | Rows | Landing |
|---|---|---|
| `trial` | 1, 28 | `/` |
| `allinone` **new** | 1, 2, 5 (a montage of every feature but «التعلّم»; the Basic plan's price) | `/` |
| `groups` **new** | 3, 4 | `/features/groups-schedules` |
| `team` **new** | 6, 7, 18, 24 | `/features/roles` |
| `attendance` | 8, 9 | `/p/attendance-reception` |
| `fees` | 10, 11, 12 | `/p/fees-receipts` |
| `marks` **new** | 13 | `/features/marks` |
| `whatsapp` | 14, 15 | `/p/whatsapp-messages` |
| `chat` **new** | 15, 16 | `/features/whatsapp-chat` |
| `website` | 17 | `/p/center-website` |
| `portal` (videos **new**) | 19 | `/features/portal` |
| `learning` | 20, 21, 22 | `/p/learning-video` |
| `books` **new** (2026-10-29) | 35 | `/p/books` |
| `accounting` **new** (2026-10-29, acc-content) | 38 | `/p/accounting` |
| `camera` **new** (2026-10-29, acc-content) | 39 | `/features/reception` |
| `start` **new** (2026-10-29, acc-content) | 1, 37 | `/features/dashboard` |
| price chips | 27 | — |

Tour chapters 0–15 cover rows 1–22 and 24, 27, 28 as the «Tour ch.» column says (23, 25, 26 and 29–31 stay out by
design). After the merge with `p11-int` the kit and the tour use W1's and W2's new shots (docs/CAMPAIGNS.md §3.3).

## R6 (2026-10-27): the features shipped 2026-10-24 → 27

Rows 32–34 close when the branch `site-help-r6` is deployed (the seed, the manifest's 30 new pictures, cms-sync). Rows
35–36 stay **pending**: inventory («الكتب والمذكرات») brings its own site page and help category with its release, and
shipping (Bosta) comes in phase 2. **2026-10-29:** row 35 closes with the branch `books-content` (its site page and
landing, the help category with 35–38, 65 new pictures in the manifest — 662 → 727 —, the kit's `books` concept); row 36
stays pending until phase 2 ships. Not covered on purpose (internal or behavioural, nothing for a visitor or a staff guide):
the cookie choice asked before signup, the new-trial alert to the sales phone, the centers' activation tracking, the
console's «حذف المركز», and Cloudflare in front of the platform.

## The guided tours (tour-int, 2026-10-29)

Row 37 and the rewording of row 1 close when the tours release is deployed (the seed, the manifest's new pictures —
`help.guided-tours.*`, the re-shot `help.create-your-center.step4` and `og.help.getting-started` — and cms-sync). The
product tour video and the campaign kit are not re-rendered: chapter 1 of the video still shows and says the five steps
(tour.md carries the new caption for the next render).

## acc-content (2026-10-29): «الحسابات» on the site, «مسح بالكاميرا», the kit's three concepts

Rows 38 and 39 close, and row 37 gains its kit concept, when the branch `acc-content` is deployed (the seed, the manifest's
101 new pictures — 741 → 842 —, `media-ship`, cms-sync) and the owner publishes the kit's add-on archive
`ECMS-Pro-campaign-kit-2026-10-29b.zip` (concepts `accounting`, `camera`, `start`; docs/CAMPAIGNS.md §13.6). The product
tour video is not re-rendered.

## The audience pages (2026-10-30): the same features, for three readers

Owner, 2026-10-30, target audience in Egypt: private tutors, teachers in general, tutoring centers. No new feature, so no new row
above: `/features/private-tutors` (K51), `/features/teachers` (K52) and `/features/tutoring-centers` (K53) sell the rows
already closed here, with existing `feat.*` screenshots and share images, so **no media ships** and no help article, kit
concept or tour chapter is added. They close when the branch `seo-audiences` is deployed and `cms-sync --apply` has
run. Copy: `audiences.md`; each claim’s check against the code: the header of `apps/api/src/cms/seed/pages/audiences.ts`.

| Page | Rows it sells | Links in |
|---|---|---|
| `/features/private-tutors` | 3, 8, 10, 11, 13, 14, 15, 39, 1, 7 | home `homeaudiences`, `/features`, pillar, `organizing-tutoring-groups`, `/features/teachers`, `/features/tutoring-centers` |
| `/features/teachers` | 5, 6, 7, 13, 14, 19, 20, 21, 22 | home `homeaudiences`, `/features`, `online-learning-platform-for-teachers` |
| `/features/tutoring-centers` | 1, 3, 10, 12, 17, 19, 24, 35, 38 | home `homeaudiences`, `/features`, pillar, `running-the-center-team`, `/features/private-tutors` |
