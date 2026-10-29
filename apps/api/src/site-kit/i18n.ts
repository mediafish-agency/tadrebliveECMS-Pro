/**
 * The chrome texts of the public sites: everything site-kit prints around the CMS content (skip link, menus, plan card,
 * forms, consent, sign-in, blog and help, the built-in 404 / 500 used until the CMS pages are published). Copied from the
 * copy deck (docs/design/copy/{home,pricing,demo-contact,consent,signin,system-pages,blog-help-chrome}.md); Arabic is
 * Egyptian Modern Standard Arabic (docs/ARABIC-STYLE.md: verbal nouns on controls, imperatives in marketing CTAs and
 * instructions). Placeholders `{{n}}` are filled by `fill()`; numbers go through num() where they are rendered.
 * The editable texts (nav, footer, consent banner, announcement) come from cms_globals; these are their defaults.
 */
import { countForm, type CountForm, type L, type Lang } from '@ecms/shared';
import { join, type HtmlValue, type SafeHtml } from './html.js';

const l = (ar: string, en: string): L => ({ ar, en });

export const CHROME = {
  skip: l('انتقل إلى المحتوى', 'Skip to content'),
  menu: l('القائمة', 'Menu'),
  mainNav: l('القائمة الرئيسية', 'Main'),
  /** the logo link's name: the visible brand text first (WCAG 2.5.3 label in name), then where it goes */
  homeLabel: l('{{product}} {{tagline}}، الصفحة الرئيسية', '{{product}} {{tagline}}, home'),
  tagline: l('إدارة المراكز التعليمية', 'Education center management'),
  langName: l('العربية', 'English'),
  signin: l('دخول', 'Sign in'),
  ctaTrial: l('ابدأ تجربتك المجانية', 'Start your free trial'),
  ctaDemo: l('احجز عرضًا توضيحيًا', 'Book a demo'),
  announcement: l('إعلان', 'Announcement'),
  announcementTag: l('جديد', 'New'),
  soon: l('قريبًا', 'Coming soon'),
  breadcrumb: l('مسار التنقل', 'Breadcrumb'),
  footerAbout: l(
    'نظام عربي لإدارة المراكز التعليمية في مصر: الحضور والتحصيل والدرجات ورسائل أولياء الأمور.',
    'The Arabic-first system for education centers in Egypt: attendance, payments, marks and messages to parents.',
  ),
  copyright: l('© {{year}} {{product}}. جميع الحقوق محفوظة.', '© {{year}} {{product}}. All rights reserved.'),
  footerNav: l('روابط التذييل', 'Footer'),
  social: l('حساباتنا', 'Follow us'),
  cookieSettings: l('إعدادات ملفات تعريف الارتباط', 'Cookie settings'),
  noscript: l('تحتاج هذه الخطوة إلى تفعيل JavaScript في المتصفح.', 'This step needs JavaScript enabled in your browser.'),

  /* blocks */
  before: l('قبل {{product}}', 'Before {{product}}'),
  after: l('مع {{product}}', 'With {{product}}'),
  step: l('الخطوة {{n}}', 'Step {{n}}'),
  playVideo: l('تشغيل الفيديو: {{title}}', 'Play the video: {{title}}'),
  /** Phase 7: the loop clip's toggle (site.js shows it; without JS the native controls do) */
  clipPlay: l('تشغيل المقطع', 'Play the clip'),
  clipPause: l('إيقاف المقطع مؤقتًا', 'Pause the clip'),
  /** the breadcrumb of a feature page (BreadcrumbList JSON-LD) */
  homeCrumb: l('الرئيسية', 'Home'),
  featuresCrumb: l('المزايا', 'Features'),
  yes: l('متاح', 'Included'),
  no: l('غير متاح', 'Not included'),
  partial: l('جزئي', 'Partly'),
  assistedTitle: l('تم استلام طلبك', 'We have your request'),
  assistedText: l('يتصل بك فريقنا لتفعيل مركزك.', 'Our team will call you to activate your center.'),
  emptyPosts: l('لا توجد مقالات بعد', 'No posts yet'),
  readMore: l('قراءة المقال', 'Read the post'),

  /* pricing */
  periodGroup: l('مدة اشتراك المركز', 'Billing period'),
  month: l('شهري', 'Monthly'),
  year: l('سنوي', 'Yearly'),
  saving: l('التوفير: {{n}}', 'Save {{n}}'),
  perMonth: l('شهريًا', 'a month'),
  perYear: l('سنويًا', 'a year'),
  noteMonth: l('يُجدَّد كل شهر، ويمكنك التحويل إلى السنوي عند التجديد.', 'Renews every month; switch to yearly at renewal.'),
  noteYear: l('يعادل {{perMonth}} شهريًا. التوفير: {{n}} مقارنة بالدفع الشهري.', 'Works out at {{perMonth}} a month. You save {{n}} compared with monthly.'),
  vat: l('الأسعار شاملة ضريبة القيمة المضافة {{n}}', 'Prices include {{n}} VAT'),
  contactPrice: l('تواصل معنا', 'Contact us'),
  contactNote: l('يحدد فريق المبيعات السعر معك حسب مدة اشتراك المركز.', 'Our sales team sets the price with you based on the billing period.'),
  /** `{{days}}`: COUNTED.daysFor (rule 10 forms: «تجربة مجانية 14 يومًا / 5 أيام / يومين»), `{{n}}`: the number (English) */
  trialLine: l('تجربة مجانية {{days}}، دون بيانات دفع', '{{n}}-day free trial, no payment details'),
  /** `{{days}}`: COUNTED.days («تجربة 14 يومًا / 5 أيام / يوم واحد مجانًا») */
  trialTag: l('تجربة {{days}} مجانًا', '{{n}}-day free trial'),
  includes: l('تشمل الباقة', 'The plan includes'),
  pricingDetails: l('تفاصيل الأسعار', 'Pricing details'),
  plansLabel: l('الباقة والسعر', 'Plan and price'),
  paymentMethods: l('طرق الدفع', 'Payment methods'),
  /** a Markdown table's scroll frame, named by its columns */
  tableLabel: l('جدول: {{cols}}', 'Table: {{cols}}'),

  /* lead forms (docs/design/copy/demo-contact.md) */
  formDemo: l('نموذج حجز العرض التوضيحي', 'Demo booking form'),
  formContact: l('نموذج التواصل', 'Contact form'),
  fName: l('الاسم', 'Your name'),
  fNameHint: l('اكتب اسمك', 'Your full name'),
  fPhone: l('رقم المحمول', 'Mobile number'),
  fPhoneHint: l('01X XXXX XXXX', '01X XXXX XXXX'),
  fEmail: l('البريد الإلكتروني (اختياري)', 'Email (optional)'),
  fCenter: l('اسم المركز', 'Center name'),
  fCenterOptional: l('اسم المركز (اختياري)', 'Center name (optional)'),
  fCenterHint: l('مثال: مركز النور التعليمي', 'e.g. Al Nour Education Center'),
  fGovernorate: l('المحافظة', 'Governorate'),
  fGovernorateHint: l('اختر المحافظة', 'Choose a governorate'),
  fStudents: l('عدد الطلاب تقريبًا', 'Approximate number of students'),
  fTime: l('الوقت المناسب للتواصل', 'Best time to reach you'),
  fTopic: l('الموضوع', 'Topic'),
  fMessageDemo: l('ما الذي تريد أن تعرفه؟ (اختياري)', 'What would you like to know? (optional)'),
  fMessageDemoHint: l('مثال: نستخدم دفتر تحصيل ونريد نقل 400 طالب', 'e.g. We use a paper ledger and want to move 400 students'),
  fMessage: l('رسالتك', 'Your message'),
  fMarketing: l('أرغب في تلقي أخبار ECMS Pro وعروضه على رقم المحمول أو البريد الإلكتروني.', 'Send me ECMS Pro news and offers by mobile or email.'),
  fPrivacy: l('نستخدم بياناتك للرد على طلبك فقط.', 'We use your details only to answer your request.'),
  fPrivacyLink: l('اقرأ سياسة الخصوصية', 'Read the privacy policy'),
  fChoose: l('اختر', 'Choose'),
  timeAny: l('في أي وقت', 'Any time'),
  timeMorning: l('صباحًا (10 ص – 2 م)', 'Morning (10 AM – 2 PM)'),
  timeEvening: l('مساءً (2 م – 8 م)', 'Evening (2 PM – 8 PM)'),
  topicSystem: l('سؤال عن النظام', 'A question about the system'),
  topicPricing: l('الأسعار واشتراك المركز', 'Pricing and subscription'),
  topicPayments: l('الدفع والفواتير', 'Payments and invoices'),
  topicPartner: l('شراكة', 'Partnership'),
  topicOther: l('موضوع آخر', 'Something else'),
  successDemo: l('تم إرسال طلبك', 'Request sent'),
  successContact: l('تم إرسال رسالتك', 'Message sent'),
  fSending: l('جارٍ الإرسال…', 'Sending…'),
  eRequired: l('هذا الحقل مطلوب', 'This field is required'),
  eName: l('أدخل اسمًا من حرفين على الأقل', 'Enter at least two letters'),
  ePhone: l('رقم المحمول غير صحيح', 'This mobile number is not valid'),
  eEmail: l('البريد الإلكتروني غير صحيح', 'This email address is not valid'),
  eMessageShort: l('اكتب رسالة من 10 أحرف على الأقل', 'Write at least 10 characters'),
  eRate: l('أرسلت طلبات كثيرة في وقت قصير. حاول مرة أخرى بعد قليل، أو راسلنا عبر واتساب.', 'You have sent several requests in a short time. Try again shortly, or message us on WhatsApp.'),
  eNetwork: l('تعذّر إرسال طلبك. تحقق من اتصالك بالإنترنت وحاول مرة أخرى.', 'Your request could not be sent. Check your connection and try again.'),
  eServer: l('حدث خطأ. حاول مرة أخرى، أو راسلنا عبر واتساب.', 'Something went wrong. Try again, or message us on WhatsApp.'),
  eInvalid: l('بعض البيانات غير صحيحة. راجع الحقول وحاول مرة أخرى.', 'Some details are not valid. Check the fields and try again.'),
  successNext: l('في انتظار ذلك، يمكنك أن تبدأ تجربتك المجانية الآن.', 'In the meantime, you can start your free trial now.'),
  /** what a success text's {{phone}} says until site.js puts the number sent in it (the no-JS post never names it back) */
  successPhone: l('المحمول الذي أدخلته', 'the number you entered'),
  successBack: l('العودة إلى الصفحة الرئيسية', 'Back to the home page'),
  waDemo: l('السلام عليكم، أرغب في حجز عرض توضيحي لنظام ECMS Pro لمركزي.', 'Hello, I would like to book an ECMS Pro demo for my center.'),
  waSales: l('السلام عليكم، لديّ سؤال عن نظام ECMS Pro.', 'Hello, I have a question about ECMS Pro.'),
  waPrefer: l('تفضّل واتساب؟ راسلنا مباشرة', 'Prefer WhatsApp? Message us directly'),
  orTrial: l('أو ابدأ تجربتك المجانية الآن', 'Or start your free trial now'),
  /* Phase 6: the sales contact (cms_globals.contact) — the floating WhatsApp button, the phones' CTA bar, the contact block */
  waFab: l('تواصل عبر واتساب', 'Chat on WhatsApp'),
  waFabText: l('مرحبًا، أريد معرفة المزيد عن ECMS Pro', 'Hello, I would like to know more about ECMS Pro'),
  dock: l('تواصل سريع', 'Quick contact'),
  whatsappShort: l('واتساب', 'WhatsApp'),
  callUs: l('اتصل بنا', 'Call us'),
  contactWays: l('طرق التواصل', 'Ways to reach us'),

  /* consent (docs/design/copy/consent.md; the editable texts are cms_globals.consent_texts) */
  consentRegion: l('موافقة ملفات تعريف الارتباط', 'Cookie consent'),
  consentTitle: l('ملفات تعريف الارتباط', 'Cookies'),
  // consent v2 (Phase 7, DEFAULT_CONSENT_TEXTS_VERSION): the texts name every vendor; the published copy is the CMS's
  consentBody: l(
    'نستخدم ملفات تعريف الارتباط الضرورية لتشغيل الموقع. وبموافقتك نستخدم أيضًا Google Analytics لقياس استخدام الموقع وتحسينه، وGoogle Ads وMeta (فيسبوك وإنستجرام) وTikTok لقياس نتائج إعلاناتنا. يمكنك تغيير اختيارك في أي وقت.',
    'We use essential cookies to run this site. With your consent we also use Google Analytics to measure and improve how the site is used, and Google Ads, Meta (Facebook and Instagram) and TikTok to measure our ads. You can change your choice at any time.',
  ),
  consentPolicy: l('سياسة ملفات تعريف الارتباط', 'Cookie policy'),
  consentAccept: l('قبول الكل', 'Accept all'),
  consentReject: l('رفض الكل', 'Reject all'),
  consentCustomize: l('تخصيص', 'Customize'),
  consentSave: l('حفظ الاختيارات', 'Save choices'),
  consentIntro: l('اختر ما توافق عليه. لا تؤثر الملفات الاختيارية في عمل الموقع.', 'Choose what you agree to. Optional cookies do not affect how the site works.'),
  consentNecessary: l('الضرورية', 'Essential'),
  consentNecessaryText: l('لازمة لعمل الموقع وحمايته وتذكّر اختيارك هذا. لا يمكن إيقافها.', 'Needed for the site to work, to keep it secure and to remember this choice. They cannot be turned off.'),
  consentAlwaysOn: l('تعمل دائمًا', 'Always on'),
  consentAnalytics: l('قياس الاستخدام', 'Analytics'),
  consentAnalyticsText: l(
    'تساعدنا على معرفة الصفحات التي تُزار وكيف يصل إلينا الزوار، لنحسّن الموقع. تعمل عبر Google Analytics على صفحاتنا التسويقية ومن خوادمنا، وقد تُنقل بياناتها إلى خوادم Google خارج مصر.',
    'Help us see which pages are visited and how visitors find us, so we can improve the site. Provided by Google Analytics on our marketing pages and from our servers; the data may be transferred to Google\'s servers outside Egypt.',
  ),
  consentMarketing: l('الإعلانات', 'Marketing'),
  consentMarketingText: l(
    'تساعدنا على قياس نتائج إعلاناتنا على Google وفيسبوك وإنستجرام وTikTok. تعمل عبر Google Ads وMeta وTikTok على صفحاتنا التسويقية فقط ومن خوادمنا، ولا تعمل أبدًا في صفحة التسجيل أو داخل حسابك. قد تُنقل بياناتها إلى خوادم هذه الشركات خارج مصر.',
    'Help us measure our ads on Google, Facebook, Instagram and TikTok. Provided by Google Ads, Meta and TikTok on our marketing pages only and from our servers — never on the signup page or inside your account. The data may be transferred to these companies\' servers outside Egypt.',
  ),
  consentClose: l('إغلاق', 'Close'),
  consentSaved: l('تم حفظ اختياراتك', 'Your choices are saved'),
  // the banner's line while site.js holds a /signup link for the visitor's choice (owner, 2026-10-25): a UI prompt,
  // never one of the approved consent texts (cms_globals.consent_texts)
  consentAsk: l('قبل المتابعة إلى التسجيل، اختر إعدادات ملفات تعريف الارتباط.', 'Before you continue to sign up, choose your cookie settings.'),

  /* /signin (docs/design/copy/signin.md) */
  signinH1: l('دخول', 'Sign in'),
  signinLead: l('يعمل كل مركز على رابطه الخاص. أدخل رابط مركزك لننقلك إلى صفحة الدخول.', 'Every center has its own address. Enter yours and we will take you to its sign-in page.'),
  signinLabel: l('رابط مركزك', 'Your center’s address'),
  signinHint: l('الجزء الذي يسبق ‎.{{base}}، أو الرابط كاملًا.', 'The part before .{{base}}, or the full address.'),
  signinForgot: l('نسيت رابط مركزك؟', 'Forgot your center’s address?'),
  signinNoAccount: l('ليس لديك حساب؟ ابدأ تجربتك المجانية', 'No account yet? Start your free trial'),
  signinRequired: l('أدخل رابط مركزك', 'Enter your center’s address'),
  signinShape: l('هذا الرابط غير صحيح. استخدم الحروف الإنجليزية الصغيرة والأرقام والشرطة فقط.', 'This address is not valid. Use lowercase English letters, digits and hyphens only.'),
  signinNotFound: l('لا يوجد مركز بهذا الرابط. تحقق منه، أو استخدم «نسيت رابط مركزك؟».', 'No center has this address. Check it, or use “Forgot your center’s address?”.'),
  signinRate: l('محاولات كثيرة في وقت قصير. حاول مرة أخرى بعد قليل.', 'Too many attempts in a short time. Try again shortly.'),
  signinUnavailable: l('تعذّر البحث عن مركزك الآن. حاول مرة أخرى بعد قليل.', 'We could not look up your center right now. Try again shortly.'),
  signinCustomDomain: l('إن كان لمركزك نطاق خاص، فيمكنك الدخول منه مباشرة.', 'If your center uses its own domain, you can sign in there directly.'),
  findH1: l('نسيت رابط مركزك؟', 'Forgot your center’s address?'),
  findLead: l('أدخل رقم المحمول الذي سجّلت به مركزك، وبعد التحقق منه نعرض لك روابط مراكزك.', 'Enter the mobile number you registered your center with; once it is verified we show you your centers’ addresses.'),
  findSend: l('إرسال الرمز', 'Send code'),
  findSent: l('إذا كان هذا الرقم مسجلًا لمالك مركز، فسيصله رمز تأكيد خلال لحظات.', 'If this number belongs to a center owner, a confirmation code will reach it in a moment.'),
  findCode: l('رمز التأكيد', 'Confirmation code'),
  findCodeHint: l('أدخل الرمز المكوّن من 6 أرقام', 'Enter the 6-digit code'),
  findNotArrived: l('إذا لم يصلك الرمز خلال دقيقة، فأعد المحاولة.', 'If the code has not arrived within a minute, try again.'),
  /** `{{time}}`: COUNTED.seconds in the page's language (site.js picks the form) */
  findResendWait: l('إعادة الإرسال بعد {{time}}', 'Resend in {{time}}'),
  findResend: l('إعادة إرسال الرمز', 'Resend the code'),
  findChange: l('تغيير الرقم', 'Change number'),
  findVerify: l('تأكيد', 'Confirm'),
  findResult: l('مراكزك', 'Your centers'),
  findOpen: l('دخول', 'Sign in'),
  findNone: l('لا توجد مراكز مسجلة باسم مالك بهذا الرقم. إن كنت موظفًا في مركز، فاطلب رابطه من إدارة المركز.', 'No center is registered to an owner with this number. If you work at a center, ask its management for the address.'),
  findBadCode: l('الرمز غير صحيح. المحاولات المتبقية: {{n}}', 'Wrong code. Attempts left: {{n}}'),
  findBadCodePlain: l('الرمز غير صحيح.', 'Wrong code.'),
  findExpired: l('انتهت صلاحية الرمز. اطلب رمزًا جديدًا.', 'The code has expired. Ask for a new one.'),
  findLocked: l('تجاوزت عدد المحاولات المسموح به. حاول مرة أخرى بعد قليل.', 'Too many attempts. Try again shortly.'),
  findUnavailable: l('استعادة رابط المركز غير متاحة الآن. حاول مرة أخرى لاحقًا، أو تواصل معنا.', 'Recovering a center’s address is not available right now. Try again later, or contact us.'),
  backToSignin: l('العودة إلى الدخول', 'Back to sign-in'),
  /** SEO-A: the views' own <title> part and description (docs/design/copy/seo.md rows /signin, /signin?find=1; pinned by test/site/seo-chrome.spec.ts) */
  signinSeoTitle: l('الدخول إلى مركزك', 'Sign in to your center'),
  signinSeoDescription: l('أدخل رابط مركزك لننقلك إلى صفحة الدخول، أو استعِد رابط مركزك برقم المحمول.', 'Enter your center’s address to reach its sign-in page, or recover the address with your mobile number.'),
  findSeoDescription: l('أدخل رقم المحمول الذي سجّلت به مركزك، وبعد التحقق منه تظهر لك روابط مراكزك.', 'Enter the mobile number you registered with; once it is verified, your centers’ addresses are shown.'),

  /* system pages (docs/design/copy/system-pages.md) */
  notFoundTitle: l('الصفحة غير موجودة', 'Page not found'),
  notFoundBody: l('ربما تغيّر رابط هذه الصفحة أو حُذفت. يمكنك العودة إلى الصفحة الرئيسية أو البحث في مركز المساعدة.', 'This page may have moved or been removed. Go back to the home page or search the help center.'),
  notFoundCenter: l('تبحث عن مركزك؟ يعمل كل مركز على رابطه الخاص، مثل alnour.{{base}}.', 'Looking for your center? Every center has its own address, such as alnour.{{base}}.'),
  homePage: l('الصفحة الرئيسية', 'Home page'),
  helpCenter: l('مركز المساعدة', 'Help center'),
  errorTitle: l('حدث خطأ', 'Something went wrong'),
  errorBody: l('تعذّر عرض هذه الصفحة الآن. حاول مرة أخرى بعد قليل. وإن كنت تعمل على مركزك، فالنظام نفسه يعمل على رابط مركزك كالمعتاد.', 'This page cannot be shown right now. Try again in a moment. If you were working in your center, the system itself keeps running on your center’s address.'),
  retry: l('إعادة المحاولة', 'Try again'),

  /* blog and help (docs/design/copy/blog-help-chrome.md) */
  /** SEO-D (seo-keywords.md §6, K22): /blog's h1 names its search term; the trail and a post's breadcrumb say «المدونة» */
  blogH1: l('أدلة إدارة المراكز التعليمية', 'Guides to running an education center'),
  blogCrumb: l('المدونة', 'Blog'),
  /** SEO-A: /blog's own <title> part and description (docs/design/copy/seo.md row /blog) */
  blogSeoTitle: l('أدلة عملية لإدارة المراكز التعليمية', 'Guides to running an education center'),
  blogSeoDescription: l('مقالات عملية لأصحاب المراكز التعليمية والمدرسين: الحضور والغياب، والتحصيل والمتأخرات، والتواصل مع أولياء الأمور، والمجموعات، وموقع المركز، والتعلّم الإلكتروني.', 'Practical guides for center owners and teachers: attendance and absences, fees and arrears, parents, groups and schedules, your website and online learning.'),
  /** SEO-A: a later page of a listing keeps its own canonical and gets a numbered title */
  pageTitleN: l('{{title}} (الصفحة {{n}})', '{{title}} (page {{n}})'),
  blogLead: l('أخبار ECMS Pro وأدلة عملية لإدارة المركز التعليمي: الاستقبال والحضور والتحصيل والتواصل مع أولياء الأمور.', 'ECMS Pro news and practical guides to running an education center: the front desk, attendance, payments and parents.'),
  featured: l('مقال مميز', 'Featured'),
  latest: l('أحدث المقالات', 'Latest posts'),
  by: l('بقلم: {{author}}', 'By {{author}}'),
  readingTime: l('مدة القراءة بالدقائق: {{n}}', '{{n}} min read'),
  tags: l('الوسوم', 'Tags'),
  blogEmptyBody: l('نكتب الآن أول المقالات. تابعنا قريبًا، أو تصفح مركز المساعدة.', 'We are writing the first posts. Check back soon, or browse the help center.'),
  pager: l('صفحات المقالات', 'Post pages'),
  prev: l('السابق', 'Previous'),
  next: l('التالي', 'Next'),
  pageOf: l('الصفحة: {{n}} من {{total}}', 'Page {{n}} of {{total}}'),
  tagH1: l('الوسم: {{tag}}', 'Tag: {{tag}}'),
  tagLead: l('كل المقالات المنشورة بهذا الوسم.', 'Every published post with this tag.'),
  tagCount: l('عدد المقالات: {{n}}', 'Posts: {{n}}'),
  tagEmpty: l('لا توجد مقالات منشورة بهذا الوسم.', 'No published posts have this tag.'),
  allPosts: l('كل المقالات', 'All posts'),
  updated: l('آخر تحديث: {{date}}', 'Updated {{date}}'),
  toc: l('في هذا المقال', 'In this post'),
  share: l('مشاركة المقال', 'Share this post'),
  shareWhatsApp: l('مشاركة عبر واتساب', 'Share on WhatsApp'),
  related: l('مقالات ذات صلة', 'Related posts'),
  postCtaTitle: l('جرّب ECMS Pro في مركزك', 'Try ECMS Pro at your center'),
  postCtaText: l('كل المزايا لمدة 14 يومًا، دون بيانات دفع.', 'Every feature for 14 days, no payment details.'),
  backToBlog: l('العودة إلى المدونة', 'Back to the blog'),
  /** SEO-D (seo-keywords.md §6, K21): the help hub's h1 names it */
  helpH1: l('مركز المساعدة: كيف يمكننا مساعدتك؟', 'Help center: how can we help?'),
  /** SEO-A: /help's own <title> part and description (docs/design/copy/seo.md row /help) */
  helpSeoTitle: l('مركز المساعدة: شرح النظام خطوة بخطوة', 'Help center: step-by-step guides'),
  helpSeoDescription: l('أدلة خطوة بخطوة بالصور: إنشاء مركزك، واستيراد الطلاب من إكسل، والحضور، وشاشة الاستقبال، والمدفوعات، والدرجات، ورسائل واتساب، والموقع والبوابة والتعلّم.', 'Step-by-step guides with pictures: creating your center, importing students from Excel, attendance, the front desk, payments, marks, WhatsApp, website, portal.'),
  helpLead: l('أدلة خطوة بخطوة لكل ما يعمل عليه فريق مركزك، بأسماء الأزرار كما تظهر في النظام.', 'Step-by-step guides to everything your center’s team works with, using the button names you see in the system.'),
  helpSearchLabel: l('البحث في مركز المساعدة', 'Search the help center'),
  helpSearchHint: l('اكتب سؤالك، مثل: طباعة الإيصال', 'Type your question, e.g. printing a receipt'),
  search: l('بحث', 'Search'),
  categories: l('الأقسام', 'Categories'),
  articleCount: l('عدد المقالات: {{n}}', 'Articles: {{n}}'),
  helpFeatured: l('البداية من هنا', 'Start here'),
  helpContactTitle: l('لم تجد ما تبحث عنه؟', 'Didn’t find what you need?'),
  helpContactText: l('راسل فريق الدعم، وسنساعدك في أقرب وقت.', 'Write to our support team and we will help as soon as we can.'),
  contactUs: l('تواصل معنا', 'Contact us'),
  messageWhatsApp: l('راسلنا عبر واتساب', 'Message us on WhatsApp'),
  categoryEmpty: l('لا توجد مقالات منشورة في هذا القسم بعد.', 'No articles have been published in this category yet.'),
  otherCategories: l('أقسام أخرى', 'Other categories'),
  relatedArticles: l('مقالات ذات صلة', 'Related articles'),
  tocArticle: l('في هذا المقال', 'In this article'),
  backTo: l('العودة إلى {{category}}', 'Back to {{category}}'),
  articleContact: l('لم تجد إجابتك؟ تواصل معنا', 'Didn’t find your answer? Contact us'),
  searchH1: l('نتائج البحث: «{{q}}»', 'Search results: “{{q}}”'),
  resultCount: l('عدد النتائج: {{n}}', 'Results: {{n}}'),
  noResults: l('لا توجد نتائج', 'No results'),
  noResultsHint: l('جرّب كلمة واحدة أو كلمات أعم، مثل «الإيصال» أو «الحضور»، أو تصفح الأقسام. وإن لم تجد إجابتك، فتواصل معنا.', 'Try a single word or broader words, such as “receipt” or “attendance”, or browse the categories. If you still can’t find your answer, contact us.'),
  searchShort: l('اكتب حرفين على الأقل للبحث.', 'Type at least two characters to search.'),
  searchRate: l('عمليات بحث كثيرة في وقت قصير. حاول مرة أخرى بعد قليل.', 'Too many searches in a short time. Try again shortly.'),
  clearSearch: l('مسح البحث', 'Clear search'),
} as const satisfies Record<string, L>;

export type ChromeKey = keyof typeof CHROME;

/** The text of `key` in `lang`, with `{{name}}` placeholders filled. */
export function t(key: ChromeKey, lang: Lang, vars: Readonly<Record<string, string | number>> = {}): string {
  return fill(CHROME[key][lang], vars);
}

/** The text of `key` as HTML: its words escaped, each `{{name}}` replaced by a fragment (a num() isolate, a link …). */
export function tHtml(key: ChromeKey, lang: Lang, vars: Readonly<Record<string, HtmlValue>>): SafeHtml {
  return join(CHROME[key][lang].split(/(\{\{\w+\}\})/).map((part) => {
    const m = /^\{\{(\w+)\}\}$/.exec(part);
    return m && Object.hasOwn(vars, m[1]!) ? vars[m[1]!]! : part;
  }));
}

/**
 * Counted nouns (docs/ARABIC-STYLE.md rule 10: the correct tamyeez where a sentence has to count), one wording per
 * arCountForm() form; English uses one / other. `{{n}}` is the number. `days` and `seconds` are the forms a genitive
 * slot takes — after «لمدة» / «بعد», or as the second term of an إضافة («تجربة 5 أيام»); `daysFor` is the accusative
 * of a duration («تجربة مجانية يومًا واحدًا / 14 يومًا»). The SPA's signup scope holds the same seconds forms.
 */
export const COUNTED: Record<'days' | 'daysFor' | 'seconds', Record<Lang, Record<CountForm, string>>> = {
  days: {
    ar: { one: 'يوم واحد', two: 'يومين', few: '{{n}} أيام', many: '{{n}} يومًا', other: '{{n}} يوم' },
    en: { one: '{{n}} day', two: '{{n}} days', few: '{{n}} days', many: '{{n}} days', other: '{{n}} days' },
  },
  daysFor: {
    ar: { one: 'يومًا واحدًا', two: 'يومين', few: '{{n}} أيام', many: '{{n}} يومًا', other: '{{n}} يوم' },
    en: { one: '{{n}} day', two: '{{n}} days', few: '{{n}} days', many: '{{n}} days', other: '{{n}} days' },
  },
  seconds: {
    ar: { one: 'ثانية واحدة', two: 'ثانيتين', few: '{{n}} ثوانٍ', many: '{{n}} ثانية', other: '{{n}} ثانية' },
    en: { one: '{{n}} s', two: '{{n}} s', few: '{{n}} s', many: '{{n}} s', other: '{{n}} s' },
  },
};

/** The counted noun of n in `lang` as HTML, the number through `fmt` (num(): a left-to-right isolate). */
export function countedHtml(kind: keyof typeof COUNTED, n: number, lang: Lang, fmt: (n: number) => HtmlValue): SafeHtml {
  return join(COUNTED[kind][lang][countForm(n, lang)].split(/(\{\{n\}\})/).map((part) => (part === '{{n}}' ? fmt(n) : part)));
}

/** Fill `{{name}}` placeholders (unknown names stay as they are). */
export function fill(template: string, vars: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (all, k: string) => (Object.hasOwn(vars, k) ? String(vars[k]) : all));
}

/**
 * The trimmed text of an L in `lang` ('' when empty). No fallback to the other language: publish refuses an incomplete
 * language, and an Arabic text inside an English page would be mislabelled.
 */
export const tl = (v: L | null | undefined, lang: Lang): string => (v ? (v[lang] || '').trim() : '');
