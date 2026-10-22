# سياسة ملفات تعريف الارتباط — Cookie policy

> **الإصدار 2، وافق عليه المحامي في 2026-10-22**
>
> **Version 2 — approved by the lawyer on 2026-10-22, published at R5 (Phase 7)** with consent version 2
> (`consent.md`) and privacy policy version 2 (`legal/privacy.md`), before the browser tags are turned on. It replaced
> version 1 (no third-party code on the pages: `git show 622c524b:docs/design/copy/legal/cookies.md`). Sources:
> `packages/shared/src/tracking.ts` (the vendors, `TAG_PAGE_TYPES`, `VENDOR_COOKIE_RE`, `ecms_utm`, `ecms_ft`),
> `apps/web/src/site/site-tags.js` (the Google tag with `cookie_domain: 'none'` and `cookie_expires` of 180 days, Meta
> `autoConfig` off, no advanced matching), `docs/PRIVACY.md` P8, P8b and R30–R32. The lawyer's draft, its sources and
> notes: `drafts/cookies-v2.md`.
>
> **Still open (owner):** the bracketed fields «[…]» — the `_gcl_*` and `ttcsid*` lifetimes marked [—] (confirm them at
> R5 in the browser's developer tools with the tags on) and the contact email. Until they are filled the page keeps the
> draft notice and `noindex` (`cms/seed/pages/legal.ts`), as every legal page does.

الإصدار: 2.0 · تاريخ السريان: تاريخ نشر هذا الإصدار / Version: 2.0 (the page’s `legal_version`, recorded with every signup’s consent) · Effective date: the date this version is published (`published_at`)

---

## العربية

### ما ملفات تعريف الارتباط؟

ملفات نصية صغيرة يحفظها المتصفح ليتذكر الموقع أمرًا ما بين الزيارات. ونستخدم معها أحيانًا التخزين المحلي للمتصفح، وهو مثلها
يبقى على جهازك.

### أين تعمل أدوات القياس والإعلانات

لا يعمل على صفحات ECMS Pro أي برنامج أو ملف من طرف ثالث قبل موافقتك. وبعد موافقتك، وعلى **صفحاتنا التسويقية فقط** (مثل الصفحة
الرئيسية، والمزايا، والأسعار، ومن نحن، والمدونة، وصفحات العروض، وطلب العرض التوضيحي، والتواصل)، قد تُحمَّل أدوات:

- **Google Analytics** (Google): بموافقتك على «قياس الاستخدام»؛
- **Google Ads** (Google) و**Meta Pixel** (فيسبوك وإنستجرام) و**TikTok Pixel**: بموافقتك على «الإعلانات».

ولا تعمل هذه الأدوات أبدًا في صفحة التسجيل، ولا في مركز المساعدة، ولا في الصفحات القانونية، ولا داخل حسابك، ولا في مواقع
المراكز أو بوابة الطلاب وأولياء الأمور.

وبالموافقة نفسها نرسل من خوادمنا إلى Google Analytics وMeta وTikTok أحداثًا مثل زيارة صفحة، والضغط على زر واتساب، وإرسال
نموذج طلب العرض، وإنشاء حساب، وبدء الفترة التجريبية، وأول دفعة لاشتراك المركز (المبلغ دون ضريبة القيمة المضافة). وتفاصيل ما
يُرسل في البند ٢ من «سياسة الخصوصية».

### الملفات التي نستخدمها

| الاسم | الفئة | أين | الغرض | المدة |
|---|---|---|---|---|
| `ecms_consent` | ضرورية | موقع ECMS Pro | حفظ اختيارك في نافذة ملفات تعريف الارتباط | 180 يومًا |
| `__Host-ecms_rt` | ضرورية | لوحة الإدارة وروابط المراكز بعد تسجيل الدخول | إبقاء المستخدم مسجلًا للدخول بأمان (لا يقرؤه أي برنامج على الصفحة) | 30 يومًا |
| `_ecms_cid` | قياس الاستخدام | موقع ECMS Pro | معرّف عشوائي يربط زياراتك لقياس استخدام الموقع | 180 يومًا |

### ملفات Google وMeta وTikTok (بموافقتك فقط، على صفحاتنا التسويقية)

تضع هذه الشركات الملفات التالية على نطاق موقعنا، وتستخدمها وفق سياساتها.

| الاسم | الشركة | الفئة | الغرض | المدة |
|---|---|---|---|---|
| `_ga` و`_ga_<المعرّف>` | Google (Google Analytics) | قياس الاستخدام | تمييز المتصفح والجلسة لقياس استخدام الموقع | 180 يومًا (المدة التي نضبطها) |
| `_gcl_au` و`_gcl_aw` وملفات `_gcl_` الأخرى | Google (Google Ads) | الإعلانات | ربط زيارتك بإعلان Google الذي وصلت منه، لقياس نتائج إعلاناتنا | 180 يومًا (المدة التي نضبطها) [—] |
| `_fbp` | Meta | الإعلانات | تمييز المتصفح لقياس نتائج إعلاناتنا على فيسبوك وإنستجرام | 90 يومًا |
| `_fbc` | Meta | الإعلانات | حفظ معرّف الضغط على إعلان فيسبوك أو إنستجرام الذي وصلت منه | 90 يومًا |
| `_ttp` و`_tt_enable_cookie` | TikTok | الإعلانات | تمييز المتصفح لقياس نتائج إعلاناتنا على TikTok | 13 شهرًا |
| `ttcsid` و`ttcsid_<المعرّف>` | TikTok | الإعلانات | تمييز الجلسة | [—] |

لا نطلب من Meta أي «مطابقة متقدمة» على الصفحة، ولا نسمح لأداتها بقراءة النماذج. ويعمل Google Analytics دون مشاركة ملفاته مع
نطاقات المراكز.

### في التخزين المحلي للمتصفح

- **مصدر الزيارة (`ecms_utm`، تخزين الجلسة):** وسوم الحملة التي وصلت بها (مثل `utm_source`) والصفحة الأولى، دون أي معرّف.
  تبقى حتى تغلق علامة التبويب، وتُحفظ مع طلب العرض التوضيحي أو الحساب إن أرسلت أحدهما. [للمراجعة: هل هي ضرورية؟]
- **أول زيارة (`ecms_ft`، التخزين المحلي):** وسوم الحملة لأول زيارة ووقتها؛ لا تُحفظ إلا بموافقتك على «قياس الاستخدام»،
  وتُحذف عند سحبها.
- **تفضيلات التطبيق:** يحفظ النظام لغة الواجهة وشكل الأرقام والوضع الداكن أو الفاتح وكثافة العرض في التخزين المحلي للمتصفح (`ecms.prefs`)، على جهازك فقط.
- **إعدادات أجهزة المركز (ضرورية، على رابط المركز فقط):** يحفظ متصفح جهاز الاستقبال إعداداته في التخزين المحلي
  (`ecms.pos.terminal`: مقاس ورق الإيصال، والتنبيه الصوتي، والطباعة التلقائية، وملء الشاشة، ومدد المسح)، ويحفظ
  `ecms.cards.layout` تخطيط طباعة بطاقات الطلاب المختار. ولا يحفظان أي بيانات شخصية.
- **حماية الدفع من التكرار (ضرورية، على رابط المركز فقط):** إذا انقطع الاتصال أثناء تسجيل دفعة في شاشة الاستقبال،
  يحتفظ المتصفح بمفتاح العملية وبياناتها في تخزين الجلسة (`ecms.pos.unconfirmed`) حتى يتأكد النظام منها، فلا تُسجَّل
  الدفعة مرتين. ويُحذف عند إغلاق علامة التبويب.
- **التسجيل:** رمز جلسة إنشاء الحساب يبقى في ذاكرة الصفحة فقط ولا يُحفظ.

### دون ملفات تعريف ارتباط

**قياس الأداء:** نقيس سرعة تحميل عينة من الصفحات دون أي ملف أو معرّف، ونحفظ الأرقام مجمعة فقط.

### كيف تغيّر اختيارك

اضغط «إعدادات ملفات تعريف الارتباط» في أسفل أي صفحة، وغيّر اختيارك في أي وقت. عند سحب موافقتك نحذف `_ecms_cid` و`ecms_ft`،
ونحذف ملفات Google وMeta وTikTok المذكورة أعلاه من نطاق موقعنا، ونعيد تحميل الصفحة دون أدواتها، ونتوقف عن إرسال أحداث زياراتك
من خوادمنا. أما موافقتك المحفوظة مع حساب أنشأته، فاطلب سحبها كما في البند ٧ من «سياسة الخصوصية». ويمكنك أيضًا حذف الملفات من إعدادات متصفحك.

### التواصل

[البريد الإلكتروني] · نموذج «تواصل معنا».

---

## English

### What are cookies?

Small text files your browser keeps so a site can remember something between visits. We sometimes use the browser’s
local storage with them, which also stays on your device.

### Where analytics and ad tools run

No third-party script or cookie runs on ECMS Pro pages before you consent. Once you consent, and **on our marketing pages
only** (such as the home page, features, pricing, about us, the blog, the campaign pages, the demo request and contact pages), we may load:

- **Google Analytics** (Google): with your “Analytics” consent;
- **Google Ads** (Google), the **Meta Pixel** (Facebook and Instagram) and the **TikTok Pixel**: with your “Marketing”
  consent.

These tools never run on the signup page, in the help center, on the legal pages, inside your account, or on center
websites and the student and guardian portal.

With the same consent, our servers send Google Analytics, Meta and TikTok events such as a page visit, a press on the
WhatsApp button, a demo request, an account creation, the start of the trial and the first payment of a center’s
subscription (the amount without VAT). Section 2 of the privacy policy details what is sent.

### The cookies we use

| Name | Category | Where | Purpose | Lifetime |
|---|---|---|---|---|
| `ecms_consent` | Essential | The ECMS Pro website | Remembers your choice in the cookie banner | 180 days |
| `__Host-ecms_rt` | Essential | The admin console and center addresses, after sign-in | Keeps a user signed in securely (no script on the page can read it) | 30 days |
| `_ecms_cid` | Analytics | The ECMS Pro website | A random identifier linking your visits to measure site usage | 180 days |

### Google, Meta and TikTok cookies (only with your consent, on our marketing pages)

These companies set the following cookies on our site’s domain and use them under their own policies.

| Name | Company | Category | Purpose | Lifetime |
|---|---|---|---|---|
| `_ga` and `_ga_<id>` | Google (Google Analytics) | Analytics | Tell browsers and sessions apart to measure site usage | 180 days (set by us) |
| `_gcl_au`, `_gcl_aw` and other `_gcl_` cookies | Google (Google Ads) | Marketing | Link your visit to the Google ad you came from, to measure our ads | 180 days (set by us) [—] |
| `_fbp` | Meta | Marketing | Tell browsers apart to measure our ads on Facebook and Instagram | 90 days |
| `_fbc` | Meta | Marketing | Keep the click identifier of the Facebook or Instagram ad you came from | 90 days |
| `_ttp` and `_tt_enable_cookie` | TikTok | Marketing | Tell browsers apart to measure our ads on TikTok | 13 months |
| `ttcsid` and `ttcsid_<id>` | TikTok | Marketing | Tell sessions apart | [—] |

We ask Meta for no “advanced matching” on the page, and its tool may not read our forms. Google Analytics does not share
its cookies with center domains.

### In the browser’s storage

- **Visit source (`ecms_utm`, session storage):** the campaign tags you arrived with (such as `utm_source`) and the first
  page, with no identifier. It lasts until you close the tab, and is saved with your demo request or account if you send
  one. [For review: is it essential?]
- **First visit (`ecms_ft`, local storage):** the campaign tags of your first visit and its time; kept only with your
  “Analytics” consent, and deleted when you withdraw it.
- **App preferences:** the system keeps the interface language, digit style, dark or light mode and density in your browser’s local storage (`ecms.prefs`), on your device only.
- **Center device settings (essential, on center addresses only):** a reception computer’s browser keeps its settings in
  local storage (`ecms.pos.terminal`: receipt paper size, beep, automatic printing, full screen and scan timings), and
  `ecms.cards.layout` keeps the chosen student-card print layout. Neither holds personal data.
- **Duplicate-payment protection (essential, on center addresses only):** if the connection drops while a payment is
  being recorded at the reception screen, the browser keeps that attempt’s key and details in session storage
  (`ecms.pos.unconfirmed`) until the system confirms it, so the payment is never recorded twice. It is cleared when the
  tab is closed.
- **Signup:** the signup session token lives only in the page’s memory and is never stored.

### Without cookies

**Performance:** we measure how fast a sample of pages loads, with no cookie or identifier, and keep only aggregated
figures.

### Changing your choice

Press “Cookie settings” at the bottom of any page and change your choice at any time. When you withdraw consent we delete
`_ecms_cid` and `ecms_ft`, delete the Google, Meta and TikTok cookies listed above from our site’s domain, reload the page
without their tools and stop sending your visits’ events from our servers. To withdraw the consent kept with an account you
created, ask us as section 7 of the privacy policy explains. You can also delete cookies in your browser’s settings.

### Contact

[Email] · the “Contact us” form.
