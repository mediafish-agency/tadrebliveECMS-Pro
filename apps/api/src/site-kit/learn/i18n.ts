/**
 * L-S1 — the chrome texts of the public learning pages (`/learn`, `/learn/<slug>`; docs/PHASE9-LMS-PLAN.md §9.3).
 * Egyptian MSA (docs/ARABIC-STYLE.md): «المقرر» for a course of «التعلّم» (the center's «المجموعات الدراسية» are its
 * classes), imperatives only in the two public CTAs (rule 12), counts as «label: {{n}}» except where a sentence has to
 * count (rule 10: the tamyeez per arCountForm). Every claim is one of docs/design/copy/learning/claims.md's P1 lines or
 * a plain description of what these pages do (the YouTube frame — Phase 9b: any platform's — loads only on a click:
 * site.js's facades; the facade names the platform and the host before the click). Numbers are
 * never written here: they go through num() / numText() where they are rendered.
 */
import { countForm, type CountForm, type L, type Lang } from '@ecms/shared';
import { fill } from '../i18n.js';
import type { LearnLessonKind } from './model.js';

const l = (ar: string, en: string): L => ({ ar, en });

export const LT = {
  catalogTitle: l('التعلّم الإلكتروني', 'Online learning'),
  catalogLead: l('مقررات ودروس واختبارات إلكترونية في بوابة المركز، من الهاتف أو الكمبيوتر.', 'Courses, lessons and online quizzes in the center’s portal, on a phone or a computer.'),
  catalogLabel: l('مقررات التعلّم الإلكتروني', 'Online courses'),
  /** «تعرض هذه الصفحة أحدث المقررات: 60 من 75.» */
  catalogMore: l('تعرض هذه الصفحة أحدث المقررات: {{shown}} من {{total}}.', 'This page shows the newest courses: {{shown}} of {{total}}.'),
  start: l('ابدأ التعلّم', 'Start learning'),
  startNote: l('لطلاب المركز: الدخول من بوابة المركز.', 'For the center’s students: sign in through the center’s portal.'),
  ask: l('استفسر عن الاشتراك', 'Ask about enrolling'),
  askAbout: l('استفسار عن الاشتراك في مقرر', 'A question about enrolling in a course'),
  details: l('التفاصيل', 'Details'),
  courseDetails: l('تفاصيل المقرر: {{title}}', 'Course details: {{title}}'),
  aboutCourse: l('عن المقرر', 'About the course'),
  outline: l('محتوى المقرر', 'Course content'),
  previews: l('معاينة مجانية', 'Free preview'),
  previewOf: l('معاينة مجانية: {{title}}', 'Free preview: {{title}}'),
  freeBadge: l('معاينة مجانية', 'Free preview'),
  youtubeNote: l('يُحمَّل الفيديو من YouTube بعد الضغط فقط.', 'The video loads from YouTube only after you click.'),
  playVideo: l('تشغيل الفيديو: {{title}}', 'Play the video: {{title}}'),
  /** Phase 9b: a preview from another platform — the facade names the platform and where the player comes from */
  playAudio: l('تشغيل المقطع الصوتي: {{title}}', 'Play the audio: {{title}}'),
  openSlides: l('عرض الشرائح: {{title}}', 'Show the slides: {{title}}'),
  embedFrom: l('يُعرض من: {{host}}', 'Shown from: {{host}}'),
  embedNoteVideo: l('يُحمَّل الفيديو من {{platform}} بعد الضغط فقط.', 'The video loads from {{platform}} only after you click.'),
  embedNoteAudio: l('يُحمَّل المقطع الصوتي من {{platform}} بعد الضغط فقط.', 'The audio loads from {{platform}} only after you click.'),
  embedNoteSlides: l('تُحمَّل الشرائح من {{platform}} بعد الضغط فقط.', 'The slides load from {{platform}} only after you click.'),
  /** security review #12: a page of any other website — the line under its frame (the SPA's LRN_EMBED_TEXT.external) */
  embedExternal: l('موقع خارجي: لا تكتب فيه رقم المحمول أو أي كلمة مرور.', 'An outside website: do not type a phone number or any password into it.'),
  subject: l('المادة', 'Subject'),
  grade: l('الصف الدراسي', 'Grade'),
  teacher: l('المدرس', 'Teacher'),
  lessons: l('عدد الدروس', 'Lessons'),
  duration: l('المدة الإجمالية', 'Total length'),
  price: l('السعر', 'Price'),
  unit: l('الوحدة', 'Unit'),
} as const;

export type LearnTextKey = keyof typeof LT;

/** A text in `lang` with `{{name}}` placeholders filled (values are plain strings: escaped where rendered). */
export const lt2 = (key: LearnTextKey, lang: Lang, vars: Readonly<Record<string, string | number>> = {}): string => fill(LT[key][lang], vars);

export const KIND_LABELS: Readonly<Record<LearnLessonKind, L>> = {
  video: l('فيديو', 'Video'),
  youtube: l('فيديو YouTube', 'YouTube video'),
  text: l('درس نصي', 'Text lesson'),
  pdf: l('ملف PDF', 'PDF'),
  quiz: l('اختبار إلكتروني', 'Online quiz'),
  /** Phase 9b: a lesson from another platform (its wording: the player-embeds group's) */
  embed: l('فيديو من منصة أخرى', 'Video from another platform'),
};

export const KIND_ICONS: Readonly<Record<LearnLessonKind, string>> = {
  video: 'video', youtube: 'circle-play', text: 'file-text', pdf: 'book', quiz: 'list-checks', embed: 'circle-play',
};

/** Counted nouns (rule 10: a sentence that counts), one wording per arCountForm() form; `{{n}}` is the number. */
export const LEARN_COUNTED: Record<'moreLessons' | 'hours' | 'minutes', Record<Lang, Record<CountForm, string>>> = {
  /** the outline of a unit cut by the budget: «و{{n}} درسًا آخر» (§9.3) */
  moreLessons: {
    ar: { one: 'ودرس آخر', two: 'ودرسان آخران', few: 'و{{n}} دروس أخرى', many: 'و{{n}} درسًا آخر', other: 'و{{n}} درس آخر' },
    en: { one: 'and {{n}} more lesson', two: 'and {{n}} more lessons', few: 'and {{n}} more lessons', many: 'and {{n}} more lessons', other: 'and {{n}} more lessons' },
  },
  hours: {
    ar: { one: 'ساعة واحدة', two: 'ساعتان', few: '{{n}} ساعات', many: '{{n}} ساعة', other: '{{n}} ساعة' },
    en: { one: '{{n}} h', two: '{{n}} h', few: '{{n}} h', many: '{{n}} h', other: '{{n}} h' },
  },
  minutes: {
    ar: { one: 'دقيقة واحدة', two: 'دقيقتان', few: '{{n}} دقائق', many: '{{n}} دقيقة', other: '{{n}} دقيقة' },
    en: { one: '{{n}} min', two: '{{n}} min', few: '{{n}} min', many: '{{n}} min', other: '{{n}} min' },
  },
};

/** The wording of a counted noun for n (the number still `{{n}}`, for the caller to isolate). */
export const counted = (kind: keyof typeof LEARN_COUNTED, n: number, lang: Lang): string => LEARN_COUNTED[kind][lang][countForm(n, lang)];
