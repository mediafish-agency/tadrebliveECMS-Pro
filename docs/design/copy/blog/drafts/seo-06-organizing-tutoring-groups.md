---
slug: organizing-tutoring-groups
category: guides
tags: [المجموعات, groups, المواعيد, schedules]
author_ar: فريق ECMS Pro
author_en: The ECMS Pro team
title_ar: "تنظيم مجموعات الدروس الخصوصية: المواعيد والقاعات والسعة والحصص التعويضية"
title_en: "Organizing tutoring groups: schedules, rooms, capacity and make-up sessions"
seo_title_ar: تنظيم مجموعات الدروس الخصوصية ومواعيدها
seo_title_en: Organizing tutoring groups and schedules
excerpt_ar: كيف تبني المجموعة وتحدد سعتها، وتضع مواعيدها الأسبوعية دون تعارض في القاعات، وتتعامل مع الحصة الملغاة والتعويضية والمجموعة المكتملة وقائمة الانتظار.
excerpt_en: How to set up a group and its capacity, plan weekly schedules without room clashes, and handle cancelled and make-up sessions, full groups and waitlists.
# Draft-only fields (SEO-D phase 1, docs/design/copy/seo-keywords.md); removed when the post is seeded.
target_keyword_ar: تنظيم مجموعات الدروس الخصوصية
target_keyword_en: organizing tutoring groups
secondary_keywords_ar: [توزيع الطلاب على المجموعات, سعة المجموعة وقائمة الانتظار, الحصة التعويضية]
keyword_map_row: K28
cover: "existing feat.groups-schedules.sessions.desk.{ar,en} (this month’s sessions with lesson numbers, present and absent); or new blog.organizing-tutoring-groups.cover: a week of sessions across three rooms, colored by subject"
links_after_publish: [/blog/private-tutoring-center-guide, /blog/attendance-register-and-absences, /blog/from-excel-to-a-center-system]
---

## العربية

المجموعة هي وحدة العمل في مركز الدروس الخصوصية: لها مدرس ومادة وصف، ومواعيد أسبوعية، وقاعة، وطلاب يدفعون بخطة واحدة غالبًا. وكلما زادت المجموعات زادت الأسئلة: أي قاعة متاحة يوم الثلاثاء في الخامسة؟ كم مكانًا بقي في مجموعة الكيمياء؟ وماذا نفعل بالطالب الذي فاتته حصة؟

يشرح هذا الدليل كيف تنظم المجموعات ومواعيدها من البداية، حتى لا تتحول جداول المركز إلى سلسلة من المكالمات والتعديلات اليدوية. وهو جزء من [دليل إدارة مركز الدروس الخصوصية](/blog/private-tutoring-center-guide).

### المجموعة: ما الذي تحدده عند إنشائها؟

في ECMS Pro تنشئ المجموعة في نموذج واحد:

- **اسم المجموعة،** ومادتها ومدرسها وصفها الدراسي.
- **السعة:** أقصى عدد من الطلاب.
- **القاعة،** و**الفئة** (مختلط أو بنين أو بنات)، و**اللون** إن أردت تمييزها في الجدول.
- **الحالة:** قيد الإعداد، أو نشطة، أو منتهية.
- **خطة الدفع** التي تُحسب منها مستحقات طلابها.

ولكل مجموعة كود يضعه النظام تلقائيًا. والمدرسون والمواد والصفوف والقاعات تختارها من «البيانات الأساسية»، فلا تُكتب بأكثر من طريقة. ويبدأ كل مركز جديد ومعه 14 صفًا دراسيًا جاهزًا من رياض الأطفال إلى الثانوية.

### كم طالبًا في المجموعة؟

السعة قرار تعليمي قبل أن تكون قرارًا ماليًا. المجموعة الكبيرة تقلل نصيب كل طالب من المتابعة، والتسميع يحتاج وقتًا لكل طالب. حدد السعة حسب المادة والمرحلة وحجم القاعة، ثم دع النظام يطبّقها: بجوار زر «تسجيل طلاب» يظهر عدد الأماكن المشغولة من السعة، وإذا اكتملت المجموعة يُرفض الطلاب الزائدون أو يُضافون إلى قائمة الانتظار، حسب اختيارك.

قائمة الانتظار أيضًا مؤشر مفيد: إذا طالت في مجموعة، فقد حان وقت فتح مجموعة جديدة للمدرس نفسه.

### المواعيد الأسبوعية: الحصص تُنشأ وحدها

أضف موعدًا لكل يوم تجتمع فيه المجموعة بوقت بدايته ونهايته، ثم تاريخ البداية، وتاريخ النهاية إن كان معروفًا. يتحقق النظام من أن وقت النهاية بعد وقت البداية، ولا يقبل موعدين متداخلين في اليوم نفسه للمجموعة نفسها.

وعند حفظ مجموعة نشطة لها مواعيد تُنشأ حصصها للأيام القادمة التي تحددها في «إعدادات المركز» (28 يومًا افتراضيًا)، و«توليد الحصص» يمدّها متى أردت دون تكرار حصة. وإذا عدّلت المواعيد، تُعاد الحصص القادمة التي لم يُسجَّل حضورها، وتبقى الحصص المسجلة كما هي.

![مواعيد المجموعة الأسبوعية وتاريخ البداية وخطة الدفع](media:feat.groups-schedules.schedule.desk.ar "browser: مواعيد المجموعة الأسبوعية")

### تجنّب تعارض القاعات والمدرسين

أكثر ما يربك جدول المركز حصتان في قاعة واحدة، أو مدرس مطلوب في مكانين في الوقت نفسه. ولا يمنع النظام ذلك بين مجموعتين مختلفتين، فبعض القواعد البسيطة تقيك منه:

- **خطّط للقاعات أولًا:** اعرف سعة كل قاعة، والأوقات المشغولة فيها كل يوم.
- **ضع مجموعات المدرس الواحد متتالية** في القاعة نفسها إن أمكن، فلا يضيع وقت بين الحصص.
- **اترك فاصلًا قصيرًا** بين الحصص في القاعة الواحدة لدخول الطلاب وخروجهم.

ولتراجع الأسبوع كله، افتح «الحصص» واختر تصفية «هذا الأسبوع»، ثم جمّع الحصص حسب «القاعة» ثم «التاريخ» باليوم، فترى حصص كل قاعة يومًا يومًا. ويعرض كشف كل حصة تحت «تُعقد هذه الحصة بالتزامن مع:» الحصص التي تُعقد في الوقت نفسه مع المدرس نفسه أو في القاعة نفسها.

### حين تتغير حصة واحدة

لا يعني تغيّر حصة واحدة تعديل جدول المجموعة كله. من «الحصص» يمكنك:

- **نقل حصة** إلى يوم أو وقت آخر، أو **إلغاؤها**. وعند إلغاء حصة تُلغى رسومها إن كانت خطة الدفع بالحصة، ويعود ما دُفع منها رصيدًا للطالب.
- **إضافة حصة** تعويضية أو مراجعة أو اختبار.
- **تكليف مدرس بديل** لحصة بعينها، من الإدارة.

ولكل حصة رقمها وعنوان درسها وعدد حاضريها وغائبيها، فتعرف ما شُرح في كل حصة.

![حصص هذا الشهر: المجموعة والتاريخ والوقت ورقم الحصة وعنوان الدرس والحضور والغياب](media:feat.groups-schedules.sessions.desk.ar "browser: حصص الشهر بأرقامها وعناوين دروسها")

### الطالب الغائب والحصة التعويضية

إذا فاتت الطالب حصة مجموعته، يمكنه حضور الدرس نفسه مع مجموعة أخرى. أضفه إلى كشف تلك الحصة بزر «طالب من مجموعة أخرى»، وحضوره مجاني. وإن حمل الدرسان رقم الحصة نفسه، في مجموعتين للمدرس نفسه والمادة نفسها والصف نفسه، لا يُحتسب غائبًا في مجموعته. لذلك اكتب رقم الحصة وعنوان الدرس بانتظام؛ فهما ما يربط الحصتين. وتسجيل الحضور ومتابعة الغياب في [كشف حضور وغياب الطلاب](/blog/attendance-register-and-absences).

### تسجيل الطلاب في المجموعات

من صفحة المجموعة «تسجيل طلاب»: ابحث بالاسم أو الكود أو رقم المحمول، وأضف أكثر من طالب مرة واحدة، وحدد «تاريخ بداية الاشتراك»، واختر خطة دفع مختلفة أو خصم لمن تريد. ومن الصفحة نفسها تطبع بطاقات طلاب المجموعة.

ويمكن أن يشترك الطالب في أكثر من مجموعة: من تبويب «المجموعات» في صفحته اضغط «إضافة إلى مجموعة» بعد أن ترى الأماكن المتاحة فيها. وإذا غيّرت تاريخ بداية اشتراك طالب، تُعاد مستحقاته غير المسددة من التاريخ الجديد.

### قبل بداية العام الدراسي: قائمة مراجعة

- أدخل المدرسين والمواد والقاعات بسعتها، وراجع الصفوف الدراسية الجاهزة.
- أنشئ خطط الدفع التي يعمل بها مركزك.
- أنشئ المجموعات بحالة «قيد الإعداد» حتى تكتمل بياناتها ومواعيدها، ثم اجعلها «نشطة» فتُنشأ حصصها.
- راجع حصص كل قاعة يومًا يومًا من «الحصص» قبل الإعلان عن المواعيد.
- انشر المجموعات على موقع المركز، ليعرف أولياء الأمور المواعيد والأماكن المتاحة.
- سجّل الطلاب في مجموعاتهم، واطبع بطاقاتهم من صفحة كل مجموعة.

### نهاية المجموعة

عند انتهاء الدورة غيّر حالة المجموعة إلى «منتهية»: تُحذف حصصها القادمة، وتتوقف مستحقاتها بعد آخر يوم لها، ويبقى حضور حصصها السابقة ودرجاتها كما هي.

### المجموعات على موقع المركز

إذا كان لمركزك موقع، فالمجموعات التي تنشرها تأخذ مواعيدها ومدرسها وصفها من النظام وتتحدث تلقائيًا، وتختار إظهار الرسوم، وحالة الأماكن: متاح، أو أماكن محدودة، أو مكتمل، دون أعداد. هكذا لا يرى ولي الأمر موعدًا قديمًا على الموقع.

التفاصيل في [المجموعات والمواعيد](/features/groups-schedules) و[الحضور والحضور الذاتي](/features/attendance) و[موقع المركز](/features/center-website)، والخطوات في [إعداد المجموعات والمواعيد](/help/getting-started/groups-and-schedules) و[المدرسون والمواد والصفوف والقاعات](/help/getting-started/master-data) و[صفحة الطالب وتسجيله في المجموعات](/help/getting-started/student-page).

### أسئلة شائعة

#### هل ينبّهني النظام إذا تعارض موعدان؟

يرفض النظام موعدين متداخلين في المجموعة نفسها. أما حصتان لمجموعتين مختلفتين في القاعة نفسها أو مع المدرس نفسه فلا يمنعهما، لكن كشف الحصة يعرض الحصص التي تُعقد في الوقت نفسه مع المدرس نفسه أو في القاعة نفسها.

#### هل أستطيع استيراد المجموعات من إكسل؟

نعم، بالخطوات نفسها لاستيراد الطلاب، ويُستورد كذلك المدرسون والمواد والصفوف والقاعات وخطط الدفع. أما المواعيد الأسبوعية فلا تُستورد: أضفها في كل مجموعة واضغط «حفظ»، فتُنشأ حصصها. والخطة كاملة في [إدارة المركز التعليمي بالإكسل](/blog/from-excel-to-a-center-system).

#### ماذا يحدث عند إلغاء حصة لطلاب يدفعون بالحصة؟

تُلغى رسوم الحصة الملغاة، ويعود ما دُفع منها رصيدًا للطالب يُخصم من مستحقاته القادمة.

#### ماذا يحدث عند إنهاء مجموعة؟

تُحذف حصصها القادمة، وتتوقف مستحقاتها بعد آخر يوم لها، ويبقى حضور حصصها السابقة ودرجاتها كما هي.

## English

The group is the unit of work at a tutoring center: a teacher, a subject and a grade, a weekly schedule, a room, and students who usually pay on one plan. The more groups you run, the more questions come up: which room is free on Tuesday at five? How many places are left in the chemistry group? What do we do with the student who missed a session?

This guide shows how to organize groups and their schedules from the start, so your center’s timetable does not turn into a chain of phone calls and manual fixes. It is part of [How to run a private tutoring center](/blog/private-tutoring-center-guide).

### The group: what to set when you create it

In ECMS Pro you create a group in one form:

- **The group’s name,** its subject, teacher and grade.
- **Capacity:** the most students it takes.
- **The room,** the **audience** (mixed, boys or girls), and a **color** if you want it to stand out in the timetable.
- **The status:** Draft, Running or Closed.
- **The payment plan** its students’ dues are worked out from.

Each group gets a code from the system automatically. Teachers, subjects, grades and rooms are picked from your master data, so they are never spelled two ways. Every new center starts with 14 ready grades, from kindergarten to secondary.

### How many students in a group?

Capacity is a teaching decision before it is a money decision. A large group means less attention for each student, and recitation takes time per student. Set capacity by subject, stage and room size, then let the system apply it: next to “Enroll students” you see how many places are taken, and when the group is full, extra students are turned away or put on the waitlist, as you choose.

The waitlist is a useful signal too: when it grows long for one group, it is time to open another group with the same teacher.

### Weekly schedules: sessions create themselves

Add a time slot for each day the group meets, with its start and end time, then the start date, and the end date if you know it. The system checks that the end time comes after the start time and rejects two overlapping slots on the same day for the same group.

When a running group with a schedule is saved, its sessions are created for the coming days you set in the center settings (28 days by default), and “Generate sessions” extends them whenever you like, without ever duplicating a session. When you change the schedule, upcoming sessions without attendance are recreated, and recorded sessions stay as they are.

![The group’s weekly schedule, start date and payment plan](media:feat.groups-schedules.schedule.desk.en "browser: the group’s weekly schedule")

### Avoid room and teacher clashes

What confuses a center’s timetable most is two sessions in one room, or a teacher needed in two places at once. The system does not stop that between two different groups, so a few simple rules keep you clear of it:

- **Plan the rooms first:** know each room’s capacity, and the times it is taken each day.
- **Put one teacher’s groups back to back** in the same room where you can, so no time is lost between sessions.
- **Leave a short gap** between sessions in one room for students to come and go.

To go through the whole week, open “Sessions”, choose the “This week” filter, then group the sessions by “Room” and then by “Date” per day, and you see each room’s sessions day by day. And each session’s register shows, under “This session runs together with:”, the sessions held at the same time with the same teacher or in the same room.

### When one session changes

One changed session does not mean editing the whole group’s schedule. From Sessions you can:

- **Move a session** to another day or time, or **cancel it**. When a session is cancelled, its fee is cancelled if the payment plan is per session, and anything paid for it returns to the student’s credit.
- **Add a session:** a make-up, a review or an exam.
- **Assign a substitute teacher** to one session, from the management.

Every session has its number, its lesson title and its count of present and absent students, so you know what was taught in each.

![This month’s sessions: group, date, time, lesson number and title, present and absent](media:feat.groups-schedules.sessions.desk.en "browser: the month’s sessions with lesson numbers and titles")

### The absent student and the make-up session

When a student misses their group’s session, they can attend the same lesson with another group. Add them to that register with the “Student from another group” button, and their attendance is free. When both sessions carry the same lesson number, in groups with the same teacher, subject and grade, the student is not counted absent in their own group. So record the lesson number and title consistently; they are what links the two sessions. Taking attendance and following up absences are covered in [The student attendance register](/blog/attendance-register-and-absences).

### Enrolling students in groups

From the group’s page, “Enroll students”: search by name, code or mobile number, add several students at once, with an enrollment start date, and a different payment plan or a discount for whoever needs one. From the same page you print the group’s student cards.

A student can be in more than one group: from the “Groups” tab on their page, press “Add to a group” after seeing the places left in it. When you change a student’s enrollment start date, their unpaid dues are worked out again from the new date.

### Before the school year starts: a checklist

- Enter your teachers, subjects and rooms with their capacity, and review the ready grades.
- Create the payment plans your center works with.
- Create groups as Draft until their details and schedules are complete, then set them to Running so their sessions are created.
- Go through each room’s sessions day by day under “Sessions” before announcing times.
- Publish the groups on your center’s website, so parents see the times and the places left.
- Enroll students in their groups, and print their cards from each group’s page.

### When a group ends

When the course ends, change the group’s status to Closed: its upcoming sessions are deleted, its dues stop after its last day, and the attendance and marks of its past sessions stay as they are.

### Groups on your center’s website

If your center has a website, the groups you publish take their schedule, teacher and grade from the system and update on their own; you choose whether fees show, and the seats status: available, limited places or full, with no numbers. That way parents never see an old time on the site.

See [Groups and schedules](/features/groups-schedules), [Attendance and self check-in](/features/attendance) and [the center website](/features/center-website), and the steps in [Set up groups and schedules](/help/getting-started/groups-and-schedules), [Master data: teachers, subjects, grades and rooms](/help/getting-started/master-data) and [The student page and enrollments](/help/getting-started/student-page).

### Frequently asked questions

#### Does the system warn me when two times clash?

It rejects two overlapping slots in the same group. Two sessions of different groups in the same room or with the same teacher are not stopped, but the session register shows the sessions held at the same time with the same teacher or in the same room.

#### Can I import groups from Excel?

Yes, with the same steps as the student import, and teachers, subjects, grades, rooms and payment plans import the same way. The weekly schedules do not import: add them in each group and press “Save”, and its sessions are created. The full plan is in [Running your center on Excel](/blog/from-excel-to-a-center-system).

#### What happens when I cancel a session for students who pay per session?

The cancelled session’s fee is cancelled, and anything paid for it returns to the student’s credit for their coming dues.

#### What happens when a group ends?

Its upcoming sessions are deleted, its dues stop after its last day, and the attendance and marks of its past sessions stay as they are.
