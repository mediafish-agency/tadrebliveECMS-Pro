# ECMS Pro public site: copy deck (Arabic and English)

The complete text of the marketing site, the signup and sign-in flows, the consent banner, the system pages, the help
center, the launch blog and the legal drafts. C1 turns it into the CMS seed (`apps/api/src/cms/seed/**`); until then
this folder is the reference the owner edits and approves. The M1.1 mocks (`docs/design/mock/`) use this copy.

| File | Content |
|---|---|
| `home.md` | Home page, every section |
| `features.md` | «المزايا» overview and one page per feature (10), plus the two «قريبًا» pages |
| `pricing.md` | Pricing page, both price states, trial terms, payment methods, billing FAQ |
| `demo-contact.md` | `/demo` and `/contact`: form labels, hints, validation errors, success and failure messages |
| `about.md` | `/about` |
| `signin.md` | `/signin` and «نسيت رابط مركزك؟» |
| `signup.md` | The 4-step signup wizard (instant and assisted modes), consent labels, success, errors |
| `consent.md` | Cookie banner, the settings dialog and the footer link |
| `system-pages.md` | 404 and 500 pages, the static fallback page, the center 404/503 defaults |
| `seo.md` | `<title>` (≤ 60) and meta description (≤ 160) per page, both languages, with counts |
| `help/*.md` | 10 help-center articles adapted from the real product |
| `blog/*.md` | 3 launch posts |
| `legal/*.md` | DRAFT terms, privacy, refund and cookie policies, **for legal review** |

## Conventions

- **Arabic is Egyptian Modern Standard Arabic** (`docs/ARABIC-STYLE.md`): formal فصحى with Egyptian terms («رقم المحمول»،
  «المركز»، «ولي الأمر»، «الرقم القومي»، «المحافظة»). No colloquial word anywhere, including the blog.
- **Public-site CTA rule.** Marketing calls to action may be imperatives addressed to the visitor: «ابدأ تجربتك
  المجانية»، «احجز عرضًا توضيحيًا»، «تواصل معنا»، «جرّب». Everything that behaves like an app control keeps the verbal
  noun of the style guide: «دخول»، «إرسال»، «بحث»، «التالي»، «حفظ». Instructions and placeholders use the imperative
  singular («أدخل رابط مركزك»). The masculine singular addresses the visitor.
- **One name per thing, everywhere:** «الباقة الاحترافية» (the public plan), «اشتراك المركز» (the center's
  subscription to ECMS Pro; never «الاشتراك» alone, which is a group enrollment), «التجربة المجانية»، «رابط المركز»
  (`slug.ecms.tadreb.live`)، «رمز التأكيد» (OTP)، «شاشة الاستقبال»، «الحضور الذاتي»، «جهاز الحضور الذاتي»، «بطاقة الطالب»،
  «رابط النتائج»، «المنصة التعليمية»، «ملفات تعريف الارتباط» (cookies)، «عرض توضيحي» (demo).
- **Numbers** are written with Western digits in the source and rendered left to right by `num()` («14 يومًا»،
  «350 ج.م»، «14%»). Counts that would force number–noun agreement use «label: {{n}}».
- **Placeholders** in `{{double_braces}}` are filled by the renderer; never translate them.
- **Feature claims** come from the shipped product (`AI_PROGRESS.md`, `docs/POS-SETUP.md`, `docs/LMS.md`, the app's
  `public/i18n/**`). Features not live yet are marked «قريبًا»: the desktop app (downloads paused), center websites
  (Phase 3) and the student and guardian portal (Phase 4). Self-serve signup is described as designed in
  `docs/SAAS-DESIGN.md` §5.4; while production runs in assisted mode the same texts apply, with the assisted
  variants in `signup.md`.
- **No invented facts:** no customer counts, no ratings, no named customers, no fake logos. Testimonials are
  placeholders until real customers agree in writing.
- **Marks for the owner:** `[للمراجعة: …]` / `[REVIEW: …]` flags a decision or a fact only the owner can give
  (prices, legal name, contact numbers, hosting region).

## Terms to add to the glossary in `docs/ARABIC-STYLE.md` (p1-0 owns that file)

| Concept | Use | Avoid |
|---|---|---|
| The center's subscription to ECMS Pro | اشتراك المركز | الاشتراك (alone)، باقة السنتر |
| The public plan | الباقة الاحترافية | الخطة البرو |
| Free trial | التجربة المجانية («تجربة مجانية لمدة 14 يومًا») | الفترة التجريبية المجانية، التريال |
| Demo | عرض توضيحي («احجز عرضًا توضيحيًا») | ديمو |
| Center address (subdomain) | رابط المركز | لينك السنتر، الدومين الفرعي |
| OTP | رمز التأكيد | كود التفعيل، الـ OTP |
| Cookies | ملفات تعريف الارتباط | الكوكيز |
| Sign up / sign in (site) | إنشاء حساب / دخول | تسجيل جديد، لوج إن |
| Sales team | فريق المبيعات | السيلز |
| VAT | ضريبة القيمة المضافة | الضريبة المضافة، ض.ق.م |
| Price shown for illustration | سعر توضيحي | سعر تجريبي |
| Monthly / yearly (period) | شهري / سنوي («شهريًا» / «سنويًا» after a price) | كل شهر |
| Saving | التوفير: {{n}}% | خصم {{n}}% (it is not a coupon) |
