---
slug: vendor-payments
category: accounting
title_ar: سداد الموردين
title_en: Vendor payments
excerpt_ar: السداد من خزينة أو وردية أو «جاري المالك»، وتوزيعه على الفواتير بدءًا بالأقدم أو يدويًا، والدفعات المقدمة، وإلغاء السداد.
excerpt_en: Pay from a treasury, a shift or the owner’s current account, allocate oldest first or by hand, and handle advances and voids.
---

## العربية

من «الحسابات» ← «الموردون وفواتيرهم» اضغط «سداد مورد»، أو اضغطه في صفحة المورد. وتجد كل ما سُدد في «سداد الموردين».

> **من يسدد:** في الأدوار الجاهزة المالك و«مدير المركز» و«المحاسب»، ولا يسدد «السكرتير». وإذا منحت دورًا هذه الصلاحية دون «التحويل بين الخزائن» أو «اعتماد المصروفات»، فإنه يسدد من صندوق ورديته المفتوحة فقط، بتاريخ اليوم.

### 1. من أين تسدد

اختر المورد واكتب «المبلغ»، ثم «صُرف من»: أي خزينة نشطة، أو «صندوق ورديتي، أو الخزينة الرئيسية» وهو الاختيار الأول. واكتب «التاريخ» (اليوم أو قبله، خارج أي فترة مغلقة)، و«رقم الشيك أو التحويل» و«ملاحظة» إن شئت، ثم «تسجيل السداد». ولا يمكن السداد من صندوق تحسبه وردية مفتوحة لموظف آخر.

![«سداد مورد»: المبلغ والخزينة ورقم التحويل، وتوزيعه تلقائيًا على فواتير المورد بدءًا بالأقدم](media:help.vendor-payments.step1.desk.ar "browser: الخطوة 1: المبلغ و«صُرف من»")

### 2. سدّده المالك بنفسه

إذا دفع المالك من جيبه، اختر «جاري المالك (سدّده المالك بنفسه)»، فلا تخرج نقدية من أي خزينة، ويُقيَّد المبلغ في «جاري المالك». وهذا الاختيار للمالك ولمن يعتمد المصروفات فقط.

![«سداد مورد» من «جاري المالك»: سدّده المالك بنفسه فلا تخرج نقدية من أي خزينة](media:help.vendor-payments.step2.desk.ar "browser: الخطوة 2: «جاري المالك»")

### 3. التوزيع على الفواتير

يبدأ «التوزيع على الفواتير» على «تلقائي (الأقدم أولًا)»: بأقدم تاريخ استحقاق، فيغطي الفاتورة كلها أو جزءًا منها، ويبقى الباقي مفتوحًا. وللتوزيع يدويًا أغلق «تلقائي» واكتب مبلغًا لكل فاتورة: لا يتجاوز المتبقي عليها، ولا يتجاوز مجموعها مبلغ السداد.

![التوزيع يدويًا: «تلقائي (الأقدم أولًا)» مغلق، ومبلغ لكل فاتورة](media:help.vendor-payments.step3.desk.ar "browser: الخطوة 3: التوزيع يدويًا")

### 4. السداد من الوردية

إذا كانت لك وردية مفتوحة وتركت «صندوق ورديتي، أو الخزينة الرئيسية»، يخرج المبلغ من صندوق ورديتك. ويظهر في «تقرير الوردية» في بند «سداد الموردين»، وتنقص به النقدية المتوقعة. وسداد المورد ليس مصروفًا، فلا يُحسب في «حد المصروفات اليومي لكل كاشير».

![تقرير الوردية: «سداد الموردين» بين بنود النقدية حتى النقدية المتوقعة](media:help.vendor-payments.step4.desk.ar "browser: الخطوة 4: «سداد الموردين» في تقرير الوردية")

### 5. الدفعة المقدمة

ما يزيد على المتبقي من الفواتير يبقى دفعة مقدمة للمورد، ويقوله النموذج قبل الحفظ: «يبقى دفعة مقدمة للمورد». وإذا لم تكن للمورد فواتير مفتوحة، يصبح المبلغ كله دفعة مقدمة. ورصيد المورد عندئذٍ سالب.

![مبلغ أكبر من المتبقي: «يبقى دفعة مقدمة للمورد»](media:help.vendor-payments.step5.desk.ar "browser: الخطوة 5: ما يزيد يبقى دفعة مقدمة")

### 6. خصم الدفعة المقدمة

تخصم الفاتورة الجديدة دفعات المورد تلقائيًا، الأقدم أولًا. وإذا بقيت دفعة مقدمة وللمورد فاتورة مفتوحة، فستجد في صفحة المورد «خصمها من الفواتير المفتوحة». ولا يسجّل الخصم قيدًا جديدًا، لأن الفواتير والدفعات في الحساب نفسه.

![صفحة مورد لديه دفعة مقدمة وفاتورة مفتوحة: «خصمها من الفواتير المفتوحة»](media:help.vendor-payments.step6.desk.ar "browser: الخطوة 6: «خصمها من الفواتير المفتوحة»")

### 7. إلغاء السداد

افتح السداد من «سداد الموردين»، واضغط «إلغاء» واكتب السبب. يُسجَّل قيد عكسي بتاريخ اليوم، وتعود الفواتير التي سددها مفتوحة. ويعود المبلغ إلى الخزينة التي خرج منها. أما نقدية الصندوق فتعود إلى الوردية نفسها إن كانت مفتوحة، وإلا إلى ورديتك المفتوحة، وإلا إلى الخزينة الرئيسية؛ وسداد «جاري المالك» يعود إلى «جاري المالك».

![إلغاء سداد من «جاري المالك»: يعود المبلغ إلى «جاري المالك»، وتعود الفواتير التي سددها مفتوحة](media:help.vendor-payments.step7.desk.ar "browser: الخطوة 7: «إلغاء» السداد")

سجّل الفواتير أولًا كما في [الموردون وفواتيرهم](/help/accounting/vendors-and-bills)، وتابع ما تبقى في [أعمار الديون والميزانية](/help/accounting/aging-and-balance-sheet).

## English

Under “Finance” → “Vendors and bills” press “Pay a vendor”, or press it on the vendor’s page. Everything paid is listed under “Vendor payments”.

> **Who pays:** in the ready-made roles, the owner, the Administrator and the Accountant; the Secretary does not. A role you give this permission without “Transfers between treasuries” or “Approve expenses” pays from its own open shift’s drawer only, dated today.

### 1. Where you pay from

Choose the vendor and enter the “Amount”, then “Paid from”: any active treasury, or “My shift’s drawer, else the main treasury”, the first choice. Enter the “Date” (today or earlier, outside any locked period), and the “Cheque or transfer #” and a “Note” if you like, then press “Record the payment”. A drawer counted by another user’s open shift is refused.

![Pay a vendor: the amount, the treasury and the transfer number, allocated automatically to the vendor’s bills oldest first](media:help.vendor-payments.step1.desk.en "browser: Step 1: the amount and “Paid from”")

### 2. The owner paid it himself

When the owner paid out of his own pocket, choose “Owner’s current account (the owner paid it)”: no treasury’s cash leaves, and the amount goes to the owner’s current account. This choice is for the owner and whoever approves expenses only.

![A vendor payment from the owner’s current account: the owner paid it himself, so no treasury’s cash leaves](media:help.vendor-payments.step2.desk.en "browser: Step 2: the owner’s current account")

### 3. Allocating to bills

“Allocation to bills” starts on “Automatic (oldest first)”: the earliest due date first, covering a bill in whole or in part, and the rest stays open. To allocate by hand, turn “Automatic” off and enter an amount for each bill: at most what is left on it, and all of them at most the payment.

![A manual allocation: “Automatic (oldest first)” off, an amount for each bill](media:help.vendor-payments.step3.desk.en "browser: Step 3: allocating by hand")

### 4. Paying from a shift

With a shift of yours open and “My shift’s drawer, else the main treasury” left chosen, the amount leaves your shift’s drawer. It shows in the shift report as “Vendor payments” and lowers the expected cash. A vendor payment is not an expense, so it does not count toward the “Daily expense limit per cashier”.

![The shift report: vendor payments among the cash lines up to the expected cash](media:help.vendor-payments.step4.desk.en "browser: Step 4: “Vendor payments” in the shift report")

### 5. An advance

What exceeds the bills’ open amounts stays as the vendor’s advance, and the form says so before you save: “Left as an advance to the vendor”. When the vendor has no open bills, the whole amount becomes an advance. The vendor’s balance is then negative.

![More than is left to pay: “Left as an advance to the vendor”](media:help.vendor-payments.step5.desk.en "browser: Step 5: the excess stays as an advance")

### 6. Applying an advance

A new bill takes the vendor’s advances automatically, oldest first. When an advance remains and the vendor has an open bill, the vendor’s page offers “Apply it to the open bills”. Applying it posts no new entry, since bills and advances sit on the same account.

![A vendor holding an advance with an open bill: “Apply it to the open bills”](media:help.vendor-payments.step6.desk.en "browser: Step 6: “Apply it to the open bills”")

### 7. Voiding a payment

Open the payment from “Vendor payments”, press “Void” and give the reason. A reversal is posted today and the bills it paid reopen. The amount goes back to the treasury it left. A drawer’s cash goes back into the same shift while it is open, else your open shift, else the main treasury; a payment from the owner’s current account goes back there.

![Voiding a payment from the owner’s current account: the amount goes back there and the bills it paid reopen](media:help.vendor-payments.step7.desk.en "browser: Step 7: “Void” the payment")

Record the bills first as in [Vendors and their bills](/help/accounting/vendors-and-bills), and follow what is left in [Aging and the balance sheet](/help/accounting/aging-and-balance-sheet).
