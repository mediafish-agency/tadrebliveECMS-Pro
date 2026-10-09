---
slug: set-up-reception-screen
category: reception
title_ar: تجهيز شاشة الاستقبال والطابعة الحرارية وقارئ الرموز
title_en: Set up the reception screen, thermal printer and scanner
seo_title_ar: تجهيز شاشة الاستقبال والطابعة وقارئ الرموز
seo_title_en: Set up the reception screen, printer and scanner
excerpt_ar: اختصار Chrome بملء الشاشة والطباعة الصامتة، وضبط طابعة الإيصالات وقارئ الرموز، وحساب لكل جهاز.
excerpt_en: A full-screen Chrome shortcut with silent printing, the receipt printer and scanner settings, and an account per device.
---

## العربية

دليل مختصر لموظف الاستقبال وصاحب المركز: الأجهزة، واختصار الشاشة، والطابعة، وقارئ الرموز.

### ما تحتاجه

| الجهاز | الاستخدام |
|---|---|
| كمبيوتر بنظام Windows 10 أو 11 (شاشة لمس اختيارية) | شاشة الاستقبال |
| طابعة إيصالات حرارية 80 مم أو 58 مم (USB) | إيصالات التحصيل و«ملخص اليوم» |
| قارئ رموز USB يعمل كلوحة مفاتيح ويقرأ Code 128 ورمز QR | مسح بطاقة الطالب |

### ١. حساب لكل جهاز

أنشئ لكل شاشة استقبال حساب الموظف الذي يعمل عليها («إعدادات المركز» ← «المستخدمون»). تظهر له الأقسام التي تسمح بها صلاحياته: «تحصيل»، و«الحضور»، و«التسميع والواجب»، و«الاختبارات».

### ٢. اختصار شاشة الاستقبال (Google Chrome)

1. أنشئ المجلد `C:\ECMS\pos`.
2. انقر بزر الفأرة الأيمن على سطح المكتب ← «جديد» ← «اختصار»، والصق السطر التالي بعد أن تضع رابط مركزك مكان `<center>`:

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="C:\ECMS\pos" --kiosk --kiosk-printing --no-first-run --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0 https://<center>.ecms.tadreb.live/pos
```

3. سمِّ الاختصار «شاشة الاستقبال»، وافتحه، وسجّل الدخول بحساب الاستقبال. يبقى الدخول محفوظًا.

- `--kiosk` يفتح الشاشة بملء الشاشة، و`--kiosk-printing` يطبع الإيصال مباشرة دون نافذة الطباعة.
- للخروج اضغط `Alt + F4`. ولا تستخدم هذا الاختصار للتصفح العادي أو لطباعة البطاقات.
- إن كانت نافذة Chrome بالملف نفسه مفتوحة من قبل، فأغلقها أولًا؛ لأن Chrome يتجاهل خيارات الاختصار عندئذ.

### ٣. طابعة الإيصالات

1. ثبّت برنامج تشغيل الطابعة، واضبط مقاس الورق على عرض اللفة.
2. اجعلها الطابعة الافتراضية في Windows، وأوقف «السماح لـ Windows بإدارة الطابعة الافتراضية».
3. في النظام: «إعدادات المركز» ← «المالية» ← «مقاس ورق الإيصال»: «حراري 80 مم» أو «حراري 58 مم».
4. اطبع إيصالًا واحدًا يدويًا من الملف نفسه دون `--kiosk --kiosk-printing`: الهوامش «بلا»، والمقياس 100%، دون الرؤوس والتذييلات. يحفظ Chrome هذه الاختيارات للطباعة الصامتة.

### ٤. قارئ الرموز

- وضع لوحة المفاتيح USB (HID)، مع إرسال Enter بعد كل مسح، وتعطيل وضع Alt.
- يُفضَّل أن تكون لغة لوحة المفاتيح الإنجليزية، وتعمل الشاشة مع العربية أيضًا.
- جرّبه في «المفكرة»: يظهر الكود ثم سطر جديد. وإن كان القارئ بطيئًا، فزِد «الفاصل بين ضغطات قارئ البطاقات» من «إعدادات الجهاز».

### إعدادات الجهاز

من زر الإعدادات في شاشة الاستقبال («إعدادات الجهاز»)، وتُحفظ على هذا الجهاز فقط: «طباعة الإيصال تلقائيًا بعد التحصيل»، و«صوت عند المسح والتحصيل»، و«ملء الشاشة تلقائيًا عند فتح الشاشة»، ومسح الشاشة بعد التحصيل أو عند عدم الاستخدام.

## English

A short guide for front-desk staff and center owners: the hardware, the screen shortcut, the printer and the scanner.

### What you need

| Device | Use |
|---|---|
| A Windows 10 or 11 computer (touch screen optional) | The reception screen |
| An 80 mm or 58 mm thermal receipt printer (USB) | Payment receipts and “Today’s summary” |
| A USB scanner in keyboard mode that reads Code 128 and QR | Scanning student cards |

### 1. One account per device

Give each reception screen the account of the person working on it (“Center settings” → “Users”). They see the tabs their permissions allow: “Collect”, “Attendance”, “Recitation & homework” and “Exams”.

### 2. The reception screen shortcut (Google Chrome)

1. Create the folder `C:\ECMS\pos`.
2. Right-click the desktop → “New” → “Shortcut”, and paste this line with your center’s address in place of `<center>`:

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="C:\ECMS\pos" --kiosk --kiosk-printing --no-first-run --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0 https://<center>.ecms.tadreb.live/pos
```

3. Name it “Reception screen”, open it and sign in with the reception account; the sign-in is kept.

- `--kiosk` opens full screen, and `--kiosk-printing` prints receipts with no print dialog.
- Exit with `Alt + F4`. Never use this shortcut for normal browsing or for printing cards.
- If a Chrome window with the same profile is already open, close it first; Chrome ignores the shortcut’s options otherwise.

### 3. The receipt printer

1. Install the printer driver and set the paper size to the roll width.
2. Make it the default Windows printer and turn off “Let Windows manage my default printer”.
3. In the system: “Center settings” → “Finance” → “Receipt paper”: “Thermal 80 mm” or “Thermal 58 mm”.
4. Print one receipt by hand from the same profile without `--kiosk --kiosk-printing`: margins “None”, scale 100%, no headers and footers. Chrome keeps these choices for silent printing.

### 4. The scanner

- USB keyboard (HID) mode, Enter sent after every scan, Alt mode off.
- An English keyboard layout is best; the screen also works with Arabic.
- Test it in Notepad: the code appears, then a new line. For a slow scanner, raise “Gap between card-reader keystrokes” in “Device settings”.

### Device settings

From the settings button on the reception screen (“Device settings”), stored on this device only: “Print the receipt right after collecting”, “Sound on scan and payment”, “Full screen automatically when the screen opens”, and clearing the screen after a payment or when idle.
