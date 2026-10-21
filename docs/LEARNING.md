# «التعلّم», the built-in LMS: what the owner, the staff and the learners are told

This is the reference for everything ECMS Pro **says** about «التعلّم»: the help article, the site and sales copy, the
two notices, and support's answers. It is not the design: that is `docs/PHASE9-LMS-PLAN.md`, and
`docs/CONTRACTS.md` «Phase 9 — step 0» records the code as built. It is written for the owner, support and whoever
writes copy. The rule is simple: **every claim must be traceable to shipped code and to this file.** The privacy side
(DPIA, inventory, retention, requests) is in `docs/PORTAL.md` §14 and `docs/PRIVACY.md` (R40–R45). The Arabic is
Egyptian MSA (`docs/ARABIC-STYLE.md`); the claims copy, as the owner approves it, is in `docs/design/copy/learning/`.

## 1. What it is, by phase

«التعلّم» lets a center publish **courses** «المقررات» (units «الوحدات» of lessons «الدروس») and **online quizzes**
«الاختبارات الإلكترونية» that its students study in the center's own portal (`https://<center>/portal/learn`), on a
phone or a computer. The staff author them under «التعلّم» in the center's app; teachers see only their own courses.

| Phase | What a center gets | Status |
|---|---|---|
| **P1** | Courses and units; lessons of four kinds: text (with math, physics and chemistry formulas), PDF, YouTube, quiz; free preview lessons; who studies what (access rules: all students, a group, the teacher's groups of a subject and grade, a grade, a paid month, the full course paid, a manual grant); the question bank (single and multiple choice, true or false), quizzes with pools, time limits and review modes, linked to «الاختبارات»; students signing in themselves by their own mobile number or by student code + PIN; the guardian's view (progress and results); the public catalog «التعلّم الإلكتروني» on the center's website (`/learn`) | This release, **OFF** for every center until the platform lists it |
| **P2** | Protected video: encrypted segments, short-lived keys per viewing session, one playback at a time, a device limit, a moving watermark, protection alerts; anti-cheat flags on quizzes; item analysis | Not built. Nothing about it may be said as available |
| **P3** | App-only lessons «في التطبيق فقط» through the Phase 8 apps; drawing and molecule editors; fill-in-the-blank | Not built |

**Turning it on, in this order** (each step is enforced by the code):
1. The platform lists the center in the console's setting «التعلّم» (the default lists none). Before that, nothing of
   «التعلّم» exists for the center: no menu entry, no screen, every route 404.
2. The center's portal is open (`docs/PORTAL.md`): learners reach «التعلّم» through it.
3. The center's **owner** accepts «إشعار معالجة بيانات التعلّم» (`LEARNING_PROCESSOR_NOTICE`, §4). The database refuses
   to turn «التعلّم» on without it.
4. The owner (or staff with «إدارة التعلّم») turns «التعلّم» on and chooses how students sign in.
5. Each learner or guardian accepts «إشعار خصوصية التعلّم» (`LEARNING_PRIVACY_NOTICE`, §4) at their first entry into
   «التعلّم». No learning data is shown before it is accepted.

## 2. The honest limits (the help article and support say exactly this)

1. **On the web, nothing stops screen recording.** Chrome, Edge, Firefox and Safari, on Windows, macOS, Linux, Android
   and iOS, can all record the page. Only hardware DRM blacks out a capture, and only on some combinations. Our web
   protection (P2) makes recordings **traceable** through the watermark, and makes sharing an account **impractical**.
2. **A signed-in, technical user can download a lesson** with ripping tools. Our checks (P2) slow it to real time, tie
   it to one session and one device, and flag it. They do not make it impossible: no system that hands AES-128 keys to
   the viewer can.
3. **Anyone can film the screen with another phone.** Only the watermark helps.
4. **In our apps** (P3): Android blocks recording and screenshots (except on rooted devices); iOS detects recording and
   covers the video, but cannot block it; the Windows app blocks standard capture tools, but not HDMI capture devices;
   macOS and Linux cannot block it.
5. **PDFs can always be saved** once opened. «السماح بالتنزيل» controls only the download button.
6. **YouTube lessons are YouTube's.** An unlisted video can be shared by its link. Do not put content there that must stay
   with your students.

In P1 only items 5 and 6 apply (no protected video yet); the help article says those two. Items 1–3 are part of the
processor notice already (§4), so an owner never turns «التعلّم» on believing a recording is impossible. Item 4 is said
only once P3's capture tests pass (§6).

## 3. The claims rules (the owner approves this copy before P2 ships)

The claims audit (Phase 7's process: every public text checked against the code before it ships) checks every text
that mentions protection — the site, sales messages, the help center, the app, the portal, WhatsApp templates.

| Allowed (site, sales, help) | Forbidden |
|---|---|
| «فيديوهات مشفّرة لا تعمل خارج حساب الطالب» (P2) | «لا يمكن تسجيل الفيديو» / «حماية كاملة من التسجيل» |
| «مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة» (P2) | «حماية DRM» (until the DRM agreements and the P3 upgrade are live) |
| «علامة مائية متحركة تكشف من سرّب الفيديو» (P2) | «يمنع التصوير» |
| «منع تسجيل الشاشة في تطبيق Android» (after P3's capture tests pass) | anything about iOS beyond «يوقف التشغيل عند اكتشاف التسجيل» |
| P1, now: «مقررات ودروس واختبارات إلكترونية في بوابة المركز»، «دروس نصية بمعادلات رياضية ورموز كيميائية»، «ملفات PDF وفيديوهات YouTube»، «اختبارات بتصحيح تلقائي»، «يدخل الطالب برقم محموله أو بكوده ورقمه السري» | any P2 / P3 feature as available («فيديو محمي»، «تطبيق») before it ships; any number of students, centers or results not measured |

**The lesson settings' help, staff side** (P2; the owner approves it first; `docs/design/copy/learning/claims.md`):

> «نحمي فيديوهات الدروس بعدة طبقات: تشفير مقاطع الفيديو، ومفاتيح مؤقتة لكل جلسة مشاهدة، ومشاهدة على جهاز واحد في
> الوقت نفسه، وحدٍّ لعدد الأجهزة لكل طالب، وعلامة مائية متحركة تحمل اسم الطالب وكوده. لا توجد وسيلة تمنع تسجيل
> الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب. لمنع تسجيل
> الشاشة على الهاتف اختر «في التطبيق فقط»: يمنع تطبيق Android تسجيل الشاشة، ويوقف تطبيق iPhone التشغيل عند اكتشاف
> التسجيل.»

The last sentence appears only once P3 ships.

**The learner's notice under the player** (P2): «هذا الفيديو محمي، وتظهر عليه بيانات حسابك. مشاركة الحساب أو تسجيل
الفيديو مخالفة لشروط المركز.»

## 4. The two notices (`packages/shared/src/learning-notices.ts`)

Learning addenda, not a version 3 of the portal's notices: a global v3 would make every guardian of every center accept
again, even where «التعلّم» never runs. An addendum is asked only where learning runs. The portal's notices stay version
2, word for word. Both addenda are **version 1, final wording of 2026-10-21** (completed in place over step 0's draft,
before any release carried them). From the first release that carries them, a change is a new version and the version
accepted stays in the file word for word. A change of a retention period, a recipient or a kind of data they state
needs a new version. **[legal]** Both go to the lawyer with the portal's notices; a wording change after that review is
version 2, and the lawyer may fold them into the portal's version 3.

| Notice | Asked of | Recorded in | Enforced by | It says |
|---|---|---|---|---|
| «إشعار خصوصية التعلّم» | every portal identity (a guardian; a student by number or by code) at its first entry into «التعلّم», after the portal's own notice; again after a new version | `portal_identities.learning_notice_version` + `_at` | the learning gate: 403 `learn_notice_required` until it is the current version | what is kept (progress, quiz answers and scores, attempt times); who sees it (the student, guardians, the course's teacher, the management); self sign-in by mobile or code + PIN (the PIN unrecoverable, the lock); protected video's records and watermark **if the center offers it**; YouTube loads only on press; the controller, the processor and hosting possibly outside Egypt; the periods of R40, R41, R43 and R42; requests go to the center |
| «إشعار معالجة بيانات التعلّم» | the center's **owner**, before «التعلّم» can be turned on | `lrn_settings.processor_notice_version` + `_accepted_at` + `_accepted_by` | a database check: `enabled` needs an accepted version | the processing on the center's behalf and its instructions (the settings); the center's confirmations (a lawful basis, a student under 18 signs in only with the guardian's knowledge, codes and PINs handed to the student or the guardian only); teachers see only their own courses' learners; DigitalOcean Spaces + CDN for lesson files, YouTube on press; the honest limits (§2, items 1, 2, 3, 5, 6); the periods of R40–R43 and R45, and lesson files removed once deleted; the center's controls and the platform's duties |

Protected video is written as the center's option («إذا قدّم المركز دروسًا بالفيديو المحمي…»), so both texts are true
in P1 and stay true in P2: P2 needs no new version unless it changes a period or a recipient.

## 5. Support's short answers

- **«Can students record the videos?»** On a computer or a phone browser, yes; nothing can stop that on the web. The
  protected video of a later phase makes it traceable (the watermark) and slows downloading; it never makes it
  impossible. Never promise more.
- **«Can a student share their account?»** With protected video (P2): one playback at a time and a device limit make it
  impractical. In P1 the student's PIN is personal; the center can disable it at any time.
- **«Who sees my child's answers?»** The child, the course's teacher and the center's management. Guardians see the
  scores (as the quiz's review mode allows), and the answers only when the center lets guardians open lessons («يستطيع
  ولي الأمر فتح الدروس»).
- **«How long is it kept?»** Progress, answers and results 3 years after the last activity in «التعلّم» (R42); viewing
  records (P2) 90 days (R40), protection records 180 days (R41).
- **«Can I delete my child's learning data?»** Ask the center: it is the controller and the learner's records are its
  educational records. P1 has no self-service erase; the portal's «حذف بيانات البوابة لهذا الرقم» removes the number's
  portal account, devices and access log, not the learning records (`docs/PORTAL.md` §14.6).

## 6. «نتائج اختبارات الحماية» (protection test results)

To be filled in at P2's R4 (the plan's §15.3), one row per test, with the OS, browser or app and their versions, the date
and the result. Until a row is here, its claim is not allowed (§3).

| Test | OS / browser / app (versions) | Date | Result |
|---|---|---|---|
| — | — | — | — |

## 7. Owner items

1. **Approve** the claims copy (§3 and `docs/design/copy/learning/claims.md`) before P2 ships; the help article's P2
   paragraphs go live only after it.
2. **The lawyer** reviews both addenda, the DPIA chapter (`docs/PORTAL.md` §14), minors signing in themselves, the
   watermark's content, and R42's period.
3. **R42** («3 years after the last activity») is a proposal stated in both notices: confirm it, or decide before the
   first release that carries them (a later change is a new version).
4. **An erase action for a student's learning data** («حذف بيانات التعلّم لهذا الطالب», the plan's §10.3) is not built in
   P1: until it is, support erases on the center's written instruction, and a student with quiz attempts cannot be
   deleted (as with attendance, payments and enrollments). Decide when it is built.
5. **The learning bucket** (`docs/OPS.md` §15.2) before the first center that uses PDFs.
