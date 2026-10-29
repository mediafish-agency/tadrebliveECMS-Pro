/**
 * The PLATFORM block catalog (docs/SAAS-DESIGN.md §1.1, §5.2): one zod schema, field UI hints and defaults per block.
 * It drives three things — the renderer's validation (site-kit), the inspector forms the Angular editor generates
 * (shared/site-editor), and server-side validation when a draft is saved or published (cms). Center blocks are Phase 3
 * (site/center-blocks.ts, p3-0): they are built with the same helpers (blockField, blockOptions, defineBlock) and the
 * same section / page-doc builders (sectionSchemaOf, pageDocSchemaOf), and both catalogs implement `BlockCatalog`, the
 * one shape the editor, the API's save / publish checks and the renderer take.
 *
 * Rules:
 *  - every text field is bilingual `L` ({ar, en}); drafts may hold empty strings, publish checks completeness
 *    (missingRequired) for each language the page is offered in, unless the section is hidden in that language;
 *  - links pass isSafeHref (https | mailto | tel | wa.me | same-site path | #anchor); images are uploaded media ids;
 *  - at most CMS_LIMITS.maxSections sections and maxDocBytes UTF-8 bytes per page; unknown block types are refused;
 *  - numbers are rendered left to right by site-kit `num()`; marketing CTAs may use imperatives (docs/ARABIC-STYLE.md);
 *  - a field added after p1-0 (the Signal Pro changes of docs/DESIGN.md §9.5.1) is optional with a zod `.default()`, so
 *    data saved before it stays valid and parses with the default filled in; a field that only one layout uses names
 *    it in `BlockField.variants` (the inspector hides it otherwise, missingRequired skips it);
 *  - Phase 7 (docs/PHASE7-PLAN.md §C.4): real screenshots and clips — `frame` / `framePath` put an image (or a clip) in a
 *    browser or phone frame, `clip` is a silent loop video whose `media` is its still and its no-JS fallback, the
 *    `video` block plays an uploaded MP4 (`source: 'file'`, `playback` click / loop) as well as YouTube. All defaulted.
 *    A field that depends on a sibling's value names it in `BlockField.when` (shown / checked only then).
 */
import { z } from 'zod';
import type { L } from '../i18n.js';
import { isSafeHref } from './richtext.js';
import { emptySeo, siteSeoSchema } from './seo.js';

/* ------------------------------------------------------------------ field building blocks */

/** A bilingual text of at most `max` characters per language. */
export const lText = (max: number) => z.object({ ar: z.string().max(max), en: z.string().max(max) });
const emptyL = (): L => ({ ar: '', en: '' });
const l = (ar: string, en: string): L => ({ ar, en });

/** A section id: stable across saves (the preview's click-to-select and #y scroll restore use it). */
export const SECTION_ID_RE = /^[a-z0-9]{6,24}$/;
/** An in-page anchor (`#pricing`). */
export const ANCHOR_RE = /^[a-z][a-z0-9-]{0,40}$/;
/** A Lucide icon name (no `@tui.` prefix). */
export const siteIconSchema = z.string().regex(/^[a-z0-9-]{1,40}$/);
/** A link: a bilingual label and an allowlisted target. */
export const siteLinkSchema = z.object({
  label: lText(60),
  href: z.string().max(500).refine((h) => isSafeHref(h), { message: 'link_unsafe' }),
});
export type SiteLink = z.infer<typeof siteLinkSchema>;
/** An uploaded image (cms_media id); `alt` overrides the library's alt text for this use. */
export const siteMediaRefSchema = z.object({ mediaId: z.number().int().positive(), alt: lText(200).optional() });
export type SiteMediaRef = z.infer<typeof siteMediaRefSchema>;
/** A YouTube video id (the facade loads youtube-nocookie on click; the poster is self-hosted). */
export const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Phase 7: the device a real screenshot or clip stands in (site-kit mocks/index.ts deviceFrame(): the mock screens' own
 * browser and phone, class `is-shot`). `none` = the picture as it is.
 */
export const SITE_FRAMES = ['none', 'browser', 'phone'] as const;
export type SiteFrame = (typeof SITE_FRAMES)[number];
/** The path a browser frame's address bar shows after the example center's host (`/attendance/2418`); '' = the host alone. */
export const FRAME_PATH_RE = /^(\/[A-Za-z0-9/_-]{0,79})?$/;
/** Where an uploaded video comes from (`video` block): YouTube (the facade) or an MP4 of the media library. */
export const VIDEO_SOURCES = ['youtube', 'file'] as const;
export type VideoSource = (typeof VIDEO_SOURCES)[number];
/**
 * How an uploaded video plays: `click` = the native player with its sound (Phase 11), no video bytes before the visitor
 * presses play — its poster loads with the page, so keep it small and below the fold; `loop` = a
 * short silent clip (≤ MEDIA_LIMITS.video.loopMaxDurationMs, no audio track) that plays only while it is on screen
 * (never under reduced motion or Save-Data: a play button instead).
 */
export const VIDEO_PLAYBACKS = ['click', 'loop'] as const;
export type VideoPlayback = (typeof VIDEO_PLAYBACKS)[number];

/**
 * HTML/CSS mock screens of the product (no screenshots needed), drawn by site-kit + site.scss (docs/DESIGN.md §9.6).
 * `pos` in a `hero` of variant `split` is the composed stage (the reception screen + the printed receipt + the guardian's
 * phone + the check-in toast); `kpis` is the home dashboard; `kiosk` is the self check-in device with the printed
 * student card; `student-account` is a student's dues and payments page.
 * Phase 6 (docs/PHASE6-MARKETING-PLAN.md «Contract»): `chat` is the «محادثات واتساب» inbox; `wa-status` the guardian's
 * phone with an absence message from the center's own number and its ticks; `center-site` a center's own website in a
 * browser; `portal` the guardian portal on a phone; `subscription` the «اشتراك المركز» page with the Fawry methods.
 * 2026-10-29: `accounting` «الحسابات» is INTERACTIVE — four screens (the shift's close, «إيرادات ومصروفات أخرى», «قائمة
 * الدخل», «ميزان المراجعة») behind tabs the visitor picks (a radio group, CSS only); a bento tile draws its first screen.
 */
export const MOCK_SCREENS = [
  'attendance', 'pos', 'receipt', 'results', 'whatsapp', 'kpis', 'kiosk', 'student-account', 'chat', 'wa-status', 'center-site', 'portal', 'subscription',
  'accounting',
] as const;
export type MockScreen = (typeof MOCK_SCREENS)[number];
export const MOCK_DEVICES = ['phone', 'laptop', 'none'] as const;
/** The small pictures of the `feature-bento` tiles (§9.7), drawn by site-kit like the mock screens. */
export const BENTO_VISUALS = ['attendance', 'receipt', 'months', 'marks', 'notifications', 'lms', 'roles', 'import', 'desktop', 'address'] as const;
export type BentoVisual = (typeof BENTO_VISUALS)[number];
/** The one small picture a `steps` item may hold: the code boxes, the center-address field, the printed student card. */
export const STEP_VISUALS = ['otp', 'slug', 'card'] as const;
export type StepVisual = (typeof STEP_VISUALS)[number];

/* ------------------------------------------------------------------ inspector hints */

/**
 * How the inspector edits a field. Bilingual kinds show Arabic and English side by side with «نسخ من العربية».
 * `mock` picks a site-kit drawing (a mock screen or a small visual) from `options`, or none (null).
 */
export type BlockFieldKind =
  | 'text' | 'textarea' | 'markdown' | 'link' | 'url' | 'media' | 'icon' | 'select' | 'toggle' | 'number' | 'list' | 'video' | 'mock' | 'tags';

export interface BlockFieldOption {
  value: string;
  label: L;
}

export interface BlockField {
  /** the data key (dotted paths are not used: lists nest their own fields) */
  key: string;
  kind: BlockFieldKind;
  label: L;
  /** text / textarea / markdown / link label: an {ar, en} value */
  bilingual?: boolean;
  /** publish refuses an empty value (per offered language for bilingual fields) */
  required?: boolean;
  /** characters (texts) or items (lists) */
  max?: number;
  min?: number;
  options?: readonly BlockFieldOption[];
  /** the fields of one list item */
  item?: readonly BlockField[];
  /**
   * a list of bare values (`L[]`, e.g. bullets) instead of objects: `item` is ONE field that edits each element itself
   * (its `key` only names it); missingRequired reports a blank element as `<list>.<i>`
   */
  scalar?: boolean;
  /** the layouts (`variants` values) that use this field; absent = every layout */
  variants?: readonly string[];
  hint?: L;
  /**
   * Phase 7: the field is used only while a sibling field (`key`, in the same object) holds one of `values`; a value
   * absent from the data (a document saved before that sibling existed) counts as `absent`. The inspector hides it
   * otherwise, missingRequired skips it.
   */
  when?: BlockFieldWhen;
  /** Phase 7: required only while a sibling holds one of `values` (shown always); `required` stays the static rule */
  requiredWhen?: BlockFieldWhen;
  /** Phase 7: a `media` field picks this kind of library item (default `image`; `video` = an MP4) */
  mediaKind?: 'image' | 'video';
}

/** A condition on a sibling field's value (BlockField.when / requiredWhen). */
export interface BlockFieldWhen {
  key: string;
  values: readonly string[];
  /** the value a document without the key has (the sibling's zod default) */
  absent: string;
}

/** Whether a field is used by a section of `variant` (the inspector shows it, missingRequired checks it). */
export const blockFieldApplies = (field: Pick<BlockField, 'variants'>, variant: string | null | undefined): boolean =>
  !field.variants || (!!variant && field.variants.includes(variant));

/** Whether a `when` condition holds for the object a field sits in. */
export function blockWhenHolds(when: BlockFieldWhen | undefined, data: unknown): boolean {
  if (!when) return true;
  const raw = data && typeof data === 'object' ? (data as Record<string, unknown>)[when.key] : undefined;
  const v = raw === undefined || raw === null ? when.absent : String(raw);
  return when.values.includes(v);
}

/** Whether a field is in use for this layout and these sibling values (BlockField.variants and BlockField.when). */
export const blockFieldShown = (field: Pick<BlockField, 'variants' | 'when'>, variant: string | null | undefined, data: unknown): boolean =>
  blockFieldApplies(field, variant) && blockWhenHolds(field.when, data);

/** Whether a field must be filled in for these sibling values (BlockField.required or BlockField.requiredWhen). */
export const blockFieldRequired = (field: Pick<BlockField, 'required' | 'requiredWhen'>, data: unknown): boolean =>
  !!field.required || (!!field.requiredWhen && blockWhenHolds(field.requiredWhen, data));

export const BLOCK_GROUPS = ['hero', 'content', 'social', 'conversion', 'data'] as const;
export type BlockGroup = (typeof BLOCK_GROUPS)[number];
export const BLOCK_GROUP_LABELS: Record<BlockGroup, L> = {
  hero: l('الواجهة', 'Hero'),
  content: l('المحتوى', 'Content'),
  social: l('آراء العملاء والثقة', 'Social proof'),
  conversion: l('التحويل', 'Conversion'),
  data: l('بيانات مرتبطة', 'Data-bound'),
};

export interface BlockDef<T = unknown> {
  type: string;
  group: BlockGroup;
  label: L;
  icon: string;
  /** layout variants (the first is the default) */
  variants: readonly BlockFieldOption[];
  fields: readonly BlockField[];
  schema: z.ZodType<T>;
  defaults: () => T;
  /**
   * filled from live data at render time, not only from the section: plans, posts… (platform); the center's public
   * catalog — courses, teachers, schedule — its contact details and its inquiry form (center, site/center-blocks.ts)
   */
  dataBound?: 'pricing' | 'faq' | 'posts' | 'help' | 'courses' | 'teachers' | 'schedule' | 'contact' | 'inquiry';
  /** a site-wide block (lives in a global, not in a page) */
  global?: boolean;
}

const opts = (...o: [string, string, string][]): BlockFieldOption[] => o.map(([value, ar, en]) => ({ value, label: l(ar, en) }));
const f = (key: string, kind: BlockFieldKind, ar: string, en: string, extra: Partial<BlockField> = {}): BlockField => ({
  key, kind, label: l(ar, en), ...(kind === 'text' || kind === 'textarea' || kind === 'markdown' ? { bilingual: true } : {}), ...extra,
});
const def = <S extends z.ZodType>(d: Omit<BlockDef<z.infer<S>>, 'schema'> & { schema: S }): BlockDef<z.infer<S>> => d as BlockDef<z.infer<S>>;

/** The catalog-building helpers (exported for site/center-blocks.ts; the platform catalog below uses them as f / opts / def). */
export { f as blockField, opts as blockOptions, def as defineBlock, emptyL as emptyLText, l as bilingualText };

const TITLE = (max = 120) => f('title', 'text', 'العنوان', 'Title', { max });
const SUBTITLE = (max = 300) => f('subtitle', 'textarea', 'النص التمهيدي', 'Subtitle', { max });

/* ------------------------------------------------------------------ schemas */

/* Fields added after p1-0 (docs/DESIGN.md §9.5.1) default when absent: data saved before them stays valid. */
const noLink = () => siteLinkSchema.nullable().default(null);
const noTexts = (max: number, items: number) => z.array(lText(max)).max(items).default(() => []);
/**
 * Phase 6: an item's small pill («جديد» / «New»); absent or empty = no pill. Optional rather than defaulted, so the
 * documents and seed data written before it stay valid as they are (typed and parsed).
 */
const noBadge = () => lText(24).optional();
/** Phase 7 (§C.4): the device frame of a real screenshot / clip, the browser bar's path, a silent loop clip. */
const noFrame = () => z.enum(SITE_FRAMES).default('none');
/** null / '' = the host alone (an optional language-neutral text is null when cleared, like a blog-latest tag) */
const noFramePath = () => z.string().regex(FRAME_PATH_RE).nullable().default(null);
const noClip = () => siteMediaRefSchema.nullable().default(null);

const heroSchema = z.object({
  eyebrow: lText(60),
  title: lText(120),
  subtitle: lText(300),
  primary: siteLinkSchema.nullable(),
  secondary: siteLinkSchema.nullable(),
  media: siteMediaRefSchema.nullable(),
  /** `pos` in the `split` variant = the composed stage (MOCK_SCREENS) */
  mock: z.enum(MOCK_SCREENS).nullable(),
  /** the reassurance points under the buttons */
  badges: z.array(z.object({ icon: siteIconSchema, text: lText(40) })).max(4),
  /** `split`: the flow line under the stage («مسح البطاقة ‹ تسجيل الحضور ‹ …»), grey chevrons between the steps */
  flow: noTexts(40, 4),
});
const announcementSchema = z.object({ text: lText(160), link: siteLinkSchema.nullable() });
const featureItem = z.object({
  icon: siteIconSchema, title: lText(80), text: lText(240), link: siteLinkSchema.nullable(),
  /** the checks under the text (the /pricing «كل شيء مشمول» groups) */
  bullets: noTexts(80, 6),
  badge: noBadge(),
});
const featureGridSchema = z.object({ title: lText(120), subtitle: lText(300), columns: z.union([z.literal(2), z.literal(3), z.literal(4)]), items: z.array(featureItem).max(12) });
const featureBentoSchema = z.object({
  title: lText(120),
  subtitle: lText(300),
  items: z.array(z.object({
    icon: siteIconSchema, title: lText(80), text: lText(240), media: siteMediaRefSchema.nullable(), mock: z.enum(MOCK_SCREENS).nullable(),
    /** l = 7 columns, m = 5, s = 4 (§9.7) */
    size: z.enum(['s', 'm', 'l']),
    /** the whole tile is one link to `href` (§9.7) */
    link: noLink(),
    /** the tile's picture; it wins over `mock` and `media` */
    visual: z.enum(BENTO_VISUALS).nullable().default(null),
    /** an unreleased feature: the neutral «قريبًا» tag, never a primary position */
    soon: z.boolean().default(false),
    badge: noBadge(),
    frame: noFrame(),
    framePath: noFramePath(),
    clip: noClip(),
  })).max(12),
});
const featureRowsSchema = z.object({
  title: lText(120),
  subtitle: lText(300).default(emptyL),
  items: z.array(z.object({
    title: lText(100), text: lText(500), bullets: z.array(lText(120)).max(6), media: siteMediaRefSchema.nullable(), mock: z.enum(MOCK_SCREENS).nullable(), link: siteLinkSchema.nullable(),
    /** `pairs`: the «قبل» side of the row (`title` + `text` are the «مع» side) */
    before: lText(160).default(emptyL),
    badge: noBadge(),
    frame: noFrame(),
    framePath: noFramePath(),
    /** a silent loop clip of the picture; `media` is its still (the poster) and what shows without it */
    clip: noClip(),
  })).max(8),
});
const productTourSchema = z.object({
  title: lText(120),
  subtitle: lText(300),
  tabs: z.array(z.object({
    label: lText(40), title: lText(100), text: lText(300), media: siteMediaRefSchema.nullable(), mock: z.enum(MOCK_SCREENS).nullable(),
    /** the tab's icon beside its label */
    icon: siteIconSchema.nullable().default(null),
    /** the panel's checks */
    bullets: noTexts(120, 3),
    /** the panel's one «تفاصيل …» link */
    link: noLink(),
    badge: noBadge(),
    frame: noFrame(),
    framePath: noFramePath(),
    clip: noClip(),
  })).max(6),
});
const stepsSchema = z.object({
  title: lText(120),
  subtitle: lText(300),
  items: z.array(z.object({
    icon: siteIconSchema, title: lText(80), text: lText(240),
    /** the step's one small picture */
    visual: z.enum(STEP_VISUALS).nullable().default(null),
    /** a label above the title (the trial timeline: «اليوم 1»، «قبل نهايتها»…) */
    when: lText(40).default(emptyL),
  })).max(6),
});
const richTextSchema = z.object({ body: lText(20_000) });
const imageSchema = z.object({
  media: siteMediaRefSchema.nullable(), caption: lText(200), width: z.enum(['content', 'wide', 'full']),
  frame: noFrame(),
  framePath: noFramePath(),
});
const videoSchema = z.object({
  youtubeId: z.string().regex(YOUTUBE_ID_RE).nullable(),
  title: lText(120),
  /** captured once from i.ytimg.com when saved, or uploaded; a file video falls back to its library item's poster */
  poster: siteMediaRefSchema.nullable(),
  /** Phase 7: an MP4 of the media library instead of YouTube */
  source: z.enum(VIDEO_SOURCES).default('youtube'),
  file: siteMediaRefSchema.nullable().default(null),
  playback: z.enum(VIDEO_PLAYBACKS).default('click'),
  frame: noFrame(),
  framePath: noFramePath(),
});
const comparisonSchema = z.object({
  title: lText(120),
  subtitle: lText(300),
  columns: z.array(z.object({ label: lText(40), highlight: z.boolean() })).min(2).max(4),
  rows: z.array(z.object({
    label: lText(120),
    cells: z.array(z.object({ kind: z.enum(['yes', 'no', 'partial', 'text']), text: lText(60) })).max(4),
  })).max(20),
});
const mockScreenSchema = z.object({ screen: z.enum(MOCK_SCREENS), device: z.enum(MOCK_DEVICES), title: lText(120), caption: lText(240) });
const logoStripSchema = z.object({
  title: lText(120),
  logos: z.array(z.object({ media: siteMediaRefSchema, name: z.string().max(80), href: z.string().max(500).refine((h) => isSafeHref(h), { message: 'link_unsafe' }).nullable() })).max(16),
});
const statsSchema = z.object({
  title: lText(120),
  /** `default` / `contrast`: `value` is a number as text (e.g. '1200', '98.5'); rendered LTR through num() */
  items: z.array(z.object({ value: z.string().regex(/^[0-9]{1,9}(?:[.,][0-9]{1,2})?$/), prefix: lText(10), suffix: lText(20), label: lText(80) })).max(6),
  /** `facts` (the trust bar under the hero): facts about the product, never invented customer counts (§9.13) */
  facts: z.array(z.object({ title: lText(40), text: lText(120) })).max(6).default(() => []),
});
const testimonialsSchema = z.object({
  title: lText(120),
  items: z.array(z.object({ quote: lText(500), name: lText(80), role: lText(120), center: lText(120), photo: siteMediaRefSchema.nullable() })).max(12),
});
const ctaBandSchema = z.object({
  title: lText(120), text: lText(300), primary: siteLinkSchema, secondary: siteLinkSchema.nullable(),
  /** an optional line under the buttons that links to the sales WhatsApp (a wa.me link) */
  whatsapp: noLink(),
});
const leadFormSchema = z.object({ form: z.enum(['demo', 'contact']), title: lText(120), text: lText(300), submitLabel: lText(40), successText: lText(240) });
const pricingSchema = z.object({
  title: lText(120),
  subtitle: lText(300),
  /** `cards`: «شهري / سنوي» toggle with «التوفير: {{n}}%» */
  showToggle: z.boolean(),
  defaultPeriod: z.enum(['month', 'year']),
  /** empty = every public plan, in plan order */
  planCodes: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,30}$/)).max(6),
  note: lText(300),
  /** `teaser`: the list beside the plan card; empty = the plan's own features */
  bullets: noTexts(80, 8),
  /**
   * `payments`: neutral chips (a Lucide icon + the method's name; `media` = the method's mark once the payment
   * agreement provides it, §9.8), shown with `title`, `subtitle` and `note` and without the plans
   */
  paymentMethods: z.array(z.object({ icon: siteIconSchema, label: lText(60), media: siteMediaRefSchema.nullable() })).max(8).default(() => []),
});
const faqSchema = z.object({
  title: lText(120),
  /** answers are Markdown (richtext.ts) */
  items: z.array(z.object({ q: lText(200), a: lText(2000) })).max(30),
  /** emit FAQPage JSON-LD */
  jsonLd: z.boolean(),
  /** a closing link under the questions («لم تجد إجابتك؟ تواصل معنا») */
  more: noLink(),
});
const blogLatestSchema = z.object({ title: lText(120), kind: z.enum(['blog', 'help']), count: z.union([z.literal(3), z.literal(6)]), tag: z.string().max(40).nullable() });
const helpSearchSchema = z.object({ title: lText(120), placeholder: lText(80), showCategories: z.boolean() });

/* ------------------------------------------------------------------ list item hints */

const LINK = (key: string, ar: string, en: string, extra: Partial<BlockField> = {}) => f(key, 'link', ar, en, { bilingual: true, ...extra });
const MEDIA = (key = 'media', ar = 'الصورة', en = 'Image', extra: Partial<BlockField> = {}) => f(key, 'media', ar, en, extra);
const MOCK = f('mock', 'mock', 'شاشة توضيحية', 'Mock screen', {
  options: opts(['attendance', 'كشف الحضور', 'Attendance sheet'], ['pos', 'شاشة الاستقبال', 'Reception screen'], ['receipt', 'الإيصال الحراري', 'Thermal receipt'],
    ['results', 'بطاقة النتائج', 'Results card'], ['whatsapp', 'رسالة واتساب', 'WhatsApp message'], ['kpis', 'الصفحة الرئيسية ومؤشراتها', 'Home dashboard'],
    ['kiosk', 'الحضور الذاتي وبطاقة الطالب', 'Self check-in and student card'], ['student-account', 'حساب الطالب', 'Student account'],
    ['chat', 'محادثات واتساب', 'WhatsApp chats'], ['wa-status', 'رسالة من رقم المركز وحالاتها', 'A message from the center’s number and its ticks'],
    ['center-site', 'موقع المركز', 'The center’s website'], ['portal', 'بوابة الطالب وولي الأمر', 'The student and guardian portal'],
    ['subscription', 'اشتراك المركز', 'The center’s subscription'], ['accounting', 'الحسابات (شاشات بتبويبات)', 'Accounting (tabbed screens)']),
});
const ICON = f('icon', 'icon', 'الأيقونة', 'Icon');
/** Phase 7: the device frame of a real screenshot or clip, and the browser bar's path. */
const FRAME = (extra: Partial<BlockField> = {}) => f('frame', 'select', 'الإطار', 'Frame', {
  options: opts(['none', 'بدون إطار', 'No frame'], ['browser', 'إطار متصفح', 'Browser frame'], ['phone', 'إطار هاتف', 'Phone frame']),
  hint: l('لصورة شاشة حقيقية من النظام', 'For a real screenshot of the product'), ...extra,
});
const FRAME_PATH = (extra: Partial<BlockField> = {}) => f('framePath', 'text', 'المسار في شريط العنوان', 'Path in the address bar', {
  bilingual: false, max: 80, when: { key: 'frame', values: ['browser'], absent: 'none' },
  hint: l('مثل: /attendance، ويظهر بعد alnour.ecms.tadreb.live', 'e.g. /attendance, shown after alnour.ecms.tadreb.live'), ...extra,
});
/** Phase 7: a silent loop clip over the item's picture (its still and no-JS fallback). */
const CLIP = (extra: Partial<BlockField> = {}) => f('clip', 'media', 'مقطع متحرك', 'Clip', {
  mediaKind: 'video',
  hint: l('مقطع قصير بلا صوت يتكرر أثناء ظهوره، والصورة غلافه وبديله', 'A short silent clip that loops while on screen; the image is its poster and fallback'), ...extra,
});
/** Phase 6: the item's small pill (`badge`). */
const BADGE = f('badge', 'text', 'شارة صغيرة', 'Badge', { max: 24, hint: l('مثل: جديد', 'e.g. New') });
/** A list of bilingual lines (`L[]`): one bare text per element (`each` labels one line). */
const LINES = (key: string, ar: string, en: string, each: [string, string], items: number, chars: number, extra: Partial<BlockField> = {}) =>
  f(key, 'list', ar, en, { max: items, scalar: true, item: [f('text', 'text', each[0], each[1], { required: true, max: chars })], ...extra });
const BULLETS = (items: number, chars: number, extra: Partial<BlockField> = {}) => LINES('bullets', 'النقاط', 'Bullets', ['النقطة', 'Bullet'], items, chars, extra);
const BENTO_VISUAL = f('visual', 'mock', 'الرسم التوضيحي', 'Visual', {
  options: opts(['attendance', 'كشف الحضور', 'Attendance sheet'], ['receipt', 'الإيصال الحراري', 'Thermal receipt'], ['months', 'شهور الاشتراك', 'Subscription months'],
    ['marks', 'الدرجات والنتائج', 'Marks and results'], ['notifications', 'الإشعارات', 'Notifications'], ['lms', 'المنصة التعليمية', 'Learning platform'],
    ['roles', 'الأدوار والصلاحيات', 'Roles and permissions'], ['import', 'الاستيراد من إكسل', 'Excel import'], ['desktop', 'تطبيق سطح المكتب', 'Desktop app'],
    ['address', 'رابط المركز', 'Center address']),
});
const STEP_VISUAL = f('visual', 'mock', 'الرسم التوضيحي', 'Visual', {
  options: opts(['otp', 'خانات رمز التأكيد', 'Code boxes'], ['slug', 'حقل رابط المركز', 'Center address field'], ['card', 'بطاقة الطالب المطبوعة', 'Printed student card']),
});

/* ------------------------------------------------------------------ the catalog */

export const SITE_BLOCKS = {
  hero: def({
    type: 'hero', group: 'hero', label: l('الواجهة الرئيسية', 'Hero'), icon: 'panel-top',
    variants: opts(['split', 'مقسّمة', 'Split'], ['centered', 'في المنتصف', 'Centered'], ['mockup', 'مع شاشة توضيحية', 'With mockup']),
    schema: heroSchema,
    fields: [
      f('eyebrow', 'text', 'نص علوي قصير', 'Eyebrow', { max: 60 }), TITLE(), SUBTITLE(),
      LINK('primary', 'الزر الرئيسي', 'Primary button'), LINK('secondary', 'الزر الثانوي', 'Secondary button'),
      MEDIA(), MOCK,
      f('badges', 'list', 'شارات', 'Badges', { max: 4, item: [ICON, f('text', 'text', 'النص', 'Text', { required: true, max: 40 })] }),
      LINES('flow', 'مراحل الشريط تحت الصورة', 'Flow line', ['المرحلة', 'Step'], 4, 40, {
        variants: ['split'], hint: l('مثل: مسح البطاقة، تسجيل الحضور، التحصيل وطباعة الإيصال، رسالة ولي الأمر', 'e.g. Card scan, Check-in, Payment and receipt, The parent’s message'),
      }),
    ],
    defaults: () => ({
      eyebrow: emptyL(), title: emptyL(), subtitle: emptyL(),
      primary: { label: l('ابدأ تجربتك المجانية', 'Start your free trial'), href: '/signup' },
      secondary: { label: l('احجز عرضًا توضيحيًا', 'Book a demo'), href: '/demo' },
      media: null, mock: 'attendance' as const, badges: [], flow: [],
    }),
  }),
  announcement: def({
    type: 'announcement', group: 'hero', label: l('شريط الإعلان', 'Announcement bar'), icon: 'megaphone', global: true,
    variants: opts(['default', 'افتراضي', 'Default']),
    schema: announcementSchema,
    fields: [f('text', 'text', 'النص', 'Text', { required: true, max: 160 }), LINK('link', 'الرابط', 'Link')],
    defaults: () => ({ text: emptyL(), link: null }),
  }),
  'feature-grid': def({
    type: 'feature-grid', group: 'content', label: l('شبكة المزايا', 'Feature grid'), icon: 'layout-grid',
    variants: opts(['cards', 'بطاقات', 'Cards'], ['plain', 'بسيطة', 'Plain']),
    schema: featureGridSchema,
    fields: [
      TITLE(), SUBTITLE(),
      f('columns', 'select', 'عدد الأعمدة', 'Columns', { options: opts(['2', '2', '2'], ['3', '3', '3'], ['4', '4', '4']) }),
      f('items', 'list', 'المزايا', 'Features', {
        max: 12,
        item: [ICON, f('title', 'text', 'العنوان', 'Title', { required: true, max: 80 }), f('text', 'textarea', 'الوصف', 'Text', { max: 240 }), LINK('link', 'الرابط', 'Link'), BULLETS(6, 80), BADGE],
      }),
    ],
    defaults: () => ({ title: emptyL(), subtitle: emptyL(), columns: 3 as const, items: [] }),
  }),
  'feature-bento': def({
    type: 'feature-bento', group: 'content', label: l('مزايا بتصميم البطاقات المتنوعة', 'Feature bento'), icon: 'layout-dashboard',
    variants: opts(['default', 'افتراضي', 'Default'], ['contrast', 'داكن', 'Dark']),
    schema: featureBentoSchema,
    fields: [
      TITLE(), SUBTITLE(),
      f('items', 'list', 'البطاقات', 'Tiles', {
        max: 12,
        item: [ICON, f('title', 'text', 'العنوان', 'Title', { required: true, max: 80 }), f('text', 'textarea', 'الوصف', 'Text', { max: 240 }), MEDIA(), MOCK,
          f('size', 'select', 'الحجم', 'Size', { options: opts(['s', 'صغير', 'Small'], ['m', 'متوسط', 'Medium'], ['l', 'كبير', 'Large']) }),
          LINK('link', 'الرابط', 'Link', { hint: l('البطاقة كلها رابط واحد', 'The whole tile is one link') }), BENTO_VISUAL,
          f('soon', 'toggle', 'قريبًا', 'Coming soon', { hint: l('ميزة لم تُطلق بعد: تظهر بعلامة «قريبًا»', 'An unreleased feature: shown with a “Coming soon” tag') }), BADGE,
          FRAME(), FRAME_PATH(), CLIP()],
      }),
    ],
    defaults: () => ({ title: emptyL(), subtitle: emptyL(), items: [] }),
  }),
  'feature-rows': def({
    type: 'feature-rows', group: 'content', label: l('مزايا بالتفصيل', 'Feature rows'), icon: 'rows-3',
    variants: opts(['alternate', 'متبادلة', 'Alternating'], ['stacked', 'متتالية', 'Stacked'], ['pairs', 'قبل وبعد', 'Before and after']),
    schema: featureRowsSchema,
    fields: [
      TITLE(), SUBTITLE(),
      f('items', 'list', 'الصفوف', 'Rows', {
        max: 8,
        item: [f('title', 'text', 'العنوان', 'Title', { required: true, max: 100 }), f('text', 'textarea', 'الوصف', 'Text', { max: 500 }),
          BULLETS(6, 120, { variants: ['alternate', 'stacked'] }),
          MEDIA('media', 'الصورة', 'Image', { variants: ['alternate', 'stacked'] }), { ...MOCK, variants: ['alternate', 'stacked'] },
          LINK('link', 'الرابط', 'Link', { variants: ['alternate', 'stacked'] }),
          f('before', 'textarea', 'قبل', 'Before', { required: true, max: 160, variants: ['pairs'], hint: l('الطريقة المعتادة اليوم؛ العنوان والوصف هما ما يتغيّر', 'The usual way today; the title and text are what changes') }), BADGE,
          FRAME({ variants: ['alternate', 'stacked'] }), FRAME_PATH({ variants: ['alternate', 'stacked'] }), CLIP({ variants: ['alternate', 'stacked'] })],
      }),
    ],
    defaults: () => ({ title: emptyL(), subtitle: emptyL(), items: [] }),
  }),
  'product-tour': def({
    type: 'product-tour', group: 'content', label: l('جولة في النظام', 'Product tour'), icon: 'presentation',
    variants: opts(['tabs', 'تبويبات', 'Tabs']),
    schema: productTourSchema,
    fields: [
      TITLE(), SUBTITLE(),
      f('tabs', 'list', 'التبويبات', 'Tabs', {
        max: 6,
        item: [f('label', 'text', 'اسم التبويب', 'Tab label', { required: true, max: 40 }), ICON, f('title', 'text', 'العنوان', 'Title', { max: 100 }), f('text', 'textarea', 'الوصف', 'Text', { max: 300 }),
          BULLETS(3, 120), LINK('link', 'الرابط', 'Link'), MEDIA(), MOCK, BADGE, FRAME(), FRAME_PATH(), CLIP()],
      }),
    ],
    defaults: () => ({ title: emptyL(), subtitle: emptyL(), tabs: [] }),
  }),
  steps: def({
    type: 'steps', group: 'content', label: l('خطوات البدء', 'Steps'), icon: 'list-ordered',
    variants: opts(['row', 'أفقية', 'Row'], ['column', 'رأسية', 'Column']),
    schema: stepsSchema,
    fields: [
      TITLE(), SUBTITLE(),
      f('items', 'list', 'الخطوات', 'Steps', {
        max: 6,
        item: [ICON, f('when', 'text', 'التوقيت', 'When', { max: 40, hint: l('يظهر فوق العنوان، مثل: اليوم 1', 'Shown above the title, e.g. Day 1') }),
          f('title', 'text', 'العنوان', 'Title', { required: true, max: 80 }), f('text', 'textarea', 'الوصف', 'Text', { max: 240 }), STEP_VISUAL],
      }),
    ],
    defaults: () => ({ title: l('كيف تبدأ', 'How to start'), subtitle: emptyL(), items: [] }),
  }),
  'rich-text': def({
    type: 'rich-text', group: 'content', label: l('نص منسّق', 'Rich text'), icon: 'text',
    variants: opts(['narrow', 'عرض القراءة', 'Reading width'], ['wide', 'عريض', 'Wide']),
    schema: richTextSchema,
    fields: [f('body', 'markdown', 'النص', 'Body', { required: true, max: 20_000 })],
    defaults: () => ({ body: emptyL() }),
  }),
  image: def({
    type: 'image', group: 'content', label: l('صورة', 'Image'), icon: 'image',
    variants: opts(['default', 'افتراضي', 'Default']),
    schema: imageSchema,
    fields: [MEDIA('media', 'الصورة', 'Image', { required: true }), f('caption', 'text', 'التعليق', 'Caption', { max: 200 }),
      f('width', 'select', 'العرض', 'Width', { options: opts(['content', 'عرض المحتوى', 'Content'], ['wide', 'عريض', 'Wide'], ['full', 'كامل العرض', 'Full']) }),
      FRAME(), FRAME_PATH()],
    defaults: () => ({ media: null, caption: emptyL(), width: 'content' as const, frame: 'none' as const, framePath: null }),
  }),
  video: def({
    type: 'video', group: 'content', label: l('فيديو', 'Video'), icon: 'circle-play',
    variants: opts(['default', 'افتراضي', 'Default']),
    schema: videoSchema,
    fields: [
      f('source', 'select', 'مصدر الفيديو', 'Video source', { options: opts(['youtube', 'يوتيوب', 'YouTube'], ['file', 'ملف فيديو مرفوع', 'An uploaded video file']) }),
      f('youtubeId', 'video', 'رابط الفيديو على يوتيوب', 'YouTube video', {
        required: true, when: { key: 'source', values: ['youtube'], absent: 'youtube' }, hint: l('يُعرض الفيديو بعد الضغط عليه فقط', 'The video loads only after a click'),
      }),
      MEDIA('file', 'ملف الفيديو', 'Video file', {
        required: true, mediaKind: 'video', when: { key: 'source', values: ['file'], absent: 'youtube' },
        hint: l('ملف MP4 من مكتبة الوسائط، يُعرض من خوادمنا دون أي جهة خارجية', 'An MP4 from the media library, served from our own servers'),
      }),
      f('playback', 'select', 'طريقة التشغيل', 'Playback', {
        options: opts(['click', 'عند الضغط عليه', 'On click'], ['loop', 'تكرار صامت أثناء الظهور', 'Silent loop while on screen']),
        when: { key: 'source', values: ['file'], absent: 'youtube' },
        hint: l('التكرار الصامت لمقطع قصير بلا صوت (20 ثانية على الأكثر)', 'A silent loop is for a short clip without sound (20 seconds at most)'),
      }),
      f('title', 'text', 'العنوان', 'Title', { max: 120, requiredWhen: { key: 'playback', values: ['click'], absent: 'click' } }),
      MEDIA('poster', 'صورة الغلاف', 'Poster', {
        hint: l('تُلتقط صورة غلاف فيديو يوتيوب تلقائيًا عند الحفظ، ويُستخدم غلاف ملف الفيديو إن تُركت فارغة', 'A YouTube poster is captured when saved; a video file’s own poster is used when left empty'),
      }),
      FRAME({ when: { key: 'source', values: ['file'], absent: 'youtube' } }), FRAME_PATH({ when: { key: 'frame', values: ['browser'], absent: 'none' } }),
    ],
    defaults: () => ({ youtubeId: null, title: emptyL(), poster: null, source: 'youtube' as const, file: null, playback: 'click' as const, frame: 'none' as const, framePath: null }),
  }),
  comparison: def({
    type: 'comparison', group: 'content', label: l('جدول مقارنة', 'Comparison'), icon: 'table',
    variants: opts(['default', 'افتراضي', 'Default']),
    schema: comparisonSchema,
    fields: [
      TITLE(), SUBTITLE(),
      f('columns', 'list', 'الأعمدة', 'Columns', { min: 2, max: 4, item: [f('label', 'text', 'العنوان', 'Label', { required: true, max: 40 }), f('highlight', 'toggle', 'إبراز', 'Highlight')] }),
      f('rows', 'list', 'الصفوف', 'Rows', {
        max: 20,
        item: [f('label', 'text', 'البند', 'Item', { required: true, max: 120 }),
          f('cells', 'list', 'الخانات', 'Cells', { max: 4, item: [f('kind', 'select', 'النوع', 'Kind', { options: opts(['yes', 'متاح', 'Yes'], ['no', 'غير متاح', 'No'], ['partial', 'جزئي', 'Partial'], ['text', 'نص', 'Text']) }), f('text', 'text', 'النص', 'Text', { max: 60 })] })],
      }),
    ],
    defaults: () => ({ title: emptyL(), subtitle: emptyL(), columns: [{ label: emptyL(), highlight: true }, { label: emptyL(), highlight: false }], rows: [] }),
  }),
  'mock-screen': def({
    type: 'mock-screen', group: 'content', label: l('شاشة توضيحية', 'Mock screen'), icon: 'monitor-smartphone',
    variants: opts(['default', 'افتراضي', 'Default']),
    schema: mockScreenSchema,
    fields: [{ ...MOCK, key: 'screen', required: true }, f('device', 'select', 'الجهاز', 'Device', { options: opts(['phone', 'هاتف', 'Phone'], ['laptop', 'حاسوب', 'Laptop'], ['none', 'بدون إطار', 'No frame']) }), TITLE(), f('caption', 'textarea', 'التعليق', 'Caption', { max: 240 })],
    defaults: () => ({ screen: 'attendance' as const, device: 'phone' as const, title: emptyL(), caption: emptyL() }),
  }),
  'logo-strip': def({
    type: 'logo-strip', group: 'social', label: l('شعارات العملاء', 'Logo strip'), icon: 'gallery-horizontal',
    variants: opts(['default', 'افتراضي', 'Default']),
    schema: logoStripSchema,
    fields: [TITLE(), f('logos', 'list', 'الشعارات', 'Logos', { max: 16, item: [MEDIA('media', 'الشعار', 'Logo', { required: true }), f('name', 'text', 'الاسم', 'Name', { bilingual: false, required: true, max: 80 }), f('href', 'url', 'الرابط', 'Link')] })],
    defaults: () => ({ title: emptyL(), logos: [] }),
  }),
  stats: def({
    type: 'stats', group: 'social', label: l('أرقام وإحصاءات', 'Stats'), icon: 'chart-no-axes-column',
    variants: opts(['default', 'افتراضي', 'Default'], ['contrast', 'داكن', 'Dark'], ['facts', 'حقائق عن النظام', 'Facts']),
    schema: statsSchema,
    fields: [
      TITLE(),
      f('items', 'list', 'الأرقام', 'Numbers', {
        max: 6, variants: ['default', 'contrast'],
        item: [f('value', 'number', 'الرقم', 'Value', { required: true }), f('prefix', 'text', 'قبل الرقم', 'Prefix', { max: 10 }), f('suffix', 'text', 'بعد الرقم', 'Suffix', { max: 20 }), f('label', 'text', 'الوصف', 'Label', { required: true, max: 80 })],
      }),
      f('facts', 'list', 'الحقائق', 'Facts', {
        max: 6, variants: ['facts'], hint: l('حقائق عن النظام، لا أرقام عملاء', 'Facts about the product, not customer counts'),
        item: [f('title', 'text', 'العنوان', 'Title', { required: true, max: 40 }), f('text', 'text', 'الوصف', 'Text', { max: 120 })],
      }),
    ],
    defaults: () => ({ title: emptyL(), items: [], facts: [] }),
  }),
  testimonials: def({
    type: 'testimonials', group: 'social', label: l('آراء العملاء', 'Testimonials'), icon: 'quote',
    variants: opts(['cards', 'بطاقات', 'Cards'], ['carousel', 'عرض متتابع', 'Carousel']),
    schema: testimonialsSchema,
    fields: [TITLE(), f('items', 'list', 'الآراء', 'Testimonials', { max: 12, item: [f('quote', 'textarea', 'الرأي', 'Quote', { required: true, max: 500 }), f('name', 'text', 'الاسم', 'Name', { required: true, max: 80 }), f('role', 'text', 'الصفة', 'Role', { max: 120 }), f('center', 'text', 'المركز', 'Center', { max: 120 }), MEDIA('photo', 'الصورة', 'Photo')] })],
    defaults: () => ({ title: l('ماذا يقول عملاؤنا', 'What our customers say'), items: [] }),
  }),
  'cta-band': def({
    type: 'cta-band', group: 'conversion', label: l('شريط دعوة لاتخاذ إجراء', 'Call-to-action band'), icon: 'mouse-pointer-click',
    variants: opts(['brand', 'بلون الهوية', 'Brand'], ['contrast', 'داكن', 'Dark'], ['light', 'فاتح', 'Light']),
    schema: ctaBandSchema,
    fields: [
      f('title', 'text', 'العنوان', 'Title', { required: true, max: 120 }), f('text', 'textarea', 'النص', 'Text', { max: 300 }), LINK('primary', 'الزر الرئيسي', 'Primary button', { required: true }),
      LINK('secondary', 'الزر الثانوي', 'Secondary button'),
      LINK('whatsapp', 'رابط واتساب', 'WhatsApp link', { hint: l('سطر تحت الأزرار، مثل: أو تحدّث مع فريق المبيعات عبر واتساب', 'A line under the buttons, e.g. Or talk to our sales team on WhatsApp') }),
    ],
    defaults: () => ({ title: emptyL(), text: emptyL(), primary: { label: l('ابدأ تجربتك المجانية', 'Start your free trial'), href: '/signup' }, secondary: null, whatsapp: null }),
  }),
  'lead-form': def({
    type: 'lead-form', group: 'conversion', label: l('نموذج تواصل', 'Lead form'), icon: 'clipboard-pen-line',
    variants: opts(['card', 'بطاقة', 'Card'], ['split', 'مقسّم', 'Split']),
    schema: leadFormSchema,
    fields: [
      f('form', 'select', 'نوع النموذج', 'Form', { options: opts(['demo', 'طلب عرض توضيحي', 'Demo request'], ['contact', 'تواصل معنا', 'Contact']) }),
      TITLE(), f('text', 'textarea', 'النص', 'Text', { max: 300 }), f('submitLabel', 'text', 'نص زر الإرسال', 'Submit label', { required: true, max: 40 }),
      f('successText', 'textarea', 'رسالة النجاح', 'Success message', { required: true, max: 240 }),
    ],
    defaults: () => ({
      form: 'demo' as const, title: emptyL(), text: emptyL(), submitLabel: l('إرسال الطلب', 'Send request'),
      successText: l('تم استلام طلبك، وسنتواصل معك قريبًا.', 'We received your request and will contact you soon.'),
    }),
  }),
  pricing: def({
    type: 'pricing', group: 'data', label: l('الأسعار', 'Pricing'), icon: 'badge-percent', dataBound: 'pricing',
    variants: opts(['cards', 'بطاقات', 'Cards'], ['teaser', 'مختصرة بجوار المزايا', 'Teaser'], ['payments', 'طرق الدفع', 'Payment methods']),
    schema: pricingSchema,
    fields: [
      TITLE(), SUBTITLE(), f('showToggle', 'toggle', 'التبديل بين الشهري والسنوي', 'Monthly / yearly toggle', { variants: ['cards'] }),
      f('defaultPeriod', 'select', 'الفترة الافتراضية', 'Default period', { variants: ['cards'], options: opts(['month', 'شهري', 'Monthly'], ['year', 'سنوي', 'Yearly']) }),
      f('planCodes', 'tags', 'الباقات المعروضة', 'Plans shown', { max: 6, variants: ['cards', 'teaser'], hint: l('اتركه فارغًا لعرض كل الباقات العامة', 'Leave empty to show every public plan') }),
      f('note', 'textarea', 'ملاحظة أسفل الأسعار', 'Note', { max: 300 }),
      BULLETS(8, 80, { variants: ['teaser'], hint: l('تظهر بجوار بطاقة الباقة؛ اتركها فارغة لعرض مزايا الباقة', 'Shown beside the plan card; leave empty to show the plan’s features') }),
      f('paymentMethods', 'list', 'طرق الدفع', 'Payment methods', {
        max: 8, variants: ['payments'],
        item: [ICON, f('label', 'text', 'الاسم', 'Name', { required: true, max: 60 }), MEDIA('media', 'الشعار', 'Logo')],
      }),
    ],
    defaults: () => ({
      title: emptyL(), subtitle: emptyL(), showToggle: true, defaultPeriod: 'month' as const, planCodes: [], note: l('الأسعار شاملة ضريبة القيمة المضافة 14%', 'Prices include 14% VAT'),
      bullets: [], paymentMethods: [],
    }),
  }),
  faq: def({
    type: 'faq', group: 'data', label: l('الأسئلة الشائعة', 'FAQ'), icon: 'circle-question-mark', dataBound: 'faq',
    variants: opts(['accordion', 'قائمة قابلة للطي', 'Accordion'], ['two-columns', 'عمودان', 'Two columns']),
    schema: faqSchema,
    fields: [
      TITLE(), f('items', 'list', 'الأسئلة', 'Questions', { max: 30, item: [f('q', 'text', 'السؤال', 'Question', { required: true, max: 200 }), f('a', 'markdown', 'الإجابة', 'Answer', { required: true, max: 2000 })] }),
      f('jsonLd', 'toggle', 'بيانات منظمة لمحركات البحث', 'FAQ structured data'),
      LINK('more', 'رابط تحت الأسئلة', 'Link under the questions', { hint: l('مثل: لم تجد إجابتك؟ تواصل معنا', 'e.g. Didn’t find your answer? Contact us') }),
    ],
    defaults: () => ({ title: l('الأسئلة الشائعة', 'Frequently asked questions'), items: [], jsonLd: true, more: null }),
  }),
  'blog-latest': def({
    type: 'blog-latest', group: 'data', label: l('أحدث المقالات', 'Latest posts'), icon: 'newspaper', dataBound: 'posts',
    variants: opts(['cards', 'بطاقات', 'Cards'], ['list', 'قائمة', 'List']),
    schema: blogLatestSchema,
    fields: [TITLE(), f('kind', 'select', 'المصدر', 'Source', { options: opts(['blog', 'المدونة', 'Blog'], ['help', 'مركز المساعدة', 'Help center']) }), f('count', 'select', 'العدد', 'Count', { options: opts(['3', '3', '3'], ['6', '6', '6']) }), f('tag', 'text', 'الوسم', 'Tag', { bilingual: false, max: 40 })],
    defaults: () => ({ title: emptyL(), kind: 'blog' as const, count: 3 as const, tag: null }),
  }),
  'help-search': def({
    type: 'help-search', group: 'data', label: l('البحث في مركز المساعدة', 'Help search'), icon: 'search', dataBound: 'help',
    variants: opts(['default', 'افتراضي', 'Default']),
    schema: helpSearchSchema,
    fields: [TITLE(), f('placeholder', 'text', 'نص الحقل', 'Placeholder', { max: 80 }), f('showCategories', 'toggle', 'عرض الأقسام', 'Show categories')],
    defaults: () => ({ title: l('كيف يمكننا مساعدتك؟', 'How can we help?'), placeholder: l('اكتب سؤالك للبحث', 'Type your question'), showCategories: true }),
  }),
} as const;

export type SiteBlockType = keyof typeof SITE_BLOCKS;
export const SITE_BLOCK_TYPES = Object.keys(SITE_BLOCKS) as SiteBlockType[];
/** Blocks a page may contain (the announcement bar is a global). */
export const PAGE_BLOCK_TYPES = SITE_BLOCK_TYPES.filter((t) => !(SITE_BLOCKS[t] as BlockDef).global);
export type SiteBlockData<T extends SiteBlockType> = ReturnType<(typeof SITE_BLOCKS)[T]['defaults']>;

export const isSiteBlockType = (t: unknown): t is SiteBlockType => typeof t === 'string' && Object.prototype.hasOwnProperty.call(SITE_BLOCKS, t);

/* ------------------------------------------------------------------ sections & page documents */

export const SECTION_BACKGROUNDS = ['default', 'muted', 'contrast', 'brand'] as const;
export const SECTION_SPACINGS = ['s', 'm', 'l'] as const;

/** «التصميم» tab of the inspector. */
export const sectionDesignSchema = z.object({ background: z.enum(SECTION_BACKGROUNDS), spacing: z.enum(SECTION_SPACINGS) });

const sectionBase = {
  id: z.string().regex(SECTION_ID_RE),
  anchor: z.string().regex(ANCHOR_RE).nullable().optional(),
  /** «الظهور» tab: hidden in a language (publish then skips that language's completeness check) */
  hidden: z.object({ ar: z.boolean(), en: z.boolean() }).optional(),
  design: sectionDesignSchema.optional(),
};

/**
 * The section schema of a catalog: `{ id, type, variant?, anchor?, hidden?, design?, data }` for each of `types`
 * (a discriminated union on `type`; an unknown type is refused). Used for the platform catalog here and the center
 * catalog (site/center-blocks.ts).
 */
export function sectionSchemaOf(blocks: Readonly<Record<string, BlockDef>>, types: readonly string[]) {
  const schemas = types.map((type) => {
    const b = blocks[type]!;
    const variants = b.variants.map((v) => v.value) as [string, ...string[]];
    return z.object({ ...sectionBase, type: z.literal(type), variant: z.enum(variants).optional(), data: b.schema });
  });
  return z.discriminatedUnion('type', schemas as unknown as [typeof schemas[number], ...typeof schemas]);
}

/** One section of a page: `{ id, type, variant?, anchor?, hidden?, design?, data }`; an unknown `type` is refused. */
export const siteSectionSchema = sectionSchemaOf(SITE_BLOCKS as unknown as Readonly<Record<string, BlockDef>>, PAGE_BLOCK_TYPES);

export interface SiteSection<T extends SiteBlockType = SiteBlockType> {
  id: string;
  type: T;
  variant?: string;
  anchor?: string | null;
  hidden?: { ar: boolean; en: boolean };
  design?: z.infer<typeof sectionDesignSchema>;
  data: SiteBlockData<T>;
}

export const SITE_DOC_LIMITS = { maxSections: 40, maxBytes: 256 * 1024 } as const;

/** UTF-8 byte length of a string (no TextEncoder: shared runs in the browser and in Node without DOM / Node typings). */
export function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4; // a surrogate pair is one 4-byte code point
      i++;
    } else n += 3;
  }
  return n;
}

/** UTF-8 size of a JSON document (the page limit and the DB CHECK count bytes, not characters). */
export const jsonBytes = (doc: unknown): number => utf8Bytes(JSON.stringify(doc) ?? '');

/**
 * The page-document schema over a section schema: `{ sections, seo }`, at most `limits.maxSections` sections and
 * `limits.maxBytes` UTF-8 bytes, unique section ids (issues `cms_doc_too_large`, `duplicate_section_id`).
 */
export function pageDocSchemaOf<S extends z.ZodType<{ id: string }>>(section: S, limits: { maxSections: number; maxBytes: number } = SITE_DOC_LIMITS) {
  return z.object({
    sections: z.array(section).max(limits.maxSections),
    seo: siteSeoSchema,
  }).superRefine((doc, ctx) => {
    if (jsonBytes(doc) > limits.maxBytes) ctx.addIssue({ code: 'custom', message: 'cms_doc_too_large', path: [] });
    const ids = new Set<string>();
    (doc.sections as { id: string }[]).forEach((s, i) => {
      if (ids.has(s.id)) ctx.addIssue({ code: 'custom', message: 'duplicate_section_id', path: ['sections', i, 'id'] });
      ids.add(s.id);
    });
  });
}

/** A page draft or published version: `{ sections, seo }`, at most 40 sections and 256 KB. */
export const sitePageDocSchema = pageDocSchemaOf(siteSectionSchema);

export interface SitePageDoc {
  sections: SiteSection[];
  seo: z.infer<typeof siteSeoSchema>;
}

export const emptyPageDoc = (): SitePageDoc => ({ sections: [], seo: emptySeo() });

/**
 * The first draft of a new page of `kind` (Phase 7, docs/PHASE7-PLAN.md §C.3): an ad landing page (`landing`) starts
 * noindex — an offer for a campaign's visitors, not a search result (its SEO tab can switch it on); every other kind
 * starts empty.
 */
export const newPageDoc = (kind: string): SitePageDoc => (kind === 'landing' ? { sections: [], seo: { ...emptySeo(), noindex: true } } : emptyPageDoc());

/** A random section id (Web Crypto when present: browsers and Node 22; ids need uniqueness, not secrecy). */
export function newSectionId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(12);
  const crypto = (globalThis as { crypto?: { getRandomValues(a: Uint8Array): Uint8Array } }).crypto;
  if (crypto) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/** A new section of `type` with its defaults and first variant («إضافة قسم»). */
export function newSection<T extends SiteBlockType>(type: T, id: string = newSectionId()): SiteSection<T> {
  const b = SITE_BLOCKS[type] as BlockDef;
  return { id, type, variant: b.variants[0]?.value, data: b.defaults() as SiteBlockData<T> };
}

/**
 * Validate untrusted section JSON (save, publish, the renderer). A success is typed as the catalog's SiteSection (the
 * union's `data` infers as unknown, but every member checked its own block schema).
 */
export const parseSection = (input: unknown) => siteSectionSchema.safeParse(input) as z.ZodSafeParseResult<SiteSection>;
/** Validate an untrusted page document; a success is a SitePageDoc (the site-kit seam's `page.doc`). */
export const parsePageDoc = (input: unknown) => sitePageDocSchema.safeParse(input) as z.ZodSafeParseResult<SitePageDoc>;

const isL = (v: unknown): v is L => !!v && typeof v === 'object' && typeof (v as L).ar === 'string' && typeof (v as L).en === 'string';
const blank = (v: unknown, lang: 'ar' | 'en'): boolean => {
  if (v === null || v === undefined) return true;
  if (isL(v)) return v[lang].trim() === '';
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object' && 'label' in v) return blank((v as { label: unknown }).label, lang); // a link
  return false;
};

/**
 * Required fields left empty for `lang` (dotted paths such as 'items.2.title', or 'items.2.bullets.0' for a blank line
 * of a `scalar` list), following the catalog's hints into lists and skipping the fields the section's layout does not
 * use (`BlockField.variants`; no `variant` = the block's first). The editor shows them as the per-language completeness
 * dot; publish refuses them for each offered language unless the section is hidden in it.
 */
export function missingRequired(section: Pick<SiteSection, 'type' | 'variant' | 'data' | 'hidden'>, lang: 'ar' | 'en'): string[] {
  return missingRequiredIn(SITE_BLOCKS as unknown as Readonly<Record<string, BlockDef>>, section, lang);
}

/** missingRequired over any catalog (the center catalog's centerMissingRequired is this over CENTER_BLOCKS). */
export function missingRequiredIn(blocks: Readonly<Record<string, BlockDef>>, section: SectionLike, lang: 'ar' | 'en'): string[] {
  if (section.hidden?.[lang] || !Object.prototype.hasOwnProperty.call(blocks, section.type)) return [];
  const block = blocks[section.type]!;
  const variant = section.variant ?? block.variants[0]?.value;
  const out: string[] = [];
  const walk = (fields: readonly BlockField[], data: Record<string, unknown>, prefix: string) => {
    for (const fd of fields) {
      if (!blockFieldShown(fd, variant, data)) continue;
      const v = data?.[fd.key];
      const path = prefix + fd.key;
      if (fd.kind === 'list' && fd.item && Array.isArray(v)) {
        if (fd.scalar) {
          if (fd.item[0]?.required) v.forEach((line, i) => { if (blank(line, lang)) out.push(`${path}.${i}`); });
        } else v.forEach((item, i) => walk(fd.item!, item as Record<string, unknown>, `${path}.${i}.`));
        if (fd.required && v.length === 0) out.push(path);
        continue;
      }
      if (!blockFieldRequired(fd, data)) continue;
      // a bilingual value counts per language; a language-neutral one (media, id, select) for both
      if (blank(v, lang)) out.push(path);
    }
  };
  walk(block.fields, section.data as Record<string, unknown>, '');
  return out;
}

/* ------------------------------------------------------------------ the catalog seam (p3-0) */

/** What the catalog-generic helpers read of a section (platform or center). */
export interface SectionLike {
  type: string;
  variant?: string;
  data: unknown;
  hidden?: { ar: boolean; en: boolean };
}

/** A section of either catalog, as the editor holds it (the catalog's own type narrows `type` / `data`). */
export interface AnySection {
  id: string;
  type: string;
  variant?: string;
  anchor?: string | null;
  hidden?: { ar: boolean; en: boolean };
  design?: z.infer<typeof sectionDesignSchema>;
  data: unknown;
}

/** A page document of either catalog: `{ sections, seo }`. */
export interface AnyPageDoc<S extends AnySection = AnySection> {
  sections: S[];
  seo: z.infer<typeof siteSeoSchema>;
}

/**
 * One block catalog, as every consumer takes it (p3-0): the site editor (W2's for the platform, W5's for centers:
 * `shared/site-editor` is given the catalog of its scope), the API's save / publish checks (A2 / A5) and the renderers
 * (S1 / S2). `PLATFORM_BLOCK_CATALOG` (here) and `CENTER_BLOCK_CATALOG` (site/center-blocks.ts) implement it.
 */
export interface BlockCatalog<S extends AnySection = AnySection, D extends AnyPageDoc<S> = AnyPageDoc<S>> {
  readonly scope: 'platform' | 'center';
  /** every block of the catalog by type (incl. site-wide globals such as the platform's announcement bar) */
  readonly blocks: Readonly<Record<string, BlockDef>>;
  /** the blocks a page may contain, in catalog order («إضافة قسم») */
  readonly pageBlockTypes: readonly string[];
  readonly limits: { readonly maxSections: number; readonly maxBytes: number };
  isBlockType(t: unknown): boolean;
  /** a new section of `type` with its defaults and first variant */
  newSection(type: string, id?: string): S;
  parseSection(input: unknown): z.ZodSafeParseResult<S>;
  parsePageDoc(input: unknown): z.ZodSafeParseResult<D>;
  /** required fields left empty for `lang` (dotted paths), as missingRequired */
  missingRequired(section: SectionLike, lang: 'ar' | 'en'): string[];
}

/** The platform (marketing site) catalog behind the BlockCatalog seam. */
export const PLATFORM_BLOCK_CATALOG: BlockCatalog<SiteSection, SitePageDoc> = {
  scope: 'platform',
  blocks: SITE_BLOCKS as unknown as Readonly<Record<string, BlockDef>>,
  pageBlockTypes: PAGE_BLOCK_TYPES,
  limits: SITE_DOC_LIMITS,
  isBlockType: isSiteBlockType,
  newSection: (type, id) => newSection(type as SiteBlockType, id) as SiteSection,
  parseSection,
  parsePageDoc,
  missingRequired: (section, lang) => missingRequired(section as SiteSection, lang),
};
