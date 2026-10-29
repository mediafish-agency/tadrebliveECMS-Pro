---
slug: books-and-handouts-distribution
category: guides
tags: [الكتب والمذكرات, books and handouts, الاستقبال, front desk]
author_ar: فريق ECMS Pro
author_en: The ECMS Pro team
title_ar: "توزيع الكتب والمذكرات في المركز التعليمي: المخزون والبيع والنسخ المجانية"
title_en: "Books and handouts at your center: stock, sales and free copies"
seo_title_ar: توزيع الكتب والمذكرات على الطلاب
seo_title_en: Distributing books and handouts to students
excerpt_ar: من يستحق نسخة مجانية، ومن دفع ثمن المذكرة، وكم نسخة بقيت في المخزن: كيف تنظم الكتب والمذكرات في مركزك من الاستلام إلى البيع عند الاستقبال والجرد.
excerpt_en: Who gets a free copy, who paid for the handout, and how many are left: organizing books and handouts from delivery to front-desk sales and stock counts.
# Draft-only fields (SEO-D phase 1, docs/design/copy/seo-keywords.md); removed when the post is seeded.
target_keyword_ar: توزيع الكتب والمذكرات على الطلاب
target_keyword_en: distributing books and handouts to students
secondary_keywords_ar: [برنامج كتب ومذكرات, مخزن المذكرات, بيع المذكرات في المركز]
keyword_map_row: K29
cover: "new blog.books-and-handouts-distribution.cover: the reception screen’s «الكتب» tab after a card scan, with «نسخ مجانية مستحقة» and a scanned handout, beside a printed «إيصال تسليم» (the manifest has no books shot yet; help 35 has no pictures)"
links_after_publish: [/blog/private-tutoring-center-guide, /features/books (when the books release adds it)]
---

## العربية

المذكرات جزء من الدرس في أغلب مراكز الدروس الخصوصية: مذكرة لكل وحدة، وكتاب مراجعة قبل الاختبارات، وأحيانًا نسخة مجانية لكل طالب في المجموعة. ومع كثرة المجموعات تبدأ الأسئلة: من استلم مذكرته؟ من دفع ثمنها؟ هل يحق لهذا الطالب نسخة مجانية؟ وكم نسخة بقيت قبل أن نطلب طبعة جديدة؟

في هذا الدليل نشرح كيف تنظم الكتب والمذكرات في مركزك، من استلام البضاعة إلى البيع والتسليم عند الاستقبال، ثم الجرد والتقارير، كما يعمل في قسم [«الكتب والمذكرات»](/features/books) في ECMS Pro. وهو جزء من [دليل إدارة مركز الدروس الخصوصية](/blog/private-tutoring-center-guide).

### المشكلات المعتادة

- **قوائم ورقية بأسماء من استلم،** تضيع أو لا تُحدَّث.
- **طالب يطلب نسخته المجانية مرتين،** ولا أحد يتذكر إن كان استلمها.
- **ثمن المذكرة يُحصَّل دون إيصال،** فلا يظهر في حساب اليوم.
- **المخزون مجهول:** تنفد المذكرات في منتصف الأسبوع، أو تتكدس طبعة كاملة لا يحتاجها أحد.

### 1. سجّل كل صنف مرة واحدة

من «الكتب والمذكرات» ← «الأصناف» ← «جديد»: اسم الصنف ونوعه وسعره، ثم الرمز الشريطي المطبوع عليه إن وُجد (رقم ISBN أو EAN). وإن أدخلت رقم ISBN من 10 أرقام يحوّله النظام إلى ISBN من 13 رقمًا، وإن كان في الرقم خطأ يرفضه. وإن تركت الرمز الشريطي فارغًا، كما في المذكرات التي يطبعها المركز، ينشئ النظام رمزًا داخليًا يبدأ بـ 29.

وإن كانت أصنافك كثيرة، فاستوردها من ملف إكسل بأرقام ISBN من الناشر.

### 2. اطبع ملصقات للأصناف

للمذكرات التي لا تحمل رمزًا شريطيًا، اطبع ملصقات من صفحة الصنف ← «المخزون» ← «طباعة الملصقات»: على «ورقة A4 (24 ملصقًا)»، أو على «طابعة ملصقات 50×25 مم» أو «طابعة ملصقات 40×30 مم». يحمل كل ملصق اسم الصنف وسعره ورمزه الشريطي، وبعدها تُمسح المذكرة عند الاستقبال كأي كتاب.

### 3. الاستلام والمخزون

حين تصل طبعة جديدة، افتح «استلام بضاعة»، وامسح النسخ أو ابحث عن الصنف، وعدّل الكمية، واكتب تكلفة الوحدة إن أردت متابعة تكلفة المخزون، واختر المورد إن شئت، ثم «حفظ إذن الاستلام». يزيد الرصيد فورًا. وإن كانت هناك طلبات مسبقة تنتظر هذا الصنف، تصبح «جاهز للاستلام» بالأقدم أولًا، وتظهر أرقامها تحت «طلبات أصبحت جاهزة للاستلام».

### 4. النسخة المجانية لطلاب المجموعات

كثير من المدرسين يسلّمون مذكرة الوحدة مجانًا لطلاب المجموعة. لتنظيم ذلك فعّل «نسخة مجانية للمشتركين» في الصنف، واربطه بمجموعة أو مادة أو صف دراسي أو مدرس. يستحق النسخة كل طالب مشترك اشتراكًا ساريًا في مجموعة تطابق كل ما ربطته به، نسخة واحدة فقط. وعند التسليم يُطبع «إيصال تسليم كتب ومذكرات» فيه «توقيع المستلم»، وتُرفض نسخة مجانية ثانية من الصنف نفسه.

### 5. البيع والتسليم عند الاستقبال

يمسح الموظف بطاقة الطالب، ثم يفتح تبويب «الكتب»:

1. تظهر «نسخ مجانية مستحقة» للطالب؛ يضغط النسخة لإضافتها.
2. يمسح الرمز الشريطي لأي كتاب آخر يشتريه الطالب، أو يبحث عنه، فيُضاف بسعره.
3. يختار طريقة الدفع، ثم «تحصيل وطباعة»، أو «تسليم وطباعة» إن كانت كل الأصناف مجانية.

يُطبع للطالب الإيصال المعتاد وفيه اسم الصنف والعدد، وللنسخ المجانية «إيصال تسليم كتب ومذكرات». والمبلغ يسدد الكتب وحدها: لا يُخصم منه شيء لمستحقات قديمة، ولا يُستخدم رصيد الطالب في سداد الكتب. هكذا يبقى حساب المذكرات منفصلًا عن رسوم المجموعة، ويُسجَّل ثمنها في [«الحسابات»](/features/accounting) تحت «مبيعات الكتب والمذكرات».

### 6. البيع السريع لمن ليس طالبًا

أحيانًا يشتري ولي أمر أو طالب من خارج المركز مذكرة مراجعة. اضغط «بيع سريع» أعلى شاشة الاستقبال، واكتب اسم المشتري ورقم محموله إن شئت (اختياريان)، وامسح الأصناف، ثم «تحصيل وطباعة». يُطبع «إيصال بيع» برقم يبدأ بـ WS، ويظهر في «ملخص اليوم». ولا توجد نسخ مجانية في البيع السريع.

### 7. طلب مسبق لصنف غير متوفر

إذا نفدت مذكرة، فلا ترد الطالب: من صفحة الطالب ← «الكتب» ← «طلب جديد» اختر الأصناف وكمياتها، ثم «حفظ الطلب». إن كان في المخزن ما يكفي الطلب كله يُحجز له فورًا ويصبح «جاهز للاستلام»، وإلا يبقى «في انتظار البضاعة» حتى يزيد الرصيد، كاستلام بضاعة جديدة، فيصبح جاهزًا وحده. ومن صفحة الطلب الجاهز يفتح «إبلاغ بجاهزية الطلب» محادثة واتساب برسالة جاهزة إلى رقم محمول ولي الأمر. وعند حضور الطالب اضغط «تسليم»، ويُحصَّل الثمن عندها.

### 8. المرتجعات

افتح الطلب واضغط «إرجاع»، واختر الأصناف وكمياتها، وهل تعود إلى المخزن أم تالفة، واكتب السبب. يصبح ثمن الأصناف المرتجعة رصيدًا للطالب، يسدد مستحقاته المفتوحة أولًا، ثم يمكنك رده له بـ«استرداد». وفي البيع السريع يُرد المبلغ للمشتري مباشرة، ويُطبع «إيصال مرتجع».

### 9. الجرد والتقارير

- **الجرد:** «جرد جديد»، ثم اكتب الكمية الموجودة فعلًا لكل صنف، و«ترحيل الجرد». يُعدَّل الرصيد إلى الكمية المعدودة.
- **التقارير:** المخزون وقيمته، والمبيعات في فترة، والنسخ المجانية لكل مجموعة، والأصناف تحت حد الطلب، وحركة المخزون.
- **إشعار «رصيد منخفض»** يصل إلى من يدير المخزون حين يصل المتاح من صنف إلى «حد إعادة الطلب»، فتطلب الطبعة التالية قبل أن تنفد.

### نصائح عملية لتنظيم المذكرات

- **سجّل المذكرة قبل طباعتها،** حتى تطبع ملصقاتها مع الطبعة الأولى.
- **حدد «حد إعادة الطلب»** لكل مذكرة حسب عدد طلاب مجموعاتها، لا برقم واحد لكل الأصناف.
- **اربط النسخة المجانية بالمجموعة الصحيحة:** إن ربطتها بمادة فقط، استحقها كل طالب في كل مجموعات تلك المادة.
- **راجع تقرير النسخ المجانية** بعد أسبوع من التوزيع، لتقارن النسخ المسلّمة في كل مجموعة بعدد المشتركين فيها حاليًا.
- **اجرد المخزن مرة في الشهر،** فالفرق المبكر أسهل في تفسيره.

### من يفعل ماذا؟

البيع والتسليم لمن لديه صلاحية «بيع الكتب والمذكرات وتسليمها»، وتحصيل الثمن يحتاج معها صلاحية تحصيل المدفوعات؛ فبدونها لا يسلّم الموظف إلا النسخ المجانية. وفي الأدوار الافتراضية: «مدير المركز» كل شيء، و«السكرتير» البيع والتسليم، و«المساعد» تسليم النسخ المجانية فقط، و«المحاسب» المرتجعات والتقارير. ولا يرى المدرس شيئًا من هذا القسم. وتظهر التكلفة لمن لديه صلاحية التقارير المالية فقط.

### ما يراه ولي الأمر

في بوابة الطلاب وأولياء الأمور تبويب «كتبي»: الطلبات بأصنافها وحالاتها، مثل «جاهز للاستلام من المركز» و«تم التسليم»، والنسخ المجانية المستلمة. ولا تظهر الأسعار إلا إذا فعّل المركز «إظهار المستحقات والإيصالات».

الخطوات بالتفصيل في [الكتب والمذكرات: الأصناف والرموز الشريطية والملصقات](/help/books/books-and-handouts)، و[استلام البضاعة والجرد وتقارير الكتب والمذكرات](/help/books/books-receiving-and-counts)، و[بيع الكتب والمذكرات وتسليمها في شاشة الاستقبال](/help/books/books-at-the-reception)، و[طلبات الكتب والمرتجعات و«كتبي» في البوابة](/help/books/books-orders-and-returns)، وتجهيز الطابعة وقارئ الرموز في [تجهيز شاشة الاستقبال](/help/reception/set-up-reception-screen). وتعرّف على [الكتب والمذكرات](/features/books) و[شاشة الاستقبال والإيصالات](/features/reception) و[المدفوعات](/features/payments) و[الحسابات](/features/accounting) و[بوابة أولياء الأمور](/features/portal) و[الأدوار والصلاحيات](/features/roles).

### أسئلة شائعة

#### هل أحتاج إلى قارئ رموز لبيع الكتب؟

لا. يمكنك البحث عن الصنف بالاسم وإضافته، والقارئ يجعل المسح أسرع. وعلى جهاز به كاميرا يقرأ «مسح بالكاميرا» في شاشة الاستقبال الرمز الشريطي للكتاب. وللمذكرات التي لا تحمل رمزًا شريطيًا تطبع ملصقات من النظام.

#### هل يُخصم ثمن الكتاب من رصيد الطالب؟

لا. المبلغ في تبويب «الكتب» يسدد الكتب وحدها، ولا يُستخدم رصيد الطالب في سداد الكتب.

#### هل يمكن أن يستلم الطالب نسخته المجانية مرتين؟

لا. تُسلَّم النسخة المجانية مرة واحدة لكل طالب، ويُطبع لها «إيصال تسليم كتب ومذكرات»، وتُرفض نسخة ثانية من الصنف نفسه. وإذا أرجعها الطالب يستطيع أن يستلمها مرة أخرى.

#### ماذا لو نفد الصنف والطالب يريده؟

سجّل له طلبًا مسبقًا من صفحته. ينتظر الطلب حتى تصل البضاعة، ثم يصبح «جاهز للاستلام»، فيفتح «إبلاغ بجاهزية الطلب» رسالة واتساب جاهزة إلى ولي الأمر، ويرى ولي الأمر حالة الطلب في «كتبي».

## English

Handouts are part of the lesson at most tutoring centers: a handout for every unit, a review book before exams, and sometimes a free copy for every student in a group. With many groups, the questions start: who has collected their handout? Who paid for it? Is this student entitled to a free copy? How many copies are left before we print again?

This guide shows how to organize books and handouts at your center, from receiving stock to selling and handing out at the front desk, then counting and reports, as it works in the [“Books and handouts”](/features/books) section of ECMS Pro. It is part of [How to run a private tutoring center](/blog/private-tutoring-center-guide).

### The usual problems

- **Paper lists of who collected,** lost or never updated.
- **A student asking for their free copy twice,** and nobody remembers whether they got it.
- **Handout money collected with no receipt,** so it never shows in the day’s accounts.
- **Unknown stock:** handouts run out mid-week, or a whole print run piles up that nobody needs.

### 1. Record each item once

Under “Books and handouts”, “Items”, “New”: the item’s name, type and price, then the barcode printed on it if there is one (an ISBN or EAN). Enter a 10-digit ISBN and the system turns it into a 13-digit one, and it rejects a number with a mistake in it. Leave the barcode empty, as for handouts the center prints itself, and the system creates an internal code starting with 29.

If you have many items, import them from an Excel file with the publisher’s ISBNs.

### 2. Print labels for your items

For handouts without a barcode, print labels from the item’s page, under “Stock”, “Print labels”: on an “A4 sheet (24 labels)”, or on a “Label printer 50×25 mm” or “Label printer 40×30 mm”. Each label carries the item’s name, price and barcode, and after that a handout is scanned at the front desk like any book.

### 3. Receiving and stock

When a new print run arrives, open “Receive goods”, scan the copies or search for the item, adjust the quantity, enter the unit cost if you want to track stock cost, pick the supplier if you like, then “Save goods receipt”. Stock rises at once. If pre-orders were waiting for this item, they become “Ready for pickup”, oldest first, and their numbers show under “Orders now ready for pickup”.

### 4. Free copies for a group’s students

Many teachers hand out a unit’s handout free to their group’s students. To organize that, turn on “Free copy for enrolled students” on the item and link it to a group, a subject, a grade or a teacher. Every student with a current enrollment in a group that matches everything you linked is entitled to one copy only. A “Books hand-over slip” with a line for the receiver’s signature prints when it is given, and a second free copy of the same item is refused.

### 5. Selling and handing out at the front desk

The staff member scans the student’s card and opens the “Books” tab:

1. “Free copies due” appear for the student; a tap adds one.
2. They scan the barcode of any other book the student buys, or search for it, and it is added at its price.
3. They choose the payment method, then “Collect and print”, or “Hand over and print” when every item is free.

The student gets the usual receipt listing each item and quantity, and the free copies print a “Books hand-over slip”. The amount pays for the books only: nothing is taken from it for older dues, and the student’s credit is never used to pay for books. That keeps handout money separate from group fees, and it is recorded in [Accounting](/features/accounting) under “Book and handout sales”.

### 6. Quick sale for non-students

Sometimes a parent or an outside student buys a review handout. Press “Quick sale” at the top of the reception screen, enter the buyer’s name and mobile number if you like (both optional), scan the items, then “Collect and print”. A sale receipt numbered from WS prints and shows in “Today’s summary”. There are no free copies in a quick sale.

### 7. Pre-ordering an item that is out of stock

When a handout runs out, do not send the student away: from the student’s page, under “Books”, “New order”, pick the items and quantities, then “Save the order”. When there is enough stock for the whole order, it is reserved at once and the order is “Ready for pickup”; otherwise it stays “Awaiting stock” until the stock rises, for example with a new delivery, and then becomes ready by itself. From the ready order’s page, “Notify: order ready” opens a WhatsApp chat with a ready message to the guardian’s mobile number. When the student comes in, press “Deliver”, and payment is collected then.

### 8. Returns

Open the order and press “Return”, pick the items and quantities, choose whether they go back to stock or are damaged, and write the reason. The value of the returned items becomes the student’s credit, which pays any open dues first; you can then give it back with “Refund”. In a quick sale the money goes straight back to the buyer, and a return receipt prints.

### 9. Counts and reports

- **Stock counts:** “New count”, enter the quantity actually on the shelf for each item, then “Post count”. Stock is set to the counted quantity.
- **Reports:** stock and its value, sales over a period, free copies per group, items below the reorder level and stock movements.
- **A “Low stock” notification** reaches whoever manages the stock when an item’s available quantity reaches its “Reorder level”, so you order the next print run before it runs out.

### Practical tips for organizing handouts

- **Record a handout before printing it,** so its labels print with the first run.
- **Set a reorder level** for each handout by the number of students in its groups, not one number for every item.
- **Link a free copy to the right group:** link it to a subject only, and every student in every group of that subject is entitled to it.
- **Check the free copies report** a week after handing out, to compare the copies given in each group with its members now.
- **Count your stock once a month,** because an early gap is easier to explain.

### Who does what?

Selling and handing out need the “Sell and hand over books” permission; collecting the price also needs the permission to collect payments, so without it a staff member hands out free copies only. With the default roles: the administrator does everything, the secretary sells and hands out, the assistant hands out free copies only, and the accountant handles returns and reports. Teachers see nothing of this section. Costs show only to those with the financial reports permission.

### What parents see

In the student and guardian portal, the “My books” tab: the orders with their items and status, such as “Ready for pickup at the center” and “Delivered”, and the free copies received. Prices show only if the center turns on “Show dues and receipts”.

The detailed steps are in [Books and handouts: items, barcodes and labels](/help/books/books-and-handouts), [Receiving goods, stock counts and book reports](/help/books/books-receiving-and-counts), [Books at the reception: sales and free copies](/help/books/books-at-the-reception) and [Book orders, returns and “My books” in the portal](/help/books/books-orders-and-returns), and setting up the printer and scanner in [Set up the reception screen](/help/reception/set-up-reception-screen). See [Books and handouts](/features/books), [The reception screen and receipts](/features/reception), [Payments](/features/payments), [Accounting](/features/accounting), [the guardian portal](/features/portal) and [Roles and permissions](/features/roles).

### Frequently asked questions

#### Do I need a scanner to sell books?

No. You can search for an item by name and add it; a scanner just makes it faster. On a device with a camera, “Scan with camera” on the reception screen reads the book’s barcode too. For handouts without a barcode, you print labels from the system.

#### Is a book’s price taken from the student’s credit?

No. The amount in the “Books” tab pays for the books only, and the student’s credit is never used for books.

#### Can a student collect their free copy twice?

No. A free copy is handed to each student once, with its own “Books hand-over slip”, and a second copy of the same item is refused. If the student returns it, they can receive it again.

#### What if an item runs out and a student wants it?

Place a pre-order from their page. It waits for the goods, then becomes “Ready for pickup”; “Notify: order ready” opens a ready WhatsApp message to the guardian, who also sees the order’s status in “My books”.
