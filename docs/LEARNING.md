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
| **P1** | Courses and units; lessons of four kinds: text (with math, physics and chemistry formulas), PDF, YouTube, quiz; free preview lessons; who studies what (access rules: all students, a group, the teacher's groups of a subject and grade, a grade, a paid month, the full course paid, a manual grant — through the API only: no screen creates one, so the help and the site don't offer it); the question bank (single and multiple choice, true or false), quizzes with pools, time limits and review modes, linked to «الاختبارات»; students signing in themselves by their own mobile number or by student code + PIN; the guardian's view (progress and results); the public catalog «التعلّم الإلكتروني» on the center's website (`/learn`) | This release, **OFF** for every center until the platform lists it |
| **Phase 9b: lessons from other platforms** «فيديو من منصة أخرى» | A lesson from any video platform, not YouTube only: Vimeo, Google Drive, Google Slides, Facebook, Dailymotion, Loom, Wistia, Bunny Stream, Cloudflare Stream, Microsoft Stream (SharePoint / OneDrive), TikTok, Twitch, Streamable, Internet Archive, SoundCloud, Spotify, or any other `https` page that can be embedded (§1.1) | With the player-embeds merge, still **OFF** for every center until the platform lists it |
| **P2** | Protected video: encrypted segments, short-lived keys per viewing session, one playback at a time, a device limit, a moving watermark, protection alerts; anti-cheat flags on quizzes; item analysis | Built in Phase 9b (the processing, the playback API, the player: §1.2); the owner approved the protection copy as written on 2026-10-22 (§3). **Offered since 2026-10-23 ~16:00**: the console's «الفيديو المحمي» = «جميع مراكز التعلّم» (`learning.video`), so help article 23 is live and the approved P2 lines may be said (§8.3). §6's table is still empty: [owner] record the protection tests there |
| **Phase 9b: the lesson tools and the P3 question types** | In the editor (`apps/web/src/app/shared/learning-editor/`): note boxes «إطار ملاحظة» (ملاحظة / نصيحة / تنبيه), diagrams «رسم توضيحي» (`diagram/`: lines, arrows, rectangles, ellipses, labels, freehand, circuit symbols, a background picture), structural formulas «صيغة بنائية» (`molecule/`: OpenChemLib's editor or SMILES, drawn on the server, 250 atoms at most and a daily limit per center), math and chemical equations; the question types of `QUESTION_TYPES_P3` (`packages/shared/src/learning/quiz.ts`): numeric «إجابة رقمية», short answer «إجابة قصيرة», fill-in-the-blank «أكمل الفراغات» (`cloze`, the toolbar's «فراغ»), matching «توصيل», ordering «ترتيب» and essay «سؤال مقالي» (graded by the teacher in «التصحيح»), with Word / Excel import, regrading, item analysis and the print forms (help 24, 25) | **Shipped** (Phase 9b), with «التعلّم» |
| **P3** | App-only lessons «في التطبيق فقط» through the Phase 8 apps (paused by the owner, 2026-10-22) | Not built |

**Turning it on, in this order** (each step is enforced by the code):
1. The platform lists the center in the console's setting «التعلّم» (the default lists none), or gives it to every
   center (`allCenters`, production since Phase 9b) — and, from Phase 10 with «حسب الباقة» on, only to the centers whose
   plan includes it (§8). Before that, nothing of «التعلّم» exists for the center: no menu entry, no screen, every route
   404.
2. The center's portal is open (`docs/PORTAL.md`): learners reach «التعلّم» through it.
3. The center's **owner** accepts «إشعار معالجة بيانات التعلّم» (`LEARNING_PROCESSOR_NOTICE`, §4). The database refuses
   to turn «التعلّم» on without it.
4. The owner (or staff with «إدارة التعلّم») turns «التعلّم» on and chooses how students sign in.
5. Each learner or guardian accepts «إشعار خصوصية التعلّم» (`LEARNING_PRIVACY_NOTICE`, §4) at their first entry into
   «التعلّم». No learning data is shown before it is accepted.

### 1.1 Lessons from other platforms «فيديو من منصة أخرى» (Phase 9b)

- **What staff paste.** In a lesson of kind «فيديو YouTube» or «فيديو من منصة أخرى», the teacher pastes the video's share
  link or the platform's embed code («مشاركة ← تضمين»). The API reads it (`parseLrnEmbed`, `@ecms/shared`
  `learning/embed.ts`) and keeps **only** the platform, the video's own player address, a title and the frame's shape:
  never the pasted code, a script or any other attribute of it. The editor shows the platform it found and a preview.
  A YouTube video always becomes a «فيديو YouTube» lesson (its watched parts are measured as before); every other
  platform a «فيديو من منصة أخرى» lesson.
- **The platforms.** Known players get their privacy-friendly address (YouTube → `youtube-nocookie.com`, Vimeo with
  «do not track», Google Drive's `/preview`…): YouTube, Vimeo, Google Drive, Google Slides, Facebook, Dailymotion, Loom,
  Wistia, Bunny Stream, Cloudflare Stream, Microsoft Stream (SharePoint / OneDrive: the embed code, a share link is
  refused with «انسخ كود التضمين»), TikTok (the full link, not a `vm.` short one), Twitch, Streamable, Internet Archive,
  SoundCloud, Spotify. **Any other `https` page** is accepted as «موقع آخر». Refused: `http://` pages of an unknown site,
  `javascript:` and similar addresses, a user name or password in the address, a non-standard port, an IP address or a
  local name, and the center's own addresses and the platform's (a frame of our own site would escape its sandbox); a
  playlist, a channel or a showcase is not one video («انسخ رابط الفيديو نفسه»).
- **The facade.** Nothing is asked of the platform before the learner presses play: the lesson shows the platform's name
  and the address the video comes from («يُعرض من: vimeo.com»), then, on the press, the platform's player in a sandboxed
  frame (scripts and the platform's own storage, its links opening in a new tab; never forms, top navigation, downloads),
  which receives the center's site address only (`strict-origin-when-cross-origin`). After the press the address stays
  named UNDER the frame, outside it («يُعرض من: …»: a page shown in the frame cannot cover it), and a page of any other
  website adds «موقع خارجي: لا تكتب فيه رقم المحمول أو أي كلمة مرور.». The same facade serves the staff preview, the
  portal and the free previews of the public site (`/learn/<slug>`).
- **Progress.** YouTube reports its time (as in P1). Other platforms report nothing to the portal: the learner marks the
  lesson «تم».
- **The notices v2 (§4).** Publishing a lesson from a platform other than YouTube needs the owner's acceptance of
  «إشعار معالجة بيانات التعلّم» version 2 (the API answers `learn_embed_notice_required`; the settings show the owner
  «نسخة محدّثة»). A YouTube lesson never needs it.

### 1.2 The protected player (Phase 9b, W4; a center listed for protected video)

What a learner meets on a video lesson (`apps/web/src/app/shared/learning-player`, its core `packages/client/src/learn`):
- **The press.** Nothing plays, and nothing is asked of the server, before «تشغيل الفيديو». The press starts a viewing
  session (one per student at a time), whose playlists and keys are the session's own; the segments come from the
  learning CDN, encrypted. The player is our own: play / pause, ±10 s, the position, the speed (0.75–2×), the quality
  («تلقائي / 720 / 480 / 360»: 720p at most unless the center turned «جودة 1080p» on — a center setting in «إعدادات التعلّم»,
  shown only while protected video is on, for the videos uploaded after it; 480p while the center is over its monthly
  viewing budget), fullscreen. No download button, no picture-in-picture, no casting, no context menu.
- **The watermark** moves over the picture every 8–15 s and flashes in the middle every 2–4 minutes: the student's first
  name and code, the session code (staff search it in «تنبيهات الحماية») and the time — never the phone number. It
  goes fullscreen with the video (the player's whole frame goes fullscreen, never the bare video; an iPhone, which cannot,
  gets the frame filling the screen). Moving it is undone at once; hiding, fading or covering it by editing the page
  stops the video with «توقّف الفيديو لأن العلامة المائية أُخفيت أو تغيّرت…», and the session ends (a protection alert).
- **One playback at a time.** Starting on a second device stops the first with «توقّف التشغيل لأن الحساب نفسه بدأ
  المشاهدة على جهاز آخر.» and «المشاهدة على هذا الجهاز» there; a device past the center's limit (2 by default) is
  refused with «وصلت إلى الحد الأقصى للأجهزة…» and the registered devices named (staff reset them on the student's tab).
- **Long sessions.** A session lives 6 hours: a minute before, the player starts the next one without a pause (a new
  session code). After a sleep longer than 75 s without a beat it starts again by itself (a few times), else it says the
  session ended.
- **Under the player:** «هذا الفيديو محمي، وتظهر عليه بيانات حسابك. مشاركة الحساب أو تسجيل الفيديو مخالفة لشروط المركز.»
  (§3: approved by the owner as written, 2026-10-22) and, when the lesson has one, «مرات المشاهدة: n من m».
- **Engines.** hls.js's light build (its worker a file of our own site) wherever the browser has Media Source (or
  WebKit's Managed Media Source); an iPhone without them uses its own HLS when the center allows it (the setting `native_hls`),
  else «لا يدعم هذا المتصفح…». The §6 tests (docs/PHASE9-LMS-PLAN.md §15.3) are run per platform before any claim.
- The staff preview uses the same player (the member's name in the watermark).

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
6. **Lessons from YouTube or any other platform are the platform's.** An unlisted video can be shared by its link on that
   platform, which alone controls who can watch it (its own privacy settings, its domain restrictions). Do not put
   content there that must stay with your students.

In P1 only items 5 and 6 apply (no protected video yet); the help article says those two. Items 1–3 are part of the
processor notice already (§4), so an owner never turns «التعلّم» on believing a recording is impossible. Item 4 is said
only once P3's capture tests pass (§6).

## 3. The claims rules (the P2 copy approved by the owner as written, 2026-10-22)

**Approved (2026-10-22):** the owner approved, as written, the P2 lines below, the staff-side help (without its P3 last
sentence), the learner's notice under the player, and help article 23 «دروس الفيديو المحمي»'s «حدود الحماية», «ما يراه
الطالب» and privacy sentences. They are said only while protected video is offered to a center (the article is held
by the CMS seed's gate `video` otherwise, docs/OPS.md §14.2) — the case since 2026-10-23 (§1, §8.3).

The claims audit (Phase 7's process: every public text checked against the code before it ships) checks every text
that mentions protection — the site, sales messages, the help center, the app, the portal, WhatsApp templates.

| Allowed (site, sales, help) | Forbidden |
|---|---|
| «فيديوهات مشفّرة لا تعمل خارج حساب الطالب» (P2) | «لا يمكن تسجيل الفيديو» / «حماية كاملة من التسجيل» |
| «مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة» (P2) | «حماية DRM» (until the DRM agreements and the P3 upgrade are live) |
| «علامة مائية متحركة تكشف من سرّب الفيديو» (P2) | «يمنع التصوير» |
| «منع تسجيل الشاشة في تطبيق Android» (after P3's capture tests pass) | anything about iOS beyond «يوقف التشغيل عند اكتشاف التسجيل» |
| P1, now: «مقررات ودروس واختبارات إلكترونية في بوابة المركز»، «دروس نصية بمعادلات رياضية ورموز كيميائية»، «ملفات PDF وفيديوهات YouTube»، «اختبارات بتصحيح تلقائي»، «يدخل الطالب برقم محموله أو بكوده ورقمه السري» | any P2 / P3 feature as available («فيديو محمي»، «تطبيق») before it ships; any number of students, centers or results not measured |
| Phase 9b, now: «دروس فيديو من YouTube وVimeo وGoogle Drive وFacebook ومنصات أخرى»، «لا يُحمَّل مشغّل المنصة إلا عند الضغط على زر التشغيل» | any protection of a video shown from another platform («فيديو محمي من Vimeo»، «لا يمكن مشاركته»): it is the platform's (§2 item 6); a list of platforms longer than §1.1's |

**The lesson settings' help, staff side** (P2; approved by the owner as written, 2026-10-22; `docs/design/copy/learning/claims.md`):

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
2, word for word. Version 1 of both addenda is the final wording of 2026-10-21 (accepted by the demo pilot); it stays in
the file word for word. **Version 2 is in force since the player-embeds merge (Phase 9b)**, because v1 named YouTube
only and a center can now add lessons from any platform (a new recipient):
- **«إشعار خصوصية التعلّم» v2** — v1 word for word but the 5th paragraph: lessons may be shown from outside video
  platforms the center chooses (YouTube, Vimeo, Google Drive, Facebook and others); a platform's player loads only on
  the press, and its name and address are shown before it; the platform then receives what it normally collects from
  the browser (the network address, the browser type, any cookies it sets) and the center's site address, under its own
  policy, and nothing else about the student from the portal.
- **«إشعار معالجة بيانات التعلّم» v2** — v1 word for word but the 4th paragraph (lessons the center adds from outside
  platforms are shown from them on the press only; the center chooses them; each works under its own terms and privacy
  policy and receives the browser's usual data and the center's site address; ECMS Pro sends it nothing else) and the
  5th paragraph's last sentence (such a lesson can be shared by its link on that platform, which alone controls access).
- **Who accepts again:** every identity of a center with «التعلّم» ON, once, at its next entry (403
  `learn_notice_required` until then). An ENABLED center stays enabled; its owner sees «نسخة محدّثة» in the settings
  and must accept v2 before publishing a lesson from a platform other than YouTube (409
  `learn_embed_notice_required`, publish check `embed_notice`). A rollback restores v1 as current: identities that
  accepted v2 are asked v1 again (one more tap, nothing lost).

From now on a change is a new version and the version accepted stays in the file word for word. A change of a retention
period, a recipient or a kind of data they state needs a new version. **[legal] — closed (2026-10-22):** the owner's
lawyer approved both v2 texts **as written** (the privacy addendum's 5th paragraph, the processor addendum's 4th and 5th:
the outside platforms as recipients the center chooses — independent controllers of what they collect after the press
—, the center's address they receive, their cookies). The texts are unchanged, so there is no new version.

| Notice | Asked of | Recorded in | Enforced by | It says |
|---|---|---|---|---|
| «إشعار خصوصية التعلّم» | every portal identity (a guardian; a student by number or by code) at its first entry into «التعلّم», after the portal's own notice; again after a new version | `portal_identities.learning_notice_version` + `_at` | the learning gate: 403 `learn_notice_required` until it is the current version | what is kept (progress, quiz answers and scores, attempt times); who sees it (the student, guardians, the course's teacher, the management); self sign-in by mobile or code + PIN (the PIN unrecoverable, the lock); protected video's records and watermark **if the center offers it**; (v2) outside platforms the center chooses load only on press, named before it, and what they receive; the controller, the processor and hosting possibly outside Egypt; the periods of R40, R41, R43 and R42; requests go to the center |
| «إشعار معالجة بيانات التعلّم» | the center's **owner**, before «التعلّم» can be turned on; v2 before a lesson from another platform than YouTube is published | `lrn_settings.processor_notice_version` + `_accepted_at` + `_accepted_by` | a database check: `enabled` needs an accepted version; the API: switching ON and publishing a non-YouTube embed need the current one | the processing on the center's behalf and its instructions (the settings); the center's confirmations (a lawful basis, a student under 18 signs in only with the guardian's knowledge, codes and PINs handed to the student or the guardian only); teachers see only their own courses' learners; DigitalOcean Spaces + CDN for lesson files, (v2) outside platforms on press, under their own terms; the honest limits (§2, items 1, 2, 3, 5, 6); the periods of R40–R43 and R45, and lesson files removed once deleted; the center's controls and the platform's duties |

Protected video is written as the center's option («إذا قدّم المركز دروسًا بالفيديو المحمي…»), so both texts are true
in P1 and stay true in P2: P2 needs no new version unless it changes a period or a recipient.

## 5. Support's short answers

- **«Can students record the videos?»** On a computer or a phone browser, yes; nothing can stop that on the web. The
  protected video of a later phase makes it traceable (the watermark) and slows downloading; it never makes it
  impossible. Never promise more.
- **«Can a student share their account?»** With protected video (P2): one playback at a time and a device limit make it
  impractical. In P1 the student's PIN is personal; the center can disable it at any time.
- **«Can I add a lesson from Vimeo, Google Drive or Facebook?»** Yes: paste the video's link, or its embed code, in a
  «فيديو من منصة أخرى» lesson (§1.1). The video stays on that platform: who can watch it there is its settings' matter,
  not ours (a «public» or «unlisted» video can be opened by anyone with its link). The owner accepts the updated
  processing notice once before the first such lesson is published.
- **«Who sees my child's answers?»** The child, the course's teacher and the center's management. Guardians see the
  scores (as the quiz's review mode allows), and the answers only when the center lets guardians open lessons («يستطيع
  ولي الأمر فتح الدروس»).
- **«How long is it kept?»** Progress, answers and results 3 years after the last activity in «التعلّم» (R42); viewing
  records (P2) 90 days (R40), protection records 180 days (R41).
- **«Can I delete my child's learning data?»** Ask the center: it is the controller and the learner's records are its
  educational records. P1 has no self-service erase; the portal's «حذف بيانات البوابة لهذا الرقم» removes the number's
  portal account, devices and access log, not the learning records (`docs/PORTAL.md` §14.6).

## 6. «نتائج اختبارات الحماية» (protection test results)

One row per test, with the OS, browser or app and their versions, the date and the result. Until a row is here, its
claim is not allowed (§3). The P2 web rows below are what the claims of §3 rest on (recorded at the Phase 10 integration,
2026-10-23, from the specs that pin each behaviour; the e2e engines: Playwright 1.63.0 — Chromium 153.0.8010.12, WebKit
26.6 as the iPhone 13 profile, Firefox 155.0 — on Ubuntu 24.04.5; the converter: ffmpeg 8.0.1 as in production). P3's
rows (the apps' capture blocking) come with P3.

| Claim (§3) | Test (the spec that pins it) | OS / browser / app (versions) | Date | Result |
|---|---|---|---|---|
| «فيديوهات مشفّرة لا تعمل خارج حساب الطالب» — the segments are encrypted | `apps/transcode/test/media.spec.ts` «byte for byte the spike's: AES-128-CBC, PKCS#7, the group's key, IV = n» and «decrypts with the key and IV a player derives from the playlist»; `apps/transcode/test/job.spec.ts` «end to end: keys first, every segment encrypted and playable …» | Node 22.22.3, ffmpeg 8.0.1 | 2026-10-23 | pass (vitest, the full run of «Phase 10 — integration») |
| … only a live session of the student's own account gets the keys | `apps/api/test/learning/video-play.int.spec.ts` «the key bytes are the video's (with the session's bearer too); another identity's bearer → 404», «every wrong ticket is 404 learn_not_found (no oracle); an expired session 410», «the position window …», «the daily budget …» | Node 22.22.3, PostgreSQL 18 | 2026-10-23 | pass (vitest, the same run) |
| … in the browser: ticketed playlists and keys with the session's bearer, the CDN without it, no key outside the window | `e2e/portal-learn-video.spec.ts` tests 1 and 2, `e2e/portal-learn-video-api.spec.ts` tests 1 and 2 (`e2e/learn-player.config.ts`) | Chromium 153 (390 × 844, touch); WebKit 26.6 (iPhone 13); Firefox 155 (390 × 844) | 2026-10-23 | pass — Chromium at the Phase 10 integration; WebKit and Firefox 17/17 each at p9b-int's final round (same day, same player code) |
| «علامة مائية متحركة تكشف من سرّب الفيديو» — the watermark carries the learner (first name, code, session code, time; never the phone) and moves | `video-play.int.spec.ts` «PlayStart: … the watermark (first name, code, session code, {time}; no phone) …»; `portal-learn-video.spec.ts` test 1 (the moving watermark), test 5 (a new session, a new watermark code), test 7 (fullscreen keeps it) | as above | 2026-10-23 | pass |
| … and cannot be taken away: hiding or fading it stops the video (tamper → stop) | `portal-learn-video.spec.ts` test 6 «the watermark cannot be dragged away; hiding or fading it stops the video»; `portal-learn-video-api.spec.ts` test 6 «tamper → stop: the beat's tamper event ends the session on the API»; `video-play.int.spec.ts` «… tamper stops …» | as above | 2026-10-23 | pass |
| «مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة» | `video-play.int.spec.ts` «a second device takes the first over (409 / stop taken_over); the third device is refused with the devices …»; `portal-learn-video.spec.ts` test 4, `portal-learn-video-api.spec.ts` tests 4 and 5 | as above | 2026-10-23 | pass |

## 7. Owner items

1. ~~**Approve** the claims copy (§3 and `docs/design/copy/learning/claims.md`) before P2 ships~~ — **done 2026-10-22**:
   the owner approved the P2 copy and help article 23's protection paragraphs as written; the article goes live with
   the first center offered protected video (the seed gate `video`).
2. **The lawyer** reviews the DPIA chapter (`docs/PORTAL.md` §14), minors signing in themselves, the watermark's
   content, and R42's period. (Both addenda v2 — the outside platforms — were approved as written on 2026-10-22.)
3. **R42** («3 years after the last activity») is a proposal stated in both notices: confirm it, or decide before the
   first release that carries them (a later change is a new version).
4. **An erase action for a student's learning data** («حذف بيانات التعلّم لهذا الطالب», the plan's §10.3) is not built in
   P1: until it is, support erases on the center's written instruction, and a student with quiz attempts cannot be
   deleted (as with attendance, payments and enrollments). Decide when it is built.
5. **The learning bucket** (`docs/OPS.md` §15.2) before the first center that uses PDFs.

## 8. The plans and the learning storage (Phase 10, 2026-10-23)

Source: `docs/PHASE10-PLANS-PLAN.md` (the owner's decisions 1–12, D1–D16) and `docs/CONTRACTS.md` «Phase 10 — step 0».
This chapter is what the site, the help center and support **say**; the code's rules are there.

### 8.1 Who has «التعلّم»

| Plan (`plans.code`) | «التعلّم» | Protected video (offered since 2026-10-23) | Learning storage |
|---|---|---|---|
| «الباقة الأساسية» (`standard`, 1,140 / 11,400 ج.م) | ✗ | ✗ | — |
| «باقة التعلّم» (`learning`, 1,640 / 16,400 ج.م) | ✓ | ✓ | 5 GB + packs |
| «باقة المراكز المؤسسة» (`founding`, free, never invoiced) | ✓ | ✓ | 5 GB, raisable per center in the console's «الحدود» (no packs) |
| a trial (always on the Learning plan; decision 5) | ✓ | ✓ | 5 GB |

- **The switch «حسب الباقة»** (`learning.byPlan`, the console › الإعدادات › التعلّم). OFF (the default, and the state the
  Phase 10 release deploys in): Phase 9's rule unchanged — every center the setting gives «التعلّم» has it, whatever its
  plan. ON: the setting's `allCenters` means «every center whose plan, or its grace, includes it»; the centers it lists
  by name keep it whatever their plan (the exceptions: the demo pilot). The setting stays the kill switch.
- **The grace** «يستمر التعلّم في باقتك حتى {{date}}»: a paying Basic center that had «التعلّم» on 2026-10-23 keeps it
  until the end of the paid period it was in (inclusive); reminders at 14 and 3 days before; choosing the Learning plan
  for the renewal keeps it without a gap. Never call it «فترة السماح» (that is the payment grace, «مهلة السداد»).
- **Switching «حسب الباقة» on never cuts a center at once** (the second review, F2): every center that would lose
  «التعلّم» at the switch — a Basic center without a grace or with one ending within 14 days, a trial kept on the Basic
  plan, a Basic trial, a trial that lapsed without paying — gets a grace in the same save: until the switch's day + 14 at
  least, a trial until its end when later (a subscription that has `ended`, or a center without one, gets none). A Basic
  center taken off the console's named list while «حسب الباقة» is on gets the same notice (the dialog says so). Its owner is reminded at 14 and 3
  days, its page shows the grace, the timeline says «يستمر التعلّم في هذا المركز حتى … (مهلة عند تفعيل «حسب الباقة»)»;
  the console's confirmation names the count and the first day it may stop. While the switch is OFF the owner's page
  announces no stop: a running grace reads «لا تشمل باقتك التعلّم، لكنه يستمر في مركزك حتى {{date}} على الأقل» (true
  whatever happens next), an ended one nothing. The console's `learning-grace` override sets at most 92 days ahead.
- **A plan counts only while its subscription stands** (F2): the plan's «التعلّم» and its storage packs apply to a
  trial, a running paid period, and the payment grace / read-only days AFTER a paid period — a trial that lapsed without
  paying is Basic-equivalent (no «التعلّم» by plan with «حسب الباقة» on, no pack); locked and ended centers likewise. A
  center that cancelled at its period's end keeps its plan through the read-only export window (a paid period). Founding centers, the grace and the console's named list are unaffected.
- **Turning it off never deletes** (decision 7): after a downgrade, a grace's end or the kill switch, «التعلّم» leaves the
  staff menu, the settings and the portal (Phase 9's «platform off»), the `/learn` catalog leaves the center's site at
  its next refresh, and every course, lesson, file, quiz, attempt and result is kept: an upgrade restores it as it was.

### 8.2 The learning storage and the packs

- **The pack** «مساحة تعلّم إضافية 5 جيجابايت» (`learning_storage_5gb`; one unit = «حزمة»): +5 GiB of the center's
  learning storage, 150 ج.م a month or 1,500 a year, renewed with the subscription and billed on its period; Learning plan
  only; at most 20 per center. Bought mid-period it costs the days left only (150 × days left ÷ the period's days, per
  pack) and applies as soon as it is paid; removing packs applies from the next renewal.
- **What counts** (D14; `lrnCountedBytes`, the same figure everywhere: the upload check, «ملفات التعلّم», «نظرة عامة»,
  the console's usage): every file of «التعلّم» — lesson PDFs, pictures, diagram and molecule SVGs, and (protected video)
  each converted video in every quality. **Not counted:** a video's original upload while it is being converted, while
  it waits for its conversion up to 7 days after the upload (never started by then — the converter off, the month's
  conversion budget spent — it counts, and ops are alerted), and for 30 days after the video is ready — until it is
  actually deleted the night after its 30th day (a center that keeps originals longer — «مدة الاحتفاظ بالملف الأصلي»
  above 30 — counts them from the 31st day); a video whose processing failed counts its original until it is deleted 7
  days later (also when the storage was full: «امتلأت مساحة التعلّم…», so «إعادة المحاولة» works once there is room);
  the center website's media; anything outside «التعلّم». A video being uploaded or processed holds a reservation for its
  converted size: the quality ladder's upper bound × its duration, or the room left when that is smaller — refused only
  when the room is below the measured size of such a video × 1.5 (docs/OPS.md §16.7). At the end the real size counts;
  a conversion larger than its reservation still completes (nothing is deleted), ops are alerted, and uploads wait for
  space. A retry reserves again, no stricter than the upload (Q1): its original free, as once its processing starts
  (however old the upload), and no 1080p rendition below a 1080p source (the probe's height, kept with a `storage_full`
  refusal too); refused with «امتلأت مساحة التعلّم» when it does not fit. One admitted video may hold all the room left
  until its conversion completes (days, with night-only processing): an upload refused meanwhile says so — «مساحة
  محجوزة لفيديوهات قيد المعالجة: {{size}}، وتُحرَّر عند اكتمالها.» (the 409's `videoReserved`).
- **Over the limit** (packs removed, a lower override): nothing is deleted and playback continues; a new upload is
  refused (409 `learn_quota_exceeded`, «امتلأت مساحة التعلّم»), with «زيادة المساحة» for the owner and «اطلب من مالك
  المركز» for the staff. On the Basic plan (or its grace) the owner is offered «ترقية إلى باقة التعلّم وزيادة المساحة»
  (the upgrade starts with one pack: the Learning plan's own 5 GB free no room); a trial «اختيار الباقة والمساحة», with
  the sentence that packs bought during the trial start with the first paid period (D13).

### 8.3 What the public texts may say (the claims rule, §3, D16)

- /pricing, the landing pages and the help center say: two plans; «التعلّم» only in «باقة التعلّم» and the trial; the
  storage pack and its price (bound to the add-on's row, never typed in a page); upgrades and packs mid-period for the
  days left; downgrades and removals at the renewal; nothing deleted.
- **Protected video is offered (2026-10-23, every learning center; the P2 copy approved as written on 2026-10-22).**
  So: the Learning plan's features carry LEARNING_PLAN_VIDEO_FEATURE — two approved P2 lines verbatim, «فيديوهات مشفّرة
  لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو» (`cms/seed/plans.ts` = migration 0018's insert);
  /pricing's «ما الفرق بين الباقتين؟» names «فيديوهات مشفّرة لا تعمل خارج حساب الطالب»; and what counts in the storage
  is said **with the videos** — «ملفات PDF والصور والرسوم في الدروس، والفيديوهات التي ترفعها بعد تحويلها بكل جوداتها»,
  never the original (kept 30 days for reprocessing); YouTube and other platforms' lessons do not count. Help article 23
  «دروس الفيديو المحمي» (the seed gate `video`, open: the article is live) says the reservation. Nothing else about protection: §3's
  forbidden list stands (no «لا يمكن تسجيل الفيديو», no DRM, nothing about filming or iPhone).
- **The site's «التعلّم» pages (Phase 10, 2026-10-23):** `/features/learning` (linked from the footer, the `/features`
  overview and the home bento, where it took the tadreb.live connection's tile), the ad landing page `/p/learning-video`
  and the blog post «باقة التعلّم» (`/blog/learning-plan`). Their claims are this file's: §3's approved P1 / 9b lines,
  the P2 lines verbatim (backed by §6's rows), help 21 / 23 and /pricing's FAQ; the recording question is answered with
  help 23's approved limit («لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح…», §2 items 1 and 3), never a promise.
  Their numbers come from the shared data (the seed's `LEARNING_COPY_FACTS`: 5 GB, the pack, 30 days, the trial); only
  the dated post states prices (`PHASE10_LAUNCH_PRICES`, pinned to 0018's inserts). `/features/learning` links no help
  article 23: a page is published whatever the gates, so its links must resolve with the gate `video` closed (the fresh
  seed; `seed-publishable-media.int.spec.ts`); help 21 / 24 / 25 / 33 are linked instead. It states the «جودة 1080p»
  setting in a FAQ with the app's own hint (`learning.video` settings: for writing on the board; it doubles the storage
  and the processing time, and applies to the videos uploaded after it is turned on). Not said there: anything of §2
  items 2 and 4, the device limit's number, P3 (the apps' lessons).
- **The help center (Phase 11, 2026-10-24):** «التعلّم»'s articles have their own category `learning` «التعلّم»:
  21, 23, 24 and 25 moved there from `portal` (their old `/help/portal/<slug>` answer 301 to `/help/learning/<slug>`,
  written by cms-sync), and 33 «التعلّم للطلاب وأولياء الأمور», the learners' and guardians' guide (its protection
  sentence is §3's learner notice, word for word).
- **Their pictures (Phase 10 S6, 2026-10-23)** are real screens of the showcase's fictitious «مركز النور التعليمي»
  (`docs/SHOWCASE.md` §7): the course, a text lesson, the quiz builder and a quiz on a phone, a video lesson being
  processed, the student's protected player with its moving watermark (a fictitious student's first name and code), the
  student's «التعلّم», the learning storage on «باقتك» — `/features/learning`'s «من داخل النظام», `/p/learning-video`'s
  screens and both share images, the home bento's «التعلّم» tile, help 16 and 21. Their captions and alt texts say only
  what the picture shows, in the same approved words; the campaign kit's «التعلّم» creatives
  (`docs/CAMPAIGNS.md`) the same, checked by `scripts/campaign/check.ts`.
- **If protected video stops being offered** (the console's «الفيديو المحمي» back to off): remove the line in
  `/admin/plans`, and the video clauses of the pricing FAQ and help 16 / 21, `/features/learning` (its lead, the «دروس
  الفيديو المحمي» row, the recording question, its SEO description, the `/features` card), `/p/learning-video` (its
  title, lead, the device fact, the recording question, its SEO, its screens' player row) and the post's title, excerpt
  and video line (a seed change + `cms-sync`); the player rows of `/features/learning` and the campaign kit's «التعلّم»
  creatives too; the gate holds article 23 by itself.
- Never: «باقة واحدة»، «سعر واحد»، «لا توجد إضافات مدفوعة»، «الباقة الاحترافية» (the Basic plan's name before Phase 10), a
  pack called «باقة إضافية» (a pack is not a plan).

### 8.4 Support's short answers (plans)

- **«I am on the Basic plan: where is «التعلّم»?»** In the Learning plan. The owner upgrades on «اشتراك المركز» any day
  of the paid period and pays the difference for the days left only; it works as soon as it is paid. If the next
  renewal is already paid, the upgrade is possible from the new period's first day (the page names it).
- **«Will I lose my courses if I go back to Basic?»** No. «التعلّم» stops at the renewal; everything is kept and comes
  back with the Learning plan.
- **«My storage jumped when I uploaded a video.»** The video holds a reservation for its converted size (its upper
  bound, or the room left) until its conversion completes; then only the converted video counts (its original does not
  for 30 days; a center keeping originals longer counts them after that). A video that failed counts its original until
  it is deleted, 7 days later; one still waiting 7 days after its upload counts it too.
- **«Learning was switched by plan: why do I still have it?»** A center that loses «التعلّم» when the platform starts
  deciding by plan keeps it at least 14 days (a trial until its end), with reminders at 14 and 3 days; the date is on
  «اشتراك المركز».
- **«Uploads are refused after I removed packs.»** The files are over the new limit: nothing is deleted; add a pack
  again, or delete files you no longer need.
- **«A PDF is refused although my files are far from full.»** A video being uploaded or processed holds room for its
  converted size (the room left, at most its upper bound) until its conversion completes; the refusal names it
  («مساحة محجوزة لفيديوهات قيد المعالجة»). Wait for the conversion (the real, smaller size then counts) or add a pack.

