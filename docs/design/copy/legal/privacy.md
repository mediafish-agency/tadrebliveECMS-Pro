# سياسة الخصوصية — Privacy policy

> **الإصدار 2، وافق عليه المحامي في 2026-10-22**
>
> **Version 2 — approved by the lawyer on 2026-10-22, published at R5 (Phase 7)** with consent version 2 and cookie
> policy version 2. Version 1 with the Phase 7 ad tracking added (`docs/PRIVACY.md` P8, P8b, R30–R32, the transfers and
> sub-processors tables; `packages/shared/src/tracking.ts`; `apps/api/src/commerce/analytics/hash.ts`): §2, §3, §4, §5,
> §6, §7 and §10 changed. The lawyer's draft, its change list and questions: `drafts/privacy-v2.md`. Written from the
> platform DPIA and retention policy in `docs/PRIVACY.md`, the technical source of truth.
>
> **Held — §11 «تطبيقات ECMS Pro» / “The ECMS Pro apps”** (Phase 8; `gated: requires 'apps'` in
> `cms/seed/content/legal.ts`): the mobile and desktop apps, which are not offered (the owner paused them on 2026-10-22).
> Until the app ships (docs/OPS.md §14 «Content held until the app ships») the seed and cms-sync publish the policy
> WITHOUT §11, and §12 becomes §11 — exactly the text the lawyer approved (`drafts/privacy-v2.md`). The section is not
> part of an approved version yet: the lawyer reviews it before the app ships.
>
> **Still open (owner):** the bracketed fields «[…]» (the company's legal name, the hosting provider and region, the SMS
> provider, the privacy address, the contact data). Until they are filled the page keeps the draft notice and `noindex`
> (`cms/seed/pages/legal.ts`), as every legal page does.

الإصدار: 2.0 · تاريخ السريان: تاريخ نشر هذا الإصدار / Version: 2.0 (the page’s `legal_version`, recorded with every signup’s consent) · Effective date: the date this version is published (`published_at`)

---

## العربية

### ١. نطاق هذه السياسة

توضح هذه السياسة كيف تعالج [الاسم القانوني للشركة] («نحن») البيانات الشخصية في موقع ECMS Pro (`ecms.tadreb.live`)، وعند
طلب عرض توضيحي أو التواصل معنا أو إنشاء حساب لمركز، وفي حسابات مالكي المراكز ومستخدميها.

**بيانات الطلاب وأولياء الأمور** التي تُدخلها المراكز في النظام يتحكم فيها المركز نفسه، ونعالجها نحن نيابة عنه وفق تعليماته
(انظر البند ٩). وللاستفسار عنها تواصل مع المركز مباشرة.

### ٢. البيانات التي نجمعها ولماذا

| البيانات | متى | الغرض | الأساس |
|---|---|---|---|
| الاسم ورقم المحمول والبريد الإلكتروني (اختياري) واسم المركز والمحافظة وعدد الطلاب التقريبي ورسالتك | طلب عرض توضيحي أو التواصل | الرد على طلبك ومتابعته | طلبك |
| اسم مالك المركز ورقم محموله وبيانات المركز ورابطه | إنشاء حساب | إنشاء المركز وتشغيل التجربة | تنفيذ العقد |
| موافقتك على الشروط والسياسة وإصدارهما وتاريخها | إنشاء حساب | إثبات الموافقة | التزام قانوني |
| موافقتك على الرسائل التسويقية (اختيارية) | عند اختيارها | إرسال أخبار المنتج وعروضه | موافقتك |
| رمز التأكيد (لا نحفظ الرمز نفسه ولا رقم المحمول بشكل مقروء في سجلاته) | التحقق من رقم المحمول | منع التسجيل الوهمي وإساءة الاستخدام | مصلحة مشروعة |
| بصمة مشفرة لعنوان IP تتغير يوميًا | عند إرسال النماذج وطلب الرموز | منع إساءة الاستخدام وتحديد المحاولات | مصلحة مشروعة |
| مصادر الزيارة (مثل utm) | عند إنشاء حساب أو إرسال نموذج | معرفة القنوات التي تصل منها المراكز | مصلحة مشروعة |
| بيانات الفوترة: الاسم القانوني والرقم الضريبي والعنوان والبريد الإلكتروني | عند دفع اشتراك المركز | إصدار الفواتير وتحصيلها | تنفيذ العقد والتزام قانوني |
| أحداث استخدام الموقع (الصفحات، والمصدر، ووسوم الحملة) بمعرّف عشوائي، ومعرّفات Google Analytics | فقط بموافقتك على «قياس الاستخدام» | تحسين الموقع ومعرفة القنوات التي يصل منها الزوار | موافقتك |
| معرّفات الإعلانات (ملفات Google Ads وMeta وTikTok ومعرّف الضغط على الإعلان)، ونوع المتصفح، وعنوان IP للطلب لحظة الإرسال دون حفظه، وبصمة مشفرة (SHA-256) لرقم المحمول والبريد الإلكتروني إن أدخلتهما في نموذج طلب العرض أو عند إنشاء حساب، وبصمة مشفرة لمعرّف `_ecms_cid` | فقط بموافقتك على «الإعلانات» | قياس نتائج إعلاناتنا، وعدم احتساب الحدث نفسه مرتين | موافقتك |
| أحداث الحساب: إنشاء الحساب، وبدء الفترة التجريبية، وأول دفعة لاشتراك المركز (المبلغ دون ضريبة القيمة المضافة، دون رقم الفاتورة) | إذا وافقت على فئة أو أكثر عند التسجيل، خلال 180 يومًا منه | قياس نتائج إعلاناتنا | موافقتك |
| ما تجمعه أدوات Google وMeta وTikTok على صفحاتنا التسويقية: ملفاتها، وعنوان الصفحة بوسوم الحملة فقط، وبيانات الجهاز والمتصفح، والأحداث | فقط بموافقتك، وعلى صفحاتنا التسويقية فقط | قياس الاستخدام ونتائج الإعلانات، وعرض إعلاناتنا على من زار موقعنا (Google Ads) | موافقتك [للمراجعة] |
| مقاييس أداء الصفحات (سرعة التحميل) مجمعة دون أي معرّف أو ملف تعريف ارتباط | لعينة من الزيارات | ضمان سرعة الموقع | مصلحة مشروعة |
| سجلات الدخول والعمليات لمستخدمي المراكز وفريقنا | أثناء الاستخدام | الأمان والتدقيق | مصلحة مشروعة والتزام قانوني |

لا نطلب أي بيانات بطاقات دفع؛ يتم الدفع على صفحة فوري الآمنة.

### ٣. مدة الاحتفاظ

| البيانات | المدة |
|---|---|
| طلبات العروض والتواصل التي أُغلقت دون تعاقد أو تبين أنها مزعجة | 24 شهرًا بعد إغلاقها، ثم تُحذف |
| طلبات التسجيل التي فشلت أو رُفضت أو انتهت صلاحيتها | 90 يومًا |
| سجلات رموز التأكيد | 7 أيام |
| بصمة عنوان IP | لا يمكن ربطها بين يومين، لأن مفتاحها يتغير يوميًا |
| معرّف قياس الاستخدام (`_ecms_cid`) | 180 يومًا، ويُحذف فور سحب موافقتك |
| موافقتك المحفوظة مع طلب التسجيل ومعرّفات الإعلانات التي سمحت بها (دون عنوان IP) | 180 يومًا بعد التسجيل، ثم تُحذف |
| وسوم الحملة في المتصفح (`ecms_utm`) | حتى تغلق علامة التبويب |
| أول زيارة (`ecms_ft`) | حتى تسحب موافقتك على «قياس الاستخدام» أو تحذفها من متصفحك [للمراجعة: مدة قصوى؟] |
| ملفات Google وMeta وTikTok | المدد المذكورة في «سياسة ملفات تعريف الارتباط»، وتُحذف من نطاق موقعنا عند سحب موافقتك |
| ما يصل إلى Google وMeta وTikTok | وفق سياسات كل منها [للمراجعة] |
| مقاييس الأداء المجمعة | 24 شهرًا، دون أي معرّف |
| حسابات المراكز وبياناتها | طوال اشتراك المركز، ثم وفق البند ٨ من الشروط والأحكام |
| الفواتير وبيانات الفوترة | المدة التي يفرضها القانون [—] |

### ٤. مع من نشارك البيانات

لا نبيع البيانات الشخصية. نشاركها فقط مع مقدمي خدمات يعالجونها لحسابنا:
- **الاستضافة:** [مزود الاستضافة] في [المنطقة — يحددها المالك].
- **إرسال رموز التأكيد:** نظام mediafish لدى الشركة، عبر مزود الرسائل النصية [—] وواتساب (Meta). يُرسل إليهم رقم المحمول والرمز لحظة الإرسال فقط.
- **الدفع والفوترة:** فوري (Fawry) لتحصيل المدفوعات، ونظام mediafish لدى الشركة لإصدار الفواتير.
- **قياس الاستخدام والإعلانات (بموافقتك فقط):** Google (Google Analytics وGoogle Ads)، وMeta (فيسبوك وإنستجرام)، وTikTok. تعمل أدواتها على صفحاتنا التسويقية بعد موافقتك، ونرسل إليها الأحداث من خوادمنا. ولا يصل إليها رقم محمولك أو بريدك الإلكتروني إلا بصمةً مشفرة (SHA-256)، ولا نرسل أي حدث دون موافقتك. وتستخدم كل شركة ما تجمعه أدواتها وفق سياستها الخاصة [للمراجعة].
- **الجهات الرسمية** عند طلب قانوني ملزم.

### ٥. نقل البيانات خارج مصر

قد تُعالج بعض البيانات خارج جمهورية مصر العربية: [الخوادم في (المنطقة)]، وأحداث القياس والإعلانات وما تجمعه أدواتها لدى Google وMeta وTikTok (بموافقتك فقط)،
ورسائل واتساب عبر Meta. لا ننقل البيانات إلا إلى جهات توفر مستوى حماية مناسبًا، ووفق ما يشترطه القانون رقم 151 لسنة 2020
ولائحته التنفيذية [والترخيص اللازم من مركز حماية البيانات الشخصية — للمراجعة].

### ٦. كيف نحمي البيانات

اتصال مشفر (https) في كل الصفحات، وقاعدة بيانات مستقلة لكل مركز، وكلمات مرور محفوظة بتشفير لا يمكن عكسه، ورموز تأكيد
محدودة المدة والمحاولات، ومفاتيح سرية مشفرة، ونسخ احتياطية يومية مشفرة خارج الخادم، وصلاحيات محددة لكل فرد في فريقنا مع سجل
لكل عملية إدارية. ولا يعمل أي برنامج من طرف ثالث على صفحات ECMS Pro قبل موافقتك، ولا يعمل أبدًا في صفحة التسجيل، ولا داخل
الحسابات، ولا في مواقع المراكز وبوابة الطلاب وأولياء الأمور.

### ٧. حقوقك

وفق القانون رقم 151 لسنة 2020 يحق لك: العلم بالبيانات التي نحتفظ بها عنك والاطلاع عليها، وتصحيحها، وطلب حذفها أو تقييد
معالجتها، والاعتراض على معالجتها، وسحب موافقتك في أي وقت (من «إعدادات ملفات تعريف الارتباط»، أو بطلب إيقاف الرسائل
التسويقية، أو بطلب سحب الموافقة المحفوظة مع حساب أنشأته)، والعلم بأي خرق يمس بياناتك. أرسل طلبك من رقم المحمول أو البريد المسجل إلى [privacy@…]، وسنرد خلال [30] يومًا
بعد التحقق من هويتك. ويحق لك تقديم شكوى إلى مركز حماية البيانات الشخصية.

### ٨. الأطفال

موقع ECMS Pro موجه إلى أصحاب المراكز وفرقها، وليس إلى الأطفال. أما بيانات الطلاب، ومنهم أطفال، فيدخلها المركز ويتحكم فيها،
ونعاملها معاملة البيانات الحساسة.

### ٩. البيانات التي نعالجها نيابة عن المراكز

نعالج بيانات الطلاب وأولياء الأمور والموظفين التي يدخلها المركز لتقديم الخدمة له فقط، ولا نستخدمها لأي غرض آخر. لكل مركز
قاعدة بيانات مستقلة، ولا تُعرض بيانات الطلاب علنًا إلا عبر روابط خاصة ينشئها المركز (رابط الإيصال ورابط النتائج)، وهي
مستثناة من محركات البحث.

### ١٠. ملفات تعريف الارتباط

انظر «سياسة ملفات تعريف الارتباط»: تسرد كل ملف نستخدمه وملفات Google وMeta وTikTok ومددها. لا نستخدم ملفات القياس أو
الإعلانات إلا بموافقتك.

### ١١. تطبيقات ECMS Pro

**تطبيق المحمول** (ECMS Pro على Google Play وApp Store) يدخل به موظفو المركز وأولياء الأمور والطلاب إلى مركز أتاحت له
المنصة التطبيق، بالحساب نفسه وبالبيانات نفسها التي يعالجها المركز (البند ٩). ويضيف إليها:
- **بيانات الجهاز:** معرّف عشوائي ينشئه التطبيق لكل مركز على الجهاز، ونوع نظام التشغيل وإصداره، وإصدار التطبيق، واسم الجهاز إن أدخلته. نحفظها لعرض قائمة الأجهزة وإنهاء جلسة أي جهاز منها، ولربط جلسة الدخول بجهازها.
- **رمز الإشعارات** من Google Firebase Cloud Messaging أو Apple Push Notification service، عند تفعيل الإشعارات فقط. نرسل عبرهما إلى الجهاز نوع الإشعار وأرقامًا داخلية فقط، ولا نرسل اسمًا أو رقم محمول أو مبلغًا؛ ويعرض التطبيق نص الإشعار من داخله. يعمل مزودا الخدمة نيابة عنا، وقد تُعالج هذه البيانات على خوادمهما خارج مصر (البند ٥).
- **الكاميرا** لمسح بطاقات الطلاب ورموز QR فقط، على الجهاز نفسه؛ لا تُحفظ الصور ولا تُرسل.
- **البصمة أو الوجه:** يتحقق منهما نظام الجهاز عند تفعيل قفل التطبيق، ولا تصل إلينا أي بيانات حيوية.

لا يحتوي التطبيق على إعلانات أو أدوات قياس أو تتبع. وتُحفظ مفاتيح الدخول في التخزين الآمن للجهاز، ولا تنتقل مع النسخ
الاحتياطية. **الحذف:** يحذف ولي الأمر أو الطالب حسابه في البوابة من التطبيق نفسه («حذف حسابي في البوابة»)، ويحذف المركز
حسابات موظفيه؛ وتُحذف بيانات الأجهزة التي انتهت جلستها بعد 30 يومًا، وإشعارات البوابة بعد 90 يومًا.

**تطبيق الكمبيوتر** يفتح نظام المركز في نافذة خاصة، ويحفظ على الكمبيوتر نفسه فقط عناوين المراكز التي فتحتها وحجم العرض،
ويطلب ملف التحديثات من موقعنا دون أي معرّف للمستخدم أو المركز.

### ١٢. التعديلات والتواصل

قد نعدل هذه السياسة، وننشر كل إصدار بتاريخ سريانه، ونُخطرك بالتعديلات الجوهرية. للتواصل: [مسؤول حماية البيانات] ·
[البريد الإلكتروني] · [العنوان].

---

## English

### 1. Scope

This policy explains how [company legal name] (“we”) processes personal data on the ECMS Pro website
(`ecms.tadreb.live`), when you request a demo, contact us or create an account for a center, and in center owners’ and
users’ accounts.

**Students’ and guardians’ data** that centers enter into the system is controlled by the center itself; we process it on
the center’s behalf and on its instructions (see section 9). Ask the center directly about it.

### 2. What we collect and why

| Data | When | Purpose | Basis |
|---|---|---|---|
| Name, mobile number, email (optional), center name, governorate, approximate student count and your message | Demo or contact request | Answering and following up your request | Your request |
| The center owner’s name and mobile number, the center’s details and address | Account creation | Creating the center and running the trial | Contract |
| Your acceptance of the terms and this policy, with their versions and the date | Account creation | Proof of acceptance | Legal obligation |
| Your consent to marketing messages (optional) | When you opt in | Sending product news and offers | Consent |
| Confirmation codes (we never store the code itself, nor the mobile number in readable form in their records) | Mobile number verification | Preventing fake signups and abuse | Legitimate interest |
| An encrypted fingerprint of your IP address that changes daily | Form submissions and code requests | Preventing abuse and rate limiting | Legitimate interest |
| Traffic sources (such as utm tags) | Account creation or form submission | Knowing which channels bring centers | Legitimate interest |
| Billing details: legal name, tax ID, address, email | Paid subscription | Issuing and collecting invoices | Contract and legal obligation |
| Site usage events (pages, source, campaign tags) with a random identifier, and Google Analytics identifiers | Only with your “Analytics” consent | Improving the site and knowing which channels bring visitors | Consent |
| Ad identifiers (the Google Ads, Meta and TikTok cookies and the ad click identifier), the browser type, the IP address of the request at the moment of sending (never stored), and a SHA-256 hash of the mobile number and email you typed into the demo form or at signup, and of the `_ecms_cid` identifier | Only with your “Marketing” consent | Measuring our ads, and not counting the same event twice | Consent |
| Account events: account creation, the start of the trial and the first payment of the center’s subscription (the amount without VAT, with no invoice number) | If you consented to one or more categories at signup, within 180 days of it | Measuring our ads | Consent |
| What the Google, Meta and TikTok tools collect on our marketing pages: their cookies, the page address with its campaign tags only, device and browser data, and events | Only with your consent, and on our marketing pages only | Measuring site usage and our ads, and showing our ads to people who visited our site (Google Ads) | Consent [for review] |
| Page performance measurements (load speed), aggregated with no identifier or cookie | A sample of visits | Keeping the site fast | Legitimate interest |
| Sign-in and activity logs of center users and our team | During use | Security and audit | Legitimate interest and legal obligation |

We never ask for payment card details; payments happen on Fawry’s secure page.

### 3. How long we keep it

| Data | Period |
|---|---|
| Demo and contact requests closed without a contract, or found to be spam | 24 months after closing, then deleted |
| Signups that failed, were rejected or expired | 90 days |
| Confirmation code records | 7 days |
| IP fingerprints | Cannot be linked across days, because their key changes daily |
| The analytics identifier (`_ecms_cid`) | 180 days, deleted as soon as you withdraw consent |
| Your consent kept with a signup and the ad identifiers it allowed (never an IP address) | 180 days after the signup, then deleted |
| The campaign tags in your browser (`ecms_utm`) | Until you close the tab |
| The first visit (`ecms_ft`) | Until you withdraw your “Analytics” consent or clear it in your browser [for review: a maximum?] |
| Google, Meta and TikTok cookies | The lifetimes in the cookie policy; deleted from our site’s domain when you withdraw consent |
| What reaches Google, Meta and TikTok | Under each company’s own policies [for review] |
| Aggregated performance measurements | 24 months, with no identifier |
| Center accounts and their data | For the subscription, then per section 8 of the terms of service |
| Invoices and billing details | As long as the law requires [—] |

### 4. Who we share it with

We do not sell personal data. We share it only with service providers that process it for us:
- **Hosting:** [hosting provider] in [region — to be set by the owner].
- **Confirmation codes:** the Company’s mediafish system, through the SMS provider [—] and WhatsApp (Meta). They receive the mobile number and the code at the moment of sending only.
- **Payment and invoicing:** Fawry to collect payments, and the Company’s mediafish system to issue invoices.
- **Analytics and ads (only with your consent):** Google (Google Analytics and Google Ads), Meta (Facebook and Instagram) and TikTok. Their tools run on our marketing pages after you consent, and we send them events from our servers. Your mobile number and email reach them only as a SHA-256 hash, and no event is sent without your consent. Each company uses what its tools collect under its own policies [for review].
- **Authorities** under a binding legal request.

### 5. Transfers outside Egypt

Some data may be processed outside the Arab Republic of Egypt: [servers in (region)], measurement and ad events, and what their tools collect, at Google, Meta and TikTok (only with your consent), and WhatsApp messages through Meta. We transfer data only to parties offering an adequate level of protection, as required by Law No. 151 of 2020 and its executive regulations [and any licence required from the Personal Data Protection Center — for review].

### 6. How we protect it

Encrypted connections (https) on every page, a separate database for every center, passwords stored with irreversible hashing, confirmation codes limited in time and attempts, encrypted secret keys, encrypted daily backups kept off the server, and narrowly scoped access for each member of our team with every administrative action logged. No third-party script runs on ECMS Pro pages before you consent, and never on the signup page, inside accounts, or on center websites and the student and guardian portal.

### 7. Your rights

Under Law No. 151 of 2020 you may: know and access the data we hold about you, correct it, ask for it to be deleted or its processing restricted, object to its processing, withdraw your consent at any time (through “Cookie settings”, by unsubscribing from marketing messages, or by asking us to withdraw the consent kept with an account you created), and be told of any breach affecting your data. Send your request from your registered mobile number or email to [privacy@…]; we reply within [30] days after verifying your identity. You may also complain to the Personal Data Protection Center.

### 8. Children

The ECMS Pro website is meant for center owners and their teams, not for children. Students’ data, including children’s, is entered and controlled by the center, and we treat it as sensitive data.

### 9. Data we process on centers’ behalf

We process the students’, guardians’ and staff data a center enters only to provide the Service to that center, and for no other purpose. Every center has its own database, and students’ data is never shown publicly except through private links the center creates (the receipt link and the results link), which are excluded from search engines.

### 10. Cookies

See the cookie policy: it lists every cookie we use and the Google, Meta and TikTok cookies with their lifetimes. We use analytics and marketing cookies only with your consent.

### 11. The ECMS Pro apps

The **mobile app** (ECMS Pro on Google Play and the App Store) lets center staff, guardians and students sign in to a center the platform has made the app available to, with the same account and the same data the center processes (section 9). It adds:
- **Device data:** a random identifier the app creates for each center on the device, the operating system and its version, the app’s version, and the device’s name if you enter one. We keep them to show the list of devices and end any device’s session from it, and to bind a sign-in to its device.
- **A notification token** from Google Firebase Cloud Messaging or Apple Push Notification service, only when notifications are on. Through them we send the device the kind of notification and internal numbers only — never a name, a mobile number or an amount; the app shows the notification’s text from within itself. Both providers act on our behalf, and this data may be processed on their servers outside Egypt (section 5).
- **The camera,** only to scan students’ cards and QR codes, on the device itself; no image is kept or sent.
- **Fingerprint or face:** checked by the device’s own system when the app lock is on; no biometric data reaches us.

The app has no ads and no analytics or tracking tools. Sign-in keys are kept in the device’s secure storage and do not travel with backups. **Deletion:** a guardian or a student deletes their portal account from the app itself (“Delete my portal account”), and the center deletes its staff accounts; the data of devices whose session ended is deleted after 30 days, and portal notifications after 90 days.

The **desktop app** opens the center’s system in its own window, keeps only the addresses of the centers you opened and the zoom level, on the computer itself, and asks our website for its update file without any user or center identifier.

### 12. Changes and contact

We may change this policy; each version is published with its effective date, and we notify you of material changes. Contact: [data protection officer] · [email] · [address].
