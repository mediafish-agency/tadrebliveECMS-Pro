# Demo request (`/demo`) and contact (`/contact`)

Both pages post to `POST /api/public/leads` (JS fetch) or `/api/public/leads/form` (303 without JS) and create a lead
(`kind = demo | contact`, `docs/SAAS-DESIGN.md` §2.1). Field rules follow the app: mobile numbers use
`normalizeEgMobile` and the Egyptian mask, inputs for phone and email are `dir="ltr"`. The governorate list is
`GOVERNORATES` from `@ecms/shared` (27 governorates, AR/EN labels). Honeypot and time trap are invisible.

## `/demo` — «احجز عرضًا توضيحيًا»

| Key | AR | EN |
|---|---|---|
| h1 | احجز عرضًا توضيحيًا | Book a demo |
| lead | خلال 30 دقيقة نعرض عليك النظام على بيانات مركز تجريبي، ونجيب عن أسئلتك، ونساعدك على تجهيز مركزك. العرض مجاني ودون أي التزام. | In 30 minutes we walk you through the system on a sample center, answer your questions and help you plan your setup. Free, with no commitment. |
| what.title | ماذا ستشاهد | What you will see |
| what.list | كشف الحضور والحضور الذاتي بالبطاقة / شاشة الاستقبال والتحصيل وطباعة الإيصال / خطط الدفع والأقساط والمتأخرات / الدرجات ورسائل واتساب لأولياء الأمور / استيراد طلابك من إكسل / واتساب للأعمال ومحادثات واتساب / موقع المركز وبوابة أولياء الأمور | Attendance and card self check-in / The reception screen, collecting and printing receipts / Payment plans, installments and overdue amounts / Marks and WhatsApp messages to parents / Importing your students from Excel / WhatsApp Business and WhatsApp chats / The center website and the parent portal |
| aside.whatsapp | تفضّل واتساب؟ راسلنا مباشرة | Prefer WhatsApp? Message us directly |
| aside.trial | أو ابدأ تجربتك المجانية الآن | Or start your free trial now |

### Form

| Field | Label AR | Hint / placeholder AR | Label EN | Hint / placeholder EN | Rule |
|---|---|---|---|---|---|
| name | الاسم | اكتب اسمك | Your name | Your full name | required, 2–80 |
| phone | رقم المحمول | 01X XXXX XXXX | Mobile number | 01X XXXX XXXX | required, Egyptian mobile |
| email | البريد الإلكتروني (اختياري) | name@example.com | Email (optional) | name@example.com | optional, valid email |
| center_name | اسم المركز | مثال: مركز النور التعليمي | Center name | e.g. Al Nour Education Center | required, 2–120 |
| governorate | المحافظة | اختر المحافظة | Governorate | Choose a governorate | required, `GOVERNORATES` |
| students_range | عدد الطلاب تقريبًا | — | Approximate number of students | — | required: «أقل من 100» / «من 100 إلى 300» / «من 300 إلى 700» / «أكثر من 700» — "Under 100" / "100 to 300" / "300 to 700" / "Over 700" |
| preferred_time | الوقت المناسب للتواصل | — | Best time to reach you | — | «في أي وقت» / «صباحًا (10 ص – 2 م)» / «مساءً (2 م – 8 م)» — "Any time" / "Morning (10 AM – 2 PM)" / "Evening (2 PM – 8 PM)" |
| message | ما الذي تريد أن تعرفه؟ (اختياري) | مثال: نستخدم دفتر تحصيل ونريد نقل 400 طالب | What would you like to know? (optional) | e.g. We use a paper ledger and want to move 400 students | optional, ≤ 1,000 |
| consent.marketing | أرغب في تلقي أخبار ECMS Pro وعروضه على رقم المحمول أو البريد الإلكتروني. | — | Send me ECMS Pro news and offers by mobile or email. | — | optional, unticked |
| privacy line | نستخدم بياناتك للرد على طلبك فقط. اقرأ سياسة الخصوصية. | — | We use your details only to answer your request. Read the privacy policy. | — | link to `/legal/privacy` |
| submit | إرسال الطلب | — | Send request | — | |
| submitting | جارٍ الإرسال… | — | Sending… | — | |

## `/contact` — «تواصل معنا»

| Key | AR | EN |
|---|---|---|
| h1 | تواصل معنا | Contact us |
| lead | لسؤال عن النظام أو الأسعار أو اشتراك مركزك، تواصل معنا عبر واتساب أو الهاتف، أو اكتب لنا وسنرد عليك في أقرب وقت. | For a question about the system, pricing or your center’s subscription, reach us on WhatsApp or by phone, or write to us and we will reply as soon as we can. |
| channels.title | طرق أخرى للتواصل | Other ways to reach us |
| channel.whatsapp | واتساب: {{whatsapp}} | WhatsApp: {{whatsapp}} |
| channel.phone | الهاتف: {{phone}} | Phone: {{phone}} |
| channel.email | البريد الإلكتروني: {{email}} | Email: {{email}} |
| channel.hours | مواعيد العمل: من السبت إلى الخميس، من 10 ص إلى 6 م | Working hours: Saturday to Thursday, 10 AM to 6 PM |
| support.note | إن كنت مستخدمًا لمركز قائم وتحتاج إلى مساعدة في النظام، فابدأ بمركز المساعدة، أو اطلب من مالك المركز التواصل معنا. | If you work at a center already using ECMS Pro and need help, start with the help center, or ask your center’s owner to contact us. |

The `contact` global holds the owner's decision of 2026-10-16: WhatsApp and phone **+20 11 25353363** (`+201125353363`);
no email and no working hours are shown (`channel.email` and `channel.hours` stay out while their values are empty).
Both can be added later in `/admin/content` → globals.

### Form

| Field | Label AR | Label EN | Rule |
|---|---|---|---|
| name | الاسم | Your name | required |
| phone | رقم المحمول | Mobile number | required, Egyptian mobile |
| email | البريد الإلكتروني (اختياري) | Email (optional) | optional |
| topic | الموضوع | Topic | required: «سؤال عن النظام» / «الأسعار واشتراك المركز» / «الدفع والفواتير» / «شراكة» / «موضوع آخر» — "A question about the system" / "Pricing and subscription" / "Payments and invoices" / "Partnership" / "Something else" |
| center_name | اسم المركز (اختياري) | Center name (optional) | optional |
| message | رسالتك | Your message | required, 10–2,000 |
| consent.marketing | أرغب في تلقي أخبار ECMS Pro وعروضه. | Send me ECMS Pro news and offers. | optional |
| submit | إرسال | Send | |

## Validation and result messages (both forms)

| Key | AR | EN |
|---|---|---|
| error.required | هذا الحقل مطلوب | This field is required |
| error.name | أدخل اسمًا من حرفين على الأقل | Enter at least two letters |
| error.phone | رقم المحمول غير صحيح | This mobile number is not valid |
| error.email | البريد الإلكتروني غير صحيح | This email address is not valid |
| error.message.short | اكتب رسالة من 10 أحرف على الأقل | Write at least 10 characters |
| error.tooLong | النص أطول من المسموح ({{max}} حرف) | This is longer than allowed ({{max}} characters) |
| error.rate | أرسلت طلبات كثيرة في وقت قصير. حاول مرة أخرى بعد قليل، أو راسلنا عبر واتساب. | You have sent several requests in a short time. Try again shortly, or message us on WhatsApp. |
| error.network | تعذّر إرسال طلبك. تحقق من اتصالك بالإنترنت وحاول مرة أخرى. | Your request could not be sent. Check your connection and try again. |
| error.server | حدث خطأ. حاول مرة أخرى، أو راسلنا عبر واتساب. | Something went wrong. Try again, or message us on WhatsApp. |
| success.demo.title | تم إرسال طلبك | Request sent |
| success.demo.body | سيتواصل معك فريق المبيعات على رقم {{phone}} لتحديد موعد العرض. | Our sales team will call {{phone}} to arrange your demo. |
| success.contact.title | تم إرسال رسالتك | Message sent |
| success.contact.body | شكرًا لتواصلك معنا. سنرد عليك في أقرب وقت. | Thank you for getting in touch. We will reply as soon as we can. |
| success.next | في انتظار ذلك، يمكنك أن تبدأ تجربتك المجانية الآن. | In the meantime, you can start your free trial now. |
| success.cta | ابدأ تجربتك المجانية | Start your free trial |
| success.back | العودة إلى الصفحة الرئيسية | Back to the home page |

[للمراجعة: لا تُذكر مدة رد محددة («خلال يوم عمل») إلا إذا التزم بها فريق المبيعات.] [REVIEW: only promise a response
time the sales team commits to.]

## WhatsApp click-to-chat (prefilled text)

| Key | AR | EN |
|---|---|---|
| demo | السلام عليكم، أرغب في حجز عرض توضيحي لنظام ECMS Pro لمركزي. | Hello, I would like to book an ECMS Pro demo for my center. |
| sales | السلام عليكم، لديّ سؤال عن نظام ECMS Pro. | Hello, I have a question about ECMS Pro. |
| desktop (soon pages) | السلام عليكم، أرغب في معرفة موعد إصدار تطبيق سطح المكتب. | Hello, please let me know when the desktop app is released. |
