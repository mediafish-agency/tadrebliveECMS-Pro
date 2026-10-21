/**
 * The CENTER block catalog (docs/SAAS-DESIGN.md §6; Phase 3 step 0 `p3-0`): one zod schema, inspector field hints and
 * defaults per section a center's own website may hold. Built with the platform catalog's helpers (site/blocks.ts:
 * blockField, defineBlock, sectionSchemaOf, pageDocSchemaOf, missingRequiredIn) and exposed through the same seam,
 * `CENTER_BLOCK_CATALOG` (BlockCatalog), which drives:
 *  - the renderer (S2: site-kit center blocks, ecms-site and the API's draft preview),
 *  - the builder's generated inspector (W5: `shared/site-editor` with scope 'center'),
 *  - the API's draft save and publish checks (A5: apps/api/src/cms/center/**).
 *
 * Rules (as the platform catalog, plus):
 *  - every text is bilingual `L`; English is off by default (site_settings.langs = ['ar']), so publish checks only the
 *    languages the page is offered in;
 *  - images are `site_media` ids of the center (`/files/t<tenantId>/…`), never student-record photos;
 *  - the data-bound blocks (`courses`, `teachers`, `schedule`, `contact`, `inquiry-form`) hold only their layout and
 *    texts: the data comes from the public catalog (site/center-dto.ts PublicCatalog — the whitelist) and
 *    site_settings.contact at publish / refresh time, never from the section;
 *  - **guardian consent** «تم الحصول على موافقة ولي الأمر على النشر»: an achievement that names a student or shows a
 *    photo, a testimonial by a student or with a photo, and a gallery marked «تظهر فيها صور طلاب» carry the toggle
 *    `guardianConsent`; the SERVER stamps who confirmed it and when (`consentStamp`, stampGuardianConsents()) and
 *    publish refuses a target without both (consentIssues(), issue code `consent_missing`). Nothing is ever pulled
 *    automatically from exam results.
 */
import { z } from 'zod';
import type { L, Lang } from '../i18n.js';
import {
  SECTION_ID_RE, SITE_DOC_LIMITS, YOUTUBE_ID_RE, bilingualText as l, blockField as f, blockOptions as opts, defineBlock as def, emptyLText as emptyL,
  lText, missingRequiredIn, newSectionId, pageDocSchemaOf, sectionDesignSchema, sectionSchemaOf, siteIconSchema, siteLinkSchema, siteMediaRefSchema,
  type BlockCatalog, type BlockDef, type BlockField, type SectionLike,
} from './blocks.js';
import { SITE_INQUIRY_KINDS } from './center-dto.js';
import { emptySeo, type SiteSeo } from './seo.js';

/* ------------------------------------------------------------------ limits */

export const CENTER_SITE_LIMITS = {
  /** sections per page and UTF-8 bytes of a page document (zod and the DB CHECK on site_pages / site_page_versions) */
  maxSections: SITE_DOC_LIMITS.maxSections,
  maxDocBytes: SITE_DOC_LIMITS.maxBytes,
  /** free pages under /p/<slug> (A5 refuses the 21st: 409 site_custom_pages_limit) */
  maxCustomPages: 20,
  /** images of one gallery section */
  maxGalleryImages: 60,
  /** published versions kept per page */
  versionsKept: 30,
  /** the published snapshot (platform site_publications.payload, DB CHECK pg_column_size ≤ 512 KB) */
  payloadMaxBytes: 512 * 1024,
  /** site_media quota per center = LIMIT_DEFAULTS.siteMediaBytes / siteMediaCount (limits.ts): the center's own `tenants.limits`, else its plan's `plans.limits`, else these (the API's limits resolver; A5 checks SUM(bytes) / COUNT on upload) */
  mediaQuotaBytes: 300 * 1024 * 1024,
  mediaQuotaCount: 300,
  /** a page / profile / course slug */
  slugMax: 60,
} as const;

/** A public slug of a center page, course or teacher: lowercase latin words joined by '-' (e.g. `math-sec3`). */
export const CENTER_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isCenterSlug = (s: unknown): s is string => typeof s === 'string' && s.length <= CENTER_SITE_LIMITS.slugMax && CENTER_SLUG_RE.test(s);

/* ------------------------------------------------------------------ guardian consent */

/** The consent toggle's label (docs/ARABIC-STYLE.md glossary). */
export const GUARDIAN_CONSENT_LABEL: L = { ar: 'تم الحصول على موافقة ولي الأمر على النشر', en: 'The guardian agreed to publishing this' };

const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
/** Who confirmed the guardian's consent and when: written by the SERVER only (stampGuardianConsents). */
export const consentStampSchema = z.object({ at: z.string().regex(ISO_TS_RE), by: z.number().int().positive() });
export type ConsentStamp = z.infer<typeof consentStampSchema>;
const noStamp = () => consentStampSchema.nullable().default(null);

/* ------------------------------------------------------------------ schemas */

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** «2026» or «2025/2026» (an academic year), or empty */
const YEAR_RE = /^(?:\d{4}(?:\/\d{4})?)?$/;
const STAT_VALUE_RE = /^[0-9]{1,9}(?:[.,][0-9]{1,2})?$/;
/** how many cards a data-bound block shows: 0 = all */
const LIMIT = z.union([z.literal(0), z.literal(3), z.literal(6), z.literal(9), z.literal(12)]);

const heroSchema = z.object({
  eyebrow: lText(60),
  title: lText(120),
  subtitle: lText(300),
  primary: siteLinkSchema.nullable(),
  secondary: siteLinkSchema.nullable(),
  media: siteMediaRefSchema.nullable(),
  /** short reassurance points under the buttons («مجموعات صغيرة», «متابعة أسبوعية») */
  badges: z.array(z.object({ icon: siteIconSchema, text: lText(40) })).max(4),
});
const aboutSchema = z.object({
  title: lText(120),
  /** Markdown (richtext.ts) */
  body: lText(5000),
  media: siteMediaRefSchema.nullable(),
  highlights: z.array(z.object({ icon: siteIconSchema, text: lText(80) })).max(6),
});
const statsSchema = z.object({
  title: lText(120),
  /** `value` is a number as text ('15', '98.5'), rendered left to right; facts the center can back up */
  items: z.array(z.object({ value: z.string().regex(STAT_VALUE_RE), prefix: lText(10), suffix: lText(20), label: lText(80) })).max(6),
});
const coursesSchema = z.object({
  title: lText(120),
  subtitle: lText(300),
  /** cards shown (0 = every published course); a home page usually shows 3 or 6 with `more` */
  limit: LIMIT,
  /** shown when no course is published («ستُعلن المجموعات الجديدة قريبًا») */
  emptyText: lText(200),
  /** «عرض كل المجموعات» under the cards (→ /courses) */
  more: siteLinkSchema.nullable(),
});
const teachersSchema = z.object({ title: lText(120), subtitle: lText(300), limit: LIMIT, more: siteLinkSchema.nullable() });
const scheduleSchema = z.object({
  title: lText(120),
  subtitle: lText(300),
  /** a line under the timetable («المواعيد قابلة للتغيير، تابع صفحتنا») */
  note: lText(300),
});
const achievementsSchema = z.object({
  title: lText(120),
  subtitle: lText(300),
  items: z.array(z.object({
    title: lText(120),
    text: lText(300),
    /** a student's name: needs the guardian's consent */
    studentName: lText(80),
    year: z.string().regex(YEAR_RE),
    /** a photo: needs the guardian's consent */
    photo: siteMediaRefSchema.nullable(),
    guardianConsent: z.boolean().default(false),
    consentStamp: noStamp(),
  })).max(24),
});
const gallerySchema = z.object({
  title: lText(120),
  images: z.array(z.object({ media: siteMediaRefSchema, caption: lText(200) })).max(CENTER_SITE_LIMITS.maxGalleryImages),
  /** «تظهر فيها صور طلاب»: then the guardians' consent is required to publish */
  showsStudents: z.boolean().default(false),
  guardianConsent: z.boolean().default(false),
  consentStamp: noStamp(),
});
export const TESTIMONIAL_AUTHORS = ['guardian', 'student', 'other'] as const;
const testimonialsSchema = z.object({
  title: lText(120),
  items: z.array(z.object({
    quote: lText(500),
    name: lText(80),
    /** a student's own words: needs the guardian's consent */
    who: z.enum(TESTIMONIAL_AUTHORS),
    /** «ولي أمر طالب بالصف الثالث الثانوي» */
    role: lText(120),
    /** a photo: needs the guardian's consent */
    photo: siteMediaRefSchema.nullable(),
    guardianConsent: z.boolean().default(false),
    consentStamp: noStamp(),
  })).max(12),
});
const faqSchema = z.object({
  title: lText(120),
  /** answers are Markdown */
  items: z.array(z.object({ q: lText(200), a: lText(2000) })).max(30),
  /** emit FAQPage JSON-LD */
  jsonLd: z.boolean(),
});
const contactSchema = z.object({
  title: lText(120),
  text: lText(300),
  /** the map facade: a self-hosted placeholder, the embed loads on click (site_settings.contact.map) */
  showMap: z.boolean(),
  showHours: z.boolean(),
  /** WhatsApp click-to-chat (site_settings.contact.whatsapp) */
  showWhatsapp: z.boolean(),
});
const inquiryFormSchema = z.object({
  form: z.enum(SITE_INQUIRY_KINDS),
  title: lText(120),
  text: lText(300),
  /** the optional questions (the student's name, a mobile number and the consent are always asked) */
  askGuardian: z.boolean(),
  askGrade: z.boolean(),
  askSubject: z.boolean(),
  /** a choice among the published courses */
  askCourse: z.boolean(),
  submitLabel: lText(40),
  successText: lText(240),
});
const newsSchema = z.object({
  title: lText(120),
  items: z.array(z.object({
    date: z.string().regex(ISO_DATE_RE),
    title: lText(120),
    /** Markdown */
    text: lText(2000),
    media: siteMediaRefSchema.nullable(),
    link: siteLinkSchema.nullable(),
  })).max(30),
});
const ctaBandSchema = z.object({
  title: lText(120), text: lText(300), primary: siteLinkSchema, secondary: siteLinkSchema.nullable(),
  /** a line under the buttons to the center's WhatsApp (a wa.me link). Named `whatsappLink`, never `whatsapp`: a
   *  `whatsapp` key anywhere in a public payload is a leak (center-dto.ts CENTER_PUBLIC_FORBIDDEN_KEYS). */
  whatsappLink: siteLinkSchema.nullable(),
});
const richTextSchema = z.object({ body: lText(20_000) });
const videoSchema = z.object({ youtubeId: z.string().regex(YOUTUBE_ID_RE).nullable(), title: lText(120), poster: siteMediaRefSchema.nullable() });

/* ------------------------------------------------------------------ hints */

const TITLE = (max = 120) => f('title', 'text', 'العنوان', 'Title', { max });
const SUBTITLE = (max = 300) => f('subtitle', 'textarea', 'النص التمهيدي', 'Subtitle', { max });
const LINK = (key: string, ar: string, en: string, extra: Partial<BlockField> = {}) => f(key, 'link', ar, en, { bilingual: true, ...extra });
const MEDIA = (key = 'media', ar = 'الصورة', en = 'Image', extra: Partial<BlockField> = {}) => f(key, 'media', ar, en, extra);
const ICON = f('icon', 'icon', 'الأيقونة', 'Icon');
const CONSENT = f('guardianConsent', 'toggle', GUARDIAN_CONSENT_LABEL.ar, GUARDIAN_CONSENT_LABEL.en, {
  hint: l('مطلوبة لنشر اسم طالب أو صورته. يُسجَّل اسم من أكّدها ووقت التأكيد.', 'Required to publish a student’s name or photo. Who confirmed it and when is recorded.'),
});
const LIMIT_FIELD = f('limit', 'select', 'عدد البطاقات', 'Cards shown', {
  options: opts(['0', 'الكل', 'All'], ['3', '3', '3'], ['6', '6', '6'], ['9', '9', '9'], ['12', '12', '12']),
});

/* ------------------------------------------------------------------ the catalog */

export const CENTER_BLOCKS = {
  hero: def({
    type: 'hero', group: 'hero', label: l('الواجهة الرئيسية', 'Hero'), icon: 'panel-top',
    variants: opts(['split', 'مقسّمة', 'Split'], ['centered', 'في المنتصف', 'Centered'], ['image', 'صورة بعرض الصفحة', 'Full-width image']),
    schema: heroSchema,
    fields: [
      f('eyebrow', 'text', 'نص علوي قصير', 'Eyebrow', { max: 60 }), f('title', 'text', 'العنوان', 'Title', { required: true, max: 120 }), SUBTITLE(),
      LINK('primary', 'الزر الرئيسي', 'Primary button'), LINK('secondary', 'الزر الثانوي', 'Secondary button'), MEDIA(),
      f('badges', 'list', 'شارات', 'Badges', { max: 4, item: [ICON, f('text', 'text', 'النص', 'Text', { required: true, max: 40 })] }),
    ],
    defaults: () => ({
      eyebrow: emptyL(), title: emptyL(), subtitle: emptyL(),
      primary: { label: l('سجّل الآن', 'Register now'), href: '/register' },
      secondary: { label: l('تعرّف على المجموعات', 'See our courses'), href: '/courses' },
      media: null, badges: [],
    }),
  }),
  about: def({
    type: 'about', group: 'content', label: l('نبذة عن المركز', 'About'), icon: 'info',
    variants: opts(['image-side', 'مع صورة جانبية', 'With a side image'], ['text', 'نص فقط', 'Text only']),
    schema: aboutSchema,
    fields: [
      TITLE(), f('body', 'markdown', 'النص', 'Text', { required: true, max: 5000 }), MEDIA('media', 'الصورة', 'Image', { variants: ['image-side'] }),
      f('highlights', 'list', 'نقاط مميزة', 'Highlights', { max: 6, item: [ICON, f('text', 'text', 'النص', 'Text', { required: true, max: 80 })] }),
    ],
    defaults: () => ({ title: l('عن المركز', 'About us'), body: emptyL(), media: null, highlights: [] }),
  }),
  stats: def({
    type: 'stats', group: 'social', label: l('أرقام وإحصاءات', 'Stats'), icon: 'chart-no-axes-column',
    variants: opts(['default', 'افتراضي', 'Default'], ['contrast', 'داكن', 'Dark']),
    schema: statsSchema,
    fields: [
      TITLE(),
      f('items', 'list', 'الأرقام', 'Numbers', {
        max: 6, hint: l('أرقام يمكنك إثباتها، مثل سنوات الخبرة', 'Numbers you can back up, such as years of experience'),
        item: [f('value', 'number', 'الرقم', 'Value', { required: true }), f('prefix', 'text', 'قبل الرقم', 'Prefix', { max: 10 }), f('suffix', 'text', 'بعد الرقم', 'Suffix', { max: 20 }), f('label', 'text', 'الوصف', 'Label', { required: true, max: 80 })],
      }),
    ],
    defaults: () => ({ title: emptyL(), items: [] }),
  }),
  courses: def({
    type: 'courses', group: 'data', label: l('المجموعات الدراسية', 'Courses'), icon: 'book-open', dataBound: 'courses',
    variants: opts(['grid', 'بطاقات', 'Cards'], ['list', 'قائمة', 'List'], ['grade-tabs', 'تبويبات حسب الصف', 'Tabs by grade']),
    schema: coursesSchema,
    fields: [
      TITLE(), SUBTITLE(), LIMIT_FIELD, f('emptyText', 'textarea', 'نص عند عدم وجود مجموعات منشورة', 'Text when no course is published', { max: 200 }),
      LINK('more', 'رابط «عرض الكل»', '“See all” link'),
    ],
    defaults: () => ({
      title: l('المجموعات المتاحة', 'Our courses'), subtitle: emptyL(), limit: 0 as const,
      emptyText: l('ستُعلن المجموعات الجديدة قريبًا.', 'New groups will be announced soon.'), more: null,
    }),
  }),
  teachers: def({
    type: 'teachers', group: 'data', label: l('المدرسون', 'Teachers'), icon: 'book-user', dataBound: 'teachers',
    variants: opts(['grid', 'بطاقات', 'Cards'], ['list', 'قائمة', 'List']),
    schema: teachersSchema,
    fields: [TITLE(), SUBTITLE(), LIMIT_FIELD, LINK('more', 'رابط «عرض الكل»', '“See all” link')],
    defaults: () => ({ title: l('المدرسون', 'Our teachers'), subtitle: emptyL(), limit: 0 as const, more: null }),
  }),
  schedule: def({
    type: 'schedule', group: 'data', label: l('جدول المواعيد', 'Schedule'), icon: 'calendar-days', dataBound: 'schedule',
    variants: opts(['weekly', 'جدول أسبوعي', 'Weekly timetable'], ['by-grade', 'قائمة حسب الصف', 'List by grade']),
    schema: scheduleSchema,
    fields: [TITLE(), SUBTITLE(), f('note', 'textarea', 'ملاحظة أسفل الجدول', 'Note under the timetable', { max: 300 })],
    defaults: () => ({ title: l('جدول المواعيد', 'Schedule'), subtitle: emptyL(), note: emptyL() }),
  }),
  achievements: def({
    type: 'achievements', group: 'social', label: l('إنجازات الطلاب', 'Achievements'), icon: 'trophy',
    variants: opts(['cards', 'بطاقات', 'Cards'], ['list', 'قائمة', 'List']),
    schema: achievementsSchema,
    fields: [
      TITLE(), SUBTITLE(),
      f('items', 'list', 'الإنجازات', 'Achievements', {
        max: 24,
        item: [
          f('title', 'text', 'الإنجاز', 'Achievement', { required: true, max: 120 }), f('text', 'textarea', 'التفاصيل', 'Details', { max: 300 }),
          f('studentName', 'text', 'اسم الطالب', 'Student name', { max: 80 }), f('year', 'text', 'العام', 'Year', { bilingual: false, max: 9, hint: l('مثل: 2026 أو 2025/2026', 'e.g. 2026 or 2025/2026') }),
          MEDIA('photo', 'الصورة', 'Photo'), CONSENT,
        ],
      }),
    ],
    defaults: () => ({ title: l('إنجازات طلابنا', 'Our students’ achievements'), subtitle: emptyL(), items: [] }),
  }),
  gallery: def({
    type: 'gallery', group: 'content', label: l('معرض الصور', 'Gallery'), icon: 'images',
    variants: opts(['grid', 'شبكة', 'Grid'], ['masonry', 'متنوعة الأحجام', 'Masonry']),
    schema: gallerySchema,
    fields: [
      TITLE(),
      f('images', 'list', 'الصور', 'Images', { max: CENTER_SITE_LIMITS.maxGalleryImages, item: [MEDIA('media', 'الصورة', 'Image', { required: true }), f('caption', 'text', 'التعليق', 'Caption', { max: 200 })] }),
      f('showsStudents', 'toggle', 'تظهر فيها صور طلاب', 'Shows students'), { ...CONSENT },
    ],
    defaults: () => ({ title: l('معرض الصور', 'Gallery'), images: [], showsStudents: false, guardianConsent: false, consentStamp: null }),
  }),
  testimonials: def({
    type: 'testimonials', group: 'social', label: l('آراء أولياء الأمور والطلاب', 'Testimonials'), icon: 'quote',
    variants: opts(['cards', 'بطاقات', 'Cards'], ['carousel', 'عرض متتابع', 'Carousel']),
    schema: testimonialsSchema,
    fields: [
      TITLE(),
      f('items', 'list', 'الآراء', 'Testimonials', {
        max: 12,
        item: [
          f('quote', 'textarea', 'الرأي', 'Quote', { required: true, max: 500 }), f('name', 'text', 'الاسم', 'Name', { required: true, max: 80 }),
          f('who', 'select', 'صاحب الرأي', 'Author', { options: opts(['guardian', 'ولي أمر', 'Guardian'], ['student', 'طالب', 'Student'], ['other', 'آخر', 'Other']) }),
          f('role', 'text', 'الصفة', 'Role', { max: 120 }), MEDIA('photo', 'الصورة', 'Photo'), CONSENT,
        ],
      }),
    ],
    defaults: () => ({ title: l('ماذا يقول أولياء الأمور', 'What parents say'), items: [] }),
  }),
  faq: def({
    type: 'faq', group: 'content', label: l('الأسئلة الشائعة', 'FAQ'), icon: 'circle-question-mark',
    variants: opts(['accordion', 'قائمة قابلة للطي', 'Accordion'], ['two-columns', 'عمودان', 'Two columns']),
    schema: faqSchema,
    fields: [
      TITLE(), f('items', 'list', 'الأسئلة', 'Questions', { max: 30, item: [f('q', 'text', 'السؤال', 'Question', { required: true, max: 200 }), f('a', 'markdown', 'الإجابة', 'Answer', { required: true, max: 2000 })] }),
      f('jsonLd', 'toggle', 'بيانات منظمة لمحركات البحث', 'FAQ structured data'),
    ],
    defaults: () => ({ title: l('الأسئلة الشائعة', 'Frequently asked questions'), items: [], jsonLd: true }),
  }),
  contact: def({
    type: 'contact', group: 'conversion', label: l('التواصل والعنوان', 'Contact and map'), icon: 'map-pin', dataBound: 'contact',
    variants: opts(['split', 'مقسّم', 'Split'], ['stacked', 'متتالٍ', 'Stacked']),
    schema: contactSchema,
    fields: [
      TITLE(), f('text', 'textarea', 'النص', 'Text', { max: 300 }),
      f('showMap', 'toggle', 'عرض الخريطة', 'Show the map', { hint: l('تظهر الخريطة بعد الضغط عليها فقط', 'The map loads only after a click') }),
      f('showHours', 'toggle', 'عرض مواعيد العمل', 'Show the opening hours'), f('showWhatsapp', 'toggle', 'عرض زر واتساب', 'Show the WhatsApp button'),
    ],
    defaults: () => ({ title: l('تواصل معنا', 'Contact us'), text: emptyL(), showMap: true, showHours: true, showWhatsapp: true }),
  }),
  'inquiry-form': def({
    type: 'inquiry-form', group: 'conversion', label: l('نموذج الاستفسار والتسجيل', 'Inquiry form'), icon: 'clipboard-pen-line', dataBound: 'inquiry',
    variants: opts(['card', 'بطاقة', 'Card'], ['split', 'مقسّم', 'Split']),
    schema: inquiryFormSchema,
    fields: [
      f('form', 'select', 'نوع النموذج', 'Form', { options: opts(['inquiry', 'استفسار', 'Inquiry'], ['registration', 'طلب تسجيل', 'Registration request']) }),
      TITLE(), f('text', 'textarea', 'النص', 'Text', { max: 300 }),
      f('askGuardian', 'toggle', 'سؤال عن ولي الأمر', 'Ask for the guardian'), f('askGrade', 'toggle', 'سؤال عن الصف الدراسي', 'Ask for the grade'),
      f('askSubject', 'toggle', 'سؤال عن المادة', 'Ask for the subject'), f('askCourse', 'toggle', 'اختيار مجموعة', 'Choose a course'),
      f('submitLabel', 'text', 'نص زر الإرسال', 'Submit label', { required: true, max: 40 }), f('successText', 'textarea', 'رسالة النجاح', 'Success message', { required: true, max: 240 }),
    ],
    defaults: () => ({
      form: 'registration' as const, title: l('سجّل الآن', 'Register now'), text: emptyL(),
      askGuardian: true, askGrade: true, askSubject: false, askCourse: true,
      submitLabel: l('إرسال الطلب', 'Send request'), successText: l('تم استلام طلبك، وسيتواصل معك المركز قريبًا.', 'We received your request. The center will contact you soon.'),
    }),
  }),
  news: def({
    type: 'news', group: 'content', label: l('الأخبار والإعلانات', 'News'), icon: 'newspaper',
    variants: opts(['cards', 'بطاقات', 'Cards'], ['list', 'قائمة', 'List']),
    schema: newsSchema,
    fields: [
      TITLE(),
      f('items', 'list', 'الأخبار', 'News items', {
        max: 30,
        item: [
          f('date', 'text', 'التاريخ', 'Date', { bilingual: false, required: true, max: 10, hint: l('بصيغة 2026-10-15', 'As 2026-10-15') }),
          f('title', 'text', 'العنوان', 'Title', { required: true, max: 120 }), f('text', 'markdown', 'النص', 'Text', { max: 2000 }), MEDIA(), LINK('link', 'الرابط', 'Link'),
        ],
      }),
    ],
    defaults: () => ({ title: l('آخر الأخبار', 'Latest news'), items: [] }),
  }),
  'cta-band': def({
    type: 'cta-band', group: 'conversion', label: l('شريط دعوة لاتخاذ إجراء', 'Call-to-action band'), icon: 'mouse-pointer-click',
    variants: opts(['brand', 'بلون الهوية', 'Brand'], ['contrast', 'داكن', 'Dark'], ['light', 'فاتح', 'Light']),
    schema: ctaBandSchema,
    fields: [
      f('title', 'text', 'العنوان', 'Title', { required: true, max: 120 }), f('text', 'textarea', 'النص', 'Text', { max: 300 }),
      LINK('primary', 'الزر الرئيسي', 'Primary button', { required: true }), LINK('secondary', 'الزر الثانوي', 'Secondary button'), LINK('whatsappLink', 'رابط واتساب', 'WhatsApp link'),
    ],
    defaults: () => ({ title: emptyL(), text: emptyL(), primary: { label: l('سجّل الآن', 'Register now'), href: '/register' }, secondary: null, whatsappLink: null }),
  }),
  'rich-text': def({
    type: 'rich-text', group: 'content', label: l('نص منسّق', 'Rich text'), icon: 'text',
    variants: opts(['narrow', 'عرض القراءة', 'Reading width'], ['wide', 'عريض', 'Wide']),
    schema: richTextSchema,
    fields: [f('body', 'markdown', 'النص', 'Body', { required: true, max: 20_000 })],
    defaults: () => ({ body: emptyL() }),
  }),
  video: def({
    type: 'video', group: 'content', label: l('فيديو', 'Video'), icon: 'circle-play',
    variants: opts(['default', 'افتراضي', 'Default']),
    schema: videoSchema,
    fields: [
      f('youtubeId', 'video', 'رابط الفيديو على يوتيوب', 'YouTube video', { required: true, hint: l('يُعرض الفيديو بعد الضغط عليه فقط', 'The video loads only after a click') }),
      f('title', 'text', 'العنوان', 'Title', { required: true, max: 120 }),
      MEDIA('poster', 'صورة الغلاف', 'Poster', {
        hint: l(
          'مطلوبة للنشر: تظهر مكان الفيديو حتى يضغط الزائر عليه. تُؤخذ من يوتيوب تلقائيًا عند الحفظ، ويمكنك رفع صورة بدلًا منها.',
          'Required to publish: shown in place of the video until a visitor clicks it. Taken from YouTube when you save, or upload your own.',
        ),
      }),
    ],
    defaults: () => ({ youtubeId: null, title: emptyL(), poster: null }),
  }),
} as const;

export type CenterBlockType = keyof typeof CENTER_BLOCKS;
export const CENTER_BLOCK_TYPES = Object.keys(CENTER_BLOCKS) as CenterBlockType[];
export type CenterBlockData<T extends CenterBlockType> = ReturnType<(typeof CENTER_BLOCKS)[T]['defaults']>;
export const isCenterBlockType = (t: unknown): t is CenterBlockType => typeof t === 'string' && Object.prototype.hasOwnProperty.call(CENTER_BLOCKS, t);

const BLOCKS = CENTER_BLOCKS as unknown as Readonly<Record<string, BlockDef>>;

/* ------------------------------------------------------------------ sections & page documents */

/** One section of a center page: `{ id, type, variant?, anchor?, hidden?, design?, data }` (center block types only). */
export const centerSectionSchema = sectionSchemaOf(BLOCKS, CENTER_BLOCK_TYPES);

export interface CenterSection<T extends CenterBlockType = CenterBlockType> {
  id: string;
  type: T;
  variant?: string;
  anchor?: string | null;
  hidden?: { ar: boolean; en: boolean };
  design?: z.infer<typeof sectionDesignSchema>;
  data: CenterBlockData<T>;
}

/** A center page draft or published version (`site_pages.draft`, `site_page_versions.doc`): ≤ 40 sections, ≤ 256 KB. */
export const centerPageDocSchema = pageDocSchemaOf(centerSectionSchema, { maxSections: CENTER_SITE_LIMITS.maxSections, maxBytes: CENTER_SITE_LIMITS.maxDocBytes });

export interface CenterPageDoc {
  sections: CenterSection[];
  seo: SiteSeo;
}

export const emptyCenterPageDoc = (): CenterPageDoc => ({ sections: [], seo: emptySeo() });

/** A new section of `type` with its defaults and first variant. */
export function newCenterSection<T extends CenterBlockType>(type: T, id: string = newSectionId()): CenterSection<T> {
  const b = BLOCKS[type]!;
  if (!SECTION_ID_RE.test(id)) throw new Error(`invalid section id '${id}'`);
  return { id, type, variant: b.variants[0]?.value, data: b.defaults() as CenterBlockData<T> };
}

export const parseCenterSection = (input: unknown) => centerSectionSchema.safeParse(input) as z.ZodSafeParseResult<CenterSection>;
export const parseCenterPageDoc = (input: unknown) => centerPageDocSchema.safeParse(input) as z.ZodSafeParseResult<CenterPageDoc>;

/** Required fields left empty for `lang` (as missingRequired, over the center catalog). */
export const centerMissingRequired = (section: SectionLike, lang: Lang): string[] => missingRequiredIn(BLOCKS, section, lang);

/**
 * Images a center page draws as decoration (`alt=""`) inside an element that carries the name — the video facade's
 * poster sits in the link labelled with the video's title —, so the publish check (API and builder) never asks for
 * their alt text. The poster itself is required (the facade shows the center's own picture until a click).
 */
export const CENTER_DECORATIVE_MEDIA: Readonly<Partial<Record<CenterBlockType, readonly string[]>>> = { video: ['poster'] };

/** Whether the media at `path` of a section of `type` is decoration (see CENTER_DECORATIVE_MEDIA). */
export const isCenterDecorativeMedia = (type: string, path: string): boolean =>
  !!(CENTER_DECORATIVE_MEDIA as Record<string, readonly string[] | undefined>)[type]?.includes(path);

/** The center catalog behind the BlockCatalog seam (site/blocks.ts). */
export const CENTER_BLOCK_CATALOG: BlockCatalog<CenterSection, CenterPageDoc> = {
  scope: 'center',
  blocks: BLOCKS,
  pageBlockTypes: CENTER_BLOCK_TYPES,
  limits: { maxSections: CENTER_SITE_LIMITS.maxSections, maxBytes: CENTER_SITE_LIMITS.maxDocBytes },
  isBlockType: isCenterBlockType,
  newSection: (type, id) => newCenterSection(type as CenterBlockType, id) as CenterSection,
  parseSection: parseCenterSection,
  parsePageDoc: parseCenterPageDoc,
  missingRequired: centerMissingRequired,
};

/* ------------------------------------------------------------------ guardian consent: who needs it, the stamps */

/** A place in a section that needs the guardian's consent: '' = the section itself (gallery), 'items.<i>' = an item. */
export interface ConsentTarget {
  path: string;
  /** the toggle is on and the server stamped it */
  given: boolean;
}

interface ConsentHolder { guardianConsent?: boolean; consentStamp?: ConsentStamp | null }
const hasText = (v: L | undefined): boolean => !!v && (v.ar.trim() !== '' || v.en.trim() !== '');
const given = (h: ConsentHolder): boolean => h.guardianConsent === true && !!h.consentStamp;

/**
 * Every place of `section` that needs the guardian's consent before it may be published: an achievement naming a
 * student or showing a photo, a testimonial by a student or with a photo, a gallery marked «تظهر فيها صور طلاب».
 */
export function consentTargets(section: Pick<CenterSection, 'type' | 'data'>): ConsentTarget[] {
  const out: ConsentTarget[] = [];
  const d = section.data as Record<string, unknown>;
  if (section.type === 'achievements') {
    (d['items'] as (ConsentHolder & { studentName?: L; photo?: unknown })[] | undefined)?.forEach((it, i) => {
      if (hasText(it.studentName) || it.photo) out.push({ path: `items.${i}`, given: given(it) });
    });
  } else if (section.type === 'testimonials') {
    (d['items'] as (ConsentHolder & { who?: string; photo?: unknown })[] | undefined)?.forEach((it, i) => {
      if (it.who === 'student' || it.photo) out.push({ path: `items.${i}`, given: given(it) });
    });
  } else if (section.type === 'gallery') {
    const g = d as ConsentHolder & { showsStudents?: boolean; images?: unknown[] };
    if (g.showsStudents && (g.images?.length ?? 0) > 0) out.push({ path: '', given: given(g) });
  }
  return out;
}

/** The consent paths publish refuses (`consent_missing`): the toggle's dotted path, e.g. 'items.2.guardianConsent'. */
export function consentIssues(section: Pick<CenterSection, 'type' | 'data'>): string[] {
  return consentTargets(section).filter((t) => !t.given).map((t) => (t.path ? `${t.path}.guardianConsent` : 'guardianConsent'));
}

/** Blocks whose sections / items carry `guardianConsent` + `consentStamp`. */
export const CONSENT_BLOCK_TYPES: readonly CenterBlockType[] = ['achievements', 'testimonials', 'gallery'];

/**
 * The SERVER's stamping of a saved draft (A5 runs it on every draft save, before storing): a client never writes a
 * stamp. For every consent holder of `next` (achievement and testimonial items, gallery sections): toggle off → stamp
 * null; toggle on with a stamp that the stored draft `prev` holds on the SAME item → kept (a reorder or an unrelated
 * edit — a title, a caption — keeps who confirmed it); toggle on otherwise → `{at, by}` now. The same item = the same
 * section, the same consent subject (consentSubject(): an achievement's student name + photo, a testimonial's author +
 * kind + photo, a gallery's images) and that exact stamp, each stored stamp taken once: a stamp copied onto another
 * item, a duplicated item, or an item whose student / photo changed is stamped again by whoever saves it. Returns a new
 * document.
 */
export function stampGuardianConsents(next: CenterPageDoc, prev: CenterPageDoc | null, by: number, at: string): CenterPageDoc {
  const key = (sectionId: string, type: CenterBlockType, h: ConsentHolder & Record<string, unknown>, s: ConsentStamp) =>
    JSON.stringify([sectionId, consentSubject(type, h), s.at, s.by]);
  /** the stored stamps, by item key → how many items hold it */
  const known = new Map<string, number>();
  for (const s of prev?.sections ?? []) {
    if (!CONSENT_BLOCK_TYPES.includes(s.type)) continue;
    for (const h of holdersOf(s)) {
      if (!h.consentStamp) continue;
      const k = key(s.id, s.type, h, h.consentStamp);
      known.set(k, (known.get(k) ?? 0) + 1);
    }
  }
  const stamp = (h: ConsentHolder & Record<string, unknown>, s: CenterSection): ConsentHolder => {
    if (!h.guardianConsent) return { ...h, consentStamp: null };
    if (h.consentStamp) {
      const k = key(s.id, s.type, h, h.consentStamp);
      const left = known.get(k) ?? 0;
      if (left > 0) {
        known.set(k, left - 1);
        return h;
      }
    }
    return { ...h, consentStamp: { at, by } };
  };
  return {
    ...next,
    sections: next.sections.map((s) => {
      if (!CONSENT_BLOCK_TYPES.includes(s.type)) return s;
      const d = s.data as Record<string, unknown>;
      if (s.type === 'gallery') return { ...s, data: stamp(d, s) } as CenterSection;
      const items = (d['items'] as (ConsentHolder & Record<string, unknown>)[] | undefined) ?? [];
      return { ...s, data: { ...d, items: items.map((it) => stamp(it, s)) } } as CenterSection;
    }),
  };
}

/** What a holder's consent is about: the student / photo of an item, the images of a gallery (order-free). */
function consentSubject(type: CenterBlockType, h: Record<string, unknown>): string {
  const media = (m: unknown): number | null => {
    const id = m && typeof m === 'object' ? (m as { mediaId?: unknown }).mediaId : null;
    return typeof id === 'number' ? id : null;
  };
  const text = (v: unknown): [string, string] => {
    const x = v && typeof v === 'object' ? (v as Partial<L>) : {};
    return [String(x.ar ?? '').trim(), String(x.en ?? '').trim()];
  };
  if (type === 'achievements') return JSON.stringify([text(h['studentName']), media(h['photo'])]);
  if (type === 'testimonials') return JSON.stringify([text(h['name']), h['who'] ?? null, media(h['photo'])]);
  const images = Array.isArray(h['images']) ? (h['images'] as { media?: unknown }[]) : [];
  return JSON.stringify(images.map((i) => media(i?.media)).sort((a, b) => (a ?? 0) - (b ?? 0)));
}

function holdersOf(s: CenterSection): (ConsentHolder & Record<string, unknown>)[] {
  const d = s.data as Record<string, unknown>;
  if (s.type === 'gallery') return [d as ConsentHolder & Record<string, unknown>];
  return ((d['items'] as (ConsentHolder & Record<string, unknown>)[] | undefined) ?? []);
}

/* ------------------------------------------------------------------ pages and their paths */

/**
 * `site_pages.kind`. Fixed pages live at a fixed path (CENTER_PAGE_PATHS); `custom` pages at `/p/<slug>` (at most
 * CENTER_SITE_LIMITS.maxCustomPages). English versions under `/en` (`/en`, `/en/courses`, `/en/p/<slug>`) when the
 * center turned English on and the page is complete in it. The course and teacher detail pages (`/courses/<slug>`,
 * `/teachers/<slug>`) are views of the public catalog, not site_pages rows. The 404 / 503 texts are site_settings'.
 */
export const CENTER_PAGE_KINDS = ['home', 'courses', 'teachers', 'schedule', 'about', 'contact', 'register', 'gallery', 'results', 'news', 'custom'] as const;
export type CenterPageKind = (typeof CENTER_PAGE_KINDS)[number];
export const isCenterPageKind = (k: unknown): k is CenterPageKind => typeof k === 'string' && (CENTER_PAGE_KINDS as readonly string[]).includes(k);

/** The Arabic path of each fixed page kind (every one is in SITE_PATHS). */
export const CENTER_PAGE_PATHS: Readonly<Record<Exclude<CenterPageKind, 'custom'>, string>> = {
  home: '/', courses: '/courses', teachers: '/teachers', schedule: '/schedule', about: '/about', contact: '/contact', register: '/register',
  gallery: '/gallery', results: '/results', news: '/news',
};

/** The default title (and menu label) of each page kind. */
export const CENTER_PAGE_TITLES: Readonly<Record<CenterPageKind, L>> = {
  home: l('الرئيسية', 'Home'), courses: l('المجموعات الدراسية', 'Courses'), teachers: l('المدرسون', 'Teachers'), schedule: l('المواعيد', 'Schedule'),
  about: l('عن المركز', 'About'), contact: l('تواصل معنا', 'Contact'), register: l('التسجيل', 'Register'), gallery: l('معرض الصور', 'Gallery'),
  results: l('النتائج والإنجازات', 'Results'), news: l('الأخبار', 'News'), custom: l('صفحة', 'Page'),
};

/** The public path of a center page in `lang` ('/about', '/en/about', '/p/summer-camp', '/en'); null for a bad custom slug. */
export function centerPagePath(page: { kind: CenterPageKind; slug: string }, lang: Lang): string | null {
  let path: string;
  if (page.kind === 'custom') {
    if (!isCenterSlug(page.slug)) return null;
    path = `/p/${page.slug}`;
  } else path = CENTER_PAGE_PATHS[page.kind];
  if (lang === 'ar') return path;
  return path === '/' ? '/en' : `/en${path}`;
}

/** The detail page of a published course / teacher profile in `lang` (`/courses/<slug>`, `/en/teachers/<slug>`). */
export function centerDetailPath(kind: 'course' | 'teacher', slug: string, lang: Lang): string | null {
  if (!isCenterSlug(slug)) return null;
  const path = `/${kind === 'course' ? 'courses' : 'teachers'}/${slug}`;
  return lang === 'ar' ? path : `/en${path}`;
}
