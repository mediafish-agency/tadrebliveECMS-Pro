---
slug: chart-of-accounts-and-journal
category: accounting
title_ar: شجرة الحسابات والقيود
title_en: The chart of accounts and journal entries
excerpt_ar: شجرة حسابات جاهزة على النمط المصري، وقيد مزدوج لكل عملية تلقائيًا، ومتى يصبح المستحق إيرادًا، والقيود اليدوية للمحاسب وعكسها.
excerpt_en: A ready Egyptian-style chart of accounts, a double entry for every operation, when a charge becomes revenue, and the accountant’s manual journals.
---

## العربية

يسجل النظام كل عملية مالية في المركز قيدًا مزدوجًا تلقائيًا: لكل قيد طرف مدين وطرف دائن متساويان. لا تُعدَّل القيود ولا تُحذف؛ ويُصحَّح الخطأ بإلغاء المستند نفسه، أو بقيد عكسي.

> **من يرى ماذا:** «شجرة الحسابات» و«القيود» لمن لديه صلاحية «عرض الحسابات والتقارير المالية»، وإضافة الحسابات والقيود اليدوية لمن لديه صلاحية «القيود اليدوية وشجرة الحسابات». في الأدوار الافتراضية: «المحاسب» و«مدير المركز».

### 1. شجرة الحسابات

افتح «الحسابات» ← «شجرة الحسابات». تبدأ بخمسة حسابات رئيسية: «الأصول»، و«الخصوم»، و«حقوق الملكية»، و«الإيرادات»، و«المصروفات»، وتحت كل منها حساباتها برقمها ورصيدها. من أهمها:
- «مدينون — الطلاب»: ما استحق على الطلاب ولم يُدفع.
- «أرصدة دائنة للطلاب (مقدمات)»: رصيد الطلاب، وما دفعوه مقدمًا عن مستحقات لم يحل موعدها.
- «مخزون الكتب والمذكرات» بتكلفتها، و«حساب وسيط استلام بضاعة» لما استُلم ولم يُدفع ثمنه بعد.
- «رسوم الدراسة»، و«رسوم التسجيل»، و«رسوم الحصص»، و«مبيعات الكتب والمذكرات»، و«إيرادات متنوعة».

لإضافة حساب: اضغط الحساب الرئيسي ثم «حساب فرعي»، واكتب الرقم والاسم بالعربية والإنجليزية، واختر إن كان خزينة أو بندًا للمصروفات أو للإيرادات. الحسابات الأساسية في النظام يمكن تغيير اسمها فقط، ولا تُحذف ولا تُنقل. والحساب الذي عليه قيود لا يُحذف: أرشفه بدلًا من ذلك.

![«شجرة الحسابات»: الحسابات الرئيسية وفروعها بأرقامها وأرصدتها، ومنها «مدينون — الطلاب» و«أرصدة دائنة للطلاب (مقدمات)»](media:help.chart-of-accounts-and-journal.step1.desk.ar "browser: الخطوة 1: «شجرة الحسابات»")

### 2. القيود التلقائية

| العملية | مدين | دائن |
|---|---|---|
| استحقاق رسوم الطالب في موعدها | مدينون — الطلاب | الإيراد حسب نوع الرسوم |
| إيصال تحصيل | الخزينة | أرصدة دائنة للطلاب |
| سداد مستحقات من رصيد الطالب | أرصدة دائنة للطلاب | مدينون — الطلاب |
| «استرداد» | أرصدة دائنة للطلاب | الخزينة |
| بيع كتاب أو تسليم نسخة مجانية | تكلفة الكتب المباعة أو نسخ مجانية | مخزون الكتب والمذكرات |
| استلام بضاعة | مخزون الكتب والمذكرات | حساب وسيط استلام بضاعة |
| مصروف | بند المصروف | الخزينة |
| إيراد متنوع | الخزينة | بند الإيراد |
| فرق الصندوق عند إغلاق الوردية | فروق الصندوق أو الصندوق | الصندوق أو فروق الصندوق |

وإلغاء إيصال أو استرداد أو مصروف يُسجَّل قيدًا عكسيًّا بتاريخ الإلغاء.

![قيد آلي لإيصال تحصيل: مدين صندوق الوردية، دائن أرصدة الطالب الدائنة، ورقم الإيصال](media:help.chart-of-accounts-and-journal.step2.desk.ar "browser: الخطوة 2: قيد آلي ومستنده")

### 3. متى يصبح المستحق إيرادًا

يصبح مستحق الطالب إيرادًا **في موعد استحقاقه**، لا عند إنشائه ولا عند دفعه. فإذا دفع الطالب شهرًا قادمًا مقدمًا بقي المبلغ في «أرصدة دائنة للطلاب (مقدمات)»، وفي موعد الاستحقاق يُسجَّل الإيراد ويُسدَّد من هذا الرصيد تلقائيًا.

### 4. «القيود»

افتح «الحسابات» ← «القيود» لترى كل قيد بتاريخه ونوعه ومستنده. اضغط القيد لترى سطوره، واضغط رقم المستند (إيصال، استرداد، مصروف…) لتفتحه.

![«القيود»: كل قيد بتاريخه ونوعه ومستنده ومبلغه](media:help.chart-of-accounts-and-journal.step4.desk.ar "browser: الخطوة 4: «القيود»")

### 5. القيد اليدوي

للمحاسب: «القيود» ← «قيد يدوي»، اكتب التاريخ والبيان، ثم السطور: لكل سطر حساب فرعي ومبلغ مدين أو دائن. لا يُحفظ القيد إلا إذا تساوى المدين والدائن. مثال: أخذ صاحب المركز 2000 جنيه من الخزينة: مدين «جاري المالك» 2000، دائن «الخزينة الرئيسية» 2000.

لا يُعدَّل القيد اليدوي بعد حفظه: لتصحيحه اضغط «عكس القيد» واكتب السبب، ثم سجّل القيد الصحيح.

![«قيد يدوي جديد»: مدين «جاري المالك» 2,000 ودائن «الخزينة الرئيسية» 2,000، والقيد متوازن](media:help.chart-of-accounts-and-journal.step5.desk.ar "browser: الخطوة 5: القيد متوازن، ثم «ترحيل القيد»")

### 6. الفترات المغلقة

إذا أُغلقت فترة محاسبية لا يُسجَّل فيها شيء: يُرفض القيد اليدوي أو المصروف بتاريخ داخلها، ويُسجَّل أي قيد تلقائي متأخر في أول يوم بعدها. ويغلقها المالك أو «مدير المركز» من [إقفال الفترة](/help/accounting/period-lock-and-opening-balances).

## English

The system records every money operation of the center as a double entry automatically: each entry has equal debit and credit sides. Entries are never edited or deleted; a mistake is corrected by voiding the document itself, or by a reversing entry.

> **Who sees what:** the “Chart of accounts” and “Journal entries” need the “View accounts and financial reports” permission; adding accounts and manual journals the “Manual journals and the chart of accounts” permission. In the default roles: the Accountant and the Administrator.

### 1. The chart of accounts

Open “Finance” → “Chart of accounts”. It starts with five headings: “Assets”, “Liabilities”, “Equity”, “Revenue” and “Expenses”, each with its accounts, their codes and balances. Among the most used:
- “Receivables — students”: what students owe and have not paid.
- “Student credit (advances)”: the students’ credit, and what they paid ahead for charges not due yet.
- “Books and handouts stock” at cost, and “Goods received not billed” for what was received and not paid for yet.
- “Tuition fees”, “Registration fees”, “Session fees”, “Book and handout sales” and “Other income”.

To add an account: press the heading, then “Sub-account”, enter the code and the Arabic and English names, and choose whether it is a treasury or an expense or income category. The system’s own accounts can only be renamed; they are never deleted or moved. An account with entries cannot be deleted: archive it instead.

![The chart of accounts: headings and accounts with their codes and balances, including students’ receivables and students’ credit](media:help.chart-of-accounts-and-journal.step1.desk.en "browser: Step 1: the chart of accounts")

### 2. Automatic entries

| Operation | Debit | Credit |
|---|---|---|
| A student’s charge falls due | Receivables — students | The revenue of the charge’s kind |
| A receipt | The treasury | Student credit |
| Dues paid from the student’s credit | Student credit | Receivables — students |
| A “Refund” | Student credit | The treasury |
| A book sold or a free copy handed over | Cost of books sold or Free copies | Books and handouts stock |
| Goods received | Books and handouts stock | Goods received not billed |
| An expense | The expense category | The treasury |
| Other income | The treasury | The income category |
| The drawer’s difference when a shift closes | Cash over / short or the drawer | The drawer or Cash over / short |

Voiding a receipt, a refund or an expense records a reversing entry dated the day of the void.

![The automatic entry of a receipt: debit the shift’s drawer, credit the student’s credit, and the receipt number](media:help.chart-of-accounts-and-journal.step2.desk.en "browser: Step 2: an automatic entry and its document")

### 3. When a charge becomes revenue

A student’s charge becomes revenue **on its due date**, not when it is created or paid. If a student pays a coming month ahead, the money stays in “Student credit (advances)”; on the due date the revenue is recorded and paid from that credit automatically.

### 4. “Journal entries”

Open “Finance” → “Journal entries” to see every entry with its date, kind and document. Press an entry to see its lines, and the document’s number (receipt, refund, expense…) to open it.

![The “Journal entries”: every entry with its date, kind, document and amount](media:help.chart-of-accounts-and-journal.step4.desk.en "browser: Step 4: the journal entries")

### 5. A manual journal

For the accountant: “Journal entries” → “Manual journal”: enter the date and the description, then the lines: each line a sub-account and a debit or a credit amount. The entry is saved only when debits equal credits. Example: the owner took 2,000 pounds from the treasury: debit “Owner’s current account” 2,000, credit “Main treasury” 2,000.

A manual journal is never edited after it is saved: to correct it, press “Reverse the entry” and give the reason, then record the right one.

![“New manual journal”: debit the owner’s current account 2,000, credit the “Main treasury” 2,000, in balance](media:help.chart-of-accounts-and-journal.step5.desk.en "browser: Step 5: in balance, then “Post the entry”")

### 6. Closed periods

Once an accounting period is closed nothing is recorded in it: a manual journal or an expense dated inside it is refused, and any late automatic entry is recorded on the first day after it. The owner or the Administrator locks it under [the period lock](/help/accounting/period-lock-and-opening-balances).
