---
slug: center-website-on-google
category: guides
tags: [موقع المركز, website, جوجل, google]
author_ar: فريق ECMS Pro
author_en: The ECMS Pro team
title_ar: "كيف يظهر موقع مركزك التعليمي في نتائج جوجل"
title_en: "How your education center’s website shows up on Google"
seo_title_ar: ظهور موقع المركز التعليمي في جوجل
seo_title_en: Getting your center’s website found on Google
excerpt_ar: ملف النشاط التجاري على جوجل، وصفحات يفهمها محرك البحث، وعنوان واحد ثابت للموقع، ومحتوى يجيب عن أسئلة أولياء الأمور: خطوات عملية ليجدك من يبحث عن مركز قريب.
excerpt_en: "A Google Business Profile, pages search engines understand, one steady address and content that answers parents’ questions: practical steps to be found nearby."
# Draft-only fields (SEO-D phase 1, docs/design/copy/seo-keywords.md); removed when the post is seeded.
target_keyword_ar: ظهور موقع المركز التعليمي في جوجل
target_keyword_en: tuition center website on Google
secondary_keywords_ar: [تسويق مركز تعليمي على جوجل, إضافة السَّنتر على خرائط جوجل, تحسين ظهور موقع المركز في محركات البحث]
keyword_map_row: K30
cover: "existing feat.center-website.public.phone.{ar,en} (Al-Nour’s site as visitors see it, «أكاديمي» design); or new blog.center-website-on-google.cover: a phone search for a subject and an area, with the center’s site and its groups page in the results (illustrative, no real search engine branding beyond the word)"
links_after_publish: [/blog/private-tutoring-center-guide]
claims_to_recheck_after_seo_b: "structured data (geo and course times are being fixed in SEO-B); verification fields for centers are not in the UI yet, so the article only describes verifying an own domain at its DNS provider"
---

## العربية

حين يبحث ولي الأمر عن مركز لابنه، يكتب غالبًا المادة والصف والمنطقة: «مركز فيزياء للثانوية العامة في مدينة نصر»، أو اسم مدرس يعرفه. والمركز الذي يظهر في الصفحة الأولى يحصل على المكالمة، حتى لو كان غيره أقرب أو أفضل.

لا يحتاج الظهور في جوجل إلى حيل. يحتاج إلى معلومات صحيحة ومتسقة، وموقع يفهمه محرك البحث، ومحتوى يجيب عن أسئلة أولياء الأمور. هذه خطوات عملية تبدأ بها اليوم.

### كيف يبحث أولياء الأمور عن مركز؟

- **بالمادة والصف والمنطقة:** «دروس كيمياء الثالث الثانوي في المعادي».
- **باسم المدرس:** كثير من أولياء الأمور يتبعون مدرسًا بعينه.
- **من الهاتف وعلى الخريطة:** «مركز تعليمي قريب مني».
- **بعد التوصية:** يسمع ولي الأمر عن مركزك، ثم يبحث عن اسمه ليتأكد.

لكل نوع من هذه الأبحاث مكان يظهر فيه مركزك: الخريطة، أو موقعك، أو صفحة المدرس فيه.

### 1. ابدأ بملف نشاطك التجاري على جوجل

أول ما يظهر في البحث المحلي عادةً هو الخريطة وبطاقات الأنشطة التجارية. أنشئ ملفًا لمركزك في «ملف النشاط التجاري على Google»، وأكمل فيه:

- اسم المركز كما هو على اللافتة، والعنوان الدقيق، وأرقام التواصل، ومواعيد العمل.
- فئة النشاط المناسبة، وصورًا حقيقية للمركز والقاعات.
- رابط موقع مركزك.

واجعل الاسم والعنوان والأرقام مكتوبة بالطريقة نفسها في الملف وفي موقعك وفي صفحاتك على مواقع التواصل؛ فالاتساق يساعد محرك البحث على الثقة في معلوماتك.

### 2. موقع يفهمه محرك البحث

موقع المركز في ECMS Pro يُبنى من بيانات النظام، ويُعدّ لمحركات البحث من البداية:

- **عنوان ووصف لكل صفحة:** تكتب «وصف الموقع» في «الإعدادات» ← «محركات البحث والتذييل»، وهو النص الذي قد يعرضه جوجل تحت اسم موقعك في النتائج. ولكل صفحة «وصف الصفحة في نتائج البحث»، ولكل مجموعة ومدرس «عنوان الصفحة في نتائج البحث» و«وصف الصفحة في نتائج البحث».
- **بيانات منظمة:** يصف الموقع لمحركات البحث مركزك مؤسسةً تعليمية: عنوانه بالمدينة أو الحي والمحافظة، وأرقام التواصل التي تنشرها، و«مواعيد العمل بالتفصيل»، وموقعه على الخريطة، ومجموعاته الدراسية بمواعيدها، ومدرسيه.
- **خريطة للموقع:** تجدها محركات البحث على العنوان `/sitemap.xml` في موقعك، وفيها صفحاته المنشورة وصفحات مجموعاته ومدرسيه، وتتحدث مع كل نشر، ولا تضم الصفحات التي تخفيها من محركات البحث.
- **نسختان باللغتين:** إذا فعّلت «النسخة الإنجليزية» تظهر الصفحات المكتملة بالإنجليزية تحت `/en`، ويعرّف الموقع محركات البحث بالنسختين.
- **سرعة على الهاتف:** لا تُحمَّل الخريطة إلا عند الضغط عليها، فتفتح الصفحة أسرع.
- **بطاقة «جاهزية محركات البحث»:** تعرضها «نظرة عامة» في «الموقع الإلكتروني» بما اكتمل في موقعك وما ينقصه، مثل «وصف الموقع» و«العنوان والمحافظة» و«الموقع على الخريطة» و«مواعيد العمل بالتفصيل» و«نص بديل للصور»، وبجوار كل بند رابط إلى المكان الذي تكمله منه.

![موقع مركز النور التعليمي كما يراه الزوار على الهاتف، بتصميم «أكاديمي»](media:feat.center-website.public.phone.ar "phone: موقع المركز على هاتف ولي الأمر")

### 3. عنوان واحد ثابت لموقعك

يعمل موقع مركزك على رابط المركز، مثل `alnour.ecms.tadreb.live`، أو على نطاقك الخاص مثل `example.com`. وإذا ربطت نطاقك وتحققت منه، فاضغط «تعيينه نطاقًا أساسيًا للموقع»، ثم «نشر الموقع»: يصبح هذا النطاق العنوان الذي تعتمده محركات البحث لموقع مركزك، ومن يفتح صفحات الموقع على رابط المركز، من الزوار ومحركات البحث، يُحوَّل إلى نطاقك تلقائيًا تحويلًا دائمًا. أما دخول فريق المركز (`/admin`) وبوابة الطلاب وأولياء الأمور وشاشة الاستقبال وروابط النتائج فتبقى على رابط المركز. ويُفتح المركز على نطاقك بـ https تلقائيًا بعد التحقق.

اختر العنوان مرة واحدة، واكتبه في ملف نشاطك التجاري وصفحاتك على مواقع التواصل وإعلاناتك، ولا تغيّره كل عام. وإذا غيّرت رابط صفحة أو مجموعة أو مدرس، يبقى الرابط القديم يعمل، ويُحوِّل الزائر إلى الرابط الجديد.

### 4. محتوى يجيب عن أسئلة أولياء الأمور

محرك البحث يكافئ الصفحة التي تجيب عن سؤال الباحث. وأولياء الأمور يسألون: ما المواد؟ لأي صف؟ متى المواعيد؟ من المدرس؟ كم الرسوم؟ وهل توجد أماكن؟

- **المجموعات الدراسية:** تعرض الصفحة مواعيد كل مجموعة ومدرسها وصفها من النظام، وتتحدث تلقائيًا، فلا يرى ولي الأمر موعدًا قديمًا. وتختار إظهار الرسوم وحالة الأماكن: متاح، أو أماكن محدودة، أو مكتمل. ولكل مجموعة منشورة صفحتها، فاكتب لها عنوانًا في نتائج البحث يذكر المادة والصف والمنطقة، مثل «الفيزياء للثالث الثانوي في مدينة نصر».
- **صفحات المدرسين:** لكل مدرس «الوصف المختصر» و«نبذة عن المدرس» و«المؤهلات». وهذه الصفحة هي ما يظهر حين يبحث ولي الأمر باسم المدرس.
- **صفحة «عن المركز»:** اكتب فيها المنطقة والمراحل والمواد التي تدرّسها بكلمات طبيعية، كما يكتبها ولي الأمر في البحث.
- **الأخبار والنتائج والإنجازات:** محتوى جديد بانتظام يخبر محرك البحث أن الموقع حي.

اكتب نصوصك بنفسك؛ النص المنسوخ من موقع آخر لا يضيف إلى موقعك شيئًا.

### 5. الخصوصية أولًا

لا تعرض المجموعات في موقع المركز القاعات ولا أسماء الطلاب ولا الأعداد. ولا تُنشر صورة طالب أو اسمه قبل تأكيد «تم الحصول على موافقة ولي الأمر على النشر»، ولا صورة مدرس قبل موافقته، ولا يظهر رقم محمول المدرس أبدًا. ولا يضع الموقع أي أدوات تتبع أو إعلانات، لأن كثيرًا من زواره طلاب.

### 6. حوّل الزائر إلى طلب التحاق

الظهور في البحث نصف الطريق. النصف الآخر أن يتواصل الزائر معك: كل طلب من نموذج الموقع يصل إلى «طلبات الالتحاق» بحالته، فتتواصل مع صاحبه عبر واتساب، و«تسجيل طالب جديد بهذه البيانات» يفتح نموذج الطالب ببيانات الطلب. وتابع عدد الطلبات كل أسبوع؛ فهو أوضح مقياس لنجاح موقعك.

### 7. قِس ما يحدث: Google Search Console

Google Search Console أداة مجانية من Google: تُثبت بها ملكيتك للموقع، وترسل إليها خريطة الموقع `sitemap.xml`، فتعرف الكلمات التي ظهر فيها موقعك، وعدد مرات الظهور والضغط. ولا تحتاج إلى نطاق خاص لذلك: اختر التحقق بـ«HTML tag»، والصق الرمز في «رمز Google Search Console» من «الإعدادات» ← «محركات البحث والتذييل» ← «التحقق من ملكية الموقع»، واضغط «حفظ»، ثم «نشر الموقع»، ثم «Verify». وإذا كان لك نطاق خاص، فيمكنك أيضًا التحقق منه بسجل TXT في لوحة تحكم DNS عند الشركة التي سجّلته. وإذا جعلته النطاق الأساسي للموقع، فأضف نطاقك الخاص إلى Search Console، لا رابط المركز.

وفي القسم نفسه «رمز Bing Webmaster Tools» و«رمز التحقق من نطاق فيسبوك»، ويمكنك أيضًا أن تستورد موقعك إلى Bing من Google Search Console دون رمز جديد. والرموز وسوم عادية لا تتتبع أحدًا. الخطوات كاملة، ومعها ملف نشاطك على خرائط Google، في [ظهور موقع مركزك في جوجل](/help/website/center-website-google).

### أخطاء تؤخر ظهور موقعك

- **صفحات فارغة أو شبه فارغة:** صفحة مدرس بلا نبذة، أو صفحة «عن المركز» من سطر واحد. اكتب ما يكفي ليفهم الزائر ما تقدمه.
- **وصف مبدئي لم تغيّره:** يكتب النظام وصفًا أوليًا للموقع من اسم المركز ومحافظته والمواد التي يدرّسها. أعد كتابته بكلماتك أنت: ما يميز مركزك والمواد والمنطقة.
- **معلومات متضاربة:** رقم في الموقع ورقم آخر في ملف النشاط التجاري، أو عنوان قديم في صفحة على مواقع التواصل.
- **تغيير العنوان كل فترة:** كل عنوان جديد يبدأ من الصفر تقريبًا في ثقة محركات البحث.
- **صور دون وصف:** اكتب لكل صورة «النص البديل» في «مكتبة الوسائط»: جملة قصيرة تصف ما فيها، فهو ما يقرؤه محرك البحث.
- **موقع لا يتحدث:** مواعيد العام الماضي على الصفحة الرئيسية تُبعد ولي الأمر ومحرك البحث معًا. ولهذا تأخذ المجموعات المنشورة مواعيدها من النظام مباشرة.

### كم يستغرق الظهور؟

لا يظهر الموقع الجديد في الصفحة الأولى في يوم. تحتاج محركات البحث إلى أيام أو أسابيع لتزور الصفحات وتفهمها، والترتيب يتحسن مع المحتوى الجيد والروابط من مواقع أخرى وملف نشاط تجاري مكتمل. الاستمرار أهم من البداية القوية.

التفاصيل في [موقع المركز](/features/center-website) و[رابط خاص ونطاق لكل مركز](/features/center-address)، والخطوات في [إنشاء موقع المركز ونشره](/help/website/center-website) و[رابط المركز والنطاق الخاص](/help/website/center-domain). واقرأ أيضًا [موقع إلكتروني لمركزك التعليمي دون مبرمج](/blog/a-website-for-your-center)، و[دليل إدارة مركز الدروس الخصوصية](/blog/private-tutoring-center-guide).

### أسئلة شائعة

#### هل أحتاج إلى مبرمج لإنشاء موقع المركز؟

لا. تُنشأ مسودات صفحات موقعك عند إنشاء المركز من اسمه وشعاره وعنوانه وأرقامه، وتحررها بنفسك وتنشرها. لا يُنشر شيء قبل مراجعتك.

#### هل للموقع رسوم إضافية؟

لا، الموقع مشمول في الباقة.

#### هل يظهر الموقع بالإنجليزية؟

إذا فعّلت «النسخة الإنجليزية»، تظهر الصفحات المكتملة بالإنجليزية تحت `/en`.

#### هل أستطيع استخدام نطاقي الخاص؟

نعم. أضف نطاقك وتحقق منه من «إعدادات المركز» ← «النطاق»، ثم اجعله النطاق الأساسي للموقع، فيُحوَّل زوار الموقع على رابط المركز إليه تلقائيًا. ويبقى دخول فريق المركز وبوابة الطلاب وأولياء الأمور على رابط المركز.

## English

When parents look for a center for their child, they usually type the subject, the grade and the area, such as “physics for secondary 3 in Nasr City”, or the name of a teacher they know. The center on the first page gets the call, even when another one is closer or better.

Showing up on Google takes no tricks. It takes correct, consistent information, a website search engines understand, and content that answers parents’ questions. Here are practical steps you can start today.

### How do parents search for a center?

- **By subject, grade and area:** “chemistry lessons for secondary 3 in Maadi”.
- **By teacher’s name:** many parents follow a particular teacher.
- **On a phone, on the map:** “education center near me”.
- **After a recommendation:** a parent hears about your center, then searches its name to check.

Each kind of search has a place where your center appears: the map, your website, or a teacher’s page on it.

### 1. Start with your Google Business Profile

The first thing local results usually show is the map and business cards. Create a profile for your center in Google Business Profile and complete:

- The center’s name as it is on the sign, the exact address, contact numbers and opening hours.
- The right business category, and real photos of the center and its rooms.
- The link to your center’s website.

Write the name, address and numbers the same way in the profile, on your website and on your social media pages; consistency helps search engines trust your information.

### 2. A website search engines understand

A center website in ECMS Pro is built from the system’s data and prepared for search engines from the start:

- **A title and a description for each page:** you write the “Site description” under “Settings” → “Search engines and footer”, the text Google may show under your site’s name in the results. Every page has its “Description in search results”, and every course and teacher its “Title in search results” and “Description in search results”.
- **Structured data:** the site describes your center to search engines as an educational organization: its address with the city or district and the governorate, the contact numbers you publish, the “Detailed opening hours”, its location on the map, its courses with their times, and its teachers.
- **A sitemap:** search engines find it at `/sitemap.xml` on your site, listing its published pages and its course and teacher pages; it updates with every publish and leaves out the pages you hide from search engines.
- **Two languages:** turn on the English version and the pages complete in English appear under `/en`, and the site tells search engines about both versions.
- **Fast on phones:** the map loads only when tapped, so the page opens faster.
- **The “Search engine readiness” card:** “Overview” under “Website” shows what your site already has and what it still lacks, such as “Site description”, “Address and governorate”, “Location on the map”, “Detailed opening hours” and “Alt text for images”, with a link next to each item to where you complete it.

![Al-Nour Learning Center’s website as visitors see it on a phone, in the «Academic» design](media:feat.center-website.public.phone.en "phone: the center’s site on a parent’s phone")

### 3. One steady address for your site

Your center’s site runs on the center link, such as `alnour.ecms.tadreb.live`, or on your own domain, such as `example.com`. Once you connect and verify your domain, press “Make it the website’s main domain”, then “Publish the site”: it becomes the address search engines use for your center’s site, and anyone who opens the site’s pages on the center link, visitors and search engines alike, is sent to your domain automatically, with a permanent redirect. The staff sign-in (`/admin`), the student and guardian portal, the reception screen and the results links stay on the center link. The center opens on your domain over https by itself after verification.

Choose the address once, put it on your business profile, your social media pages and your ads, and do not change it every year. When you change the address of a page, a course or a teacher, the old address keeps working and sends visitors to the new one.

### 4. Content that answers parents’ questions

Search engines reward the page that answers the searcher’s question. Parents ask: which subjects? For which grade? When? Who teaches? How much? Are there places left?

- **Courses:** the page shows each group’s times, teacher and grade from the system, updated on their own, so parents never see an old time. You choose whether fees and the seats status show: available, limited places or full. Every published group also has its own page, so give it a title in search results that names the subject, the grade and the area, such as “Physics for 3rd secondary in Nasr City”.
- **Teacher pages:** each teacher has a short description, a bio and qualifications. This is the page that shows when a parent searches the teacher’s name.
- **The About page:** write the area, stages and subjects you teach in natural words, the way parents type them into a search.
- **News, results and achievements:** new content on a regular basis tells search engines the site is alive.

Write your own text; text copied from another site adds nothing to yours.

### 5. Privacy first

The groups on the center’s site never show the rooms, the students’ names or the numbers of students. A student’s photo or name is published only after you confirm the guardian’s consent, a teacher’s photo only with their consent, and a teacher’s mobile number never. The site adds no tracking or advertising tools, since many of its visitors are students.

### 6. Turn visitors into inquiries

Showing up in search is half the way. The other half is the visitor getting in touch: every message from the site’s form lands in Inquiries with its status, so you contact the sender on WhatsApp, and “Register a new student with these details” opens the student form with the request’s details. Watch the number of inquiries every week; it is the clearest measure of how your site is doing.

### 7. Measure it: Google Search Console

Google Search Console is a free Google tool: you prove there that the site is yours and send it the sitemap `sitemap.xml`, and you then see the searches your site appeared in, and how often it was shown and clicked. You need no domain of your own for it: choose the “HTML tag” verification, paste the code into “Google Search Console code” under “Settings” → “Search engines and footer” → “Site ownership verification”, press “Save”, then “Publish the site”, then “Verify”. If you have your own domain, you can also verify it with a TXT record in the DNS panel at the company you registered it with. If you made it the site’s main domain, add your own domain to Search Console, not the center link.

The same section holds “Bing Webmaster Tools code” and “Facebook domain verification code”, and you can also import your site into Bing from Google Search Console with no new code. The codes are plain tags that track no one. The full steps, with your profile on Google Maps, are in [Get your center’s website on Google](/help/website/center-website-google).

### Mistakes that hold your site back

- **Empty or near-empty pages:** a teacher page with no bio, or an About page of one line. Write enough for a visitor to understand what you offer.
- **A starter description you never changed:** the system writes a first description of the site from the center’s name, governorate and the subjects it teaches. Rewrite it in your own words: what sets your center apart, the subjects and the area.
- **Conflicting information:** one number on the site and another on the business profile, or an old address on a social media page.
- **Changing the address every so often:** each new address starts almost from zero in search engines’ trust.
- **Pictures without descriptions:** write each picture’s “Alt text” in the “Media library”: a short sentence describing what it shows; that is what search engines read.
- **A site that never changes:** last year’s times on the home page put off parents and search engines alike. That is why published groups take their times straight from the system.

### How long does it take?

A new site does not reach the first page in a day. Search engines need days or weeks to visit and understand the pages, and rankings improve with good content, links from other sites and a complete business profile. Keeping at it matters more than a strong start.

See [the center website](/features/center-website) and [an address and domain for every center](/features/center-address), and the steps in [Build and publish your center’s website](/help/website/center-website) and [The center link and your own domain](/help/website/center-domain). Read also [A website for your center, without a developer](/blog/a-website-for-your-center), and [How to run a private tutoring center](/blog/private-tutoring-center-guide).

### Frequently asked questions

#### Do I need a developer to build the center’s website?

No. Draft pages are created when your center is created, from its name, logo, address and numbers, and you edit and publish them yourself. Nothing is published before you review it.

#### Is there an extra fee for the website?

No, the website is included in the plan.

#### Does the site show in English?

If you turn on the English version, the pages complete in English appear under `/en`.

#### Can I use my own domain?

Yes. Add your domain and verify it under “Center settings” → “Domain”, then make it the site’s main domain, and the site’s visitors on the center link are sent to it automatically. The staff sign-in and the student and guardian portal stay on the center link.
