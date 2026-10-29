---
slug: attendance-register-and-absences
category: guides
tags: [الحضور, attendance, الغياب, absences]
author_ar: فريق ECMS Pro
author_en: The ECMS Pro team
title_ar: "كشف حضور وغياب الطلاب: من الورقة إلى متابعة كل غياب في يومه"
title_en: "The student attendance register: from paper to following up every absence the same day"
seo_title_ar: "كشف حضور وغياب الطلاب: دليل عملي"
seo_title_en: "Student attendance register: a practical guide"
excerpt_ar: ماذا يسجّل كشف الحضور، وكيف تسجّله في دقيقة بالبطاقة أو عند الباب، وكيف يصبح سجلًا تتابع منه الغياب المتكرر وتُبلغ به ولي الأمر في يومه.
excerpt_en: What an attendance register should record, how to take it in a minute with cards or at the door, and how it becomes a log for following up repeated absences.
# Draft-only fields (SEO-D phase 1, docs/design/copy/seo-keywords.md); removed when the post is seeded.
target_keyword_ar: كشف حضور وغياب الطلاب
target_keyword_en: student attendance register
secondary_keywords_ar: [سجل حضور وغياب الطلاب, شيت حضور وغياب, متابعة غياب الطلاب, تقليل غياب الطلاب]
keyword_map_row: K24
cover: "existing feat.attendance.log.desk.{ar,en} (the attendance log with filters and grouping); or new blog.attendance-register-and-absences.cover: a completed session register beside the attendance log filtered by absences"
links_after_publish: [/blog/private-tutoring-center-guide, /blog/following-up-with-parents]
---

## العربية

الغياب أول علامة على أن الطالب قد يترك المركز. طالب يغيب حصة، ثم حصتين، ولا يعرف ولي الأمر إلا حين يسأل عن الدرجات في آخر الشهر. لذلك ليس كشف الحضور إجراءً شكليًا: هو أهم ما يسجّله المركز كل يوم، ومنه تبدأ متابعة الطالب ورسالة ولي الأمر.

في هذا الدليل: ماذا يجب أن يسجّل الكشف، وكيف تسجّله في دقيقة، وكيف تحوّله إلى سجل تتابع منه الغياب المتكرر قبل أن يتحول إلى انسحاب. وهو جزء من [دليل إدارة مركز الدروس الخصوصية](/blog/private-tutoring-center-guide).

### لماذا لا يكفي الكشف الورقي؟

الورقة تؤدي الغرض في الحصة نفسها، ثم تبدأ المشكلات:

- تُنقل في آخر اليوم إلى دفتر أو ملف إكسل، فتضيع دقائق وتقع أخطاء.
- لا تجيب عن أسئلة بسيطة: كم مرة غاب هذا الطالب هذا الشهر؟ ومن تأخر أكثر من مرة؟
- لا تعرف أن الطالب الغائب حضر الدرس نفسه مع مجموعة أخرى.
- لا تصل إلى ولي الأمر إلا إذا اتصل به أحد.

### ماذا يجب أن يسجّل كشف الحضور؟

- **حالة واضحة لكل طالب:** حاضر، أو متأخر، أو بعذر، أو غائب. التفريق بين الغياب بعذر والغياب دونه يغيّر طريقة متابعتك للطالب.
- **وقت الحضور ومن سجّله:** يفيدك حين يختلف ولي الأمر مع المركز على حضور ابنه.
- **رقم الحصة وعنوان الدرس:** فتعرف ما فات الطالب بالضبط.
- **التسميع والواجب:** خانتان لكل طالب في الكشف نفسه، بدرجة عظمى تحددها وتقدير تلقائي.

### طرق التسجيل: اختر ما يناسب كل مجموعة

يسجّل ECMS Pro الحضور بأكثر من طريقة، ويمكنك الجمع بينها في المركز نفسه:

- **بالضغط أو بلوحة المفاتيح:** افتح «تسجيل الحضور» فتظهر حصص اليوم بحالاتها، ثم افتح الحصة. اختر الطالب واضغط 1 أو 2 أو 3 أو 4، وتنقّل بالأسهم. و«الكل حاضر» و«الباقون غائبون» تُنهيان الكشف بضغطة، والتعديلات تُحفظ تلقائيًا.
- **بمسح البطاقة:** على بطاقة الطالب رمز QR ورمز شريطي يحملان كوده فقط. امسحها بقارئ رموز، أو اكتب الكود، فيُسجَّل الطالب حاضرًا، أو متأخرًا حسب الوقت الذي تحدده.
- **عند الباب:** جهاز الحضور الذاتي يعرض «امسح بطاقتك»، فيمسح الطالب بطاقته ويُسجَّل في حصته الحالية. يبدأ التسجيل قبل الحصة بالمدة التي تحددها (30 دقيقة افتراضيًا)، ولا يعرض الجهاز أي مبالغ أو درجات.
- **من شاشة الاستقبال:** بعد مسح بطاقة الطالب بقارئ الرموز، أو بكاميرا الهاتف أو الجهاز اللوحي من «مسح بالكاميرا»، يسجّل الموظف حضوره من تبويب «الحضور» دون فتح الكشف.
- **من الهاتف:** يعمل النظام في المتصفح، فيسجّل المدرس الحضور من هاتفه بالحالات نفسها.

![كشف حصة الفيزياء الجارية: أعداد الحاضرين والمتأخرين، وخانة المسح، والحالات الأربع لكل طالب](media:feat.attendance.sheet.desk.ar "browser: كشف الحصة: الحالات الأربع وخانة المسح")

### الطالب الذي حضر مع مجموعة أخرى

يحدث كثيرًا أن يفوت الطالب حصة مجموعته فيحضر الدرس نفسه مع مجموعة أخرى. أضفه إلى كشف تلك الحصة بحضور مجاني، وينبّهك النظام قبل الإضافة إن كانت لديه حصة في الموعد نفسه، أو كان في صف أو مادة أخرى. وإن حمل الدرسان رقم الحصة نفسه، في مجموعتين للمدرس نفسه والمادة نفسها والصف نفسه، لا يُحتسب غائبًا في مجموعته.

### سجل الحضور: من كشف الحصة إلى الصورة الكاملة

كل تسجيل حضور في المركز يظهر في «سجل الحضور»: التاريخ والمجموعة والطالب والحالة، ووقت الحضور ومن سجّله، ودرجتا التسميع والواجب إن أردت. ومنه تجيب عن أسئلة الإدارة:

- صفِّ السجل باليوم أو الأسبوع أو الشهر، أو بالغياب أو التأخير أو «حضر في مجموعة أخرى».
- جمّعه حسب المجموعة أو الطالب أو المدرس، لترى أين يتركز الغياب.
- صدّر النتيجة إلى إكسل إن أردت مشاركتها.

وفي صفحة كل طالب يعدّ تبويب «الحضور» كل حالة مع نسبة حضوره، وعلى الصفحة الرئيسية نسبة الحضور في المركز خلال آخر 7 أيام.

![«سجل الحضور»: كل تسجيل بتاريخه ومجموعته وطالبه وحالته، مع التصفية والتجميع](media:feat.attendance.log.desk.ar "browser: سجل الحضور بالتصفية والتجميع")

### متابعة الغياب: ثلاث خطوات

**1. في اليوم نفسه.** بعد حفظ الكشف تظهر رسالة الغياب جاهزة لكل غائب. أرسلها بضغطة من واتساب، أو من رقم المركز مباشرة إن ربطته على واتساب للأعمال. ومع ربط الرقم يمكن أن تُرسل رسائل الغياب تلقائيًا عند حفظ الكشف، بعد مدة انتظار تختارها بالدقائق.

**2. بعد كل حصة.** يصل إلى فريقك إشعار بملخص الغائبين، أو تنبيه إن لم يُسجَّل الحضور بعد، فلا تمر حصة دون كشف.

**3. كل أسبوع.** صفِّ سجل الحضور بالغياب وجمّعه حسب الطالب. من غاب أكثر من مرة يحتاج إلى مكالمة من المركز، لا إلى رسالة أخرى فقط. اسأل عن السبب، واقترح حصة تعويضية مع مجموعة أخرى.

### نصائح عملية لتقليل الغياب

- **ثبّت المواعيد،** وإن تغيّر موعد حصة فأبلغ الطلاب وأولياء الأمور قبلها بوقت كافٍ.
- **اجعل التعويض سهلًا:** طالب يعرف أنه يستطيع حضور الدرس نفسه مع مجموعة أخرى لا يترك الدرس يفوته.
- **أخبر ولي الأمر في يومه:** الرسالة المتأخرة أسبوعًا لا تغيّر شيئًا.
- **اربط الحضور بالدرجات:** درجة التسميع والواجب في الكشف نفسه تجعل الحضور جزءًا من تقييم الطالب.
- **راقب المؤشر لا الأفراد فقط:** انخفاض نسبة الحضور في مجموعة كاملة يعني مشكلة في الموعد أو القاعة أو طريقة الشرح.

### ما تحتاجه لتبدأ

- طابعة عادية لبطاقات A4 (عشر بطاقات في الورقة)، أو طابعة بطاقات PVC إن أردت بطاقات متينة.
- قارئ رموز USB يعمل كلوحة مفاتيح (اختياري).
- جهاز عند الباب للحضور الذاتي (اختياري).

الخطوات بالتفصيل في [تسجيل الحضور من كشف الحصة](/help/attendance/take-attendance) و[جهاز الحضور الذاتي وبطاقات الطلاب](/help/attendance/self-check-in-and-cards)، والرسائل في [رسائل واتساب لأولياء الأمور](/help/messages/whatsapp-messages). وتعرّف على المزايا كلها في صفحة [الحضور والحضور الذاتي](/features/attendance) وصفحة [رسائل التذكير](/features/reminders). وخطة التواصل الكاملة مع أولياء الأمور، من رسالة الغياب إلى البوابة، في [متابعة أولياء الأمور: خطة تواصل عملية للمركز التعليمي](/blog/following-up-with-parents).

### أسئلة شائعة

#### هل أحتاج إلى قارئ رموز؟

لا. يمكنك كتابة كود الطالب أو اختيار الحالة بالضغط، والقارئ يجعل المسح أسرع فقط. وفي شاشة الاستقبال يقرأ «مسح بالكاميرا» البطاقة بكاميرا الهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول.

#### هل يُحتسب الطالب غائبًا إذا حضر الدرس نفسه مع مجموعة أخرى؟

لا، إذا حمل الدرسان رقم الحصة نفسه في مجموعتين للمدرس نفسه والمادة نفسها والصف نفسه. ويظهر ذلك في صفه بكشف مجموعته.

#### ماذا لو سجّل جهازان الحضور في الوقت نفسه؟

يحفظ النظام كل تعديل على حدة، ولا يكتب كشف قديم فوق حضور سُجِّل عند الباب.

#### هل تصل رسالة الغياب إلى ولي الأمر وحدها؟

إذا ربطت رقم مركزك على واتساب للأعمال وفعّلت الإرسال التلقائي، تُرسل رسائل الغياب عند حفظ الكشف بعد المدة التي تختارها. وبدون ذلك تبقى الرسالة جاهزة، وتُرسل بضغطة من واتساب الموظف.

## English

Absence is the first sign that a student may leave the center. A student misses one session, then two, and the parent only finds out when asking about marks at the end of the month. That is why the attendance register is not a formality: it is the most important thing a center records every day, and following up a student, and the parent’s message, start from it.

In this guide: what the register should record, how to take it in a minute, and how to turn it into a log for following up repeated absences before they turn into a withdrawal. It is part of [How to run a private tutoring center](/blog/private-tutoring-center-guide).

### Why a paper register is not enough

Paper does the job during the session itself; then the problems start:

- It is copied into a notebook or an Excel file at the end of the day, which takes minutes and invites mistakes.
- It cannot answer simple questions: how many times did this student miss this month? Who was late more than once?
- It does not know that an absent student attended the same lesson with another group.
- It reaches the parent only if someone calls.

### What should the register record?

- **A clear status for every student:** present, late, excused or absent. Telling an excused absence from an unexcused one changes how you follow the student up.
- **The check-in time and who recorded it:** useful when a parent disagrees with the center about attendance.
- **The lesson number and title:** so you know exactly what the student missed.
- **Recitation and homework:** two boxes per student on the same register, with a maximum you set and an automatic rating.

### Ways to take attendance: pick what suits each group

ECMS Pro takes attendance in more than one way, and you can mix them at the same center:

- **By tap or keyboard:** open “Take attendance” to see today’s sessions with their state, then open the session. Pick a student and press 1, 2, 3 or 4, and move with the arrow keys. “All present” and “Rest absent” finish the register in one tap, and changes save automatically.
- **By card scan:** the student card carries a QR code and a barcode, both holding the student code only. Scan it with a scanner, or type the code, and the student is marked present, or late according to the time you set.
- **At the door:** the self check-in device shows “Scan your card”; the student scans it and is checked in to their current session. Check-in opens before the session by the time you set (30 minutes by default), and the device never shows amounts or marks.
- **From the reception screen:** after scanning the student’s card with a scanner, or with a phone’s or tablet’s camera through “Scan with camera”, the staff member checks them in from the “Attendance” tab without opening the register.
- **From a phone:** the system runs in the browser, so a teacher takes attendance from a phone with the same statuses.

![The register of the running physics session: the counts of present and late students, the scan box and the four statuses of each student](media:feat.attendance.sheet.desk.en "browser: the register: four statuses and the scan box")

### A student who attended with another group

Students often miss their own group’s session and attend the same lesson with another group. Add them to that register as a free make-up; before adding them, the system warns you about a clash with their own session, or a different grade or subject. When both sessions carry the same lesson number, in groups with the same teacher, subject and grade, the student is not counted absent in their own group.

### The attendance log: from one register to the whole picture

Every attendance record of the center shows in the attendance log: date, group, student and status, plus the check-in time, who recorded it, and the recitation and homework marks if you want them. From it you answer the management’s questions:

- Filter it by day, week or month, or by absences, lateness or “Attended in another group”.
- Group it by group, student or teacher, to see where absences gather.
- Export the result to Excel if you want to share it.

On each student’s page, the “Attendance” tab counts every status with the student’s attendance rate, and the home page shows the center’s attendance rate over the last 7 days.

![The attendance log: every record with its date, group, student and status, with filters and grouping](media:feat.attendance.log.desk.en "browser: the attendance log with filters and grouping")

### Following up absences: three steps

**1. The same day.** Once the register is saved, the absence message is ready for every absent student. Send it in one tap from WhatsApp, or straight from the center’s number once it is connected to WhatsApp Business. With the number connected, absence messages can also go out automatically when the register is saved, after a delay you choose in minutes.

**2. After every session.** Your team gets a notification with the absent students, or an alert if attendance has not been taken yet, so no session passes without a register.

**3. Every week.** Filter the attendance log by absences and group it by student. A student who missed more than once needs a call from the center, not just another message. Ask why, and offer a make-up session with another group.

### Practical tips to reduce absences

- **Keep schedules steady,** and when a session moves, tell students and parents well in advance.
- **Make catching up easy:** a student who knows they can attend the same lesson with another group does not let it slip.
- **Tell the parent the same day:** a message a week late changes nothing.
- **Tie attendance to marks:** recitation and homework on the same register make attendance part of the student’s assessment.
- **Watch the rate, not only individuals:** a falling attendance rate in a whole group points to a problem with the time, the room or the teaching.

### What you need to start

- An office printer for A4 cards (ten per sheet), or a PVC card printer if you want sturdy cards.
- A USB scanner in keyboard mode (optional).
- A device at the door for self check-in (optional).

The detailed steps are in [Take attendance on the session register](/help/attendance/take-attendance) and [The self check-in device and student cards](/help/attendance/self-check-in-and-cards), and the messages in [WhatsApp messages to parents](/help/messages/whatsapp-messages). See every feature on [Attendance and self check-in](/features/attendance) and [Reminders](/features/reminders). The whole communication plan with parents, from the absence message to the portal, is in [Keeping parents informed: a practical communication plan for your center](/blog/following-up-with-parents).

### Frequently asked questions

#### Do I need a scanner?

No. You can type the student’s code or tap the status; a scanner just makes it faster. At the reception screen, “Scan with camera” reads the card with the camera of a phone, a tablet or a laptop.

#### Is a student counted absent after attending the same lesson with another group?

No, when both sessions carry the same lesson number in groups with the same teacher, subject and grade. Their row on their own group’s register says so.

#### What if two devices take attendance at the same time?

Every change is saved on its own, and an old register never overwrites a check-in made at the door.

#### Does the absence message reach the parent by itself?

If your center’s number is connected to WhatsApp Business and automatic sending is on, absence messages go out when the register is saved, after the delay you choose. Otherwise the message is ready and goes out in one tap from the staff member’s WhatsApp.
