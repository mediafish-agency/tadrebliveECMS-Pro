# SEO keyword map: ecms.tadreb.live

**Status: SEO-D phase 2 built (branch `seo-content-2`, 2026-10-29), waiting for its release.** §6's titles,
descriptions and H1s are in `seo.py` / `seo.md` and the CMS seed, with the deviations listed under §6; the ten drafts are
the blog posts 15–24 (`blog/15-…24-*.md`, the pillar featured), their claims re-verified against the product and the help
center; owner decisions O1–O4 (§10) applied. Phase 1 (research and proposals) was 2026-10-29. Plan: «ECMS Pro:
professional SEO», section SEO-D.

The map gives every indexable page of ecms.tadreb.live **one primary search term**, and no two pages share one. Center
websites (`*.ecms.tadreb.live` and custom domains) are SEO-B, not this file. The `/p/*` ad landings stay `noindex`:
they serve the paid keywords of `docs/CAMPAIGNS.md` §5 and are never an organic target.

## 1. How to read this file

- **Searched words vs. site words.** People search in colloquial Egyptian and often without hamza («برنامج سَنتر»،
  «سيستم سناتر»، «حضور وغياب بالبارْكود»، «كارنيه»، «مصاريف»). The site writes Egyptian MSA only
  (`docs/ARABIC-STYLE.md`: «المركز»، «بطاقة الطالب»، «الرمز الشريطي»، «المستحقات»). Primary terms of on-site copy are
  therefore MSA; colloquial forms are listed as secondary variants that the page answers through meaning, and that paid
  search covers word for word (CAMPAIGNS §5). See owner decision O1 (§10).
- **Spelling in this file.** `lint.py` scans every `.md` of the deck, this one included, and rejects some searched
  words. So a searched form that contains one is written **with one diacritic** («سَنتر»، «السَّنتر»، «بالبارْكود»،
  «الشِّيت»، «السِّيستم») or with the correct hamza («إرسال»، «لأكثر»). Search engines ignore diacritics and fold hamza
  forms, so it is the same query. To get the exact string for a tool (Keyword Planner, a Search Console filter), delete
  the diacritic.
- **Intent:** C = commercial («برنامج …»، «أسعار …»: wants a product), I = informational («كيف»، «دليل»، «تنظيم»،
  «متابعة»: wants to learn), T = task in the product (help center), N = navigational (the brand).
- **Priority:** P1 = high demand and high fit (do first), P2 = clear demand, P3 = low volume or support terms. These are
  estimates (§2.1); re-rank them with Search Console data 6–8 weeks after SEO-E.
- **URLs** are the Arabic paths; the English page of each is the same path under `/en` (`/en`, `/en/features/…`).
- **Status:** «live» (page exists, keep its target), «retitle» (page exists, title or H1 should change, §5–§6),
  «draft» (article in `blog/drafts/`), «later» (page not on main yet).

## 2. Research

### 2.1 Method and limits

- **Seed list:** CAMPAIGNS §5 and `docs/campaigns/google-keywords.csv` (80 rows, 11 ad groups: software, attendance,
  fees, whatsapp, website, pricing, brand, en-software, marks, groups, chat) and its negative lists; the current titles
  in `seo.md`; the 17 feature pages (`apps/api/src/cms/seed/pages/features.ts`); the 12 posts (`blog/*.md`) and 35 help
  articles (`help/*.md`).
- **Live search (2026-10-29):** about 20 web searches in Arabic and English for the head terms, their colloquial and
  MSA variants, «how / which / cost» questions and the English category terms, reading which pages rank.
- **Limits:** the search tool runs from outside Egypt and gives no search volumes and no autocomplete or «People also
  ask» boxes, so the variants below come from the ad plan, the ranking pages and the questions they answer. Before
  phase 2 is final, check volumes in Google Ads Keyword Planner (location Egypt, Arabic) and, once SEO-E is done, the
  Search Console queries per page.

### 2.2 What ranks today (research notes only)

Competitor and vendor names below are **for this analysis only and must never appear in site copy, posts, help or
ads** (copy deck rule: no competitor names).

| Query family | What ranks | What it means for us |
|---|---|---|
| «برنامج إدارة المراكز التعليمية» (MSA head) | A general Arabic ERP / accounting vendor with a dedicated landing page on that exact phrase (daftra.com); desktop programs sold on freelance marketplaces (Khamsat). | Competitive but beatable with a focused home page and the features hub; the vendor is generic (not tutoring-specific). |
| «برنامج سَنتر»، «سيستم سناتر»، «برنامج سناتر» (colloquial heads) | Mostly news about the ministry and private centers, and freelance gigs; no strong product page. | The colloquial demand is under-served organically; we can only meet it in MSA on-site (O1), so paid search stays important for these exact words. |
| «حضور وغياب بالبارْكود»، «سجل حضور وغياب الطلاب»، «الشِّيت» templates | Freelance offers for USD 25–50 barcode/Excel systems (Mostaql, Khamsat); a time-tracking SaaS’s Arabic blog (jibble.io); Excel template sites. | Informational guides about the register and absences can rank (seo-02), and the feature page owns the «برنامج …» form. |
| «برنامج حسابات الدروس الخصوصية / المعاهد» | An Access-based program for institutes (Khamsat); generic tutoring articles. | Weak competition for a real fees page (/features/payments) and an arrears guide (seo-03). |
| «منصة تعليمية للمدرسين / لأصحاب السَّناتر»، «عمل منصة تعليمية» | Almost only freelance offers to build platforms (Khamsat, Mostaql), with HLS/DRM promises. | Strong opening: /features/learning for the product term, seo-09 for «عمل منصة تعليمية» with honest protection limits. |
| WhatsApp to parents | WhatsApp API resellers’ education pages (Wati, LetsBot) and generic chatbot vendors. | None ties messages to attendance and fees; /features/whatsapp-business and the parents guide (seo-04) fit. |
| Tutoring-center software, English | Global directories and SaaS (Capterra / GetApp listings, Teach ’n Go, Tutorbase), and small Egyptian/MENA SaaS self-promoting on LinkedIn and Product Hunt (Class A, XeduOS); a Saudi-style SaaS on Mostaql (Sentryk). | English pages should carry «Egypt», «Arabic» and «WhatsApp» qualifiers; low priority versus Arabic. |
| «ظهور السَّنتر في جوجل»، local search | Generic local-SEO articles (Malaysia, US); no Arabic guide for centers. | seo-08 can rank; it also helps sell the center website. |

**Context to avoid:** news through 2026 covers the ministry’s statements about private centers (licensing, closures,
and from September 2026 approval for online platforms and online exams). Content must not discuss licensing or the
legal status of centers, and must not claim any approval. The ad negatives (CAMPAIGNS §5: government schools, ministry,
exam results, jobs, free-forever, piracy) apply to SEO targeting too.

### 2.3 Questions people ask, and where we answer them

| Question (as asked) | Answered in |
|---|---|
| كيف أدير مركز دروس خصوصية؟ / إزّاي أنظم السَّنتر؟ | seo-01 (pillar) |
| كيف أسجّل الحضور بالكارنيه أو البارْكود؟ | /features/attendance, /blog/attendance-with-qr-cards, seo-02 |
| كيف أتابع غياب الطلاب وأقلله؟ | seo-02 |
| كيف أرسل الغياب لولي الأمر على واتساب؟ | /features/reminders, seo-04, help «رسائل واتساب لأولياء الأمور» |
| كيف أحسب مستحقات الطلاب وأتابع المتأخرين؟ | /features/payments, seo-03 |
| هل يوجد برنامج سَنتر مجاني؟ | /pricing (14-day trial, no payment details; no free-forever plan) |
| كم سعر برنامج سَنتر؟ | /pricing (prices only from the plans’ rows; posts never state a price) |
| هل أنتقل من الإكسل إلى برنامج؟ | seo-05 |
| كيف أنظم مواعيد المجموعات والقاعات؟ | /features/groups-schedules, seo-06 |
| كيف أبيع المذكرات وأتابع المخزن؟ | seo-07, help «الكتب والمذكرات» |
| كيف يظهر السَّنتر في جوجل وعلى الخريطة؟ | seo-08 |
| كيف أعمل منصة تعليمية؟ هل يمكن منع تسجيل الفيديو؟ | seo-09 (honest limits, `learning/claims.md`) |
| من يرى حسابات المركز؟ هل يرى المدرس الفلوس؟ | /features/roles, seo-10 |

## 3. Rules the map follows

1. One primary term per URL; a primary is never repeated as another page’s primary.
2. «برنامج …» (C) → home, the features hub, a feature page or pricing. «كيف / دليل / تنظيم / متابعة …» (I) → a blog
   post. «خطوات / شرح / ربط / استيراد …» inside the product (T) → a help article.
3. Help articles keep task titles (the step names of the product), so they rank for «how do I … in ECMS Pro» and do
   not compete with feature pages; where a help title equals a feature term today, §5 proposes a task-style title.
4. Blog posts link to the feature page that owns the commercial term (≥ 2 feature links per post) and to the matching
   help articles; feature pages link back through a related-articles block (§8).
5. Brand terms («ecms pro»، «ecms tadreb») land on the home page; no page targets them otherwise.

## 4. The keyword map

| # | Primary (AR) | Primary (EN) | Secondary variants (searched forms included) | Intent | Pri. | Target URL | Status |
|---|---|---|---|---|---|---|---|
| K01 | برنامج إدارة المراكز التعليمية | education center management software | نظام إدارة المراكز التعليمية، برنامج إدارة مركز تعليمي، برنامج سَنتر، برنامج إدارة سَنتر، برنامج سَنتر تعليمي، برنامج سناتر، سيستم سناتر، سيستم سَنتر، تطبيق إدارة سَنتر · learning center management system, center management system egypt; brand: ecms pro, ecms tadreb | C | P1 | `/` | live (retitled in phase 2) |
| K02 | برنامج إدارة الدروس الخصوصية | tuition center management system | (2026-10-30: «برنامج سَنتر دروس خصوصية» moved to K53; «برنامج مجموعات دروس خصوصية»، «برنامج للمدرسين الخصوصيين»، «برنامج إدارة مجموعات المدرس» to K51) · tuition centre management system, coaching center management software | C | P1 | `/features` | live (retitled in phase 2) |
| K03 | برنامج حضور وغياب الطلاب | student attendance system QR code | برنامج حضور وغياب، برنامج حضور وغياب بالبارْكود، حضور وغياب بالبارْكود، حضور وغياب بالكارنيه، برنامج حضور وغياب لسَنتر، برنامج غياب الطلاب، حضور الطلاب بالكارت · student attendance app | C | P1 | `/features/attendance` | live (retitled in phase 2) |
| K04 | برنامج طباعة إيصالات الطلاب | receipt printing for tuition centers | برنامج إيصالات سَنتر، برنامج طباعة إيصالات، شاشة استقبال المركز التعليمي | C | P2 | `/features/reception` | live (retitled in phase 2) |
| K05 | برنامج تحصيل رسوم الطلاب | tuition fee management software | برنامج تحصيل مصاريف الطلاب، برنامج مصاريف السَّنتر، برنامج أقساط الطلاب، برنامج اشتراكات الطلاب (phase 2: the «برنامج حسابات …» family moved to K49) | C | P1 | `/features/payments` | live |
| K06 | برنامج رصد درجات الطلاب | student marks and results software | برنامج درجات الطلاب، برنامج رصد الدرجات، برنامج نتائج الطلاب، برنامج متابعة درجات الطلاب، إرسال نتائج الطلاب واتساب | C | P2 | `/features/marks` | live (retitled in phase 2) |
| K07 | رسائل الغياب لأولياء الأمور | absence messages to parents | إرسال الغياب واتساب، رسالة غياب الطالب لولي الأمر، رسائل تذكير بالمستحقات | C | P2 | `/features/reminders` | live (retitled in phase 2) |
| K08 | رسائل واتساب لأولياء الأمور | WhatsApp messages to parents | رسايل واتساب لاولياء الامور، برنامج رسائل واتساب لسَنتر، واتساب بيزنس لسَنتر، رسائل ولي الامر سَنتر، إرسال الدرجات لولي الامر | C | P1 | `/features/whatsapp-business` | live |
| K09 | واتساب للأعمال لأكثر من موظف | multi-user WhatsApp Business inbox | واتساب لأكثر من مستخدم، واتساب بيزنس متعدد المستخدمين، صندوق وارد واتساب | C | P3 | `/features/whatsapp-chat` | live (retitled in phase 2) |
| K10 | موقع إلكتروني لمركز تعليمي | website for an education center | عمل موقع لسَنتر، موقع لسَنتر دروس، تصميم موقع سَنتر تعليمي، موقع مركز تعليمي، عمل موقع لمدرس | C | P2 | `/features/center-website` | live (retitled in phase 2) |
| K11 | بوابة أولياء الأمور | parent portal for tuition centers | بوابة ولي الأمر، متابعة ولي الأمر لدرجات ابنه، متابعة الطالب أونلاين | C | P2 | `/features/portal` | live (retitled in phase 2) |
| K12 | منصة تعليمية للمراكز | online learning platform for teachers | منصة تعليمية للمدرسين، منصة تعليمية لأصحاب السَّناتر، اختبارات إلكترونية بتصحيح تلقائي، فيديو محمي للطلاب | C | P2 | `/features/learning` | live (retitled in phase 2) |
| K13 | اشتراك تلقائي في tadreb.live | tadreb.live automatic enrollment | ربط المركز بموقعه التعليمي على tadreb.live | N | P3 | `/features/lms` | live (retitled in phase 2) |
| K14 | صلاحيات المستخدمين في المركز | staff roles and permissions | أدوار الموظفين في برنامج المركز، إخفاء الحسابات عن المدرس | C | P3 | `/features/roles` | live (retitled in phase 2) |
| K15 | استيراد بيانات الطلاب من إكسل | import students from Excel | نقل بيانات الطلاب من إكسل، تصدير قوائم الطلاب إلى إكسل | C | P3 | `/features/import-export` | live (retitled in phase 2) |
| K16 | قاعدة بيانات مستقلة لكل مركز | separate database per center | نطاق خاص لموقع المركز، نسخ احتياطي يومي لبيانات المركز | C | P3 | `/features/center-address` | live (retitled in phase 2) |
| K17 | لوحة متابعة المركز التعليمي | education center dashboard | مؤشرات أداء المركز، ملخص المركز اليومي | C | P3 | `/features/dashboard` | live |
| K18 | برنامج مواعيد المجموعات والحصص | class schedule software for tutors | برنامج جدول الحصص، برنامج مواعيد المجموعات، برنامج مواعيد الدروس الخصوصية، برنامج جدول مواعيد الحصص | C | P2 | `/features/groups-schedules` | live (retitled in phase 2) |
| K19 | برنامج إدارة بيانات الطلاب | student records software | برنامج شئون الطلاب للمراكز، ملف الطالب وولي الأمر | C | P3 | `/features/students` | live (retitled in phase 2) |
| K20 | أسعار برنامج إدارة المراكز التعليمية | tuition center software pricing | سعر برنامج سَنتر، أسعار برامج إدارة السَّناتر، برنامج سَنتر اشتراك شهري، سعر سيستم سَنتر | C | P1 | `/pricing` | live (retitled in phase 2) |
| K21 | شرح استخدام النظام | ECMS Pro help | شرح برنامج ECMS Pro، دليل استخدام ECMS Pro | N | P3 | `/help` | live (retitled in phase 2) |
| K22 | نصائح إدارة المراكز التعليمية | how to run an education center | مقالات إدارة المراكز التعليمية | I | P3 | `/blog` | live (retitled in phase 2) |
| K23 | إدارة مركز الدروس الخصوصية | how to run a tutoring center | كيف تدير مركز دروس خصوصية، إدارة سَنتر دروس خصوصية، تنظيم مركز تعليمي | I | P1 | `/blog/private-tutoring-center-guide` | live (post 15) |
| K24 | كشف حضور وغياب الطلاب | student attendance register | سجل حضور وغياب الطلاب، شيت حضور وغياب، متابعة غياب الطلاب، تقليل غياب الطلاب | I | P2 | `/blog/attendance-register-and-absences` | live (post 16) |
| K25 | متابعة مستحقات الطلاب | tracking student fees and arrears | تحصيل متأخرات الطلاب، دفتر حسابات المدرس الخصوصي، تذكير ولي الأمر بالمصاريف | I | P2 | `/blog/student-dues-and-arrears` | live (post 17) |
| K26 | متابعة أولياء الأمور | parent communication for tutoring centers | التواصل مع أولياء الأمور، إشراك أولياء الأمور في متابعة الطالب، تقرير ولي الأمر | I | P2 | `/blog/following-up-with-parents` | live (post 18) |
| K27 | إدارة المركز التعليمي بالإكسل | running a tutoring center on Excel | شيت إكسل لإدارة سَنتر، شيت حسابات سَنتر، برنامج إكسل لإدارة السَّناتر | I | P2 | `/blog/from-excel-to-a-center-system` | live (post 19) |
| K28 | تنظيم مجموعات الدروس الخصوصية | organizing tutoring groups | توزيع الطلاب على المجموعات، سعة المجموعة وقائمة الانتظار، الحصة التعويضية | I | P2 | `/blog/organizing-tutoring-groups` | live (post 20) |
| K29 | توزيع الكتب والمذكرات على الطلاب | distributing books and handouts | برنامج كتب ومذكرات، مخزن المذكرات، بيع المذكرات في المركز | I | P2 | `/blog/books-and-handouts-distribution` | live (post 21) |
| K30 | ظهور موقع المركز التعليمي في جوجل | tuition center website on Google | تسويق مركز تعليمي على جوجل، إضافة السَّنتر على خرائط جوجل، تحسين ظهور موقع المركز في محركات البحث | I | P3 | `/blog/center-website-on-google` | live (post 22) |
| K31 | عمل منصة تعليمية للمدرس | building an online learning platform for teachers | إنشاء منصة تعليمية خاصة، منصة تعليمية بفيديو محمي، حماية فيديوهات الدروس من التسريب | I | P2 | `/blog/online-learning-platform-for-teachers` | live (post 23) |
| K32 | إدارة فريق عمل المركز التعليمي | managing tuition center staff | مهام سكرتير السَّنتر، توزيع المهام على موظفي المركز، تسليم الخزينة آخر اليوم | I | P3 | `/blog/running-the-center-team` | live (post 24) |
| K33 | تنظيم الاستقبال في المركز التعليمي | front desk setup for a tutoring center | طابعة إيصالات حرارية للمركز، قارئ رموز للمركز | I | P3 | `/blog/front-desk-without-queues` | live |
| K34 | رسالة لولي الأمر بعد الحصة | a message to parents after every session | رسالة الدرجات لولي الأمر | I | P3 | `/blog/a-message-after-every-session` | live |
| K35 | واتساب للأعمال للمراكز التعليمية | WhatsApp Business for education centers | واتساب بيزنس للمراكز التعليمية، واتساب API للمراكز | I | P2 | `/blog/whatsapp-business-for-centers` | live |
| K36 | إنشاء موقع لمركز تعليمي دون مبرمج | build a center website without a developer | عمل موقع لمركز تعليمي بنفسك | I | P3 | `/blog/a-website-for-your-center` | live (retitled in phase 2) |
| K37 | متابعة الطالب من هاتف ولي الأمر | following a student from a parent’s phone | متابعة درجات الطالب أونلاين | I | P3 | `/blog/the-guardian-portal` | live (retitled in phase 2) |
| K38 | حضور الطلاب ببطاقة QR | student attendance with QR cards | حضور الطلاب qr، كارنيه طلاب qr | I | P2 | `/blog/attendance-with-qr-cards` | live |
| K39 | تحصيل رسوم المركز وطباعة الإيصال | collecting fees and printing receipts | تحصيل مصاريف الطلاب | I | P3 | `/blog/collecting-fees-and-receipts` | live |
| K40 | رسائل واتساب تلقائية لأولياء الأمور | automatic WhatsApp messages to parents | إرسال الغياب تلقائيًا | I | P3 | `/blog/automatic-whatsapp-messages-to-parents` | live |
| K41 | رابط نتائج الطالب لولي الأمر | a results link for parents | إرسال النتيجة لولي الأمر | I | P3 | `/blog/results-link-for-parents` | live |
| K42 | كيف تختار برنامج إدارة مركز تعليمي | choosing education center management software | أفضل برنامج لإدارة المراكز التعليمية، مقارنة برامج إدارة السَّناتر | I | P2 | `/blog/choosing-a-center-management-system` | live (§5 C9) |
| K43 | باقة التعلّم | the Learning plan | — | N | P3 | `/blog/learning-plan` | live |
| K44 | خطوات استيراد الطلاب من ملف إكسل | steps to import students from Excel | — | T | P3 | `/help/getting-started/import-students` | live (retitled in phase 2) |
| K45 | ربط واتساب للأعمال برقم المركز | connect WhatsApp Business API | ربط واتساب API، واتساب كلاود API | T | P2 | `/help/messages/whatsapp-business` | live |
| K46 | طباعة بطاقات الطلاب بالرمز الشريطي وQR | print student ID cards with a barcode | طباعة كارنيهات الطلاب، كارنيه طلاب بالبارْكود | T | P2 | `/help/attendance/self-check-in-and-cards` | live |
| K47 | ربط نطاق خاص بموقع المركز | connect a custom domain | ربط دومين بموقع | T | P3 | `/help/website/center-domain` | live |
| K48 | بيع الكتب والمذكرات من شاشة الاستقبال | selling books at the front desk | — | T | P3 | `/help/reception/books-and-handouts` | live; K29’s «برنامج كتب ومذكرات» moves to `/features/books` when the books release adds that page |
| K49 | برنامج حسابات المراكز التعليمية | accounting for education centers | برنامج حسابات الدروس الخصوصية، برنامج حسابات سَنتر، برنامج حسابات سَنتر تعليمي، برنامج إيرادات ومصروفات المركز | C | P1 | `/features/accounting` | live (2026-10-29, phase 2's addition) |
| K50 | مخزون الكتب والمذكرات وبيعها | books and handouts: stock and sales | برنامج كتب ومذكرات، مخزن المذكرات، بيع الكتب في المركز | C | P2 | `/features/books` | live (2026-10-29, phase 2's addition; K29 keeps the «توزيع …» guide) |
| K51 | برنامج لمدرسي الدروس الخصوصية | software for private tutors | برنامج إدارة مجموعات الدروس الخصوصية، برنامج مجموعات دروس خصوصية، برنامج للمدرسين الخصوصيين، برنامج إدارة مجموعات المدرس، حضور بالكاميرا للمدرس · tuition teacher software, private tutor app egypt | C | P1 | `/features/private-tutors` | new (2026-10-30, owner’s audience) |
| K52 | برنامج للمدرسين | software for teachers | برنامج متابعة الطلاب للمدرس، برنامج درجات الطلاب للمدرس، برنامج تنظيم الطلاب والدرجات · teacher student management software. Not «منصة تعليمية للمدرس» (K31, post 23) nor «منصة تعليمية للمراكز» (K12, `/features/learning`): the page links to both | C | P1 | `/features/teachers` | new (2026-10-30, owner’s audience) |
| K53 | برنامج إدارة مراكز الدروس الخصوصية | tutoring center management software | برنامج سَنتر دروس خصوصية، برنامج إدارة السَّناتر الخصوصية، برنامج مركز دروس خصوصية به عدة مدرسين · private tuition center software. Narrower than K01 (home, every education center) and K02 (`/features`, the feature list): the owner with several teachers, a receptionist and an accountant | C | P1 | `/features/tutoring-centers` | new (2026-10-30, owner’s audience) |

The launch post `/blog/ecms-pro-launch` is news and targets no keyword beyond the brand. Every other help article keeps its own task title as its primary (the product’s screen and step names). `/demo`,
`/contact`, `/about`, `/signin`, the legal pages and the system pages are unchanged and target no keyword.

## 5. Cannibalization found (current site)

| ID | Term | Pages competing today (current titles, `seo.md`) | Proposal (phase 2) |
|---|---|---|---|
| C1 | رسائل واتساب لأولياء الأمور | `/features/whatsapp-business` «رسائل واتساب لأولياء الأمور من رقم مركزك»; help `messages/whatsapp-messages` «رسائل واتساب لأولياء الأمور» (the exact head term); `/features/reminders` «رسائل تذكير واتساب بالغياب والمستحقات»; post `automatic-whatsapp-messages-to-parents`; (`/p/whatsapp-messages` is noindex) | The feature page owns it (K08). Reminders → «رسائل الغياب والمستحقات لأولياء الأمور» (K07). Help 09 → a task title such as «إرسال رسائل الغياب والمستحقات: الخطوات». The post keeps the «تلقائية» long tail (K40). |
| C2 | موقع إلكتروني لمركزك التعليمي | `/features/center-website` «موقع إلكتروني لمركزك التعليمي»; post `a-website-for-your-center` «موقع إلكتروني لمركزك التعليمي دون مبرمج» | Feature owns K10; the post’s `seo_title` → «إنشاء موقع لمركز تعليمي دون مبرمج» (K36). |
| C3 | بوابة أولياء الأمور | `/features/portal` «بوابة أولياء الأمور لمتابعة الطلاب»; post `the-guardian-portal` «بوابة أولياء الأمور: متابعة كل طالب من الهاتف» | Feature owns K11; the post → «متابعة الطالب من هاتف ولي الأمر» (K37). Help 14 «تفعيل بوابة …» is a task title already. |
| C4 | استيراد الطلاب من إكسل | `/features/import-export` «استيراد الطلاب من إكسل والتصدير»; help `getting-started/import-students` «استيراد الطلاب من ملف إكسل» | Feature → «استيراد بيانات الطلاب من إكسل وتصديرها» (K15); help 02 → «خطوات استيراد الطلاب من ملف إكسل» (K44). |
| C5 | المنصة التعليمية | `/features/lms` «ربط المنصة التعليمية على tadreb.live» and help `admin/learning-platform` «ربط المنصة التعليمية», against `/features/learning` (the built-in e-learning) and the platform search terms | `/features/lms` → «اشتراك تلقائي في دورات tadreb.live» (K13); `/features/learning` owns K12; seo-09 owns «عمل منصة تعليمية» (K31). |
| C6 | نظام إدارة المراكز التعليمية | home «نظام إدارة المراكز التعليمية في مصر» and the hub «مزايا نظام إدارة المراكز التعليمية» | Home owns K01 («برنامج …»); the hub moves to «برنامج إدارة الدروس الخصوصية» (K02). |
| C7 | تحصيل الرسوم والإيصالات | `/features/reception` «شاشة الاستقبال والإيصال الحراري», `/features/payments` «المدفوعات والأقساط والاسترداد», post `collecting-fees-and-receipts`, help `reception/collect-and-receipts` | Split: reception → receipts (K04), payments → «حسابات الدروس الخصوصية» (K05), post → «تحصيل رسوم المركز» (K39), help = task. The arrears guide (seo-03) takes «متابعة مستحقات الطلاب» (K25). |
| C8 | الأدوار والصلاحيات | `/features/roles` «الأدوار والصلاحيات»; help `admin/users-and-roles` «المستخدمون والأدوار والصلاحيات» | Feature → «صلاحيات المستخدمين والأدوار في المركز» (K14); help = task; seo-10 takes team management (K32), not permissions. |
| C9 | اختيار برنامج إدارة المركز | post `choosing-a-center-management-system` and the suggested new «choosing software» article | No new article: the existing post owns K42 (also «أفضل برنامج لإدارة المراكز التعليمية»). Phase 2: add links from it to the feature pages it describes. |
| C10 | حضور الطلاب بالبطاقة | `/features/attendance` «برنامج حضور وغياب الطلاب بالبطاقة»; post `attendance-with-qr-cards` «تسجيل حضور الطلاب ببطاقة QR»; (`/p/attendance-reception` noindex) | Mild (different heads: «برنامج» vs «تسجيل»). Keep both; the post links to the feature; seo-02 takes the register and absences (K24), not the cards. |
| C11 | results link | post `results-link-for-parents` and the suggested «results links» article | No new article; the post owns K41. |
| C12 | thin page | `/features/desktop` «تطبيق سطح المكتب (قريبًا)» is indexable with no product behind it | Owner decision O2: `noindex` until the app ships. |

## 6. Proposed titles, descriptions and H1s

Counts are Unicode characters, as `seo.py` counts them: a title’s count includes « | ECMS Pro», which the renderer
appends (≤ 60); descriptions ≤ 160; no title part names the brand. «Current» is `seo.md` today. Each feature page’s H1
is its hero title (`FEATURES[].title` in `features.ts`); the home H1 is `homehero.title`, the pricing H1
`pricinghero`’s, the help hub H1 the CMS field `help-search.title`, the blog H1 `blog-help-chrome.md` «h1». Changing the
home and pricing H1s needs a recorded deliberate difference in `mock-fidelity.spec.ts` (O3). Every claim in a
description is already on the page it describes; no description states a price.

**Phase 2 (applied, 2026-10-29), where it differs from the tables below:** `/features/payments` is «برنامج تحصيل رسوم الطلاب
والأقساط» with the h1 «تحصيل رسوم الطلاب: المدفوعات والأقساط والاسترداد» (/features/accounting shipped and owns «برنامج
حسابات …», K49); `/features/groups-schedules`' title is its primary term itself, «برنامج مواعيد المجموعات والحصص» / "Group
schedules and sessions software" (no timetable view to promise); `/features/dashboard` keeps «ابدأ مركزك خطوة بخطوة» / "a
guided start" (the start list since the guided tours); `/features/reception`'s description names the camera («بقارئ الرموز
أو بالكاميرا»); `/features/learning`'s English description is the approved watermark line ("…and a moving watermark that
reveals who leaked the video"); a feature page's h1 is a field of its own (`FeatureCopy.h1`), its title staying the
breadcrumb's; the help hub's h1 is site-kit's `helpH1`, the blog's `blogH1` (a post's breadcrumb keeps «المدونة»).
`/features/books` and `/features/accounting` keep their titles (K50, K49).

**The audience pages (2026-10-30), K51–K53; their titles and descriptions are in `seo.md`, their h1s in `audiences.md`:** a page each for the private tutor, the teacher and the tutoring center’s owner, at `/features/private-tutors`, `/features/teachers` and `/features/tutoring-centers` (kind `feature`: `/for/*` is not a route the site has). The home page’s h1, title and description did not move.

**Arabic**

| Path | Primary keyword | Current title (n) | Proposed title (n) | Proposed description (n) | Proposed H1 |
|---|---|---|---|---|---|
| `/` | برنامج إدارة المراكز التعليمية | نظام إدارة المراكز التعليمية في مصر (46) | برنامج إدارة المراكز التعليمية في مصر (48) | برنامج عربي لإدارة المراكز التعليمية والدروس الخصوصية: الحضور بالبطاقة، والتحصيل والإيصالات، ورسائل واتساب لأولياء الأمور، وموقع وبوابة. جرّبه 14 يومًا مجانًا. (159) | إدارة مركزك التعليمي في نظام واحد |
| `/features` | برنامج إدارة الدروس الخصوصية | مزايا نظام إدارة المراكز التعليمية (45) | برنامج إدارة الدروس الخصوصية: كل المزايا (51) | كل ما يحتاجه مركز الدروس الخصوصية: المجموعات ومواعيدها، والحضور بالبطاقة، والتحصيل والأقساط، ورسائل واتساب لأولياء الأمور، والموقع والبوابة والتعلّم الإلكتروني. (160) | كل مزايا إدارة الدروس الخصوصية في نظام واحد |
| `/features/attendance` | برنامج حضور وغياب الطلاب | برنامج حضور وغياب الطلاب بالبطاقة (44) | برنامج حضور وغياب الطلاب بالبطاقة وQR (48) | كشف حضور وغياب لكل حصة بأربع حالات، ومسح بطاقة الطالب برمز QR أو الرمز الشريطي، وجهاز حضور ذاتي عند الباب، وسجل حضور تصفّيه وتصدّره إلى إكسل. (141) | برنامج حضور وغياب الطلاب والحضور الذاتي |
| `/features/reception` | برنامج طباعة إيصالات الطلاب | شاشة الاستقبال والإيصال الحراري (42) | برنامج طباعة إيصالات الطلاب وشاشة الاستقبال (54) | امسح بطاقة الطالب فترى حصصه ومستحقاته، وحصّل بطريقة الدفع التي يقبلها مركزك، واطبع إيصالًا حراريًا مرقّمًا برمز QR، وراجع ملخص اليوم عند الإغلاق. (145) | شاشة الاستقبال وطباعة إيصالات الطلاب |
| `/features/payments` | برنامج حسابات الدروس الخصوصية | المدفوعات والأقساط والاسترداد (40) | برنامج حسابات الدروس الخصوصية والأقساط (49) | خطط دفع شهرية وبالحصة وبالأقساط، وشهور تُضاف تلقائيًا، ومستحقات ومتأخرات ورصيد محسوبة لكل طالب، واسترداد بإيصال خاص. والمدرس لا يرى أي مبالغ. (141) | حسابات الطلاب: المدفوعات والأقساط والاسترداد |
| `/features/marks` | برنامج رصد درجات الطلاب | الدرجات ونتائج الطلاب عبر واتساب (43) | برنامج رصد درجات الطلاب ونتائجهم (43) | التسميع والواجب في كشف الحصة بتقدير تلقائي، واختبارات تنشر نتائجها متى أردت، ورابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب. (131) | رصد درجات الطلاب ونتائجهم عبر واتساب |
| `/features/reminders` | رسائل الغياب لأولياء الأمور | رسائل تذكير واتساب بالغياب والمستحقات (48) | رسائل الغياب والمستحقات لأولياء الأمور (49) | رسالة غياب جاهزة لكل غائب بعد حفظ الكشف، ورسالة مستحقات للمتأخرين في السداد، بنصوص تعدّلها بنفسك وسجل لكل رسالة، وإشعارات فورية لفريق المركز. (141) | رسائل الغياب والمستحقات والإشعارات |
| `/features/whatsapp-business` | رسائل واتساب لأولياء الأمور | رسائل واتساب لأولياء الأمور من رقم مركزك (51) | رسائل واتساب لأولياء الأمور من رقم المركز (52) | أرسل رسائل الغياب والدرجات والمستحقات لأولياء الأمور من رقم مركزك على واتساب للأعمال، بحالة التسليم والقراءة، بضغطة أو تلقائيًا بعد حفظ الكشف. (142) | رسائل واتساب لأولياء الأمور من رقم مركزك |
| `/features/whatsapp-chat` | واتساب للأعمال لأكثر من موظف | محادثات واتساب للمراكز التعليمية (43) | واتساب للأعمال لأكثر من موظف في المركز (49) | ردود أولياء الأمور على رقم مركزك في صندوق واحد يعمل عليه فريقك: إسناد المحادثة، والطالب المرتبط بكل رقم، والصور والمستندات، ولا تظهر للمدرسين. (142) | محادثات واتساب لفريق المركز في صندوق واحد |
| `/features/center-website` | موقع إلكتروني لمركز تعليمي | موقع إلكتروني لمركزك التعليمي (40) | موقع إلكتروني لمركز تعليمي من بيانات النظام (54) | موقع لمركزك يأخذ المجموعات ومواعيدها والمدرسين من النظام، ونموذج التحاق يصل إليك، بأربعة تصاميم وبالعربية والإنجليزية، على رابطك أو نطاقك، دون رسوم إضافية. (155) | موقع إلكتروني لمركزك التعليمي |
| `/features/portal` | بوابة أولياء الأمور | بوابة أولياء الأمور لمتابعة الطلاب (45) | بوابة أولياء الأمور لمتابعة الطالب (45) | يتابع ولي الأمر حضور أبنائه ودرجاتهم ونتائجهم ومواعيدهم من هاتفه، بدخول برقم المحمول ورمز عبر واتساب، ويرى طلابه فقط. مشمولة في الباقة. (135) | بوابة أولياء الأمور لمتابعة الحضور والدرجات |
| `/features/learning` | منصة تعليمية للمراكز | التعلّم الإلكتروني لطلاب مركزك التعليمي (50) | منصة تعليمية للمراكز بفيديو محمي واختبارات (53) | مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي في بوابة مركزك، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو. (147) | منصة التعلّم الإلكتروني لطلاب مركزك |
| `/features/lms` | اشتراك تلقائي في tadreb.live | ربط المنصة التعليمية على tadreb.live (47) | اشتراك تلقائي في دورات tadreb.live (45) | يشترك الطالب تلقائيًا في دورة الشهر على موقعك التعليمي في tadreb.live بمجرد سداد الشهر، دون إدخال يدوي. (103) | ربط المركز بموقعه التعليمي على tadreb.live |
| `/features/roles` | صلاحيات المستخدمين في المركز | الأدوار والصلاحيات (29) | صلاحيات المستخدمين والأدوار في المركز (48) | المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد، ولكل دور صلاحيات تحددها لكل شاشة. والمدرس يرى مجموعاته فقط دون أي مبالغ. (129) | الأدوار وصلاحيات المستخدمين |
| `/features/import-export` | استيراد بيانات الطلاب من إكسل | استيراد الطلاب من إكسل والتصدير (42) | استيراد بيانات الطلاب من إكسل وتصديرها (49) | انقل طلابك ومجموعاتهم ومتأخراتهم السابقة من ملف إكسل بنموذج عربي جاهز وربط للأعمدة ومراجعة قبل الحفظ، وصدّر أي قائمة. (117) | استيراد بيانات مركزك من إكسل وتصدير أي قائمة |
| `/features/center-address` | قاعدة بيانات مستقلة لكل مركز | رابط خاص وقاعدة بيانات لكل مركز (42) | رابط ونطاق وقاعدة بيانات مستقلة لكل مركز (51) | يعمل مركزك على رابطه الخاص وبقاعدة بيانات مستقلة ونسخ احتياطية يومية، ويمكنك ربط نطاقك الخاص بشهادة أمان تصدر تلقائيًا. (119) | رابط خاص وقاعدة بيانات مستقلة لكل مركز |
| `/features/dashboard` | لوحة متابعة المركز التعليمي | لوحة متابعة المركز التعليمي (38) | لوحة متابعة المركز التعليمي ومؤشراته (47) | مؤشرات المركز اليوم: الطلاب المستمرون وحصص اليوم ونسبة الحضور والمحصَّل والمتأخرات، وإشعارات فورية لفريقك، وقائمة «ابدأ مركزك في خمس خطوات». (140) | لوحة متابعة المركز التعليمي |
| `/features/groups-schedules` | برنامج مواعيد المجموعات والحصص | إدارة المجموعات ومواعيد الحصص (40) | برنامج مواعيد المجموعات وجدول الحصص (46) | مجموعات بمادتها ومدرسها وصفها ومواعيدها الأسبوعية، وحصص تُنشأ تلقائيًا، وتسجيل الطلاب بالسعة وقائمة الانتظار، والمدرسون والمواد والصفوف والقاعات. (145) | إدارة المجموعات ومواعيد الحصص |
| `/features/students` | برنامج إدارة بيانات الطلاب | إدارة بيانات الطلاب وأولياء الأمور (45) | برنامج إدارة بيانات الطلاب وأولياء الأمور (52) | صفحة لكل طالب: بياناته وولي أمره ومجموعاته وحضوره ودرجاته ومدفوعاته، وقائمة طلاب بالتصفية والتجميع والتصدير، واستيراد الطلاب من إكسل. (133) | ملف لكل طالب وولي أمره |
| `/pricing` | أسعار برنامج إدارة المراكز التعليمية | الأسعار (18) | أسعار برنامج إدارة المراكز التعليمية (47) | باقتان بسعر ثابت لكل مركز شامل الضريبة، دون رسوم على عدد الطلاب: الأساسية لإدارة مركزك، وباقة التعلّم معها. ادفع عبر فوري، وجرّب 14 يومًا مجانًا. (145) | أسعار الباقتين: سعر ثابت لكل مركز |
| `/help` | شرح استخدام النظام | مركز المساعدة (24) | مركز المساعدة: شرح النظام خطوة بخطوة (47) | أدلة خطوة بخطوة بالصور: إنشاء مركزك، واستيراد الطلاب من إكسل، والحضور، وشاشة الاستقبال، والمدفوعات، والدرجات، ورسائل واتساب، والموقع والبوابة والتعلّم. (151) | مركز المساعدة: كيف يمكننا مساعدتك؟ |
| `/blog` | نصائح إدارة المراكز التعليمية | المدونة (18) | أدلة عملية لإدارة المراكز التعليمية (46) | مقالات عملية لأصحاب المراكز التعليمية والمدرسين: الحضور والغياب، والتحصيل والمتأخرات، والتواصل مع أولياء الأمور، والمجموعات، وموقع المركز، والتعلّم الإلكتروني. (159) | أدلة إدارة المراكز التعليمية |

**English** (the same paths under `/en`)

| Path | Primary keyword | Current title (n) | Proposed title (n) | Proposed description (n) | Proposed H1 |
|---|---|---|---|---|---|
| `/` | education center management software | Education center management for Egypt (48) | Education center management software, Egypt (54) | Card attendance, fees and receipts, WhatsApp messages to parents from your own number, a website and a parent portal for your center. Try it free for 14 days. (158) | Run your education center in one system |
| `/features` | tuition center management system | Features for running an education center (51) | Tuition center management system: features (53) | Groups and schedules, card attendance, fees and installments, WhatsApp messages to parents, a center website, a parent portal, and online learning in its plan. (159) | Every feature for running a tuition center |
| `/features/attendance` | student attendance system QR code | Student attendance with card scans (45) | Student attendance system with QR cards (50) | A register for every session with four statuses, student cards with a QR code and a barcode, a self check-in device at the door, and a log you can export. (154) | Student attendance and self check-in |
| `/features/reception` | receipt printing for tuition centers | Reception screen and thermal receipts (48) | Front desk screen and student receipt printing (57) | Scan a student’s card to see their sessions and dues, collect by the methods you accept, print a numbered thermal receipt with a QR code, and close the day. (156) | The front desk screen and student receipts |
| `/features/payments` | tuition fee management software | Payments, installments and refunds (45) | Tuition fee management: plans, dues, refunds (55) | Monthly, per-session and installment plans, months added automatically, dues, overdue amounts and credit per student, and refunds with their own voucher. (153) | Student fees: payments, installments and refunds |
| `/features/marks` | student marks and results software | Marks and WhatsApp results (37) | Student marks and results software (45) | Recitation and homework on the register with a rating, exams you publish when ready, and a private results link per student, sent to parents on WhatsApp. (153) | Student marks and results on WhatsApp |
| `/features/reminders` | absence messages to parents | WhatsApp reminders for absences and dues (51) | Absence and fee reminders to parents (47) | A ready absence message for every absent student, fee reminders for overdue ones, with text you edit and a log of every message, plus live alerts for your team. (160) | Absence and fee reminders, and team alerts |
| `/features/whatsapp-business` | WhatsApp messages to parents | WhatsApp messages to parents from your number (56) | WhatsApp messages to parents from your number (56) | Send absence, marks and dues messages to parents from your center’s WhatsApp Business number, with delivered and read ticks, in one tap or automatically. (153) | WhatsApp messages to parents from your number |
| `/features/whatsapp-chat` | multi-user WhatsApp Business inbox | WhatsApp chats for education centers (47) | A shared WhatsApp inbox for your center’s team (57) | Parents’ replies to your center’s number in one inbox your team shares: assignment, the student behind each number, photos and documents. Never for teachers. (157) | WhatsApp chats for your whole front office |
| `/features/center-website` | website for an education center | A website for your education center (46) | A website for your education center (46) | A site built from your system: courses, schedules and teachers, a form that reaches you as an inquiry, four designs, Arabic and English, on your link or domain. (160) | A website for your education center |
| `/features/portal` | parent portal for tuition centers | Guardian portal to follow each student (49) | Parent portal to follow each student (47) | Parents follow their children’s attendance, marks, results and schedule on their phone, signing in with a mobile number and a WhatsApp code. In every plan. (155) | A parent portal for attendance and marks |
| `/features/learning` | online learning platform for teachers | Online learning for your center’s students (53) | Online learning platform for your center (51) | Online courses, lessons and auto-graded quizzes in your portal, encrypted videos that do not play outside the student’s account, and a moving watermark. (152) | An online learning platform for your students |
| `/features/lms` | tadreb.live automatic enrollment | Learning platform on tadreb.live (43) | Automatic enrollment on tadreb.live (46) | Students are enrolled in the month’s course on your tadreb.live learning site as soon as that month is paid, with no manual entry. (130) | Your center, connected to tadreb.live |
| `/features/roles` | staff roles and permissions | Roles and permissions (32) | User roles and permissions for your center (53) | Owner, administrator, secretary, accountant, teacher and assistant, with permissions you set per screen. Teachers see their own groups and never the money. (155) | Roles and user permissions |
| `/features/import-export` | import students from Excel | Import students from Excel, export any list (54) | Import students from Excel, export any list (54) | Move your students, their groups and past dues from Excel with a ready Arabic template, column matching and a review before saving, and export any list. (152) | Bring your data from Excel, export any list |
| `/features/center-address` | separate database per center | Its own address and database (39) | Its own address, domain and database (47) | Your center runs on its own address with its own database and daily backups, and you can connect your own domain with an automatic security certificate. (152) | An address and a database of its own |
| `/features/dashboard` | education center dashboard | Education center dashboard (37) | Education center dashboard and daily figures (55) | Today’s figures at a glance: active students, today’s sessions, attendance rate, collections and overdue amounts, live team notifications and a five-step start. (160) | Your education center at a glance |
| `/features/groups-schedules` | class schedule software for tutors | Groups, schedules and sessions (41) | Group schedules and class timetable software (55) | Groups with their subject, teacher, grade and weekly schedule, sessions created automatically, enrollments with capacity and a waitlist, and your master data. (158) | Groups, schedules and sessions |
| `/features/students` | student records software | Student records and guardians (40) | Student and guardian records software (48) | A page for every student: details, guardian, groups, attendance, marks and payments, a students list with filters, grouping and export, and Excel import. (153) | A record for every student and guardian |
| `/pricing` | tuition center software pricing | Pricing (18) | Tuition center software pricing (42) | Two plans at a flat price per center with VAT and no per-student fees: Basic runs your center, Learning adds online courses. Pay with Fawry; 14 days free. (154) | Pricing: two plans, one flat price per center |
| `/help` | ECMS Pro help | Help center (22) | Help center: step-by-step guides (43) | Step-by-step guides with pictures: creating your center, importing students from Excel, attendance, the front desk, payments, marks, WhatsApp, website, portal. (159) | Help center: how can we help? |
| `/blog` | how to run an education center | Blog (15) | Guides to running an education center (48) | Practical guides for center owners and teachers: attendance and absences, fees and arrears, parents, groups and schedules, your website and online learning. (156) | Guides to running an education center |

Notes:
- `/features/desktop`: titles unchanged (see C12, O2).
- `/p/*`: unchanged and `noindex`; their titles match the ads, not organic search.
- `/features/lms` description drops «منصتك التعليمية» (glossary: the tadreb.live instance is «الموقع التعليمي»).
- The English titles add «Egypt» only on the home page; English demand is small (§2.2), and Arabic is the priority.

## 7. The new articles (drafts)

Ten drafts in `blog/drafts/`, the deck format of `blog/*.md` (front matter, `## العربية`, `## English`) plus draft-only
front-matter fields (`target_keyword_*`, `secondary_keywords_ar` and `keyword_map_row` from §4, `cover`,
`links_after_publish`, and on seo-08 / seo-09 notes on claims to re-check), removed at seeding.
Every FAQ question is a `####` heading under «أسئلة شائعة» / “Frequently asked questions”, so the seeding step (or the
renderer) can emit `FAQPage`. Body links use only URLs on main; links between the new posts wait in
`links_after_publish` until those posts are live. Word counts are the Arabic body (`wc -w`).

| File | Slug | Arabic title | Target keyword | AR words | Feature links | Help links | Cover |
|---|---|---|---|---|---|---|---|
| `seo-01-private-tutoring-center-guide.md` (pillar) | `private-tutoring-center-guide` | دليل إدارة مركز الدروس الخصوصية: من أول مجموعة إلى آخر الشهر | إدارة مركز الدروس الخصوصية | 1,112 | groups-schedules, attendance, payments, reception, whatsapp-business, portal, roles, center-website, learning, dashboard | getting-started/groups-and-schedules, reception/books-and-handouts, getting-started/create-your-center | `feat.dashboard.home.desk` or new `blog.private-tutoring-center-guide.cover` |
| `seo-02-attendance-register-and-absences.md` | `attendance-register-and-absences` | كشف حضور وغياب الطلاب: من الورقة إلى متابعة كل غياب في يومه | كشف حضور وغياب الطلاب | 929 | attendance, reminders | attendance/take-attendance, attendance/self-check-in-and-cards, messages/whatsapp-messages | `feat.attendance.log.desk` |
| `seo-03-student-dues-and-arrears.md` | `student-dues-and-arrears` | متابعة مستحقات الطلاب ومتأخراتهم: كيف تحصّل حق مركزك دون إحراج | متابعة مستحقات الطلاب | 967 | payments, reception, reminders | payments/plans-credit-refunds, reception/collect-and-receipts | `feat.payments.overdue.desk` |
| `seo-04-following-up-with-parents.md` | `following-up-with-parents` | متابعة أولياء الأمور: خطة تواصل عملية للمركز التعليمي | متابعة أولياء الأمور | 940 | reminders, whatsapp-business, marks, portal, whatsapp-chat | messages/whatsapp-messages, portal/portal, marks/marks-exams-results | `feat.portal.student-phone.phone` |
| `seo-05-from-excel-to-a-center-system.md` | `from-excel-to-a-center-system` | إدارة المركز التعليمي بالإكسل: متى تنتقل إلى نظام، وكيف تنقل بياناتك في أسبوع | إدارة المركز التعليمي بالإكسل | 931 | import-export, students, groups-schedules | getting-started/import-students, getting-started/import-other-data, admin/lists-filters-export | `feat.import-export.students.desk` |
| `seo-06-organizing-tutoring-groups.md` | `organizing-tutoring-groups` | تنظيم مجموعات الدروس الخصوصية: المواعيد والقاعات والسعة والحصص التعويضية | تنظيم مجموعات الدروس الخصوصية | 909 | groups-schedules, attendance, center-website | getting-started/groups-and-schedules, getting-started/master-data, getting-started/student-page | `feat.groups-schedules.sessions.desk` |
| `seo-07-books-and-handouts-distribution.md` | `books-and-handouts-distribution` | توزيع الكتب والمذكرات في المركز التعليمي: المخزون والبيع والنسخ المجانية | توزيع الكتب والمذكرات على الطلاب | 958 | reception, payments, portal, roles | reception/books-and-handouts, reception/set-up-reception-screen | new `blog.books-and-handouts-distribution.cover` (no books shot exists) |
| `seo-08-center-website-on-google.md` | `center-website-on-google` | كيف يظهر موقع مركزك التعليمي في نتائج جوجل | ظهور موقع المركز التعليمي في جوجل | 927 | center-website, center-address | website/center-website, website/center-domain | `feat.center-website.public.phone` |
| `seo-09-online-learning-platform-for-teachers.md` | `online-learning-platform-for-teachers` | منصة تعليمية خاصة بالمدرس أو المركز: ماذا تحتاج قبل أن تبدأ | عمل منصة تعليمية للمدرس | 949 | learning, portal, center-website | learning/learning, learning/quiz-questions-and-grading, learning/learning-for-students-and-guardians | `feat.learning.player.phone` |
| `seo-10-running-the-center-team.md` | `running-the-center-team` | إدارة فريق عمل المركز التعليمي: من يفعل ماذا، ومن يرى المال | إدارة فريق عمل المركز التعليمي | 924 | roles, reception, whatsapp-chat, dashboard | admin/users-and-roles, admin/my-settings-and-devices, admin/notifications, reception/collect-and-receipts | `feat.roles.teacher-view.desk` |

Two suggested topics were folded into existing posts instead of new ones: «choosing center-management software» (C9) and
«results links for parents» (C11). Groups and schedules (seo-06) and the Excel move (seo-05) took their places: both
have clear demand (CAMPAIGNS ad groups «groups» and the template searches) and no post yet.

## 8. Internal linking plan (phase 2)

- **Feature pages → posts:** add the `blog-latest` block (unused today) as «مقالات ذات صلة» / “Related guides” on each
  feature page, filtered by tag, e.g. attendance → seo-02, `attendance-with-qr-cards`; payments → seo-03,
  `collecting-fees-and-receipts`; reminders and whatsapp-business → seo-04, `automatic-whatsapp-messages-to-parents`,
  `whatsapp-business-for-centers`; groups-schedules → seo-06; import-export → seo-05; center-website → seo-08,
  `a-website-for-your-center`; learning → seo-09, `learning-plan`; roles → seo-10; reception → seo-07,
  `front-desk-without-queues`; portal and marks → seo-04, `results-link-for-parents`, `the-guardian-portal`.
- **Existing posts → features:** today only `learning-plan` links to a feature page. Add one or two feature links to
  each of the other eleven (their subject’s feature page, as `BLOG_OG` already pairs them).
- **Help → features:** a closing «تعرّف على …» link to the feature page in help 03/04 (attendance), 06 (reception),
  07 (payments), 08 (marks), 09/12 (whatsapp-business), 13 (center-website), 14 (portal), 17 (groups-schedules),
  21 (learning), 10 (roles), 02/29 (import-export), 35 (reception, then `/features/books`).
- **Audience pages (2026-10-30):** linked from the home page (`homeaudiences`), `/features` (`featuresaudiences`, so the hub’s ItemList names them), the pillar (seo-01 → K51, K53), `organizing-tutoring-groups` → K51, `online-learning-platform-for-teachers` → K52, `running-the-center-team` → K53; each links to the feature pages, help and posts of its subject, and tutors ↔ centers, teachers → tutors. The footer stays as it is (its column is full at 12).
- **Pillar ↔ clusters:** seo-01 links to the nine clusters, and each cluster back to seo-01 (`links_after_publish`).

## 9. Gaps: terms we do not target

| Searched for | Why not | Revisit when |
|---|---|---|
| «حساب نسبة المدرس»، «مرتبات المدرسين» | The teacher record stores a share type and value (import columns), but nothing calculates or reports a payout. | A teacher-payout feature ships. |
| «مصروفات السَّنتر» (rent, salaries, expenses) | No expenses module. | An accounting module ships (queued). |
| «برنامج سَنتر بفروع» | No branches: one center per account. | Multi-branch exists. |
| «تطبيق سَنتر للموبَايل» | The mobile app is paused. (2026-10-30: «حضور بالكاميرا» is K51’s now: the reception screen’s camera shipped on 2026-10-29.) | It ships (the gated help 22 then opens). |
| «توصيل الكتب»، «شحن المذكرات» | No shipping. | Shipping ships. |
| «برنامج سَنتر مجاني»، «كراك»، «تحميل» | 14-day trial only; a web system with nothing to download (Ads negatives). | Never as a target; /pricing answers «مجاني». |
| «ترخيص سَنتر»، «قانون السَّناتر» | Legal and regulatory; we make no claim. | Never. |
| «سَنتر قريب مني»، «مواعيد سَنتر …» | Students looking for a center to attend: off-intent for the platform. | Center websites (SEO-B) target these. |

## 10. Owner decisions needed

- **O1, colloquial words on the site.** (a) Keep MSA only (current rule): colloquial searches are met by meaning and by
  paid search. (b) Allow a few quoted mentions of the searched phrase in posts and the home FAQ (for example
  «كثيرون يسمّونه "برنامج السَّنتر"»), each added to `lint.py` and `arabic-lint.spec.ts` ALLOW with a reason. We
  recommend (a) site-wide, with (b) only in the pillar post and the home FAQ if Search Console shows the colloquial heads
  under-performing after 8 weeks.
- **O2:** `noindex` `/features/desktop` until the desktop app ships.
- **O3:** the home and pricing H1 changes (mock fidelity: a recorded deliberate difference).
- **O4:** retitling posts 05 and 06 and help 02 and 09 (titles only; slugs and URLs unchanged, no redirects).

## 11. Phase 2 checklist

Done on `seo-content-2` (2026-10-29): items 1–5 (the help → features links of §8 too; the `blog-latest` blocks use
one-word tags, which the site keeps). Item 6 waits for SEO-E.

1. `seo.py` rows → `seo.md`; the seed’s `seo` of home, the hub, every feature page, pricing, help and blog; the hero
   titles (H1s); `seoTitle` of posts 05/06 and help 02/09.
2. Seed the drafts: `content/blog.ts` entries (Markdown per line, the draft-only fields dropped), `BLOG_ORDER`,
   `BLOG_OG` / covers; `deck-sync` then mirrors them as `blog/13-…22-*.md`.
3. `FAQPage` for posts from the `####` FAQ convention (renderer or seed), and the `blog-latest` related-articles blocks.
4. Shots for the new covers (`blog.<slug>.cover`), the showcase pipeline, then cms-sync.
5. Re-check the claims marked in the drafts’ front matter after SEO-B (center JSON-LD) and after the books release
   (`/features/books`).
6. Six to eight weeks after SEO-E, re-rank §4 with Search Console queries per page.
