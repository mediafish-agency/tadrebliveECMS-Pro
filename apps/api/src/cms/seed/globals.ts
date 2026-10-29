/**
 * The site-wide content (`cms_globals`, docs/SAAS-DESIGN.md §2.1): header navigation, footer, SEO defaults, the
 * announcement bar, the cookie banner, contact data, social links and the signup wizard's editable texts, in the shapes
 * of packages/shared/src/cms.ts. Copy: docs/design/copy/{home,consent,signup}.md (which mirror this file).
 *
 * Contact data is the owner's decision of 2026-10-16: the sales WhatsApp and phone +20 11 25353363 («tadreb.live»);
 * no email and no working hours are shown, and the address and the other social accounts stay empty until the owner gives
 * them (ecms-site leaves out what is empty). The Facebook page is the owner's of 2026-10-29 (the ads Page «tadreb.live»,
 * id 441909706357219): the footer's «حساباتنا» link and the Organization's `sameAs` (SEO-A). Links to pages carry the page id once seed.ts has inserted the pages
 * (`pageId`, kept in step with slug changes by the CMS).
 */
import type {
  AnnouncementGlobal, CmsGlobalKey, CmsNavLink, ConsentTextsGlobal, ContactGlobal, FooterGlobal, NavGlobal, SeoDefaultsGlobal, SignupTextsGlobal,
  SocialGlobal,
} from '@ecms/shared';
import { SALES_WHATSAPP, START_TRIAL, l, noText } from './kit.js';
import { NO_SEED_MEDIA } from './media/resolve.js';
import type { SeedMedia } from './media/types.js';

/** A menu link; `page` is the slug of the page it opens (its id is filled in when the pages exist). */
const navLink = (ar: string, en: string, href: string, pageIds: ReadonlyMap<string, number>, page?: string): CmsNavLink => ({
  label: l(ar, en), href, pageId: page ? pageIds.get(page) ?? null : null,
});

export interface SeedGlobals {
  nav: NavGlobal;
  footer: FooterGlobal;
  seo_defaults: SeoDefaultsGlobal;
  announcement: AnnouncementGlobal;
  consent_texts: ConsentTextsGlobal;
  contact: ContactGlobal;
  social: SocialGlobal;
  signup_texts: SignupTextsGlobal;
}

/** Every global, its draft and its published value alike. `pageIds`: page slug → `cms_pages.id`. */
/**
 * `media` (Phase 7, P7-C): the library ids of the manifest's items (cms/seed/media) — the site's default share image is
 * the item `og.default` when the manifest has it, else none.
 */
export function seedGlobals(pageIds: ReadonlyMap<string, number> = new Map(), media: SeedMedia = NO_SEED_MEDIA): SeedGlobals {
  const nav = (ar: string, en: string, href: string, page?: string) => navLink(ar, en, href, pageIds, page);
  return {
    // the header (docs/DESIGN.md §9.5): «دخول», the language switch and the menu button are site-kit's
    nav: {
      items: [
        nav('المزايا', 'Features', '/features', 'features'),
        nav('جولة في النظام', 'Product tour', '/#tour'),
        nav('الأسعار', 'Pricing', '/pricing', 'pricing'),
        nav('الأسئلة الشائعة', 'FAQ', '/#faq'),
        nav('المدونة', 'Blog', '/blog'),
        nav('المساعدة', 'Help', '/help'),
      ],
      cta: START_TRIAL(),
    },
    // four columns; site-kit adds «إعدادات ملفات تعريف الارتباط» (consent_texts.settingsLink) to the legal one
    footer: {
      columns: [
        {
          title: l('المنتج', 'Product'),
          links: [
            nav('المزايا', 'Features', '/features', 'features'),
            nav('الأسعار', 'Pricing', '/pricing', 'pricing'),
            // Phase 10: «التعلّم» of «باقة التعلّم» (the tadreb.live connection keeps its own link below)
            nav('التعلّم الإلكتروني', 'Online learning', '/features/learning', 'features/learning'),
            // Phase 11: the new pages
            nav('لوحة المتابعة', 'Dashboard', '/features/dashboard', 'features/dashboard'),
            nav('المجموعات والمواعيد', 'Groups and schedules', '/features/groups-schedules', 'features/groups-schedules'),
            nav('الطلاب', 'Students', '/features/students', 'features/students'),
            // 2026-10-29: «الكتب والمذكرات» takes «الحضور الذاتي»'s place (twelve links: the column's limit, the globals
            // schema's); /features/attendance keeps its home bento tile and its /features card, the tadreb.live connection its link
            nav('الكتب والمذكرات', 'Books and handouts', '/features/books', 'features/books'),
            nav('واتساب للأعمال', 'WhatsApp Business', '/features/whatsapp-business', 'features/whatsapp-business'),
            nav('موقع المركز', 'Center website', '/features/center-website', 'features/center-website'),
            nav('بوابة أولياء الأمور', 'Parent portal', '/features/portal', 'features/portal'),
            nav('شاشة الاستقبال', 'Reception screen', '/features/reception', 'features/reception'),
            nav('المنصة التعليمية', 'Learning platform', '/features/lms', 'features/lms'),
          ],
        },
        {
          title: l('الشركة', 'Company'),
          links: [
            nav('من نحن', 'About us', '/about', 'about'),
            nav('المدونة', 'Blog', '/blog'),
            nav('تواصل معنا', 'Contact us', '/contact', 'contact'),
            nav('احجز عرضًا توضيحيًا', 'Book a demo', '/demo', 'demo'),
          ],
        },
        {
          title: l('المساعدة', 'Help'),
          links: [
            nav('مركز المساعدة', 'Help center', '/help'),
            nav('تجهيز شاشة الاستقبال', 'Setting up the reception screen', '/help/reception/set-up-reception-screen'),
            nav('ربط رقم المركز على واتساب للأعمال', 'Connect your WhatsApp Business number', '/help/messages/whatsapp-business'),
            nav('اشتراك المركز والدفع', 'Subscription and payment', '/help/subscription/subscription-and-payment'),
            nav('دخول', 'Sign in', '/signin'),
            nav('نسيت رابط مركزك؟', 'Forgot your center’s address?', '/signin?find=1'),
          ],
        },
        {
          title: l('القانونية', 'Legal'),
          links: [
            nav('الشروط والأحكام', 'Terms of service', '/legal/terms', 'legal/terms'),
            nav('سياسة الخصوصية', 'Privacy policy', '/legal/privacy', 'legal/privacy'),
            nav('سياسة الاسترداد', 'Refund policy', '/legal/refund', 'legal/refund'),
            nav('سياسة ملفات تعريف الارتباط', 'Cookie policy', '/legal/cookies', 'legal/cookies'),
          ],
        },
      ],
      // {{year}} is filled by the renderer; the company's legal name / register / tax ID join this line once known
      legalLine: l('© {{year}} ECMS Pro. جميع الحقوق محفوظة.', '© {{year}} ECMS Pro. All rights reserved.'),
      poweredBy: true,
    },
    // the <title> rule of docs/design/copy/seo.md: {{page}} = the page's SEO title part (every seeded page and post stores
    // only that part, never the brand), {{site}} = platform_settings.brand.productName, e.g. «الأسعار | ECMS Pro»; it is
    // the shared seoTitle() pattern, which the renderer also applies when a template has no {{page}}
    seo_defaults: {
      titleTemplate: l('{{page}} | {{site}}', '{{page}} | {{site}}'),
      description: l(
        'سجّل الحضور بمسح البطاقة، وحصّل الرسوم واطبع الإيصال فورًا، وأرسل الدرجات إلى أولياء الأمور من رقم مركزك على واتساب. جرّب ECMS Pro مجانًا 14 يومًا.',
        'Take attendance with a card scan, collect fees and print receipts on the spot, and send marks to parents from your own WhatsApp number. Try it free for 14 days.',
      ),
      ogImageMediaId: media.optional('og.default')?.mediaId ?? null,
      verification: {},
    },
    // the ink bar above the home page's header (docs/DESIGN.md §9.3); the «جديد» tag is site-kit's. Phase 11: «التعلّم», in
    // the approved P1 line (docs/design/copy/learning/claims.md) and named with its plan
    announcement: {
      enabled: true,
      text: l('مقررات ودروس واختبارات إلكترونية في بوابة المركز، في «باقة التعلّم».', 'Courses, lessons and online quizzes in your center’s portal, in the Learning plan.'),
      link: { label: l('تعرّف على التعلّم', 'More about Learning'), href: '/features/learning' },
      startsAt: null,
      endsAt: null,
    },
    // three same-size buttons («قبول الكل» the primary since 2026-10-25: site-kit layout.ts consent()); bump `version`
    // when the categories or purposes change (asks everyone again).
    // Version 2 (Phase 7 R5, the lawyer's approval of 2026-10-22; docs/design/copy/consent.md): the texts name every
    // vendor, so the browser tags may load after consent (TAGS_MIN_CONSENT_VERSION) and the server relay sends TikTok and
    // the hashed identifiers; site.js asks every visitor again (a choice stored for version 1 is not this version's)
    consent_texts: {
      version: 2,
      title: l('ملفات تعريف الارتباط', 'Cookies'),
      body: l(
        'نستخدم ملفات تعريف الارتباط الضرورية لتشغيل الموقع. وبموافقتك نستخدم أيضًا Google Analytics لقياس استخدام الموقع وتحسينه، وGoogle Ads وMeta (فيسبوك وإنستجرام) وTikTok لقياس نتائج إعلاناتنا. يمكنك تغيير اختيارك في أي وقت.',
        'We use essential cookies to run this site. With your consent we also use Google Analytics to measure and improve how the site is used, and Google Ads, Meta (Facebook and Instagram) and TikTok to measure our ads. You can change your choice at any time.',
      ),
      acceptAll: l('قبول الكل', 'Accept all'),
      rejectAll: l('رفض الكل', 'Reject all'),
      customize: l('تخصيص', 'Customize'),
      save: l('حفظ الاختيارات', 'Save choices'),
      necessary: l('الضرورية', 'Essential'),
      analytics: l('قياس الاستخدام', 'Analytics'),
      marketing: l('الإعلانات', 'Marketing'),
      settingsLink: l('إعدادات ملفات تعريف الارتباط', 'Cookie settings'),
    },
    contact: { phones: [SALES_WHATSAPP], whatsapp: SALES_WHATSAPP, email: null, address: noText(), hours: noText() },
    social: { facebook: 'https://www.facebook.com/441909706357219', instagram: null, youtube: null, linkedin: null, tiktok: null, x: null },
    // production signs up in instant mode (since 2026-10-15): the instant subhead; both success texts are kept
    signup_texts: {
      headline: l('ابدأ تجربتك المجانية لمدة 14 يومًا', 'Start your 14-day free trial'),
      subheadline: l('كل المزايا، دون بيانات دفع. يستغرق التسجيل دقيقتين.', 'Every feature, no payment details. Signing up takes two minutes.'),
      termsLabel: l('أوافق على {{terms}}.', 'I agree to the {{terms}}.'),
      privacyLabel: l('أوافق على {{privacy}}.', 'I agree to the {{privacy}}.'),
      marketingLabel: l('أرغب في تلقي أخبار ECMS Pro وعروضه على رقم المحمول. (اختياري)', 'Send me ECMS Pro news and offers on my mobile. (optional)'),
      successTitle: l('مركزك جاهز', 'Your center is ready'),
      successText: l('بدأت الفترة التجريبية لمركزك، ومدتها 14 يومًا. سجّل الدخول الآن لتستورد طلابك وتنشئ مجموعاتك.',
        'Your 14-day free trial has started. Sign in now to import your students and create your groups.'),
      assistedSuccessText: l(
        'سيتصل بك فريقنا على {{phone}} لتفعيل مركزك، ثم تصلك عبر واتساب رسالة فيها رابط مركزك ورقم الدخول. كلمة المرور هي التي اخترتها، ولا يراها أحد غيرك.',
        'Our team will call you on {{phone}} to activate your center, then send you a WhatsApp message with its address and your sign-in number. The password is the one you chose, and nobody else ever sees it.',
      ),
    },
  };
}

/** Insertion order (the keys of CMS_GLOBAL_KEYS). */
export const SEED_GLOBAL_KEYS: readonly CmsGlobalKey[] = ['nav', 'footer', 'seo_defaults', 'announcement', 'consent_texts', 'contact', 'social', 'signup_texts'];
