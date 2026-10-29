---
slug: student-dues-and-arrears
category: guides
tags: [المدفوعات, payments, المتأخرات, arrears]
author_ar: فريق ECMS Pro
author_en: The ECMS Pro team
title_ar: "متابعة مستحقات الطلاب ومتأخراتهم: كيف تحصّل حق مركزك دون إحراج"
title_en: "Tracking student dues and arrears: collecting what your center is owed, without awkwardness"
seo_title_ar: متابعة مستحقات الطلاب ومتأخراتهم
seo_title_en: Tracking student fees and arrears
excerpt_ar: خطة دفع واضحة من أول يوم، ومستحقات تُحسب وحدها، وقائمة بالمتأخرين كل صباح، ورسالة مستحقات مهذبة، وإيصال لكل دفعة، وملخص يومي لما دخل الخزينة.
excerpt_en: A clear payment plan from day one, dues that work themselves out, a list of who is behind every morning, a polite fees message, a receipt for every payment.
# Draft-only fields (SEO-D phase 1, docs/design/copy/seo-keywords.md); removed when the post is seeded.
target_keyword_ar: متابعة مستحقات الطلاب
target_keyword_en: tracking student fees and arrears
secondary_keywords_ar: [تحصيل متأخرات الطلاب, دفتر حسابات المدرس الخصوصي, تذكير ولي الأمر بالمصاريف]
keyword_map_row: K25
cover: "existing feat.payments.overdue.desk.{ar,en} (the students behind on their fees, with what each one owes); or new blog.student-dues-and-arrears.cover: the dues list filtered to overdue next to a printed fees reminder on a phone"
links_after_publish: [/blog/private-tutoring-center-guide, /blog/from-excel-to-a-center-system]
---

## العربية

المتأخرات في المراكز التعليمية لا تأتي فجأة: شهر لم يُدفع لأن الطالب نسي، وقسط دُفع نصفه، وخصم اتُّفق عليه شفهيًا ولم يُكتب. وبعد شهرين يجد صاحب المركز مبلغًا كبيرًا لا يعرف بدقة من يدين به، ويجد الموظف نفسه محرجًا وهو يطلب المال من ولي الأمر دون ورقة تثبت المستحق.

الإحراج في التحصيل سببه غالبًا غياب الوضوح. وحين يكون المستحق محسوبًا ومكتوبًا، ومعروفًا للطرفين، يصبح طلبه أمرًا عاديًا. هذا الدليل يشرح كيف تصل إلى ذلك، وهو جزء من [دليل إدارة مركز الدروس الخصوصية](/blog/private-tutoring-center-guide).

### لماذا تتراكم المتأخرات؟

- **لا يوجد يوم استحقاق واضح،** فيدفع كل طالب حين يتذكر.
- **خطط الدفع مختلطة:** طالب بالشهر وآخر بالحصة وثالث بالأقساط، وكلها في دفتر واحد.
- **الدفعات الجزئية لا تُتابع:** دفع الطالب نصف الشهر، ثم نُسي النصف الآخر.
- **لا يوجد تذكير منتظم:** يتذكر المركز المتأخرات في آخر العام.
- **لا يوجد إيصال:** فيختلف المركز وولي الأمر على ما دُفع.

### 1. اتفاق واضح من أول يوم: خطة الدفع

قبل أن يحضر الطالب أول حصة، يجب أن يعرف ولي الأمر ما سيدفعه ومتى. أنشئ في ECMS Pro خطط الدفع التي يعمل بها مركزك، ولكل خطة:

- **النوع:** شهري، أو بالحصة، أو الدورة كاملة، أو أقساط على عدد من الدفعات.
- **القيمة، ورسوم التسجيل** إن وُجدت، و**يوم الاستحقاق** في الشهر.
- خيار **حساب أول شهر بالتناسب** لمن يبدأ في منتصف الشهر.

تُربط الخطة بالمجموعة فتُطبَّق على كل طالب يُسجَّل فيها، ويمكنك اختيار خطة دفع مختلفة أو خصم لطالب بعينه عند تسجيله. هكذا يُكتب الخصم في النظام بدل أن يبقى اتفاقًا شفهيًا.

### أي خطة تناسب أي مجموعة؟

لا توجد خطة واحدة تناسب كل المجموعات، لكن هذه قاعدة عملية يعمل بها كثير من المراكز:

- **الخطة الشهرية** للمجموعات الممتدة طوال العام الدراسي: مبلغ ثابت في يوم معروف، وأسهل خطة في المتابعة.
- **الدفع بالحصة** لمجموعات المراجعة والحصص المتفرقة، حين لا يحضر الطالب كل الحصص. وعند إلغاء حصة في هذه الخطة تُلغى رسومها، ويعود ما دُفع منها رصيدًا للطالب.
- **الدورة كاملة** للدورات القصيرة المحددة البداية والنهاية.
- **الأقساط** للدورات ذات المبلغ الكبير، على عدد من الدفعات بمواعيد واضحة.

### 2. المستحق يُحسب وحده

في الخطط الشهرية يُضاف مستحق كل شهر في بدايته تلقائيًا، ولا تُضاف شهور مستقبلية قبل موعدها. ولكل بند حالة واضحة: «مدفوع»، أو «مستحق»، أو «جزئي»، أو «متأخر في السداد»، أو «قادم».

ويصبح القسط «متأخرًا في السداد» بعد أيام السماح التي تحددها في «إعدادات المركز» ← «المالية». حدّد عددها مرة واحدة، وأعلنه لأولياء الأمور، فيصبح التأخير قاعدة معروفة لا تقديرًا شخصيًا من الموظف.

وفي صفحة كل طالب ترى في الأعلى: «المستحق حتى اليوم»، و«متأخرات»، و«الرصيد»، و«الاستحقاق القادم».

ومع [«الحسابات»](/features/accounting) يصبح مستحق الطالب إيرادًا في موعد استحقاقه، لا يوم تحصيله: ما لم يُدفع يبقى في حساب «مدينون — الطلاب» حتى يُحصَّل، وما يُدفع مقدمًا يبقى في «أرصدة دائنة للطلاب (مقدمات)» حتى يحل موعده. التفاصيل في [التقارير المالية](/help/accounting/financial-reports).

![خطة دفع الطالب بالتقسيط: الأقساط المدفوعة والمستحقة وسجل المدفوعات](media:feat.payments.student.desk.ar "browser: صفحة الطالب: الأقساط المدفوعة والمستحقة")

### 3. اعرف المتأخرين كل صباح

لا تنتظر آخر الشهر لتعرف من تأخر:

- **الصفحة الرئيسية** تعرض المتأخرات وعدد الطلاب المتأخرين في السداد، وأكثرهم تأخرًا بالمبلغ ورقم المحمول، وبجوار كل طالب زر «تحصيل» يفتح التحصيل بالمبلغ المتأخر.
- **إشعار يومي** بملخص المتأخرين في السداد وإجمالي المتأخرات، لمن تسمح صلاحياته برؤية المبالغ.
- **قائمة الطلاب** تُصفّى بـ«لديه مستحقات» أو «متأخر في السداد»، وتُصدَّر إلى إكسل.
- **«المستحقات»** في قسم «الحسابات» تعرض كل البنود بحالاتها.

### 4. التذكير دون إحراج

رسالة مكتوبة بأدب، تذكر المبلغ والمجموعة، أسهل على الموظف وعلى ولي الأمر من مكالمة. في صفحة «رسائل واتساب» تبويب «المستحقات»: الطلاب المستحق عليهم، مع اختيار «كل المستحقات» أو «المتأخرات فقط»، ورسالة جاهزة لكل منهم. و«لم تُرسل بعد» يُخفي من وصلته رسالته.

رسائل المستحقات لا تُرسل تلقائيًا أبدًا: تبقى بضغطة منك، لأن المال يحتاج إلى قرار بشري. ولا يرى المدرس المستحقات ولا يرسل رسائلها. ويمكنك تعديل نص الرسالة من «إعدادات المركز» ← «رسائل واتساب».

نصائح لرسالة المستحقات:
- ابدأ باسم الطالب والمجموعة، واذكر المبلغ والشهر بوضوح.
- اذكر طرق الدفع التي يقبلها مركزك.
- لا تكتب عبارات تهديد؛ الرسالة تذكير لا إنذار.
- أرسلها بعد يوم الاستحقاق وأيام السماح، لا قبلهما.

![رسائل المستحقات للطلاب المتأخرين في السداد، وحالة كل رسالة](media:feat.reminders.dues.desk.ar "browser: تبويب «المستحقات» وحالة كل رسالة")

### 5. التحصيل عند الاستقبال في ثوانٍ

يمسح الموظف بطاقة الطالب بقارئ الرموز أو بكاميرا الجهاز من «مسح بالكاميرا»، أو يكتب كوده أو اسمه أو رقم محموله، فيرى المستحق عليه. ثم يختار مبلغًا سريعًا («المستحق» أو «إجمالي المفتوح») أو يكتب المبلغ، ويختار طريقة الدفع التي يقبلها مركزك مثل النقد وفودافون كاش وإنستاباي. ويرى قبل التحصيل «الباقي بعد الدفع»، وتذهب أي زيادة إلى رصيد الطالب.

ويُطبع إيصال حراري مرقّم يحمل رمز QR يفتح نسخة الإيصال على هاتف الطالب أو ولي الأمر. وإذا فعّلت «إظهار المستحقات والإيصالات» في بوابة أولياء الأمور، يرى ولي الأمر مستحقات ابنه وإيصالاته بنفسه.

### 6. الرصيد والاسترداد

ما يدفعه الطالب زيادةً على المستحق يبقى رصيدًا يُخصم تلقائيًا من الشهور القادمة. وإذا ترك الطالب المركز، فالاسترداد بإيصال خاص مرقّم: تختار البنود المدفوعة التي تُلغى، ويعرض النظام الحد الأقصى للاسترداد بعد سداد أي مستحقات مفتوحة أولًا، ويمكن أن يحتفظ المركز بمبلغ مستقطع. ورسوم التسجيل لا تُسترد، والاسترداد للمالك ومدير المركز والمحاسب.

### 7. ملخص اليوم ووردية الصندوق

في آخر اليوم يرى كل موظف ما حصّله بكل طريقة دفع، والمسترد والصافي وأرقام الإيصالات، ويطبع «ملخص اليوم» ليوقّع المستلم.

وإن فتح موظف الاستقبال «وردية الصندوق» برصيد البداية، تُحسب على صندوقها كل نقدية يسجّلها، ويعرض زر «ملخص اليوم» تقرير الوردية. وعند إغلاقها يكتب ما عدّه في الصندوق، فيعرض النظام النقدية المتوقعة والفرق زيادةً أو عجزًا، ويُسجَّل الفرق بسببه باسم الموظف. أما التحصيل بفودافون كاش أو إنستاباي فيذهب إلى خزينة طريقته، مثل المحفظة الإلكترونية أو الحساب البنكي. هكذا تُطابق النقدية مع النظام كل يوم، لا في آخر الشهر. التفاصيل في [وردية الصندوق في شاشة الاستقبال](/help/accounting/cash-shifts) و[وردية الصندوق في المركز](/blog/cash-drawer-shift)، وتعرّف على [الحسابات](/features/accounting).

### أخطاء شائعة في متابعة المستحقات

- **خصم شفهي لا يُسجَّل:** يُنسى، ثم يختلف عليه الطرفان.
- **تحصيل دون إيصال:** حتى لو كان ولي الأمر صديقًا للمركز.
- **تذكير متأخر:** متأخرات ثلاثة أشهر أصعب في التحصيل من متأخرات أسبوع.
- **إلغاء الدفعة الخاطئة بحذفها:** الصحيح إلغاؤها، فيبقى أثرها في السجل.

الخطوات بالتفصيل في [خطط الدفع والمستحقات والرصيد والاسترداد](/help/payments/plans-credit-refunds) و[التحصيل والإيصالات وملخص اليوم](/help/reception/collect-and-receipts). وتعرّف على المزايا في [المدفوعات والأقساط والاسترداد](/features/payments) و[شاشة الاستقبال والإيصالات](/features/reception) و[رسائل التذكير](/features/reminders)، واقرأ أيضًا [تحصيل رسوم المركز وطباعة الإيصال](/blog/collecting-fees-and-receipts).

### أسئلة شائعة

#### هل يمكن إلغاء دفعة سُجِّلت بالخطأ؟

نعم، بإلغاء الدفعة، ويبقى أثرها في السجل.

#### هل تُسترد رسوم التسجيل؟

لا؛ رسوم التسجيل لا تُسترد.

#### هل يرى المدرس متأخرات طلابه؟

لا. لا يرى المدرس المستحقات ولا المدفوعات ولا المتأخرات في أي شاشة، ولا في البحث أو التصدير، ولا يرسل رسائل المستحقات.

#### على طلابي متأخرات من قبل استخدام النظام؛ كيف أنقلها؟

عند استيراد الطلاب من ملف إكسل، يضيف عمود «متأخرات سابقة» ما على كل طالب من قبل، فتبدأ من الأرقام الصحيحة. وخطوات الانتقال كاملة في [إدارة المركز التعليمي بالإكسل: متى تنتقل إلى نظام، وكيف تنقل بياناتك في أسبوع](/blog/from-excel-to-a-center-system).

## English

Arrears at an education center do not appear overnight: a month unpaid because the student forgot, an installment half paid, a discount agreed out loud and never written down. Two months later, the owner finds a large sum and cannot say exactly who owes it, and the staff member feels awkward asking a parent for money with no paper showing what is due.

Awkwardness about collecting usually comes from a lack of clarity. When what is due is worked out, written down and known to both sides, asking for it becomes routine. This guide shows how to get there, and is part of [How to run a private tutoring center](/blog/private-tutoring-center-guide).

### Why do arrears build up?

- **No clear due date,** so each student pays when they remember.
- **Mixed payment plans:** one student pays monthly, another per session, a third in installments, all in one notebook.
- **Partial payments are not followed up:** half the month was paid, and the other half forgotten.
- **No regular reminder:** the center remembers arrears at the end of the year.
- **No receipt:** so the center and the parent disagree about what was paid.

### 1. A clear agreement from day one: the payment plan

Before a student attends the first session, the parent should know what they will pay and when. Create the payment plans your center works with in ECMS Pro; each plan has:

- **A type:** monthly, per session, full course, or installments over a number of payments.
- **The amount, a registration fee** if any, and **a due day** in the month.
- An option to **prorate the first month** for students who start mid-month.

The plan is linked to the group, so it applies to every student enrolled in it, and you can pick a different plan or a discount for a particular student when enrolling them. That way a discount is written in the system instead of staying a spoken agreement.

### Which plan suits which group?

No single plan suits every group, but here is a practical rule many centers follow:

- **Monthly** for groups that run the whole school year: a fixed amount on a known day, and the easiest plan to follow up.
- **Per session** for review groups and occasional sessions, when a student does not attend every session. When a session on this plan is cancelled, its fee is cancelled and anything paid for it returns to the student’s credit.
- **Full course** for short courses with a set start and end.
- **Installments** for courses with a large fee, over a number of payments on clear dates.

### 2. Dues work themselves out

With monthly plans, each month’s fee is added at its start automatically, and future months are never charged early. Each item has a clear status: “Paid”, “Due”, “Partial”, “Overdue” or “Upcoming”.

An installment becomes overdue after the grace days you set in the center settings, under Finance. Set the number once and tell parents, so lateness becomes a known rule rather than a staff member’s judgment.

On each student’s page you see at the top: due to date, overdue, credit and the next due date.

With [Accounting](/features/accounting), a student’s charge becomes revenue on its due date, not on the day it is collected: what is unpaid stays in “Receivables — students” until it is collected, and what is paid ahead stays in “Student credit (advances)” until it falls due. The details are in [Financial reports](/help/accounting/financial-reports).

![A student’s installment plan: paid and due installments and the payment history](media:feat.payments.student.desk.en "browser: the student page: paid and due installments")

### 3. Know who is behind every morning

Do not wait for the end of the month to find out who is late:

- **The home page** shows overdue amounts and the number of students behind, the furthest behind listed with the amount and mobile number, each with a “Collect” button that opens collection at the overdue amount.
- **A daily notification** summarizes the students behind on fees and the total overdue, for users whose permissions let them see amounts.
- **The students list** filters by “Has dues” or “Overdue”, and exports to Excel.
- **“Dues”,** under “Finance”, lists every item with its status.

### 4. Reminders without awkwardness

A politely written message naming the amount and the group is easier for both the staff member and the parent than a phone call. On the “WhatsApp reminders” page, the “Fees” tab lists the students who owe, with a choice of “All due” or “Overdue only”, and a ready message for each. “Not sent yet” hides those who already got theirs.

Fees messages are never sent automatically: they stay one tap away, because money needs a human decision. Teachers do not see dues and do not send their messages. You can edit the message text in the center settings, under WhatsApp messages.

Tips for the fees message:
- Start with the student’s name and the group, and state the amount and the month clearly.
- Mention the payment methods your center accepts.
- No threats: it is a reminder, not a warning.
- Send it after the due day and the grace days, not before.

![Fee reminders for the students behind on their fees, with each message’s status](media:feat.reminders.dues.desk.en "browser: the Fees tab and each message’s status")

### 5. Collecting at the front desk in seconds

The staff member scans the student’s card with a scanner or with the device’s camera through “Scan with camera”, or types their code, name or mobile number, and sees what is due. They pick a quick amount (“Due” or “Total open”) or type one, and choose one of the payment methods your center accepts, such as cash, Vodafone Cash and InstaPay. Before collecting they see what remains after the payment, and any extra goes to the student’s credit.

A numbered thermal receipt prints with a QR code that opens a copy on the student’s or parent’s phone. If you turn on showing dues and receipts in the guardian portal, parents see their child’s dues and receipts themselves.

### 6. Credit and refunds

Anything a student pays above what is due stays as credit and is applied to the coming months automatically. If a student leaves, refunds come with their own numbered voucher: you pick the paid items to cancel, the system shows the most that can be refunded after any open dues are settled first, and the center can keep a deduction. Registration fees are not refunded, and refunds are for the owner, the administrator and the accountant.

### 7. Today’s summary and the cash shift

At the end of the day each staff member sees what they collected by payment method, with refunds, the net and the receipt numbers, and prints “Today’s summary” for the receiver to sign.

When the front desk opens a cash shift with its opening float, every cash amount it records counts on that drawer, and the “Today’s summary” button shows the shift report. At the close, the staff member enters the cash counted in the drawer: the system shows the expected cash and the difference, over or short, recorded with its reason under the staff member’s name. Payments by Vodafone Cash or InstaPay go to their method’s treasury, such as the e-wallet or the bank account. That way the cash matches the system every day, not at the end of the month. The details are in [Cash shifts at the reception screen](/help/accounting/cash-shifts) and [The cash drawer shift](/blog/cash-drawer-shift); see [Accounting](/features/accounting).

### Common mistakes in tracking dues

- **A spoken discount that is never recorded:** it is forgotten, then disputed.
- **Collecting without a receipt:** even when the parent is a friend of the center.
- **Late reminders:** three months of arrears are harder to collect than one week.
- **Deleting a wrong payment:** void it instead, so its trace stays in the record.

The detailed steps are in [Payment plans, dues, credit and refunds](/help/payments/plans-credit-refunds) and [Collecting payments, receipts and today’s summary](/help/reception/collect-and-receipts). See the features on [Payments, installments and refunds](/features/payments), [The reception screen and receipts](/features/reception) and [Reminders](/features/reminders), and read [Collecting fees and printing receipts](/blog/collecting-fees-and-receipts).

### Frequently asked questions

#### Can I cancel a payment recorded by mistake?

Yes, by voiding it; the record keeps a trace.

#### Are registration fees refundable?

No, registration fees are not refunded.

#### Do teachers see their students’ arrears?

No. Teachers never see dues, payments or overdue amounts on any screen, nor in search or exports, and they do not send fees messages.

#### My students owed money before I started using the system; how do I bring that over?

When you import students from an Excel file, the “Opening balance” column adds what each student owed before, so you start from the right figures. Every step of the move is in [Running your center on Excel: when to move to a system, and how to bring your data over in a week](/blog/from-excel-to-a-center-system).
