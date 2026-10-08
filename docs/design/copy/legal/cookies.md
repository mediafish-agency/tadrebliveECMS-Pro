# سياسة ملفات تعريف الارتباط — Cookie policy

> **مسودة — تحتاج إلى مراجعة قانونية**
>
> **DRAFT — requires legal review.** The cookie list follows `docs/SAAS-DESIGN.md` §1.6 and the app’s code
> (`apps/api/src/auth/cookies.ts`). S1 must confirm the final names and lifetimes of the marketing identifiers before
> publication (marked [—]).

الإصدار: [1.0] · تاريخ السريان: [—] / Version: [1.0] · Effective date: [—]

---

## العربية

### ما ملفات تعريف الارتباط؟

ملفات نصية صغيرة يحفظها المتصفح ليتذكر الموقع أمرًا ما بين الزيارات. نستخدم القليل منها، ومن نطاقاتنا فقط: **لا يعمل أي
برنامج أو ملف من طرف ثالث على صفحات ECMS Pro**. وما نرسله إلى Google أو Meta بموافقتك يُرسل من خوادمنا.

### الملفات التي نستخدمها

| الاسم | الفئة | أين | الغرض | المدة |
|---|---|---|---|---|
| `ecms_consent` | ضرورية | موقع ECMS Pro | حفظ اختيارك في نافذة ملفات تعريف الارتباط | 180 يومًا |
| `__Host-ecms_rt` | ضرورية | لوحة الإدارة وروابط المراكز بعد تسجيل الدخول | إبقاء المستخدم مسجلًا للدخول بأمان (لا يقرؤه أي برنامج على الصفحة) | 30 يومًا |
| `_ecms_cid` | قياس الاستخدام | موقع ECMS Pro | معرّف عشوائي يربط زياراتك لقياس استخدام الموقع؛ لا يُنشأ إلا بموافقتك، ويُحذف عند سحبها | 180 يومًا |
| [معرّفا الإعلانات fbp وfbc] | الإعلانات | موقع ECMS Pro | قياس نتائج إعلاناتنا على Meta؛ لا يُنشآن إلا بموافقتك | [—] |

### دون ملفات تعريف ارتباط

- **قياس الأداء:** نقيس سرعة تحميل عينة من الصفحات دون أي ملف أو معرّف، ونحفظ الأرقام مجمعة فقط.
- **تفضيلات التطبيق:** يحفظ النظام لغة الواجهة وشكل الأرقام والوضع الداكن أو الفاتح وكثافة العرض في التخزين المحلي للمتصفح (`ecms.prefs`)، على جهازك فقط.
- **إعدادات أجهزة المركز (ضرورية، على رابط المركز فقط):** يحفظ متصفح جهاز الاستقبال إعداداته في التخزين المحلي
  (`ecms.pos.terminal`: مقاس ورق الإيصال، والتنبيه الصوتي، والطباعة التلقائية، وملء الشاشة، ومدد المسح)، ويحفظ
  `ecms.cards.layout` تخطيط طباعة بطاقات الطلاب المختار. ولا يحفظان أي بيانات شخصية.
- **حماية الدفع من التكرار (ضرورية، على رابط المركز فقط):** إذا انقطع الاتصال أثناء تسجيل دفعة في شاشة الاستقبال،
  يحتفظ المتصفح بمفتاح العملية وبياناتها في تخزين الجلسة (`ecms.pos.unconfirmed`) حتى يتأكد النظام منها، فلا تُسجَّل
  الدفعة مرتين. ويُحذف عند إغلاق علامة التبويب.
- **التسجيل:** رمز جلسة إنشاء الحساب يبقى في ذاكرة الصفحة فقط ولا يُحفظ.

### كيف تغيّر اختيارك

اضغط «إعدادات ملفات تعريف الارتباط» في أسفل أي صفحة، وغيّر اختيارك في أي وقت. عند سحب موافقتك نحذف `_ecms_cid` ونتوقف عن
إرسال أي أحداث. ويمكنك أيضًا حذف الملفات من إعدادات متصفحك.

### التواصل

[البريد الإلكتروني] · نموذج «تواصل معنا».

---

## English

### What are cookies?

Small text files your browser keeps so a site can remember something between visits. We use few, all from our own
domains: **no third-party script or cookie runs on ECMS Pro pages.** What we send to Google or Meta with your consent is
sent from our servers.

### The cookies we use

| Name | Category | Where | Purpose | Lifetime |
|---|---|---|---|---|
| `ecms_consent` | Essential | The ECMS Pro website | Remembers your choice in the cookie banner | 180 days |
| `__Host-ecms_rt` | Essential | The admin console and center addresses, after sign-in | Keeps a user signed in securely (no script on the page can read it) | 30 days |
| `_ecms_cid` | Analytics | The ECMS Pro website | A random identifier linking your visits to measure site usage; created only with your consent and deleted when you withdraw it | 180 days |
| [the fbp and fbc ad identifiers] | Marketing | The ECMS Pro website | Measuring our ads on Meta; created only with your consent | [—] |

### Without cookies

- **Performance:** we measure how fast a sample of pages loads, with no cookie or identifier, and keep only aggregated figures.
- **App preferences:** the system keeps the interface language, digit style, dark or light mode and density in your browser’s local storage (`ecms.prefs`), on your device only.
- **Center device settings (essential, on center addresses only):** a reception computer’s browser keeps its settings in
  local storage (`ecms.pos.terminal`: receipt paper size, beep, automatic printing, full screen and scan timings), and
  `ecms.cards.layout` keeps the chosen student-card print layout. Neither holds personal data.
- **Duplicate-payment protection (essential, on center addresses only):** if the connection drops while a payment is
  being recorded at the reception screen, the browser keeps that attempt’s key and details in session storage
  (`ecms.pos.unconfirmed`) until the system confirms it, so the payment is never recorded twice. It is cleared when the
  tab is closed.
- **Signup:** the signup session token lives only in the page’s memory and is never stored.

### Changing your choice

Press “Cookie settings” at the bottom of any page and change your choice at any time. When you withdraw consent we delete
`_ecms_cid` and stop sending events. You can also delete cookies in your browser’s settings.

### Contact

[Email] · the “Contact us” form.
