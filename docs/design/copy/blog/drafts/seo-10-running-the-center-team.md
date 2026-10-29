---
slug: running-the-center-team
category: guides
tags: [فريق المركز, team, الصلاحيات, permissions]
author_ar: فريق ECMS Pro
author_en: The ECMS Pro team
title_ar: "إدارة فريق عمل المركز التعليمي: من يفعل ماذا، ومن يرى المال"
title_en: "Running your center’s team: who does what, and who sees the money"
seo_title_ar: إدارة فريق عمل المركز التعليمي
seo_title_en: Managing an education center’s staff
excerpt_ar: مهام المالك والمدير والسكرتير والمحاسب والمدرس والمساعد، وحساب لكل موظف، وصلاحيات على قدر العمل، وملخص يومي للخزنة، وما تفعله حين يترك موظف العمل.
excerpt_en: "Owner, administrator, secretary, accountant, teacher and assistant: an account for each, permissions that fit the job, a daily cash summary and staff changes."
# Draft-only fields (SEO-D phase 1, docs/design/copy/seo-keywords.md); removed when the post is seeded.
target_keyword_ar: إدارة فريق عمل المركز التعليمي
target_keyword_en: managing tuition center staff
secondary_keywords_ar: [مهام سكرتير السَّنتر, توزيع المهام على موظفي المركز, تسليم الخزينة آخر اليوم]
keyword_map_row: K32
cover: "existing feat.roles.teacher-view.desk.{ar,en} (what a teacher sees: their own groups and sessions, no money); or new blog.running-the-center-team.cover: the roles page with the ready roles above and per-screen permissions below"
links_after_publish: [/blog/private-tutoring-center-guide, /blog/student-dues-and-arrears]
---

## العربية

في المركز الصغير يفعل صاحبه كل شيء: يستقبل الطلاب، ويحصّل، ويرد على أولياء الأمور، وأحيانًا يدرّس. ومع النمو ينضم سكرتير ومحاسب ومدرسون ومساعدون، وتظهر أسئلة لم تكن موجودة: من سجّل هذه الدفعة؟ لماذا يعرف المدرس ما دفعه طلاب زميله؟ ومن أرسل هذه الرسالة لولي الأمر؟

تنظيم فريق المركز لا يحتاج إلى لوائح طويلة. يحتاج إلى ثلاثة أشياء: حساب لكل موظف، وصلاحيات على قدر عمله، وأثر مسجّل لكل عملية. هذا الدليل يشرح كيف.

### من يفعل ماذا في المركز؟

في ECMS Pro أدوار جاهزة تناسب أغلب المراكز:

| الدور | ما يفعله عادةً |
|---|---|
| المالك | كل الصلاحيات، وهو وحده من يدير «اشتراك المركز». |
| مدير المركز | إدارة المركز كله تقريبًا: الطلاب والمجموعات والحضور والتحصيل والاسترداد والإعدادات والمستخدمون. |
| السكرتير | الطلاب والمجموعات والحضور والتحصيل والاختبارات ورسائل واتساب. |
| المحاسب | المدفوعات والمستحقات والاسترداد والتقارير المالية ورسائل المستحقات. |
| المدرس | الحضور والدرجات لمجموعاته فقط، دون أي مبالغ. |
| المساعد | يساعد المدرس في الحضور والدرجات. |
| جهاز الحضور الذاتي | يفتح صفحة الحضور الذاتي فقط. |

ويجمع المستخدم أكثر من دور إن احتاج، فتجتمع صلاحياتها؛ كالسكرتير الذي يتولى الحسابات أيضًا في مركز صغير.

### 1. حساب لكل موظف، لا حساب مشترك

الحساب المشترك يجعل كل عملية بلا صاحب. أضف كل موظف من «إعدادات المركز» ← «المستخدمون» باسمه ورقم محموله، فيدخل به إلى النظام، واختر دوره. تظهر كلمة المرور مرة واحدة فقط لترسلها إليه، ويمكنك «إيقاف الحساب» ثم «تفعيل الحساب» متى أردت.

والأجهزة أيضًا لها حسابات: حساب مستقل لكل شاشة استقبال، وحساب لجهاز الحضور الذاتي لا يفتح إلا صفحة الحضور الذاتي. هكذا لا يُترك جهاز عند الباب مفتوحًا على حساب المالك.

### 2. صلاحيات على قدر العمل

لكل دور صلاحيات تحددها لكل شاشة: «عرض»، و«إضافة»، و«تعديل»، و«حذف»، و«استيراد»، و«تصدير». ومعها صلاحيات خاصة مثل تحصيل المدفوعات، والاسترداد، وتسجيل الحضور، وإرسال الرسائل، وتعديل الموقع الإلكتروني ونشره، وإدارة بوابة الطلاب وأولياء الأمور، والرد على محادثات واتساب، وإعداد مقررات التعلّم. ويمكنك إنشاء «دور جديد» لعمل لا تغطيه الأدوار الجاهزة.

القاعدة العملية: ابدأ بالدور الجاهز، ولا تضف صلاحية إلا حين يطلبها العمل فعلًا.

![الصلاحيات الخاصة: الموقع الإلكتروني والبوابة وواتساب للأعمال ومحادثات واتساب والتعلّم](media:feat.roles.special.desk.ar "browser: الصلاحيات الخاصة لكل دور")

### 3. المدرس: مجموعاته فقط، دون مبالغ

مهما كانت صلاحياته، لا يرى المدرس المستحقات أو المدفوعات أو المتأخرات في أي شاشة، ولا في البحث أو التصدير. يرى مجموعاته وحصصها وطلابها، ويسجّل الحضور والتسميع والواجب، ويرسل رسائل الغياب والدرجات لمجموعاته، ويعدّ مقرراته واختباراته الإلكترونية ويصححها إن كان مركزك في «باقة التعلّم». ولا يرى المساعد المبالغ أيضًا، ما لم تمنحه صلاحياتها.

هذا الفصل يحمي المدرس قبل أن يحمي المركز: لا يُسأل عن أموال لا يراها، ولا يقارن دخل مجموعاته بدخل زملائه.

### 4. الخزينة: ملخص اليوم لكل موظف

كل دفعة تُحصَّل يُطبع لها إيصال مرقّم باسم من حصّلها. وفي آخر اليوم يرى كل موظف ما حصّله بكل طريقة دفع، والمسترد والصافي وأرقام الإيصالات، ويطبع «ملخص اليوم» ليوقّع المستلم. هكذا تُسلَّم النقدية كل يوم بورقة واضحة، لا بتقدير.

والاسترداد صلاحية للمالك ومدير المركز والمحاسب في الأدوار الجاهزة، والدفعة الخاطئة تُلغى ولا تُحذف، فيبقى أثرها في السجل.

### 5. التواصل مع أولياء الأمور من رقم المركز

حين يرد أولياء الأمور على هواتف الموظفين الشخصية، تضيع المحادثات مع أول موظف يترك العمل. مع واتساب للأعمال تصل الردود إلى «محادثات واتساب» داخل النظام: تُسند المحادثة إلى موظف، وتُغلق بعد إنهائها. وتظهر افتراضيًا لمالك المركز ومدير المركز والسكرتير، ولا تظهر للمدرسين أبدًا. وكل رسالة تُرسل من النظام تُسجَّل باسم من أرسلها ووقتها.

### 6. الإعلانات والإشعارات الداخلية

بدل مجموعات واتساب الشخصية، ترسل الإدارة إعلانًا إلى كل المستخدمين أو إلى أدوار محددة من داخل النظام. ويختار كل مستخدم من «إعداداتي» أنواع الإشعارات التي تصله: المالية، والحضور، والمجموعات والحصص، والنظام، فلا يغرق المدرس في إشعارات التحصيل، ولا المحاسب في إشعارات الحصص.

### 7. لكل موظف صفحته الرئيسية

لا يحتاج كل موظف إلى الشاشة نفسها عند الدخول. تظهر على الصفحة الرئيسية اختصارات «تحصيل» و«طالب جديد» و«استيراد طلاب» و«تسجيل الحضور» حسب صلاحيات كل مستخدم، ويرى المدرس مؤشرات مجموعاته وحصصها فقط، دون أي مبالغ. ويختار كل مستخدم من «إعداداتي» الصفحة التي تفتح بعد الدخول: شاشة الاستقبال لموظف الاستقبال، و«تسجيل الحضور» للمدرس، والمستحقات للمحاسب.

### 8. حين يترك موظف العمل

- اضغط «إيقاف الحساب» من «المستخدمون»، فيتوقف دخوله.
- ومن القائمة نفسها «الأجهزة» ← «تسجيل الخروج من كل الأجهزة».
- لا تحذف سجلاته: الدفعات والحضور والرسائل التي سجّلها تبقى باسمه.

وإذا نسي موظف كلمة مروره، فمن «المستخدمون» اضغط ⋮ بجواره ثم «كلمة مرور جديدة»: تظهر مرة واحدة فقط، وتتوقف كلمة المرور السابقة، ويُسجَّل خروجه من كل الأجهزة.

### قائمة مراجعة لإعداد فريقك

- أضف كل موظف بحسابه ورقم محموله، ولا تستخدم حسابًا مشتركًا.
- اختر لكل موظف الدور الجاهز الأقرب لعمله، وعدّل الصلاحيات عند الحاجة فقط.
- أنشئ حسابًا لكل شاشة استقبال، وحسابًا لجهاز الحضور الذاتي.
- اتفق على تسليم «ملخص اليوم» موقّعًا في آخر كل يوم.
- اربط رقم المركز على واتساب للأعمال، وأسند المحادثات بدل الرد من الهواتف الشخصية.
- راجع «المستخدمون» كل شهر: آخر دخول لكل حساب، والحسابات التي لم تعد مستخدمة.

التفاصيل في [الأدوار والصلاحيات](/features/roles) و[شاشة الاستقبال والإيصالات](/features/reception) و[محادثات واتساب](/features/whatsapp-chat) و[لوحة المتابعة](/features/dashboard)، والخطوات في [المستخدمون والأدوار والصلاحيات](/help/admin/users-and-roles) و[إعداداتي وأجهزتي وكلمة المرور](/help/admin/my-settings-and-devices) و[الإشعارات والإعلانات](/help/admin/notifications) و[التحصيل والإيصالات وملخص اليوم](/help/reception/collect-and-receipts).

### أسئلة شائعة

#### هل يمكن أن يجمع الموظف أكثر من دور؟

نعم. يجمع المستخدم أكثر من دور، فتجتمع صلاحياتها.

#### هل يمكن إيقاف حساب موظف مؤقتًا؟

نعم، بـ«إيقاف الحساب»، ثم «تفعيل الحساب» متى أردت.

#### هل يرى المساعد المبالغ؟

لا، ما لم تمنحه صلاحياتها. أما المدرس فلا يرى المبالغ مهما كانت صلاحياته.

#### هل يرى المدرس محادثات أولياء الأمور على واتساب؟

لا. تظهر «محادثات واتساب» افتراضيًا لمالك المركز ومدير المركز والسكرتير، ولا تظهر لأي مدرس مهما كانت صلاحياته. ويرسل المدرس رسائل الغياب والدرجات لمجموعاته من النظام.

#### من يدير «اشتراك المركز» ويدفعه؟

المالك وحده.

## English

At a small center the owner does everything: welcomes students, collects fees, answers parents, and sometimes teaches. As it grows, a secretary, an accountant, teachers and assistants join, and new questions appear: who recorded this payment? Why does a teacher know what a colleague’s students paid? Who sent this message to a parent?

Organizing a center’s team does not take long rulebooks. It takes three things: an account for each person, permissions that fit their job, and a recorded trace of every action. This guide shows how.

### Who does what at the center?

ECMS Pro comes with ready roles that suit most centers:

| Role | What it usually does |
|---|---|
| Owner | Every permission, and the only one who manages the center’s subscription. |
| Administrator | Runs almost the whole center: students, groups, attendance, payments, refunds, settings and users. |
| Secretary | Students, groups, attendance, payments, exams and WhatsApp messages. |
| Accountant | Payments, dues, refunds, financial reports and fees messages. |
| Teacher | Attendance and marks for their own groups only, with no amounts. |
| Assistant | Helps the teacher with attendance and marks. |
| Self check-in device | Opens the self check-in page only. |

A user can hold more than one role when needed, and their permissions add up; like a secretary who also keeps the accounts at a small center.

### 1. An account for each person, not a shared one

A shared account leaves every action without an owner. Add each staff member under the center settings, Users, with their name and mobile number, which they sign in with, and pick their role. The password shows once only for you to send them, and you can disable the account, then enable it again, whenever you like.

Devices have accounts too: a separate account for each reception screen, and a self check-in account that opens only the self check-in page. That way no device at the door is left signed in as the owner.

### 2. Permissions that fit the job

Each role has permissions you set per screen: view, add, edit, delete, import and export. On top of those come special permissions such as collecting payments, refunds, taking attendance, sending messages, editing and publishing the website, managing the student and guardian portal, answering WhatsApp chats and building learning courses. You can create a new role for work the ready ones do not cover.

The practical rule: start with the ready role, and add a permission only when the job really needs it.

![The special permissions: the website, the portal, WhatsApp Business, WhatsApp chats and learning](media:feat.roles.special.desk.en "browser: each role’s special permissions")

### 3. Teachers: their own groups, no money

Whatever their permissions, teachers never see dues, payments or overdue amounts on any screen, nor in search or exports. They see their own groups, sessions and students, take attendance, recitation and homework, send absence and marks messages for their groups, and build and grade their online courses and quizzes if your center is on the Learning plan. Assistants do not see amounts either, unless you grant them.

This separation protects the teacher before it protects the center: nobody asks them about money they never see, and they never compare their groups’ income with their colleagues’.

### 4. The cash drawer: today’s summary for each person

Every payment collected prints a numbered receipt under the name of whoever collected it. At the end of the day, each staff member sees what they collected by payment method, with refunds, the net and the receipt numbers, and prints “Today’s summary” for the receiver to sign. That way cash is handed over every day with a clear slip, not a guess.

With the ready roles, refunds are for the owner, the administrator and the accountant, and a wrong payment is voided, not deleted, so its trace stays in the record.

### 5. Talking to parents from the center’s number

When parents reply to staff members’ personal phones, conversations are lost with the first person who leaves. With WhatsApp Business, replies land in WhatsApp chats inside the system: a chat is assigned to a staff member and closed when done. By default chats show to the owner, the administrator and the secretary, and never to teachers. Every message sent from the system is recorded with who sent it and when.

### 6. Announcements and internal notifications

Instead of personal chat groups, the management sends an announcement to every user or to chosen roles from inside the system. Each user chooses in My settings which kinds of notifications reach them: finance, attendance, groups and sessions, and system, so a teacher is not flooded with payment alerts, nor the accountant with session alerts.

### 7. Each person’s own home page

Not every staff member needs the same screen when they sign in. The home page shows the “Collect”, “New student”, “Import students” and “Take attendance” shortcuts according to each user’s permissions, and teachers see the figures of their own groups and sessions only, with no amounts. Each user chooses in My settings the page that opens after signing in: the reception screen for the front desk, “Take attendance” for a teacher, dues for the accountant.

### 8. When someone leaves

- Disable their account under Users, and they can no longer sign in.
- From the same menu, open Devices and sign them out of every device.
- Do not delete their records: the payments, attendance and messages they recorded stay under their name.

If a staff member forgets their password, press ⋮ next to them under Users, then New password: it shows once only, the previous password stops working, and they are signed out of every device.

### A checklist for setting up your team

- Add each staff member with their own account and mobile number; never share an account.
- Give each person the ready role closest to their job, and change permissions only when needed.
- Create an account for each reception screen, and one for the self check-in device.
- Agree that a signed “Today’s summary” is handed over at the end of every day.
- Connect the center’s number to WhatsApp Business, and assign chats instead of answering from personal phones.
- Review Users every month: each account’s last sign-in, and accounts no longer in use.

See [Roles and permissions](/features/roles), [The reception screen and receipts](/features/reception), [WhatsApp chats](/features/whatsapp-chat) and [the dashboard](/features/dashboard), and the steps in [Users, roles and permissions](/help/admin/users-and-roles), [My settings, my devices and passwords](/help/admin/my-settings-and-devices), [Notifications and announcements](/help/admin/notifications) and [Collecting payments, receipts and today’s summary](/help/reception/collect-and-receipts).

### Frequently asked questions

#### Can a staff member hold more than one role?

Yes. A user can hold several roles, and their permissions add up.

#### Can I suspend a staff member’s account for a while?

Yes, by disabling the account, then enabling it whenever you like.

#### Do assistants see amounts?

No, unless you grant them. Teachers never see amounts, whatever their permissions.

#### Do teachers see parents’ WhatsApp chats?

No. WhatsApp chats show by default to the owner, the administrator and the secretary, and never to a teacher, whatever their permissions. Teachers send absence and marks messages for their own groups from the system.

#### Who manages and pays the center’s subscription?

The owner alone.
