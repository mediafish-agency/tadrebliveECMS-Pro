/**
 * L-S1 — the demo learning catalog of the site specs: «مركز النور التعليمي»'s public courses (center-fixtures.ts's
 * center), as cms/center/public-learn.ts writes them into `CenterSitePayload.learn`: math (KaTeX in the description and
 * a text preview, an image, a table, a YouTube preview), chemistry (mhchem, an outline cut by the budget), physics (no
 * description, no cover), and 2 courses left out (`more`). Images are content-addressed `/files/t<id>/lrn/…` variants.
 * Arabic is Egyptian MSA.
 */
import type { CenterSitePayload, LrnDoc, PublicLearnCatalog, PublicLearnCourse } from '@ecms/shared';
import { TENANT_ID, demoPayload, l } from './center-fixtures.js';

/** A learning image variant path of media `id` at width `w` (content-addressed like media.service.ts writes it). */
export const lrnImage = (tenantId: number, id: number, w: number): string => {
  const sha = id.toString(16).padStart(2, '0').repeat(32);
  return `/files/t${tenantId}/lrn/${sha.slice(0, 2)}/${sha}-${w}.webp`;
};

const doc = (...content: LrnDoc['content']): LrnDoc => ({ type: 'doc', schemaVersion: 1, content });
const p = (...content: NonNullable<Extract<LrnDoc['content'][number], { type: 'paragraph' }>['content']>) => ({ type: 'paragraph' as const, content });
const t = (text: string) => ({ type: 'text' as const, text });

export const MATH_DESCRIPTION: LrnDoc = doc(
  { type: 'heading', attrs: { level: 2 }, content: [t('ماذا ستتعلم؟')] },
  p(t('نبدأ بمعادلة الدائرة '), { type: 'inlineMath', attrs: { latex: 'x^2 + y^2 = r^2' } }, t(' ثم التكامل المحدد.')),
  { type: 'blockMath', attrs: { latex: '\\int_0^1 x^2\\,dx = \\frac{1}{3}' } },
  { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('التفاضل وتطبيقاته'))] }, { type: 'listItem', content: [p(t('التكامل والمساحات'))] }] },
  { type: 'image', attrs: { mediaId: 11, alt: 'رسم بياني لمنحنى الدالة', width: 75, caption: 'منحنى الدالة التربيعية' } },
  { type: 'table', content: [
    { type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('الوحدة'))] }, { type: 'tableHeader', content: [p(t('عدد الحصص'))] }] },
    { type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('التفاضل'))] }, { type: 'tableCell', content: [p(t('12'))] }] },
  ] },
  p({ type: 'text', text: 'المصدر: ', marks: [{ type: 'bold' }] }, { type: 'text', text: 'كتاب الوزارة', marks: [{ type: 'link', attrs: { href: 'https://moe.gov.eg/books' } }] }),
);

const MATH_PREVIEW: LrnDoc = doc(p(t('مثال محلول: إذا كان '), { type: 'inlineMath', attrs: { latex: 'f(x) = 3x^2' } }, t(' فإن '), { type: 'inlineMath', attrs: { latex: "f'(x) = 6x" } }, t('.')));

const CHEM_DESCRIPTION: LrnDoc = doc(
  p(t('احتراق الهيدروجين: '), { type: 'chem', attrs: { ce: '2H2 + O2 -> 2H2O' } }),
  { type: 'chemBlock', attrs: { ce: 'CH4 + 2O2 -> CO2 + 2H2O' } },
);

export const YOUTUBE_ID = 'dQw4w9WgXcQ';

const lesson = (title: string, kind: PublicLearnCourse['outline'][number]['lessons'][number]['kind'], durationSec: number | null, preview: number | null = null) => ({ title: l(title, ''), kind, durationSec, preview });

export function demoLearnCourses(tenantId = TENANT_ID): PublicLearnCourse[] {
  return [
    {
      slug: 'math-sec3-online', title: l('الرياضيات البحتة أونلاين – الثالث الثانوي', 'Pure Mathematics online – Secondary 3'),
      summary: l('شرح كامل للتفاضل والتكامل مع اختبارات بعد كل وحدة.', 'Calculus in full, with a quiz after every unit.'),
      description: MATH_DESCRIPTION,
      teacher: { displayName: l('أ. أحمد عبد الرحمن', 'Mr Ahmed Abdelrahman'), slug: 'ahmed-abdelrahman' },
      grade: { id: 3, name: l('الثالث الثانوي', 'Secondary 3') }, subject: { id: 1, name: l('الرياضيات', 'Mathematics') },
      coverMediaId: 10, lessonCount: 5, durationSec: 2 * 3600 + 15 * 60, priceText: l('350 ج.م شهريًا', 'EGP 350 a month'),
      outline: [
        { title: l('التفاضل', 'Differentiation'), lessons: [lesson('مقدمة في المشتقات', 'text', 900, 0), lesson('شرح المشتقة بالفيديو', 'youtube', 1800, 1), lesson('ملخص الوحدة', 'pdf', null)], more: 0 },
        { title: l('', ''), lessons: [lesson('اختبار الوحدة الأولى', 'quiz', 1200), lesson('التكامل المحدد', 'video', 4200)], more: 0 },
      ],
      previews: [
        { kind: 'text', title: l('مقدمة في المشتقات', ''), body: MATH_PREVIEW },
        { kind: 'youtube', title: l('شرح المشتقة بالفيديو', ''), youtubeId: YOUTUBE_ID },
      ],
    },
    {
      slug: 'chem-sec2-online', title: l('الكيمياء أونلاين – الثاني الثانوي', ''),
      summary: l('', ''), description: CHEM_DESCRIPTION, teacher: { displayName: l('أ. محمود حسن', 'Mr Mahmoud Hassan'), slug: null },
      grade: { id: 2, name: l('الثاني الثانوي', 'Secondary 2') }, subject: { id: 3, name: l('الكيمياء', 'Chemistry') },
      coverMediaId: null, lessonCount: 125, durationSec: 59, priceText: null,
      outline: [{ title: l('الكيمياء العضوية', ''), lessons: [lesson('الألكانات', 'text', 59)], more: 5 }],
      previews: [],
    },
    {
      slug: 'physics-sec1-online', title: l('الفيزياء – الأول الثانوي', 'Physics – Secondary 1'), summary: l('مراجعة سريعة.', 'A quick revision.'),
      description: null, teacher: null, grade: null, subject: null, coverMediaId: null, lessonCount: 1, durationSec: 0, priceText: null,
      outline: [{ title: l('الحركة', 'Motion'), lessons: [lesson('السرعة والعجلة', 'pdf', null)], more: 0 }], previews: [],
    },
  ];
}

export function demoLearn(tenantId = TENANT_ID): PublicLearnCatalog {
  return {
    courses: demoLearnCourses(tenantId), more: 2, math: true,
    docMedia: {
      10: [{ w: 640, path: lrnImage(tenantId, 10, 640) }, { w: 1280, path: lrnImage(tenantId, 10, 1280) }],
      11: [{ w: 640, path: lrnImage(tenantId, 11, 640) }],
    },
  };
}

/** The demo payload with the learn catalog (as the snapshot builder adds it last). */
export function demoLearnPayload(o: Parameters<typeof demoPayload>[0] = {}): CenterSitePayload {
  const payload = demoPayload(o);
  return { ...payload, learn: demoLearn(payload.tenantId) };
}
