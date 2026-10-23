# «التعلّم»: the claims copy (what may be said about it, and how)

**Status:** P1 lines are final (L-P, 2026-10-21) and used by the help article «التعلّم: المقررات والاختبارات
الإلكترونية» (`help/21-learning.md`) and the notices. **P2 lines are approved by the owner as written (2026-10-22)** —
with help article 23 «دروس الفيديو المحمي»'s protection paragraphs — and published only once protected video is offered
to a center (the CMS seed's gate `video`). **P3 lines are drafts** (`docs/LEARNING.md` §3, §7): nothing marked P3 is
published, in any channel, before the owner's approval AND the feature shipping. The claims audit checks every text that mentions protection against this file.

## P1 — allowed now (the site, sales messages, the help center)

| AR | EN |
|---|---|
| مقررات ودروس واختبارات إلكترونية في بوابة المركز | Courses, lessons and online quizzes in your center’s portal |
| دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية | Text lessons with math, physics and chemistry formulas |
| ملفات PDF وفيديوهات YouTube داخل الدروس | PDFs and YouTube videos inside lessons |
| بنك أسئلة واختبارات إلكترونية بتصحيح تلقائي | A question bank and automatically graded online quizzes |
| يدخل الطالب برقم محموله أو بكود الطالب ورقمه السري | Students sign in with their mobile number or with their student code and PIN |
| يتابع ولي الأمر تقدّم أبنائه ونتائجهم | Guardians follow their children’s progress and results |
| تحدد من يدرس كل مقرر: كل الطلاب، أو مجموعة، أو صف دراسي، أو من دفع الشهر | You choose who studies each course: every student, a group, a grade, or those who paid the month |

## Phase 9b — lessons from other platforms, allowed now (with the player-embeds release)

| AR | EN |
|---|---|
| دروس فيديو من YouTube وVimeo وGoogle Drive وFacebook ومنصات أخرى | Video lessons from YouTube, Vimeo, Google Drive, Facebook and other platforms |
| الصق رابط الفيديو أو كود التضمين، ويتعرّف النظام على المنصة | Paste the video’s link or its embed code; the system recognizes the platform |
| لا يُحمَّل مشغّل المنصة إلا عند الضغط على زر التشغيل | A platform’s player loads only when the learner presses play |

Only the platforms of `docs/LEARNING.md` §1.1 may be named; «أي منصة» / “any platform” means any `https` page that can be
embedded, never a promise that every site allows it (some refuse to be framed).

**Not claimed (the video is the platform's):** any protection of a video shown from another platform — «فيديو محمي على
Vimeo»، «لا يمكن مشاركة الفيديو»، «لا يراه إلا طلابك» / “protected Vimeo video”, “cannot be shared”, “only your students
see it”. Who can watch it is decided by its settings on that platform (see the limits below).

## P1 — the limits, as the help article says them

- يمكن دائمًا حفظ ملف PDF بعد فتحه، وخيار «السماح بالتنزيل» يتحكم في زر التنزيل فقط.
- دروس YouTube والمنصات الأخرى تبقى على تلك المنصات، ويمكن مشاركة الفيديو غير المدرج برابطه هناك؛ فلا تضع فيها محتوى
  تريد قصره على طلابك. (Phase 9b; P1 said «دروس YouTube تبقى على YouTube…»)

- A PDF can always be saved once it is opened; «Allow download» controls only the download button.
- Lessons from YouTube and other platforms stay on those platforms, and an unlisted video can be shared by its link
  there: do not put content there that must stay with your students. (Phase 9b; P1 said “YouTube lessons stay on
  YouTube…”)

## Forbidden, in every phase

| AR | EN | Why |
|---|---|---|
| لا يمكن تسجيل الفيديو / حماية كاملة من التسجيل | Videos cannot be recorded / full protection from recording | False on every browser (`docs/LEARNING.md` §2) |
| حماية DRM | DRM protection | Not until the DRM agreements and the P3 upgrade are live |
| يمنع التصوير | Prevents filming | Nothing stops filming the screen with another phone |
| أي وعد عن iPhone غير «يوقف التشغيل عند اكتشاف التسجيل» | Any iOS promise beyond “stops playback when recording is detected” | iOS cannot block recording |
| فيديو محمي، تطبيق للطلاب (قبل الإطلاق) | Protected video, a student app (before they ship) | P2 / P3 are not built |
| حماية فيديو معروض من منصة أخرى (Vimeo وGoogle Drive وغيرهما) | Protection of a video shown from another platform | The platform alone controls access to it |

## P2 — approved by the owner as written (2026-10-22); published once protected video is offered to a center

**Allowed once P2 ships:**

| AR | EN |
|---|---|
| فيديوهات مشفّرة لا تعمل خارج حساب الطالب | Encrypted videos that do not play outside the student’s account |
| مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة | One device at a time, and a limit on devices |
| علامة مائية متحركة تكشف من سرّب الفيديو | A moving watermark that reveals who leaked the video |

**The lesson settings' help (staff side):**

نحمي فيديوهات الدروس بعدة طبقات: تشفير مقاطع الفيديو، ومفاتيح مؤقتة لكل جلسة مشاهدة، ومشاهدة على جهاز واحد في الوقت
نفسه، وحدٍّ لعدد الأجهزة لكل طالب، وعلامة مائية متحركة تحمل اسم الطالب وكوده. لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في
المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب.

We protect lesson videos in several layers: encrypted video segments, temporary keys for each viewing session, one
device at a time, a device limit per student, and a moving watermark with the student’s name and code. Nothing can fully
stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals
the account holder.

**The learner's notice under the player:**

هذا الفيديو محمي، وتظهر عليه بيانات حسابك. مشاركة الحساب أو تسجيل الفيديو مخالفة لشروط المركز.

This video is protected and shows your account details. Sharing the account or recording the video breaks the
center’s rules.

## P3 — drafts (not published before the capture tests pass, `docs/LEARNING.md` §6)

- Allowed then: «منع تسجيل الشاشة في تطبيق Android» / “Screen recording blocked in the Android app”.
- The staff help's last sentence then: لمنع تسجيل الشاشة على الهاتف اختر «في التطبيق فقط»: يمنع تطبيق Android تسجيل
  الشاشة، ويوقف تطبيق iPhone التشغيل عند اكتشاف التسجيل. / To stop screen recording on phones, choose «App only»: the
  Android app blocks screen recording, and the iPhone app stops playback when it detects recording.
