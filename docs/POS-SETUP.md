# تجهيز شاشة الاستقبال وجهاز الحضور الذاتي

دليل تجهيز أجهزة المركز لثلاثة استخدامات:

- **شاشة الاستقبال** (`/pos`): يمسح الموظف بطاقة الطالب، ثم يحصّل المبلغ ويطبع الإيصال، ويسجّل الحضور والتسميع والواجب ودرجات الاختبارات.
- **جهاز الحضور الذاتي** (`/kiosk`): يمسح الطالب بطاقته عند الباب، فيُسجَّل حضوره في حصته. لا يعرض أي مبالغ أو درجات. يفتحه المالك ومدير المركز (وأي دور مُنح صلاحية «تسجيل الحضور الذاتي») من القائمة: «الحضور الذاتي».
- **ملء الشاشة تلقائيًا:** تفتح «شاشة الاستقبال» و«الحضور الذاتي» في وضع ملء الشاشة؛ إذا فُتحت مباشرةً (رابط محفوظ أو بعد تحديث الصفحة) فأول لمسة أو أول مسح للبطاقة يكفي. في «شاشة الاستقبال» يمكن إيقاف ذلك من «إعدادات الجهاز». ويبقى اختصار المتصفح بوضع `--kiosk` (أدناه) الأفضل لأنه يمنع الخروج من ملء الشاشة.
- **طباعة بطاقة الطالب** (`/print/cards`): من صفحة الطالب أو المجموعة.

الملخص الإنجليزي في آخر الملف (English summary at the end).

## ١. ما تحتاجه

| الجهاز | الاستخدام |
|---|---|
| كمبيوتر بنظام Windows 10 أو 11 (شاشة لمس اختيارية) | شاشة الاستقبال |
| طابعة إيصالات حرارية 80 مم أو 58 مم (USB) | إيصالات التحصيل و«ملخص اليوم» |
| قارئ رموز USB يعمل كلوحة مفاتيح (HID) ويقرأ Code 128 ورمز QR | مسح بطاقة الطالب |
| كمبيوتر أو جهاز لوحي بنظام Windows عند الباب، مع قارئ آخر (اختياري) | جهاز الحضور الذاتي |
| طابعة عادية (ليزر أو حبر) أو طابعة بطاقات PVC | طباعة بطاقات الطلاب |

ويحتاج كل جهاز إلى حساب مستخدم خاص به في النظام (انظر البند ٥).

## ٢. اختصار شاشة الاستقبال (Google Chrome)

تعمل شاشة الاستقبال في نافذة Chrome كاملة الشاشة، ولها ملف تعريف (Profile) خاص بها، وتطبع الإيصال مباشرة على الطابعة الافتراضية دون أن تظهر نافذة الطباعة.

1. أنشئ المجلد `C:\ECMS\pos`.
2. انقر بزر الفأرة الأيمن على سطح المكتب، واختر «جديد» ← «اختصار».
3. الصق في خانة الموقع السطر التالي، بعد أن تضع رابط مركزك مكان `<center>`:

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="C:\ECMS\pos" --kiosk --kiosk-printing --no-first-run --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0 https://<center>.ecms.tadreb.live/pos
```

4. سمِّ الاختصار «شاشة الاستقبال».
5. افتحه أول مرة، وسجّل الدخول بحساب الاستقبال. يبقى الدخول محفوظًا في ملف التعريف `C:\ECMS\pos`.

| الخيار | وظيفته |
|---|---|
| `--user-data-dir="C:\ECMS\pos"` | ملف تعريف مستقل لشاشة الاستقبال، لا يختلط بالتصفح العادي |
| `--kiosk` | ملء الشاشة دون شريط العنوان أو الأزرار |
| `--kiosk-printing` | الطباعة الصامتة: يُطبع الإيصال على الطابعة الافتراضية دون نافذة الطباعة |
| `--no-first-run` | لا تظهر صفحات الترحيب في Chrome |
| `--autoplay-policy=no-user-gesture-required` | تعمل أصوات التنبيه عند المسح دون لمس الشاشة أولًا |
| `--disable-pinch` | منع التكبير بإصبعين على شاشة اللمس |
| `--overscroll-history-navigation=0` | منع الرجوع إلى الصفحة السابقة بسحب الإصبع |

- للخروج من وضع ملء الشاشة اضغط `Alt + F4`.
- **لا تستخدم هذا الاختصار للتصفح العادي أو لطباعة البطاقات**؛ فكل ما يُطبع منه يذهب إلى طابعة الإيصالات مباشرة.
- إذا كانت نافذة Chrome بالملف `C:\ECMS\pos` مفتوحة من قبل دون هذه الخيارات، فأغلقها أولًا؛ لأن Chrome يتجاهل خيارات الاختصار عندما يجد الملف نفسه مفتوحًا.

### البديل: Microsoft Edge

```text
"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --user-data-dir="C:\ECMS\pos-edge" --kiosk https://<center>.ecms.tadreb.live/pos --edge-kiosk-type=fullscreen --kiosk-printing --no-first-run --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0
```

- استخدم `--edge-kiosk-type=fullscreen` فقط.
- **لا تستخدم** `--edge-kiosk-type=public-browsing`؛ فهو يمسح بيانات الجلسة، فيُطلب تسجيل الدخول من جديد.
- **لا تستخدم** `--kiosk-idle-timeout-minutes`؛ فهو يعيد تشغيل المتصفح بعد فترة الخمول، فيضيع ما على الشاشة ويُطلب تسجيل الدخول.

## ٣. طابعة الإيصالات الحرارية

1. ثبّت برنامج تشغيل الطابعة (Driver)، واضبط مقاس الورق فيه على عرض لفة الورق (80 مم أو 58 مم).
2. اجعلها الطابعة الافتراضية في Windows:
   - افتح «الإعدادات» ← «البلوتوث والأجهزة» ← «الطابعات والماسحات الضوئية».
   - أوقف خيار «السماح لـ Windows بإدارة الطابعة الافتراضية».
   - اختر الطابعة الحرارية، ثم «تعيين كافتراضي».
3. في النظام: «إعدادات المركز» ← «المالية» ← «مقاس ورق الإيصال»، واختر «حراري 80 مم» أو «حراري 58 مم».
4. **اطبع إيصالًا واحدًا يدويًا** لحفظ إعدادات الطباعة في ملف التعريف:
   - أنشئ نسخة من الاختصار، واحذف منها `--kiosk --kiosk-printing` فقط (أبقِ `--user-data-dir` كما هو).
   - افتح بها أي إيصال، ثم اضغط `Ctrl + P`.
   - اختر الطابعة الحرارية، ثم من «مزيد من الإعدادات»: الهوامش «بلا»، والمقياس 100% (الافتراضي)، وألغِ تحديد «الرؤوس والتذييلات».
   - اطبع، ثم أغلق النافذة. يحفظ Chrome هذه الاختيارات، ويستخدمها في الطباعة الصامتة.
5. افتح «شاشة الاستقبال» من الاختصار الأصلي، وجرّب تحصيل مبلغ صغير وطباعة إيصاله.

## ٤. قارئ الرموز

- اضبط القارئ على وضع لوحة المفاتيح USB ‏(HID Keyboard).
- فعّل إرسال **Enter ‏(CR)** بعد كل مسح (Suffix). يوجد في دليل القارئ رمز إعداد بعنوان «Add CR suffix» أو «Enter».
- **عطّل وضع Alt + لوحة الأرقام** (ALT Mode أو Alt+Keypad) إن كان مفعّلًا؛ فشاشة الاستقبال تقرأ مواضع المفاتيح، ولا تقرأ رموز Alt.
- يُفضَّل أن تكون لغة لوحة المفاتيح في Windows **الإنجليزية**. وإن بقيت العربية، فالشاشة تتعرف على الكود صحيحًا (مثل ST00001).
- للتجربة: افتح «المفكرة» (Notepad) وامسح بطاقة. يجب أن يظهر الكود ثم سطر جديد. (إذا ظهرت حروف عربية مثل «سف00001»، فاللغة النشطة عربية، وهذا لا يمنع عمل الشاشة.)
- يقرأ القارئ الرمز الشريطي (Code 128) أو رمز QR على البطاقة؛ وكلاهما يحمل كود الطالب فقط.
- إذا لم تُلتقط بعض عمليات المسح لأن القارئ بطيء، فزِد «الفاصل بين ضغطات القارئ» في إعدادات هذا الجهاز من شاشة الاستقبال (مثلًا 100 مللي ثانية).

## ٥. حسابات الأجهزة

- **شاشة الاستقبال:** حساب الموظف الذي يجلس عليها (حساب واحد لكل جهاز). تظهر له الأقسام التي تسمح بها صلاحياته: «تحصيل» (تحصيل المدفوعات)، و«الحضور» و«التسميع والواجب» (تسجيل الحضور)، و«الاختبارات» (رصد الدرجات).
- **جهاز الحضور الذاتي:** ينشئ مالك المركز مستخدمًا خاصًا بالجهاز:
  1. «إعدادات المركز» ← «المستخدمون» ← «مستخدم جديد».
  2. اكتب اسمًا واضحًا مثل «جهاز الباب الرئيسي»، واسم مستخدم وكلمة مرور قوية.
  3. اختر الدور «جهاز الحضور الذاتي» وحده، دون أي دور آخر.
  - هذا الحساب لا يفتح إلا صفحة `/kiosk`، ولا يرى قوائم الطلاب ولا المبالغ ولا الدرجات.
- مدة الحضور الذاتي: «إعدادات المركز» ← «الدراسة» ← «الحضور الذاتي: قبل بدء الحصة بـ» (من 0 إلى 180 دقيقة، والافتراضي 30). يبقى التسجيل متاحًا حتى نهاية الحصة، ويُحتسب الطالب متأخرًا بعد «يُحتسب الطالب متأخرًا بعد».

## ٦. جهاز الحضور الذاتي (عند الباب)

1. أنشئ مستخدم Windows عاديًا (ليس مسؤولًا) باسم مثل `ECMS-Kiosk`.
2. اختر إحدى الطريقتين:
   - **(أ) Windows 10/11 Pro أو Enterprise — الوصول المعيّن (Assigned Access):** «الإعدادات» ← «الحسابات» ← «العائلة والمستخدمون الآخرون» ← «إعداد كشك»، ثم اختر Microsoft Edge، ونوع العرض «لافتة رقمية أو شاشة تفاعلية» (وليس «متصفح عام»)، واكتب الرابط `https://<center>.ecms.tadreb.live/kiosk`، واختر عدم إعادة تشغيل المتصفح بعد الخمول. إذا طلب الجهاز تسجيل الدخول بعد كل إعادة تشغيل، فاستخدم الطريقة (ب).
   - **(ب) أي إصدار من Windows — اختصار في بدء التشغيل:** سجّل الدخول إلى Windows بالمستخدم `ECMS-Kiosk`، ثم اضغط `Win + R` واكتب `shell:startup`، وأنشئ في المجلد الذي يُفتح اختصارًا بالموقع التالي:

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="C:\ECMS\kiosk" --kiosk --no-first-run --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0 https://<center>.ecms.tadreb.live/kiosk
```

3. افتح الصفحة أول مرة، وسجّل الدخول بحساب «جهاز الحضور الذاتي» (البند ٥). يبقى الدخول محفوظًا.
4. يُفضَّل تفعيل الدخول التلقائي إلى Windows لهذا المستخدم، حتى يعود الجهاز وحده بعد انقطاع الكهرباء.
5. للخروج من صفحة الحضور الذاتي: اضغط مطولًا على الشعار ثلاث ثوانٍ، ثم أكّد الخروج؛ فيُسجَّل خروج الحساب.

لا يحتاج هذا الجهاز إلى طابعة، ولا إلى `--kiosk-printing`.

## ٧. طباعة بطاقة الطالب

- اطبع البطاقات **من متصفح عادي** (نافذة Chrome أو Edge المعتادة)، **وليس** من اختصار شاشة الاستقبال.
- لطالب واحد: افتح صفحة الطالب ← «طباعة بطاقة الطالب».
- لمجموعة كاملة: افتح صفحة المجموعة ← «طباعة بطاقات الطلاب» (الطلاب المشتركون حاليًا).
- تُفتح صفحة البطاقات في علامة تبويب جديدة. اختر طريقة الطباعة:
  - **«ورقة A4 (10 بطاقات)»:** على طابعة عادية. اختر في نافذة الطباعة الحجم الفعلي (100%) والهوامش «بلا»، ثم قُصّ البطاقات على علامات القص. مقاس البطاقة 85.6 × 54 مم (مقاس البطاقة البنكية).
  - **«بطاقة في كل صفحة»:** على طابعة بطاقات PVC. اختر طابعة البطاقات، ومقاس الورق 85.6 × 54 مم ‏(CR80)، والهوامش «بلا».
- على كل بطاقة: شعار المركز واسمه، واسم الطالب، وكود الطالب، والصف الدراسي، ورمز QR، والرمز الشريطي (Code 128). يحمل الرمزان كود الطالب فقط.
- بعد الطباعة جرّب مسح بطاقة واحدة على شاشة الاستقبال قبل توزيع البطاقات.

## ٨. حل المشكلات

| المشكلة | الحل |
|---|---|
| تظهر نافذة الطباعة على شاشة الاستقبال | تأكد أن الاختصار يحتوي `--kiosk-printing`. أغلق كل نوافذ Chrome المفتوحة بالملف `C:\ECMS\pos` ثم افتح الاختصار من جديد. |
| يُطبع الإيصال على طابعة أخرى | اجعل الطابعة الحرارية هي الافتراضية، وأوقف «السماح لـ Windows بإدارة الطابعة الافتراضية»، ثم اطبع إيصالًا واحدًا يدويًا (البند ٣). |
| الإيصال مقصوص أو صغير أو بهوامش | اختر الهوامش «بلا» والمقياس 100% في الطباعة اليدوية (البند ٣)، واضبط عرض اللفة في برنامج تشغيل الطابعة، وتأكد من «مقاس ورق الإيصال» في «المالية». |
| لا يُلتقط المسح | جرّب القارئ في «المفكرة». فعّل إرسال Enter بعد المسح، وعطّل وضع Alt، وتأكد أن المؤشر ليس داخل خانة كتابة أخرى. زِد «الفاصل بين ضغطات القارئ» للقارئ البطيء. |
| يظهر الكود بحروف عربية في «المفكرة» | لغة لوحة المفاتيح عربية. تعمل الشاشة رغم ذلك، ويُفضَّل اختيار الإنجليزية. |
| لا يعمل صوت التنبيه | تأكد من وجود `--autoplay-policy=no-user-gesture-required` في الاختصار، ومن صوت Windows، ومن تفعيل الصوت في إعدادات هذا الجهاز. |
| يطلب جهاز الحضور الذاتي تسجيل الدخول | سجّل الدخول بحساب «جهاز الحضور الذاتي». وإذا تكرر ذلك بعد كل تشغيل، فاستخدم طريقة الاختصار (ب) في البند ٦. |
| يعرض جهاز الحضور الذاتي «راجع الاستقبال» | الكود غير مسجّل، أو الطالب مؤرشف أو غير مستمر، أو لا توجد له حصة الآن في مجموعاته. راجع «الحضور الذاتي: قبل بدء الحصة بـ». |
| طُبعت البطاقات على طابعة الإيصالات | طُبعت من اختصار شاشة الاستقبال. اطبعها من نافذة متصفح عادية (البند ٧). |
| البطاقة أصغر من 85.6 × 54 مم أو مزاحة | اختر الحجم الفعلي (100%) وليس «ملاءمة للصفحة»، والهوامش «بلا». |

## المصطلحات

وفق `docs/ARABIC-STYLE.md`: «شاشة الاستقبال»، «جهاز الحضور الذاتي»، «الحضور الذاتي»، «بطاقة الطالب»، «كود الطالب»، «الرمز الشريطي» (Code 128)، «رمز QR»، «ملخص اليوم»، «امسح بطاقتك»، «راجع الاستقبال»، «حراري 80 مم»، الهوامش «بلا». ومصطلحات هذا الدليل: «قارئ الرموز» (Barcode / QR scanner)، «طابعة الإيصالات الحرارية»، «الطباعة الصامتة» (Silent printing)، «ملف التعريف» (Browser profile)، «الوصول المعيّن» (Assigned Access).

---

## English summary

- **Reception screen** (`/pos`): a Chrome shortcut with its own profile, full screen and silent printing:
  `chrome.exe --user-data-dir="C:\ECMS\pos" --kiosk --kiosk-printing --no-first-run --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0 https://<center>.ecms.tadreb.live/pos`.
  Sign in once with the reception account. Exit with Alt+F4. Close any window already open with that profile before
  launching (Chrome ignores the flags of a second launch). Never browse or print cards from this shortcut.
- **Edge:** the same flags plus `--edge-kiosk-type=fullscreen`. Never `--edge-kiosk-type=public-browsing` (it clears the
  session) and never `--kiosk-idle-timeout-minutes` (it restarts the browser and signs out).
- **Thermal printer:** make it the Windows default (turn off "Let Windows manage my default printer"); set «مقاس ورق
  الإيصال» in «إعدادات المركز» ← «المالية»; print one receipt by hand from the same profile without `--kiosk
  --kiosk-printing`: margins «بلا» (None), scale 100%, no headers and footers. Chrome keeps these for silent printing.
- **Scanner:** USB HID keyboard mode, CR (Enter) suffix, Alt-numpad (ALT mode) **off**. English keyboard layout
  recommended; the Arabic layout is handled (the screen reads key positions: «سف00001» still scans as ST00001). Test in
  Notepad. Raise the terminal's scan gap for slow scanners.
- **Accounts:** one staff account per reception PC. For the door device the owner creates a user with the role «جهاز
  الحضور الذاتي» only (it only ever sees `/kiosk`). The self check-in window is «الحضور الذاتي: قبل بدء الحصة بـ» in
  «إعدادات المركز» ← «الدراسة» (0–180 min, default 30), until the session ends.
- **Self check-in PC:** a standard Windows user; either Windows Assigned Access (Edge, "digital sign or interactive
  display", no idle restart; Edge kiosk sessions may be InPrivate, so if it asks to sign in after every restart use the
  other way) or a Chrome shortcut to `/kiosk` (own profile, `--kiosk`, no `--kiosk-printing`) in `shell:startup`.
  Exit: long-press the logo for 3 s, confirm.
- **Student cards:** print from a normal browser window. Student page «طباعة بطاقة الطالب» or group page «طباعة بطاقات
  الطلاب» → `/print/cards`: «ورقة A4 (10 بطاقات)» (office printer, actual size, margins None, cut along the crop marks)
  or «بطاقة في كل صفحة» (PVC card printer, CR80 85.6 × 54 mm). The QR and the Code 128 barcode hold the bare student code.
- **Troubleshooting:** print dialog appears (missing `--kiosk-printing`, or the profile was already open); wrong printer
  (default printer, print once by hand); scans not detected (Notepad test, CR suffix, Alt mode off, scan gap); no sound
  (`--autoplay-policy`, Windows volume, the terminal's beep setting); cards on the receipt printer (printed from the POS
  shortcut).
