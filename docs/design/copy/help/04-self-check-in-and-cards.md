---
slug: self-check-in-and-cards
category: attendance
title_ar: جهاز الحضور الذاتي وبطاقات الطلاب
title_en: The self check-in device and student cards
excerpt_ar: اطبع بطاقات الطلاب، وجهّز جهازًا عند الباب يمسح عليه الطالب بطاقته فيُسجَّل حضوره.
excerpt_en: Print student cards and set up a device at the door where students scan their card to check in.
---

## العربية

على كل بطاقة: شعار المركز واسمه، واسم الطالب، وكوده، وصفه الدراسي، ورمز QR، ورمز شريطي (Code 128). يحمل الرمزان كود الطالب فقط.
تُمسح البطاقة في كشف الحصة وعلى شاشة الاستقبال، ويمسحها الطالب بنفسه على جهاز الحضور الذاتي.

### 1. اطبع بطاقة الطالب

- **لطالب واحد:** صفحة الطالب ← «طباعة بطاقة الطالب».
- **لمجموعة كاملة:** صفحة المجموعة ← «طباعة بطاقات الطلاب» (الطلاب المشتركون حاليًا).

![صفحة الطالب: زر «طباعة بطاقة الطالب» بجوار اسمه وكوده](media:help.self-check-in-and-cards.step1.desk.ar "browser: الخطوة 1: «طباعة بطاقة الطالب» من صفحة الطالب")

### 2. اختر شكل الطباعة

تُفتح صفحة البطاقات في علامة تبويب جديدة. اختر:
- **«ورقة A4 (10 بطاقات)»** على طابعة عادية: في نافذة الطباعة اختر الحجم الفعلي (100%) والهوامش «بلا»، ثم قُصّ البطاقات على علامات القص. مقاس البطاقة 85.6 × 54 مم.
- **«بطاقة في كل صفحة»** على طابعة بطاقات PVC: اختر طابعة البطاقات، ومقاس الورق 85.6 × 54 مم، والهوامش «بلا».

![صفحة بطاقات الطلاب: «ورقة A4 (10 بطاقات)» أو «بطاقة في كل صفحة»، والبطاقات بشعار المركز ورمز QR ورمز شريطي وعلامات القص](media:help.self-check-in-and-cards.step2.desk.ar "browser: الخطوة 2: عشر بطاقات على ورقة A4")

> اطبع البطاقات من نافذة متصفح عادية، وليس من اختصار شاشة الاستقبال؛ فذلك الاختصار يطبع على طابعة الإيصالات مباشرة.

### جهاز الحضور الذاتي

جهاز عند الباب يعرض «امسح بطاقتك». يمسح الطالب بطاقته، فيرحّب به الجهاز باسمه ويُسجَّل حضوره في حصته الحالية. لا يعرض الجهاز أي مبالغ أو درجات. إن لم تكن للطالب حصة الآن، أو كانت البطاقة غير مسجلة، يظهر «راجع الاستقبال».

### 3. أنشئ حسابًا للجهاز

«إعدادات المركز» ← «المستخدمون» ← «مستخدم جديد». اكتب اسمًا واضحًا مثل «جهاز الحضور الذاتي — الباب الرئيسي»، ورقم محمول يدخل به الجهاز، واختر الدور «جهاز الحضور الذاتي» وحده، ثم اضغط «حفظ». هذا الحساب لا يفتح إلا صفحة الحضور الذاتي.

![نافذة «إضافة مستخدم»: اسم الجهاز، والدور «جهاز الحضور الذاتي» وحده من بين الأدوار](media:help.self-check-in-and-cards.step3.desk.ar "browser: الخطوة 3: حساب خاص بالجهاز")

### 4. اضبط مواعيد التسجيل

«إعدادات المركز» ← «الدراسة»:
- «الحضور الذاتي: قبل بدء الحصة بـ»: من 0 إلى 180 دقيقة (الافتراضي 30). يبقى التسجيل متاحًا حتى نهاية الحصة.
- «يُحتسب الطالب متأخرًا بعد»: عدد الدقائق من بداية الحصة.

![«إعدادات المركز» ← «الدراسة»: «الحضور الذاتي: قبل بدء الحصة بـ» و«يُحتسب الطالب متأخرًا بعد»](media:help.self-check-in-and-cards.step4.desk.ar "browser: الخطوة 4: متى يبدأ التسجيل ومتى يُحتسب التأخير")

### 5. جهّز الجهاز عند الباب

أي كمبيوتر أو جهاز لوحي بنظام Windows مع قارئ رموز USB. أنشئ مستخدم Windows عاديًا، ثم ضع في مجلد بدء التشغيل (`Win + R` ثم `shell:startup`) اختصارًا بالموقع:

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="C:\ECMS\kiosk" --kiosk --no-first-run --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0 https://<center>.ecms.tadreb.live/kiosk
```

ضع رابط مركزك مكان `<center>`، وافتحه أول مرة وسجّل الدخول بحساب الجهاز. يبقى الدخول محفوظًا، ويعرض الجهاز «امسح بطاقتك». ويمكنك بدلًا من ذلك استخدام «الوصول المعيّن» في Windows Pro (انظر دليل تجهيز شاشة الاستقبال).

![جهاز الحضور الذاتي عند الباب ينتظر: «امسح بطاقتك» تحت شعار المركز واسمه](media:help.self-check-in-and-cards.step5.desk.ar "browser: الخطوة 5: الجهاز جاهز عند الباب")

**للخروج:** اضغط مطولًا على الشعار ثلاث ثوانٍ، ثم أكّد؛ فيُسجَّل خروج الجهاز.

### حل المشكلات

| المشكلة | الحل |
|---|---|
| يطلب الجهاز تسجيل الدخول بعد كل تشغيل | استخدم طريقة الاختصار في مجلد بدء التشغيل بدلًا من «الوصول المعيّن». |
| يعرض الجهاز «راجع الاستقبال» | الكود غير مسجّل، أو الطالب مؤرشف أو غير مستمر، أو لا توجد له حصة الآن. راجع «الحضور الذاتي: قبل بدء الحصة بـ». |
| لا يُلتقط المسح | جرّب القارئ في «المفكرة»: يجب أن يظهر الكود ثم سطر جديد. فعّل إرسال Enter بعد المسح وعطّل وضع Alt في القارئ. |

تعرّف على [الحضور والحضور الذاتي](/features/attendance) في صفحة المزايا.

## English

Every card shows the center’s logo and name, the student’s name, code and grade, a QR code and a Code 128 barcode. Both codes hold the student code only.
The card is scanned on the session register and at the reception screen, and students scan it themselves on the self check-in device.

### 1. Print the student card

- **One student:** the student’s page → “Print student card”.
- **A whole group:** the group’s page → “Print student cards” (currently enrolled students).

![The student page: the Print student card button beside the student’s name and code](media:help.self-check-in-and-cards.step1.desk.en "browser: Step 1: “Print student card” on the student page")

### 2. Choose the print layout

The cards page opens in a new tab. Choose:
- **“A4 sheet (10 cards)”** on an office printer: in the print dialog choose actual size (100%) and margins “None”, then cut along the crop marks. Each card is 85.6 × 54 mm.
- **“One card per page”** on a PVC card printer: choose the card printer, paper size 85.6 × 54 mm and margins “None”.

![The student cards page: A4 sheet (10 cards) or one card per page, with cards carrying the logo, a QR code, a barcode and crop marks](media:help.self-check-in-and-cards.step2.desk.en "browser: Step 2: ten cards on an A4 sheet")

> Print cards from a normal browser window, not from the reception screen shortcut, which prints straight to the receipt printer.

### The self check-in device

A device at the door shows “Scan your card”. The student scans it, is greeted by name and is checked in to their current session. The device never shows amounts or marks. When the student has no session now, or the card is not registered, it shows “Please see the front desk”.

### 3. Create an account for the device

“Center settings” → “Users” → “New user”. Give it a clear name such as “Self check-in — main door” and a mobile number the device signs in with, choose the “Self check-in kiosk” role only, then press “Save”. This account can open only the self check-in page.

![The Add user window: the device’s name and the Self check-in kiosk role chosen alone among the roles](media:help.self-check-in-and-cards.step3.desk.en "browser: Step 3: an account of its own for the device")

### 4. Set the check-in window

“Center settings” → “Academic”:
- “Self check-in: before the session starts by”: 0 to 180 minutes (30 by default). Check-in stays open until the session ends.
- “Student is late after”: minutes from the start of the session.

![Center settings → Academic: Self check-in before the session starts by, and Student is late after](media:help.self-check-in-and-cards.step4.desk.en "browser: Step 4: when check-in opens and when a student counts as late")

### 5. Set up the device at the door

Any Windows computer or tablet with a USB scanner. Create a standard Windows user, then put a shortcut in its startup folder (`Win + R`, then `shell:startup`) with this target:

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="C:\ECMS\kiosk" --kiosk --no-first-run --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0 https://<center>.ecms.tadreb.live/kiosk
```

Put your center’s address in place of `<center>`, open it once and sign in with the device account; the sign-in is kept, and the device shows “Scan your card”. You can use Windows Pro “Assigned Access” instead (see the reception screen setup guide).

![The self check-in device at the door, waiting: Scan your card, under the center’s logo and name](media:help.self-check-in-and-cards.step5.desk.en "browser: Step 5: the device is ready at the door")

**To exit:** long-press the logo for three seconds and confirm; the device is signed out.

### Troubleshooting

| Problem | Fix |
|---|---|
| The device asks to sign in after every restart | Use the startup-folder shortcut instead of Assigned Access. |
| It shows “Please see the front desk” | The code is not registered, the student is archived or not active, or they have no session now. Check “Self check-in: before the session starts by”. |
| Scans are not picked up | Test the scanner in Notepad: the code should appear followed by a new line. Turn on the Enter suffix and turn off Alt mode on the scanner. |

Learn more about [attendance and self check-in](/features/attendance) on the features page.
