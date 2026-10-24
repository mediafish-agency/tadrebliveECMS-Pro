# Coverage: every feature on the site, in help, in the kit and in the tour

This file is Phase 11's checklist (docs/PHASE11-PLAN.md). A row is closed when each column it names is live in the seed,
the kit or the tour. Status values: **have** (already there), **new**, **expand** (the page or article is there but
must say more), **—** (deliberately not covered; the reason is in the row).

**Closed 2026-10-24:** every row is live in production — the site and help in deploy 21333b09, the re-rendered tour in
bf4c6046; the kit (12 concepts × AR/EN with music) is the owner's zip `ECMS-Pro-campaign-kit-2026-10-24.zip`.

| # | Feature (UI name) | Site page | Help article(s) | Kit concept | Tour ch. | Status |
|---|---|---|---|---|---|---|
| 1 | Dashboard and onboarding («الرئيسية»، «ابدأ مركزك في خمس خطوات») | `/features/dashboard` **new** | 19, 01 have | `trial`, `allinone` | 1 | closed |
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
| 17 | Center website (and its `/learn` catalog) | `center-website` **expand** (`/learn`) | 13 have | `website` | 10 | closed |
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
| price chips | 27 | — |

Tour chapters 0–15 cover rows 1–22 and 24, 27, 28 as the «Tour ch.» column says (23, 25, 26 and 29–31 stay out by
design). After the merge with `p11-int` the kit and the tour use W1's and W2's new shots (docs/CAMPAIGNS.md §3.3).
