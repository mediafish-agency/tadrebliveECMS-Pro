---
slug: period-lock-and-opening-balances
category: accounting
title_ar: إقفال الفترة والأرصدة الافتتاحية
title_en: The period lock and opening balances
excerpt_ar: من يغلق الفترة، وما يُرفض وما يُرحَّل بعدها، وفتحها بسبب، وما يأخذه معالج الأرصدة الافتتاحية وما يتركه لخطوة «بدء الحسابات» وللسجلات.
excerpt_en: Who locks a period, what is refused and what moves, reopening with a reason, and what the opening wizard takes and leaves to the go-live step and the records.
---

## العربية

بعد مراجعة شهر، أغلقه حتى لا يتغير ما فيه. وإذا كان للمركز ما له وما عليه قبل بدء حساباته، فسجّله في «الأرصدة الافتتاحية». ويتم كلاهما بعد «بدء الحسابات».

> **من يفعل ماذا:** إغلاق الفترة للمالك و«مدير المركز» في الأدوار الجاهزة، ولا يملكه «المحاسب» إلا إذا منحته «إقفال الفترات المحاسبية». وفتح فترة مغلقة للمالك وحده. و«الأرصدة الافتتاحية» لمن لديه «القيود اليدوية وشجرة الحسابات».

### 1. أغلق الفترة

افتح «الحسابات» ← «إقفال الفترة». في «إقفال حتى تاريخ» يقترح النظام آخر يوم في الشهر الماضي، والتاريخ لا بد أن يكون قبل اليوم. وقبل الحفظ تعرض الصفحة ما يتركه هذا التاريخ خلفه: المصروفات في انتظار الاعتماد، والعمليات التي تنتظر الترحيل، والورديات المفتوحة منذ الفترة، وآخر مطابقة للحسابات.

![«إقفال الفترة»: الفترة مغلقة حتى آخر الشهر الماضي، و«تاريخ الإقفال»، وما يتركه خلفه من مصروفات منتظرة وورديات مفتوحة، و«سجل الإقفال»](media:help.period-lock-and-opening-balances.step1.desk.ar "browser: الخطوة 1: التاريخ وما يتركه خلفه")

### 2. أكّد

اضغط «إقفال حتى هذا التاريخ» ثم أكّد. يرحّل النظام أولًا العمليات المنتظرة، ويرفض الإغلاق إذا بقي منها ما هو بتاريخ في الفترة. ولا تتغير تواريخ المستندات المسجلة من قبل.

![تأكيد إغلاق الفترة: لن يُسجَّل بعد ذلك أي مستند بتاريخ في هذه الفترة](media:help.period-lock-and-opening-balances.step2.desk.ar "browser: الخطوة 2: التأكيد")

### ما يحدث بعد إغلاق الفترة

- **يُرفض** ما تكتب أنت تاريخه داخل الفترة: المصروفات والإيرادات المتنوعة والتحويلات والقيود اليدوية وفواتير الموردين وسدادهم والأرصدة الافتتاحية. وتظهر الرسالة «هذه الفترة مغلقة».
- **يُسجَّل في أول يوم مفتوح** ما يتولد تلقائيًا بتاريخ داخل الفترة، مثل إيصال بتاريخ قديم، أو مصروف قديم اعتمدته الآن.
- **يُسجَّل اليوم** قيد إلغاء مستند قديم، مثل فاتورة مورد في الفترة المغلقة.

### 3. فتح فترة مغلقة

يرى المالك وحده «فتح فترة مغلقة». اختر تاريخ إقفال أقدم، أو اتركه فارغًا ثم «إلغاء الإقفال»، واكتب السبب. ويُسجَّل كل إغلاق وفتح وسببه ومن قام به في «سجل الإقفال». ولتصحيح صغير يكفي غالبًا قيد في الفترة المفتوحة، فاستشر محاسبك.

![«فتح فترة مغلقة» لصاحب المركز: تاريخ أقدم أو تركه فارغًا، والسبب، و«سجل الإقفال»](media:help.period-lock-and-opening-balances.step3.desk.ar "browser: الخطوة 3: «فتح فترة مغلقة»")

### 4. الأرصدة الافتتاحية

افتح «الحسابات» ← «الأرصدة الافتتاحية». «تاريخ الأرصدة» يبدأ باليوم السابق لـ«بدء الحسابات»، ولا يقع في فترة مغلقة. ثم:

- **«أرصدة الموردين»:** لكل مورد «المستحق له» و«تاريخ الاستحقاق». يصبح كل رصيد فاتورة افتتاحية تُسدَّد وتظهر في أعمار الديون مثل أي فاتورة.
- **«حسابات أخرى»:** الأصول الثابتة والعهد والمصروفات المستحقة ورأس المال وغيرها، بمبلغ مدين أو دائن لكل سطر.
- يذهب الفرق كله إلى حساب «أرصدة افتتاحية»، وتعرضه الصفحة قبل «تسجيل الأرصدة».

![«الأرصدة الافتتاحية»: رصيد مورد يصبح فاتورة افتتاحية، وأصل ثابت ورأس مال، والفرق على «أرصدة افتتاحية»](media:help.period-lock-and-opening-balances.step4.desk.ar "browser: الخطوة 4: الموردون والحسابات الأخرى والفرق")

> **ما لا يدخل هنا:** أرصدة الخزائن تُكتب في «بدء الحسابات» ولا تُكتب مرتين. وأرصدة الطلاب والمخزون تأتي من سجلاتها. وإذا كانت لدى مورد دفعة مقدمة عند البدء، فاكتبها سطرًا في أصل مثل «عُهد وسلف»، لأن رصيد المورد هنا لما على المركز فقط.

### 5. أذون الاستلام التي بلا فاتورة

رصيد المورد في كشفه يشمل غالبًا بضاعة استلمتها. لذلك إذا كانت للمورد أذون استلام بلا فاتورة بتاريخ الأرصدة أو قبله، ينبهك النظام تحت صفه ويرفض رصيده. سجّل فواتير تلك الأذون أولًا، ثم اكتب رصيده بعد خصم قيمتها، حتى لا يُحسب الدين مرتين.

![مورد له أذون استلام بلا فاتورة: يطلب النظام تسجيل فواتيرها أولًا، ثم رصيده بعد خصم قيمتها](media:help.period-lock-and-opening-balances.step5.desk.ar "browser: الخطوة 5: تنبيه أذون الاستلام")

### 6. ما سُجل من قبل

تجد كل تسجيل في «الأرصدة المسجلة من قبل». ولا يُعدَّل بعد حفظه: يُصحَّح سطر خطأ بقيد يدوي، ورصيد مورد خطأ بإلغاء فاتورته الافتتاحية.

![«الأرصدة المسجلة من قبل»: كل تسجيل بتاريخه وبيانه وفواتير الموردين](media:help.period-lock-and-opening-balances.step6.desk.ar "browser: الخطوة 6: «الأرصدة المسجلة من قبل»")

## English

After reviewing a month, lock it so nothing in it changes. And if the center owed and owned things before its accounting started, record them under “Opening balances”. Both work once “Start accounting” is done.

> **Who does what:** locking belongs to the owner and the Administrator in the ready-made roles; the Accountant does not hold it unless you grant “Lock accounting periods”. Reopening a locked period is the owner’s alone. “Opening balances” is for whoever has “Manual journals and the chart of accounts”.

### 1. Lock the period

Open “Finance” → “Period lock”. Under “Lock up to a date” the system suggests the last day of last month, and the date must be before today. Before you save, the page shows what the date leaves behind: expenses awaiting approval, postings waiting, shifts open since the period and the last reconciliation.

![The period lock: locked until the end of last month, the lock date, what it leaves behind (expenses waiting, open shifts), and the lock history](media:help.period-lock-and-opening-balances.step1.desk.en "browser: Step 1: the date and what it leaves behind")

### 2. Confirm

Press “Lock up to this date” and confirm. The system first posts what is waiting, and refuses the lock while anything dated in the period remains. The dates of documents already recorded do not change.

![Confirming the lock: no document dated in this period can be recorded afterwards](media:help.period-lock-and-opening-balances.step2.desk.en "browser: Step 2: the confirmation")

### What happens after a lock

- **Refused:** whatever you date inside the period yourself: expenses, other income, transfers, manual journals, vendor bills and payments, and opening balances. The message is “This period is locked”.
- **Posted on the first open day:** what is generated automatically with a date inside the period, such as a receipt with an old date, or an old expense you approve now.
- **Posted today:** the reversal of an older document’s void, such as a vendor bill in the locked period.

### 3. Reopening a locked period

Only the owner sees “Reopen a locked period”. Choose an earlier lock date, or leave it empty and press “Clear the lock”, and give the reason. Every lock and reopening, its reason and who did it, goes into the “Lock history”. For a small correction, an entry in the open period is often enough, so ask your accountant.

![Reopening a locked period, for the owner: an earlier date or none, the reason, and the lock history](media:help.period-lock-and-opening-balances.step3.desk.en "browser: Step 3: “Reopen a locked period”")

### 4. Opening balances

Open “Finance” → “Opening balances”. The “Balances date” starts on the day before “Start accounting” and cannot be in a locked period. Then:

- **“Vendors’ balances”:** for each vendor, “Owed to it” and a “Due date”. Each balance becomes an opening bill, paid and aged like any bill.
- **“Other accounts”:** fixed assets, custody, accrued expenses, capital and the like, with a debit or a credit on each line.
- The whole difference goes to the “Opening balances” account, and the page shows it before “Record the balances”.

![Opening balances: a vendor’s balance that becomes an opening bill, a fixed asset and capital, the difference on “Opening balances”](media:help.period-lock-and-opening-balances.step4.desk.en "browser: Step 4: vendors, other accounts and the difference")

> **What does not go here:** treasuries are entered at “Start accounting”, never twice. Students’ and stock balances come from their records. An advance a vendor held at the start goes on a line of an asset such as “Custody and advances”, since a vendor’s balance here is only what the center owes.

### 5. Goods receipts without a bill

A vendor’s statement balance usually includes goods you received. So when a vendor has goods receipts without a bill dated on or before the balances’ date, the system warns you under its row and refuses its balance. Record those receipts’ bills first, then enter its balance less their value, so the debt is not counted twice.

![A vendor with goods receipts not billed: the system asks for their bills first, then its balance less their value](media:help.period-lock-and-opening-balances.step5.desk.en "browser: Step 5: the receipts’ warning")

### 6. What was recorded

Each run is listed under “Balances recorded before”. It is not edited afterwards: a wrong line is corrected with a manual journal, and a wrong vendor balance by voiding its opening bill.

![Balances recorded before: each run with its date, memo and vendor bills](media:help.period-lock-and-opening-balances.step6.desk.en "browser: Step 6: “Balances recorded before”")
