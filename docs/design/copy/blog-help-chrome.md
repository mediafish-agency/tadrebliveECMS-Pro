# Blog and help center: the texts around the posts

The posts and articles themselves are in `blog/*.md` and `help/*.md`; this file is everything ecms-site prints around
them (`docs/SAAS-DESIGN.md` §5.1: `/blog`, `/blog/:slug`, `/blog/tag/:tag`, `/help`, `/help/:cat`, `/help/:cat/:slug`,
`/help?q=`). Texts marked ✎ are block fields the CMS edits (`blog-latest.title` ≤ 120, `help-search.title` ≤ 120,
`help-search.placeholder` ≤ 80, `packages/shared/src/site/blocks.ts`); the rest is site-kit chrome that ships with
releases. Counts use «label: {{n}}» (docs/ARABIC-STYLE.md rule 10); dates go through `num()` («10/10/2026»).

## Blog index (`/blog`)

| Key | AR | EN |
|---|---|---|
| h1 (SEO-D, K22) | أدلة إدارة المراكز التعليمية | Guides to running an education center |
| crumb (a post's breadcrumb, its BreadcrumbList) | المدونة | Blog |
| lead | أخبار ECMS Pro وأدلة عملية لإدارة المركز التعليمي: الاستقبال والحضور والتحصيل والتواصل مع أولياء الأمور. | ECMS Pro news and practical guides to running an education center: the front desk, attendance, payments and parents. |
| featured | مقال مميز | Featured |
| latest ✎ (`blog-latest.title`) | أحدث المقالات | Latest posts |
| readMore | قراءة المقال | Read the post |
| date | {{date}} | {{date}} |
| author | بقلم: {{author}} | By {{author}} |
| readingTime | مدة القراءة بالدقائق: {{n}} | {{n}} min read |
| tags (aria) | الوسوم | Tags |
| empty.title | لا توجد مقالات بعد | No posts yet |
| empty.body | نكتب الآن أول المقالات. تابعنا قريبًا، أو تصفح مركز المساعدة. | We are writing the first posts. Check back soon, or browse the help center. |
| pager (aria) | صفحات المقالات | Post pages |
| pager.prev | السابق | Previous |
| pager.next | التالي | Next |
| pager.page | الصفحة: {{n}} من {{total}} | Page {{n}} of {{total}} |

Blog categories (`cms_categories`, kind `blog`; the editor's grouping: the site lists posts by date and by tag). A
post's `tags` hold its Arabic and its English tags; each language's pages show the tags written in its script.

| Category | AR | EN | Posts |
|---|---|---|---|
| `news` | أخبار ECMS Pro | ECMS Pro news | `ecms-pro-launch` |
| `guides` | أدلة عملية | Practical guides | `whatsapp-business-for-centers` (featured), `a-website-for-your-center`, `the-guardian-portal`, `front-desk-without-queues`, `a-message-after-every-session` |

The blog lists its posts newest first (`posts.ts` BLOG_ORDER), the first one featured: since SEO-D phase 2 the pillar
guide `private-tutoring-center-guide` (posts 15–24 are the guides of the keyword map, `seo-keywords.md` §7), before it the
accounting guide, at first the WhatsApp Business post.

## Tag page (`/blog/tag/:tag`)

| Key | AR | EN |
|---|---|---|
| h1 | الوسم: {{tag}} | Tag: {{tag}} |
| lead | كل المقالات المنشورة بهذا الوسم. | Every published post with this tag. |
| count | عدد المقالات: {{n}} | Posts: {{n}} |
| empty | لا توجد مقالات منشورة بهذا الوسم. | No published posts have this tag. |
| back | كل المقالات | All posts |

## Post page (`/blog/:slug`)

| Key | AR | EN |
|---|---|---|
| breadcrumb (aria) | مسار التنقل | Breadcrumb |
| breadcrumb.blog | المدونة | Blog |
| updated | آخر تحديث: {{date}} | Updated {{date}} |
| toc | في هذا المقال | In this post |
| share | مشاركة المقال | Share this post |
| share.whatsapp | مشاركة عبر واتساب | Share on WhatsApp |
| share.copy | نسخ الرابط | Copy link |
| share.copied | تم نسخ الرابط | Link copied |
| related | مقالات ذات صلة | Related posts |
| cta.title | جرّب ECMS Pro في مركزك | Try ECMS Pro at your center |
| cta.text | كل المزايا لمدة 14 يومًا، دون بيانات دفع. | Every feature for 14 days, no payment details. |
| cta.primary | ابدأ تجربتك المجانية | Start your free trial |
| cta.secondary | احجز عرضًا توضيحيًا | Book a demo |
| back | العودة إلى المدونة | Back to the blog |

## Help hub (`/help`)

| Key | AR | EN |
|---|---|---|
| h1 (SEO-D, K21; also the `help-search` block's title when it has none) | مركز المساعدة: كيف يمكننا مساعدتك؟ | Help center: how can we help? |
| lead | أدلة خطوة بخطوة لكل ما يعمل عليه فريق مركزك، بأسماء الأزرار كما تظهر في النظام. | Step-by-step guides to everything your center’s team works with, using the button names you see in the system. |
| search.label | البحث في مركز المساعدة | Search the help center |
| search.placeholder ✎ (`help-search.placeholder`) | اكتب سؤالك، مثل: طباعة الإيصال | Type your question, e.g. printing a receipt |
| search.submit | بحث | Search |
| categories | الأقسام | Categories |
| category.count | عدد المقالات: {{n}} | Articles: {{n}} |
| featured | البداية من هنا | Start here |
| contact.title | لم تجد ما تبحث عنه؟ | Didn’t find what you need? |
| contact.text | راسل فريق الدعم، وسنساعدك في أقرب وقت. | Write to our support team and we will help as soon as we can. |
| contact.cta | تواصل معنا | Contact us |
| contact.whatsapp | راسلنا عبر واتساب | Message us on WhatsApp |

## Category page (`/help/:cat`)

| Key | AR | EN |
|---|---|---|
| breadcrumb.help | مركز المساعدة | Help center |
| count | عدد المقالات: {{n}} | Articles: {{n}} |
| empty | لا توجد مقالات منشورة في هذا القسم بعد. | No articles have been published in this category yet. |
| others | أقسام أخرى | Other categories |

Category leads (one line under the category name; the names and slugs are in `help/README.md`):

| Category | AR | EN |
|---|---|---|
| `getting-started` | إنشاء حسابك، والصفحة الرئيسية، والبيانات الأساسية، والمجموعات ومواعيدها، وصفحة الطالب، واستيراد بياناتك. | Creating your account, the home page, master data, groups and their schedules, the student page, and importing your data. |
| `attendance` | كشف الحصة، وجهاز الحضور الذاتي، وبطاقات الطلاب. | The session register, the self check-in device and student cards. |
| `reception` | شاشة الاستقبال وتبويباتها، والطابعة الحرارية، وقارئ الرموز، والإيصالات. | The reception screen and its tabs, the thermal printer, the scanner and receipts. |
| `books` | الأصناف ورموزها الشريطية وملصقاتها، واستلام البضاعة والجرد والتقارير، والبيع والنسخ المجانية في شاشة الاستقبال، والطلبات والمرتجعات. | Items, their barcodes and labels, receiving goods, stock counts and reports, sales and free copies at the reception, orders and returns. |
| `payments` | خطط الدفع، والمستحقات، والرصيد، والاسترداد. | Payment plans, dues, credit and refunds. |
| `marks` | التسميع والواجب، والاختبارات، ورابط النتائج. | Recitation and homework, exams and the results link. |
| `messages` | رسائل واتساب لأولياء الأمور، وربط رقم المركز على واتساب للأعمال، ومحادثات واتساب. | WhatsApp messages to parents, connecting the center’s WhatsApp Business number, and WhatsApp chats. |
| `website` | إنشاء موقع المركز وتصميمه ونشره، وطلبات الالتحاق، ورابط المركز ونطاقه الخاص. | Building, designing and publishing your center’s website, its inquiries, and the center’s address and custom domain. |
| `portal` | تفعيل البوابة، ومن يدخلها، وما يظهر فيها، وروابط الدخول. | Turning the portal on, who signs in, what it shows and login links. |
| `learning` | إعداد المقررات والدروس والاختبارات الإلكترونية وتصحيحها، وأدوات كتابة الدروس، ودليل الطلاب وأولياء الأمور. | Building courses, lessons and online quizzes and grading them, the lesson tools, and the guide for students and guardians. |
| `subscription` | الدفع عبر فوري، والفواتير، والتجديد، والإلغاء. | Paying with Fawry, invoices, renewals and cancelling. |
| `admin` | إعدادات المركز، والمستخدمون والأدوار، والقوائم والتصدير، وإعداداتي وأجهزتي، والإشعارات والإعلانات، وربط المنصة التعليمية، وإعادة تهيئة بيانات المركز. | Center settings, users and roles, lists and exports, my settings and devices, notifications and announcements, the learning platform, and resetting the center’s data. |
| `accounting` | وردية الصندوق، والإيرادات والمصروفات الأخرى، واعتماد المصروفات، والخزائن والتحويلات، وشجرة الحسابات والقيود، والتقارير المالية. | Cash shifts, other income and expenses, approving expenses, treasuries and transfers, the chart of accounts and journal entries, and financial reports. |

## Article page (`/help/:cat/:slug`)

| Key | AR | EN |
|---|---|---|
| breadcrumb (aria) | مسار التنقل | Breadcrumb |
| updated | آخر تحديث: {{date}} | Updated {{date}} |
| toc | في هذا المقال | In this article |
| related | مقالات ذات صلة | Related articles |
| back | العودة إلى {{category}} | Back to {{category}} |
| contact | لم تجد إجابتك؟ تواصل معنا | Didn’t find your answer? Contact us |

## Search results (`/help?q=`)

Server-side, over the normalized `search_text`, rate-limited and never cached (§5.1).

| Key | AR | EN |
|---|---|---|
| h1 | نتائج البحث: «{{q}}» | Search results: “{{q}}” |
| count | عدد النتائج: {{n}} | Results: {{n}} |
| none.title | لا توجد نتائج | No results |
| none.hint | جرّب كلمة واحدة أو كلمات أعم، مثل «الإيصال» أو «الحضور»، أو تصفح الأقسام. وإن لم تجد إجابتك، فتواصل معنا. | Try a single word or broader words, such as “receipt” or “attendance”, or browse the categories. If you still can’t find your answer, contact us. |
| error.short | اكتب حرفين على الأقل للبحث. | Type at least two characters to search. |
| error.rate | عمليات بحث كثيرة في وقت قصير. حاول مرة أخرى بعد قليل. | Too many searches in a short time. Try again shortly. |
| clear | مسح البحث | Clear search |
