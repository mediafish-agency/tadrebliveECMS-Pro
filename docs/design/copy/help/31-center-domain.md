---
slug: center-domain
category: website
title_ar: رابط المركز والنطاق الخاص
title_en: The center link and your own domain
excerpt_ar: رابط مركزك على ecms.tadreb.live، وكيف تربط نطاقك الخاص (الدومين): سجل TXT للتحقق وسجل CNAME للتوجيه، ثم «تحقق»، خطوة بخطوة.
excerpt_en: Your center’s link on ecms.tadreb.live, and how to connect your own domain: a TXT record to verify it and a CNAME record to point it, then Verify.
---

## العربية

لكل مركز رابط على ecms.tadreb.live، مثل `alnour.ecms.tadreb.live`، يعمل عليه موقع المركز وبوابة الطلاب وأولياء الأمور ودخول فريق المركز. ويمكنك أن تضيف إليه نطاقك الخاص (الدومين)، مثل `center.example.com`، فيُفتح المركز عليه أيضًا.

> **قبل أن تبدأ:** تحتاج إلى نطاق مسجّل باسمك، وإلى الدخول إلى لوحة تحكم DNS عند الشركة التي سجّلته. ويضبط النطاق من لديه صلاحية «إعدادات المركز».

### 1. رابط المركز

افتح «إعدادات المركز» ← «النطاق». في «رابط المركز» رابط مركزك، ومعه زر نسخ. هذا الرابط متاح دائمًا، ولا يمكن تغييره.

![«إعدادات المركز» ← «النطاق»: «رابط المركز» alnour.ecms.tadreb.live، و«نطاق خاص» وخانة «إضافة نطاق»](media:help.center-domain.step1.desk.ar "browser: الخطوتان 1 و2: رابط المركز، و«إضافة نطاق»")

### 2. أضف نطاقك

في «نطاق خاص» اكتب النطاق في «إضافة نطاق»، مثل `center.example.com`، ثم اضغط «إضافة». يظهر النطاق «في انتظار DNS»، وتحته «التحقق من النطاق» بالسجلات التي تنشئها.

- يعمل كل نطاق كما كتبته بالضبط: `example.com` و`www.example.com` نطاقان، فأضف كلًّا منهما إذا أردتهما معًا.
- لا يمكن إضافة نطاق تحققت منه مراكز أخرى، ولا نطاقات المنصة.

### 3. أنشئ سجل TXT للتحقق

في لوحة تحكم DNS أنشئ سجلًّا من نوع TXT:
- **«الاسم (Host)»:** `_ecms-verify.` يليه نطاقك، مثل `_ecms-verify.center.example.com`.
- **«القيمة»:** `ecms-verify=` يليه رمز التحقق الظاهر لك.

يثبت هذا السجل ملكيتك للنطاق. والرمز صالح 72 ساعة من إضافة النطاق، ويظهر تاريخ انتهائه في «هذا الرمز صالح حتى». إذا انتهت صلاحيته قبل التحقق، فأضف النطاق مرة أخرى لتحصل على رمز جديد.

![«التحقق من النطاق»: سجل TXT باسمه وقيمته، وسجل CNAME يوجّه النطاق إلى رابط المركز، ولكل قيمة زر نسخ](media:help.center-domain.step2.desk.ar "browser: الخطوتان 3 و4: سجل TXT، ثم سجل CNAME")

### 4. وجّه النطاق إلى رابط المركز

أنشئ سجلًّا من نوع CNAME:
- **«الاسم (Host)»:** نطاقك نفسه، مثل `center.example.com`.
- **«يشير إلى»:** رابط مركزك، مثل `alnour.ecms.tadreb.live`.

إذا كان النطاق رئيسيًا دون أي بادئة، مثل `example.com`، فأنشئ بدل CNAME سجلًّا من نوع A بالعنوان الذي يظهر لك في الصفحة.

> إذا كانت لوحة DNS تُكمل اسم النطاق تلقائيًا، فاكتب في «الاسم (Host)» الجزء الذي يسبقه فقط، مثل `_ecms-verify.center`. وانسخ كل قيمة بزر النسخ بجوارها لتتجنب الأخطاء.

### 5. اضغط «تحقق»

انتظر قليلًا بعد حفظ السجلين، فقد يستغرق ذلك حتى ساعة، ثم اضغط «تحقق» بجوار النطاق.
- إذا وُجد السجلان، يظهر «تم تفعيل النطاق ✓»، وتصبح حالة النطاق «مفعّل»، ويُفتح المركز عليه بـ https تلقائيًا.
- إذا لم يُعثر على سجل TXT بعد، أو لم يُوجَّه النطاق إلى المنصة بعد، تظهر رسالة بالسبب. راجع السجل، وانتظر قليلًا، ثم اضغط «تحقق» مرة أخرى.

![النطاق center.example.com «في انتظار DNS»، وزر «تحقق» بجواره](media:help.center-domain.step3.desk.ar "browser: الخطوة 5: «تحقق»")

يُفتح المركز كله على النطاق المفعّل: موقعه، وبوابة الطلاب وأولياء الأمور، ودخول فريق المركز. ويبقى رابط المركز يعمل كما هو. ولكل رابط تسجيل دخول خاص به: من سجّل دخوله على أحدهما يسجّل دخوله على الآخر مرة أخرى.

### 6. اجعله النطاق الأساسي للموقع

بعد التحقق من النطاق اضغط «تعيينه نطاقًا أساسيًا للموقع» في «النطاق الأساسي للموقع الإلكتروني» أسفل الصفحة، ثم «نشر الموقع». يصبح هذا النطاق هو العنوان الذي تعتمده محركات البحث لموقع المركز، ومن يفتح صفحات الموقع على رابط المركز يُحوَّل إليه تلقائيًا. أما «/admin» وبوابة الطلاب وأولياء الأمور وشاشة الاستقبال وروابط النتائج فتبقى على رابط المركز. وللرجوع إلى رابط المركز اضغط «إلغاء» بجوار النطاق. انظر [إنشاء موقع المركز ونشره](/help/website/center-website).

### إزالة نطاق

اضغط أيقونة «إزالة النطاق» بجواره، ثم أكّد. لن يُفتح المركز على هذا النطاق بعد ذلك، ويبقى رابط المركز كما هو.

## English

Every center has a link on ecms.tadreb.live, such as `alnour.ecms.tadreb.live`, where its website, its student and guardian portal and its staff sign-in live. You can add your own domain to it, such as `center.example.com`, and the center opens there too.

> **Before you start:** you need a domain registered in your name and access to its DNS panel at the company you registered it with. Domains are set up by users with the “Center settings” permission.

### 1. The center link

Open “Center settings” → “Domain”. “Center link” shows your center’s link, with a copy button. This link is always available and cannot be changed.

![Center settings → Domain: the Center link alnour.ecms.tadreb.live, and Custom domain with the Add domain box](media:help.center-domain.step1.desk.en "browser: Steps 1 and 2: the center link, and “Add domain”")

### 2. Add your domain

Under “Custom domain”, type the domain in “Add domain”, such as `center.example.com`, then press “Add”. The domain shows “Waiting for DNS”, with “Verify” under it listing the records to create.

- Each domain works exactly as you typed it: `example.com` and `www.example.com` are two domains, so add both if you want both.
- You can’t add a domain another center has verified, nor the platform’s own domains.

### 3. Create a TXT record to verify it

In your DNS panel, create a TXT record:
- **“Name (host)”:** `_ecms-verify.` followed by your domain, such as `_ecms-verify.center.example.com`.
- **“Value”:** `ecms-verify=` followed by the code shown to you.

This record proves the domain is yours. The code is valid for 72 hours after you add the domain, and “This code is valid until” shows when it ends. If it ends before the domain is verified, add the domain again to get a new code.

![Verify: the TXT record’s name and value, and the CNAME record pointing the domain at the center link, each value with a copy button](media:help.center-domain.step2.desk.en "browser: Steps 3 and 4: the TXT record, then the CNAME record")

### 4. Point the domain at the center link

Create a CNAME record:
- **“Name (host)”:** your domain itself, such as `center.example.com`.
- **“Points to”:** your center link, such as `alnour.ecms.tadreb.live`.

For a root domain with nothing before it, such as `example.com`, create an A record with the address shown on the page instead of the CNAME.

> If your DNS panel adds your domain automatically, enter only the part before it in “Name (host)”, such as `_ecms-verify.center`. Copy each value with the copy button next to it to avoid typing mistakes.

### 5. Press “Verify”

Wait a little after saving the two records, up to an hour, then press “Verify” next to the domain.
- When both records are found, “Domain is live ✓” shows, the domain’s status becomes “Live”, and the center opens on it over https by itself.
- When the TXT record is not found yet, or the domain does not point to the platform yet, a message says which. Check the record, wait a little, then press “Verify” again.

![The domain center.example.com Waiting for DNS, with the Verify button next to it](media:help.center-domain.step3.desk.en "browser: Step 5: “Verify”")

The whole center opens on the live domain: its website, its student and guardian portal, and its staff sign-in. The center link keeps working as it is. Each address has its own sign-in: someone signed in on one signs in again on the other.

### 6. Make it the website’s main domain

Once the domain is verified, press “Make it the website’s main domain” under “The website’s main domain” at the bottom of the page, then “Publish the site”. That domain becomes the address search engines use for the center’s website, and anyone who opens the site’s pages on the center link is sent to it automatically. “/admin”, the student and guardian portal, the reception screen and the results links stay on the center link. To go back to the center link, press “Remove” next to the domain. See [Build and publish your center’s website](/help/website/center-website).

### Removing a domain

Press the “Remove domain” icon next to it, then confirm. The center no longer opens on that domain, and the center link stays as it is.
