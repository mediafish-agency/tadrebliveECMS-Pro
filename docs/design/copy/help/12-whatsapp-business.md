---
slug: whatsapp-business
category: messages
title_ar: ربط رقم المركز على واتساب للأعمال
title_en: Connect your center’s WhatsApp Business number
excerpt_ar: خطوة بخطوة: حساب Meta، والتطبيق، والرقم، ورمز الوصول الدائم، ثم الربط والاستقبال والقوالب والتفعيل، لتُرسل رسائل المركز من رقمه مباشرة.
excerpt_en: Step by step: the Meta account, the app, the number and a permanent token, then connecting, receiving, templates and activation.
---

## العربية

يرسل مركزك رسائله من رقمه الخاص على واتساب للأعمال مباشرةً، مع حالة الإرسال والتسليم والقراءة، ويستقبل ردود أولياء الأمور والطلاب في «محادثات واتساب». يربط المركز رقمه من خلال حسابه الخاص لدى Meta ويتعاقد معها مباشرةً، وتحاسبه Meta على رسائل القوالب حسب أسعارها. لا يضيف ECMS Pro أي رسوم على الرسائل.

تجري الخطوات 1 إلى 4 في حساب المركز لدى Meta، والخطوات 5 إلى 10 في ECMS Pro، ولكل خطوة من 5 إلى 9 صورة بالرقم نفسه.

> **قبل أن تبدأ:** يربط مالك المركز أو مدير المركز الرقم بنفسه من «إعدادات المركز» ← «واتساب للأعمال»، ويقبل مالك المركز وحده إشعار معالجة البيانات. وإن احتجت مساعدة في الربط، فريقنا معك عبر [واتساب](https://wa.me/201125353363).

### ما تحتاج إليه

- حساب أعمال لدى Meta (Business portfolio) باسم المركز، ويُفضَّل توثيقه: يرفع التوثيق «حد المراسلة».
- رقم محمول للمركز لا يعمل حاليًا على تطبيق واتساب أو تطبيق واتساب للأعمال في الهاتف، ويستقبل رسالة نصية أو مكالمة للتحقق. إذا كان الرقم مستخدمًا في التطبيق، فاحذف حسابه من التطبيق أولًا بعد حفظ نسخة من محادثاته، أو استخدم رقمًا جديدًا.
- وسيلة دفع لحساب واتساب للأعمال: تطلبها Meta لإرسال رسائل القوالب.

### 1. أنشئ تطبيق المركز على Meta for Developers

1. ادخل إلى developers.facebook.com بحساب له صلاحية على حساب أعمال المركز، ثم اضغط «My Apps» ← «Create App».
2. اختر نوع التطبيق «Business»، واربطه بحساب أعمال المركز.
3. أضف إلى التطبيق منتج «WhatsApp» واضغط «Set up». ينشئ ذلك حساب واتساب للأعمال للمركز، أو اختر حسابه الموجود.

> **تطبيق مخصص للمركز:** استخدم تطبيقًا تنشئه لـ ECMS Pro خاصًا بالمركز، ولا تستخدم تطبيقًا يستعمله نظام آخر بالفعل مثل mediafish: للتطبيق عنوان استقبال واحد، فإذا ضُبط الاستقبال هنا توقف ذلك النظام عن استقبال إشعارات واتساب. ولكل مركز تطبيقه: لا يُقبل تطبيق مربوط بمركز آخر.

### 2. أضف رقم المركز

1. من «WhatsApp» ← «API Setup» في التطبيق اضغط «Add phone number».
2. أدخل الاسم الذي يظهر للمستلمين (اسم المركز كما يعرفه أولياء الأمور، وتراجعه Meta)، ثم الرقم، وأكّد ملكيته بالرمز الذي يصلك.
3. من «WhatsApp Manager» ← «Phone numbers» افتح الرقم، وفعّل «Two-step verification» برمز PIN من 6 أرقام. احتفظ بالرمز، فستحتاج إليه في الخطوة 5.
4. أضف وسيلة الدفع لحساب واتساب للأعمال من «WhatsApp Manager».

### 3. أنشئ مستخدم النظام ورمز الوصول الدائم

1. من «Business settings» في Meta Business Suite اضغط «Users» ← «System users» ← «Add»، وامنحه دور «Admin».
2. اضغط «Assign assets»، وامنح مستخدم النظام التحكم الكامل في تطبيق المركز وفي حساب واتساب للأعمال الخاص به.
3. اضغط «Generate new token»، واختر التطبيق، واجعل مدة الصلاحية «Never» (لا تنتهي)، واختر الصلاحيتين `whatsapp_business_messaging` و`whatsapp_business_management`، ثم اضغط «Generate».
4. انسخ رمز الوصول فورًا، فلا تعرضه Meta مرة أخرى. لا ترسله لأي شخص، ولا تحفظه في رسالة أو ملف مشترك.

> **رمز من تطبيق آخر:** يقبل النظام أيضًا رمز مستخدم نظام صادرًا من تطبيق آخر في حساب أعمالك، ما دام يملك الصلاحيتين ويصل إلى الرقم وحساب واتساب للأعمال. عندئذٍ يظهر في نتيجة «اختبار الاتصال» أن الرمز صادر من ذلك التطبيق: يُستخدم الرمز للإرسال، ويستقبل النظام الإشعارات عبر تطبيق المركز الذي أدخلت معرّفه. ويجب في هذه الحالة أن يكون تطبيق المركز مشتركًا في حساب واتساب للأعمال قبل ضبط الاستقبال (الخطوة 6).

### 4. انسخ المعرّفات والمفتاح السري

- **معرّف الرقم** (Phone number ID) و**معرّف حساب واتساب للأعمال** (WhatsApp Business Account ID): من «WhatsApp» ← «API Setup» في التطبيق.
- **معرّف التطبيق** (App ID) و**المفتاح السري للتطبيق** (App secret): من «App settings» ← «Basic»، واضغط «Show» بجوار المفتاح السري.

### 5. أدخل البيانات في ECMS Pro واختبر الاتصال

1. افتح «إعدادات المركز» ← «واتساب للأعمال» ← «بيانات الربط».
2. أدخل معرّف الرقم، ومعرّف حساب واتساب للأعمال، ومعرّف التطبيق، ورمز الوصول الدائم، والمفتاح السري للتطبيق.
3. اضغط «اختبار الاتصال». يتحقق النظام من رمز الوصول وصلاحيتيه، ومن المفتاح السري، ومن أن الرقم يتبع حساب واتساب للأعمال، ويعرض الرقم والاسم المعتمد و«تقييم الجودة» و«حد المراسلة». لا يُحفظ شيء إذا تعذّر الاختبار.
4. اضغط «حفظ». يُحفظ رمز الوصول والمفتاح السري مشفّرين، ولا يُعرضان لأي مستخدم بعد ذلك.
5. إذا ظهر أن الرقم «غير مسجّل بعد»، فاضغط «تسجيل الرقم» وأدخل رمز PIN من الخطوة 2. يُستخدم الرمز مرة واحدة ولا يُحفظ.

![«بيانات الربط» في «واتساب للأعمال»: المعرّفات، ورمز الوصول والمفتاح السري محفوظين، وزر «اختبار الاتصال» ونتيجته، والرقم والاسم المعتمد وتقييم الجودة](media:help.whatsapp-business.step5.desk.ar "browser: الخطوة 5: «اختبار الاتصال» قبل الحفظ")

### 6. اضبط الاستقبال

اضغط «ضبط الاستقبال تلقائيًا»، فيستقبل النظام من Meta حالة الرسائل (التسليم والقراءة) وردود أولياء الأمور والطلاب. وبعد أن تتحقق Meta من الرابط تظهر «تم التحقق من رابط الاستقبال».

- **إذا كان التطبيق يرسل إشعاراته إلى نظام آخر:** يتوقف الضبط التلقائي ويعرض عنوان ذلك النظام، ولا يغيّر شيئًا. الحل الأفضل تطبيق مخصص للمركز (الخطوة 1). وإذا كنت متأكدًا أن ذلك النظام لم يعد يحتاج إلى الإشعارات، فاضغط «استبدال العنوان» وأكّد في نافذة «استبدال عنوان الاستقبال؟»، فيتوقف ذلك النظام عن استقبالها وتصل إلى ECMS Pro بدلًا منه.
- **إذا ظهر أن التطبيق غير مشترك في حساب واتساب للأعمال:** يحدث ذلك عندما يكون رمز الوصول صادرًا من تطبيق آخر. اشترك بتطبيق المركز من إعداد WhatsApp في التطبيق نفسه، أو استخدم رمز وصول صادرًا من تطبيق المركز، ثم اضغط «ضبط الاستقبال تلقائيًا» مرة أخرى.
- **للضبط اليدوي:** انسخ «رابط الاستقبال» و«رمز التحقق من الاستقبال»، والصقهما في «WhatsApp» ← «Configuration» ← «Webhook» بالتطبيق، واضغط «Verify and save»، ثم اشترك في الحقل `messages`.
- إذا بقيت رسالة «لم يصل أي إشعار من Meta بعد» بعد أن أرسلت رسالة إلى رقم المركز من هاتفك، فتأكد أن التطبيق في وضع «Live»، ويتطلب ذلك رابط سياسة الخصوصية في «App settings» ← «Basic».

![قسم «الاستقبال»: «تم التحقق من رابط الاستقبال» ووقت آخر إشعار، ورابط الاستقبال ورمز التحقق، وزر «ضبط الاستقبال تلقائيًا»](media:help.whatsapp-business.step6.desk.ar "browser: الخطوة 6: الاستقبال مضبوط وتم التحقق منه")

### 7. أرسل القوالب للمراجعة

اضغط «إرسال القوالب للمراجعة». تراجع Meta قوالب الرسائل: الغياب، والمستحقات، والدرجات إلى ولي الأمر وإلى الطالب، ونتيجة الاختبار إلى ولي الأمر وإلى الطالب، ورابط الدخول إلى البوابة، وبدء محادثة، ورمز التحقق. قد تستغرق المراجعة من دقائق إلى يوم، فاضغط «تحديث حالة القوالب» لمتابعتها حتى تظهر «معتمد».

- تُرسل رسائل كل نوع مباشرة بعد اعتماد قالبه، وإلى أن يُعتمد تُرسل عبر واتساب كما هي الآن.
- **قد ترفض Meta قالبًا:** يظهر «مرفوض» ومعه «سبب الرفض». تبقى رسائل هذا النوع عبر واتساب كما هي الآن، وتعمل باقي الأنواع مباشرة. مثال: قد ترفض Meta قالب «رابط الدخول إلى البوابة» لأنها تعامل روابط الدخول معاملة رسائل التحقق؛ فيُرسل رابط الدخول عبر واتساب كما هو الآن، وتصل رموز التحقق إلى البوابة بقالب «رمز التحقق».
- إذا غيّرت Meta تصنيف قالب إلى «تسويقي»، يظهر تنبيه بذلك، فتواصل مع الدعم الفني لمراجعته.

![«قوالب الرسائل»: كل قالب باسمه ولغته وحالته «معتمد»، وزرا «إرسال القوالب للمراجعة» و«تحديث حالة القوالب»](media:help.whatsapp-business.step7.desk.ar "browser: الخطوة 7: القوالب بعد اعتمادها")

### 8. اقبل إشعار معالجة البيانات

يفتح مالك المركز «إشعار معالجة البيانات» ويضغط «قراءة الإشعار»، ثم يختار «قرأت الإشعار وأوافق عليه نيابةً عن المركز.» ويضغط «قبول الإشعار». يوضح الإشعار ما يحفظه النظام من الرسائل والمحادثات ومدة حفظها، ومسؤوليات المركز: موافقة أولياء الأمور والطلاب على تلقي الرسائل، واحترام طلبات إيقاف الرسائل، ومراعاة أن أغلب الطلاب دون 18 عامًا.

![«إشعار معالجة البيانات» مقبولًا من مالك المركز، بتاريخ القبول ووقته، ورابط «قراءة الإشعار»](media:help.whatsapp-business.step8.desk.ar "browser: الخطوة 8: يقبل مالك المركز الإشعار")

### 9. فعّل واتساب للأعمال

1. اختر «تفعيل واتساب للأعمال»، واضغط «حفظ»، ثم «تفعيل» في نافذة «هل تريد تفعيل واتساب للأعمال؟» للتأكيد.
2. اختر في «الإرسال» ما يناسب مركزك: «إرسال رموز التحقق إلى البوابة من رقم المركز»، و«الإرسال التلقائي» لرسائل الغياب عند حفظ كشف الحضور، ورسائل الدرجات عند حفظها، ونتائج الاختبارات عند نشرها، مع «مدة الانتظار بالدقائق»، و«الحد اليومي للرسائل المباشرة».
3. تُرسل الرسائل التلقائية إلى أولياء الأمور فقط، ما لم تختر «إرسال الرسائل التلقائية إلى الطلاب أيضًا».
4. لتصل الردود إلى «محادثات واتساب» اختر «تفعيل المحادثات» واحفظ. تظهر المحادثات افتراضيًا لمالك المركز ومدير المركز والسكرتير، ولا تظهر للمدرسين. ويمكنك تفعيل «إشعارات القراءة».

![«تفعيل واتساب للأعمال» مفعّلًا، وتحته «الإرسال»: رموز البوابة من رقم المركز، والإرسال التلقائي لكل نوع، والحد اليومي للرسائل المباشرة](media:help.whatsapp-business.step9.desk.ar "browser: الخطوة 9: التفعيل، ثم ما يُرسل وكيف")

### 10. أرسل رسالة تجريبية

أرسل رسالة غياب من «رسائل واتساب»، وتابع حالتها حتى «تم التسليم» ثم «تمت القراءة». ثم ردّ عليها من الهاتف، وتأكد أن الرد وصل إلى «محادثات واتساب».

### إذا توقف الإرسال المباشر

إذا رفضت Meta رمز الوصول أو قيّدت الحساب، تظهر رسالة «توقف الإرسال المباشر عبر واتساب للأعمال»، وتُرسل الرسائل عبر واتساب كما كانت قبل الربط، وتصل رموز التحقق من الرقم المركزي. أنشئ رمز وصول جديدًا كما في الخطوة 3، واضغط «تغيير رمز الوصول» ثم «حفظ»؛ أو راجع حساب واتساب للأعمال في Meta ثم اضغط «اختبار الاتصال».

### إلغاء الربط

«إلغاء الربط» يحذف رمز الوصول والمفتاح السري ورابط الاستقبال، وتعود الرسائل إلى الإرسال عبر واتساب. وتبقى المحادثات المحفوظة حتى تحذفها، أو حتى تُحذف تلقائيًا بعد 12 شهرًا من آخر رسالة فيها.

تعرّف على [واتساب للأعمال من رقم مركزك](/features/whatsapp-business) في صفحة المزايا.

## English

Your center sends its messages from its own WhatsApp Business number directly, with sent, delivered and read statuses, and receives the replies of guardians and students in “WhatsApp chats”. The center connects its number through its own Meta account and contracts with Meta directly; Meta charges the center for template messages at its own prices. ECMS Pro adds no fee for messages.

Steps 1 to 4 happen in the center’s Meta account, and steps 5 to 10 in ECMS Pro; steps 5 to 9 each have a picture with the same number.

> **Before you start:** the center’s owner or administrator connects the number themselves under “Center settings” → “WhatsApp Business”; only the owner accepts the data processing notice. If you need help connecting, our team is with you on [WhatsApp](https://wa.me/201125353363).

### What you need

- A Meta business account (Business portfolio) in the center’s name, preferably verified: verification raises the “messaging limit”.
- A mobile number for the center that is not currently on the WhatsApp or WhatsApp Business phone app and can receive an SMS or a call for verification. If the number is on the app, delete its account from the app first after backing up its chats, or use a new number.
- A payment method for the WhatsApp Business account: Meta requires it to send template messages.

### 1. Create the center’s app on Meta for Developers

1. Sign in to developers.facebook.com with an account that has access to the center’s business account, then press “My Apps” → “Create App”.
2. Choose the app type “Business” and link it to the center’s business account.
3. Add the “WhatsApp” product to the app and press “Set up”. This creates the center’s WhatsApp Business account, or choose its existing one.

> **An app dedicated to the center:** use an app you create for ECMS Pro, for this center only — never an app another system such as mediafish already uses: an app has one receiving address, so that system would stop receiving its WhatsApp notifications once receiving is set up here. And one app per center: an app connected to another center is refused.

### 2. Add the center’s number

1. In the app, under “WhatsApp” → “API Setup”, press “Add phone number”.
2. Enter the name recipients will see (the center’s name as guardians know it; Meta reviews it), then the number, and confirm you own it with the code you receive.
3. In “WhatsApp Manager” → “Phone numbers”, open the number and turn on “Two-step verification” with a 6-digit PIN. Keep the PIN: you need it in step 5.
4. Add the payment method to the WhatsApp Business account in “WhatsApp Manager”.

### 3. Create the system user and the permanent access token

1. In Meta Business Suite’s “Business settings”, press “Users” → “System users” → “Add” and give it the “Admin” role.
2. Press “Assign assets” and give the system user full control of the center’s app and of its WhatsApp Business account.
3. Press “Generate new token”, choose the app, set the expiration to “Never”, select the two permissions `whatsapp_business_messaging` and `whatsapp_business_management`, then press “Generate”.
4. Copy the access token at once: Meta never shows it again. Do not send it to anyone, and do not keep it in a message or a shared file.

> **A token from another app:** the system also accepts a System User token issued by another app of your business account, as long as it has the two permissions and reaches the number and the WhatsApp Business account. “Test connection” then says the token was issued by that app: the token is used for sending, and the system receives notifications through the center’s app whose ID you entered. In that case the center’s app must already be subscribed to the WhatsApp Business account before you set up receiving (step 6).

### 4. Copy the IDs and the secret

- **Phone number ID** and **WhatsApp Business Account ID**: in the app, under “WhatsApp” → “API Setup”.
- **App ID** and **App secret**: under “App settings” → “Basic”; press “Show” next to the secret.

### 5. Enter them in ECMS Pro and test the connection

1. Open “Center settings” → “WhatsApp Business” → “Connection details”.
2. Enter the phone number ID, the WhatsApp Business account ID, the app ID, the permanent access token and the app secret.
3. Press “Test connection”. The system checks the token and its two permissions, the app secret, and that the number belongs to the WhatsApp Business account, and shows the number, the verified name, the “Quality rating” and the “Messaging limit”. Nothing is saved if the test fails.
4. Press “Save”. The token and the secret are stored encrypted and are never shown to any user again.
5. If the number shows as “Not registered yet”, press “Register the number” and enter the PIN from step 2. The PIN is used once and never stored.

![Connection details under WhatsApp Business: the IDs, the saved access token and app secret, the Test connection button and its result, and the number, verified name and quality rating](media:help.whatsapp-business.step5.desk.en "browser: Step 5: “Test connection” before saving")

### 6. Set up receiving

Press “Set up receiving automatically”: the system then receives from Meta the statuses of messages (delivered and read) and the replies of guardians and students. Once Meta has checked the address, “The callback URL is verified” appears.

- **If the app sends its notifications to another system:** the automatic setup stops, shows that system’s address and changes nothing. The best fix is an app dedicated to the center (step 1). If you are sure that system no longer needs the notifications, press “Replace the address” and confirm in “Replace the callback address?”: that system stops receiving them and they come to ECMS Pro instead.
- **If it says the app is not subscribed to the WhatsApp Business account:** this happens when the access token was issued by another app. Subscribe the center’s app from the WhatsApp setup of that app, or use an access token issued from the center’s app, then press “Set up receiving automatically” again.
- **To set it up by hand:** copy the “Callback URL” and the “Verify token”, paste them in the app under “WhatsApp” → “Configuration” → “Webhook”, press “Verify and save”, then subscribe to the `messages` field.
- If “No notification has arrived from Meta yet.” stays after you sent a message to the center’s number from your phone, make sure the app is in “Live” mode; that needs a privacy policy link under “App settings” → “Basic”.

![The Receiving section: the callback URL verified with the time of the last notification, the callback URL and verify token, and the Set up receiving automatically button](media:help.whatsapp-business.step6.desk.en "browser: Step 6: receiving is set up and verified")

### 7. Submit the templates for review

Press “Submit templates for review”. Meta reviews the message templates: absence, dues, marks to the guardian and to the student, exam results to the guardian and to the student, the portal sign-in link, starting a conversation and the verification code. Review can take from minutes to a day; press “Refresh template statuses” to follow it until it says “Approved”.

- Each kind of message is sent directly once its template is approved; until then it goes through WhatsApp as it does today.
- **Meta may reject a template:** it shows “Rejected” with a “Rejection reason”. Messages of that kind keep going through WhatsApp as they do today, and every other kind is sent directly. For example, Meta may reject the “Portal sign-in link” template because it treats sign-in links like verification messages: the sign-in link then goes through WhatsApp as it does today, and portal verification codes arrive with the “Verification code” template.
- If Meta changes a template’s category to “Marketing”, a warning says so; contact support to review it.

![Message templates: each template with its name, language and the Approved status, and the Submit templates for review and Refresh buttons](media:help.whatsapp-business.step7.desk.en "browser: Step 7: the templates once approved")

### 8. Accept the data processing notice

The center’s owner opens the “Data processing notice”, presses “Read the notice”, ticks “I have read the notice and accept it on behalf of the center.” and presses “Accept the notice”. The notice explains what the system keeps of the messages and chats and for how long, and the center’s duties: guardians’ and students’ agreement to receive messages, honouring requests to stop messages, and keeping in mind that most students are under 18.

![The data processing notice accepted by the center’s owner, with the date and time of acceptance and the Read the notice link](media:help.whatsapp-business.step8.desk.en "browser: Step 8: the owner accepts the notice")

### 9. Enable WhatsApp Business

1. Choose “Enable WhatsApp Business”, press “Save”, then “Enable” in “Enable WhatsApp Business?” to confirm.
2. Under “Sending”, choose what suits your center: “Send portal verification codes from the center’s number”, “Automatic messages” for absence messages when the attendance sheet is saved, marks messages when marks are saved and exam results when an exam is published, with the “Delay in minutes”, and the “Daily limit of direct messages”.
3. Automatic messages go to guardians only, unless you choose “Send automatic messages to students too”.
4. To receive replies in “WhatsApp chats”, choose “Enable conversations” and save. By default, chats appear to the center’s owner, its administrator and the secretary, never to teachers. You can also turn on “Read receipts”.

![Enable WhatsApp Business switched on, and under it Sending: portal codes from the center’s number, the automatic sends of each kind and the daily limit of direct messages](media:help.whatsapp-business.step9.desk.en "browser: Step 9: switch it on, then choose what is sent and how")

### 10. Send a test message

Send an absence message from “WhatsApp reminders” and follow its status to “Delivered”, then “Read”. Then reply to it from the phone and check that the reply reached “WhatsApp chats”.

### If direct sending stops

If Meta refuses the access token or restricts the account, “Direct sending through WhatsApp Business is paused” appears: messages go through WhatsApp as they did before the connection, and verification codes come from the central number. Create a new access token as in step 3 and press “Change the access token”, then “Save”; or review the WhatsApp Business account at Meta, then press “Test connection”.

### Disconnecting

“Disconnect” deletes the access token, the app secret and the callback URL, and messages go back to WhatsApp as before. The stored chats stay until you delete them, or until they are deleted automatically 12 months after their last message.

Learn more about [WhatsApp Business from your center’s number](/features/whatsapp-business) on the features page.
