/**
 * Q3 (Phase 3 QA): a center with a PUBLISHED website, built through the real API exactly as the builder does it
 * (docs/SAAS-DESIGN.md §6; docs/CONTRACTS.md «Phase 3»). Used by e2e/center-site*.spec.ts, and — through the manifest
 * e2e/center-site-seed.spec.ts writes — by the crawl load test and the Lighthouse / axe / visual scripts.
 *
 * buildCenterSite(): a provisioned center (the starter DRAFTS come with it) + a catalog (subjects, teachers, groups with
 * a weekly schedule, one student with a payment and a results link) + public teacher profiles and courses + the
 * contact details (E.164 phones, WhatsApp, a map, hours) + extra pages (gallery with a video facade, results, news,
 * a custom /p/faq page) + English when asked; every page published, the site switched on and published.
 * setSiteTheme(): «التصميم» → a theme (the save resets its tokens), then «نشر الموقع».
 */
import { expect, request as pwRequest } from '@playwright/test';
import {
  API, CMS_IF_MATCH_HEADER, cmsRevTag, newCenterSection, cairoToday,
  type CenterPageDoc, type CenterPageKind, type CenterSection, type CenterSitePageDto, type CenterSitePageListItem, type CenterSiteSettingsDto,
  type CenterSiteSettingsWrite, type CenterSiteStatus, type CollectPaymentResponse, type L, type Lang, type ReceiptData, type ResultsLinkResponse,
  type ScheduleSlot, type SiteThemeKey, SITE_RENDERER_HEADER,
} from '@ecms/shared';
import { Api, DOOR, centerAt, provisionCenter, runStamp, uniqueMobile, type DoorCenter } from './door.js';
import { png } from './png.js';

/**
 * Whether the door runs the centers in Phase 3's state (`ECMS_CENTER=center_site`): a center host's `/` is answered
 * by ecms-site (its fail-open answer carries X-ECMS-Renderer), not by Caddy's SPA as in Release 0 (`center`). The door
 * runs production's state by default: `center_site` since 2026-10-11 (docs/OPS.md §4.7).
 */
export async function centerSiteDoor(): Promise<boolean> {
  const ctx = await pwRequest.newContext();
  try {
    const res = await ctx.get(`${centerAt('q3-mode-check')}/`, { maxRedirects: 0, failOnStatusCode: false });
    return res.headers()[SITE_RENDERER_HEADER.toLowerCase()] !== undefined;
  } finally {
    await ctx.dispose();
  }
}
export const CENTER_SITE_DOOR_HINT = `the door at ${DOOR.url} runs the centers in Release 0's state: start it with ECMS_CENTER=center_site e2e/helpers/stack.sh up (docs/QA.md §6)`;

export const THEMES = ['signal', 'academic', 'fresh', 'minimal'] as const satisfies readonly SiteThemeKey[];

/** The center's contact phones as A5 stores them (E.164) and as an Egyptian visitor reads them. */
export const SITE_PHONES = [
  { e164: '+201012345678', shown: '010 1234 5678' },
  { e164: '+20223456789', shown: '02 2345 6789' },
] as const;

const l = (ar: string, en: string): L => ({ ar, en });

export interface CenterSite {
  center: DoorCenter;
  api: Api;
  english: boolean;
  /** every published page (fixed kinds + the custom one) with its Arabic path */
  pages: { id: number; kind: CenterPageKind; path: string }[];
  /** the public course and teacher slugs (`/courses/<slug>`, `/teachers/<slug>`) */
  courses: string[];
  teachers: string[];
  /** SPA public links of the center (the receipt and the results page) */
  receiptToken: string;
  resultsToken: string;
  paymentId: number;
  studentId: number;
}

/** The Arabic path of a published page (`/p/<slug>` for a custom page). */
export const pagePath = (p: { kind: CenterPageKind; slug: string }): string =>
  p.kind === 'home' ? '/' : p.kind === 'custom' ? `/p/${p.slug}` : `/${p.kind}`;

/** Every SITE_PATHS page of a site in a language (the pages, then one course and one teacher view). */
export function sitePaths(site: Pick<CenterSite, 'pages' | 'courses' | 'teachers'>, lang: Lang): string[] {
  const paths = [...site.pages.map((p) => p.path), ...site.courses.slice(0, 2).map((s) => `/courses/${s}`), ...site.teachers.slice(0, 2).map((s) => `/teachers/${s}`)];
  return lang === 'ar' ? paths : paths.map((p) => (p === '/' ? '/en' : `/en${p}`));
}

function section<T extends CenterSection['type']>(type: T, data: Record<string, unknown>, variant?: string): CenterSection {
  const s = newCenterSection(type);
  return { ...s, ...(variant ? { variant } : {}), data: { ...s.data, ...data } } as CenterSection;
}

/** A soft two-colour gradient PNG (a gallery photo stand-in; ≤ 640 px wide: no WebP variant is required). */
function photo(seed: number): Buffer {
  const base = ([[38, 84, 124], [233, 150, 58], [32, 133, 116], [120, 70, 150]] as const)[seed % 4]!;
  return png(600, 400, (x, y) => {
    const t = (x / 600) * 0.6 + (y / 400) * 0.4;
    return [Math.round(base[0] * (1 - t) + 245 * t), Math.round(base[1] * (1 - t) + 240 * t), Math.round(base[2] * (1 - t) + 230 * t), 255] as const;
  });
}

/** PUT the site settings (If-Match: the current draftRev). */
export async function putSettings(api: Api, write: CenterSiteSettingsWrite): Promise<CenterSiteSettingsDto> {
  const cur = await api.get<CenterSiteSettingsDto>(API.website.settings);
  return api.put<CenterSiteSettingsDto>(API.website.settings, write, { [CMS_IF_MATCH_HEADER]: cmsRevTag(cur.draftRev) });
}

/** Save a page's draft (and its languages), then publish it. */
export async function savePublishPage(api: Api, id: number, edit: (d: CenterSitePageDto) => Partial<{ draft: CenterPageDoc; langs: Lang[]; title: L }>): Promise<void> {
  const cur = await api.get<CenterSitePageDto>(API.website.pageDraft(id));
  const change = edit(cur);
  const saved = await api.put<{ draftRev: number }>(API.website.pageDraft(id), { draft: change.draft ?? cur.draft, langs: change.langs ?? cur.langs, ...(change.title ? { title: change.title } : {}) },
    { [CMS_IF_MATCH_HEADER]: cmsRevTag(cur.draftRev) });
  await api.post(API.website.pagePublish(id), { draftRev: saved.draftRev });
}

/** «نشر الموقع» and wait until the status says published. */
export async function publishSite(api: Api): Promise<CenterSiteStatus> {
  await api.post(API.website.publish, {});
  let status: CenterSiteStatus | undefined;
  await expect.poll(async () => (status = await api.get<CenterSiteStatus>(API.website.status)).published, { timeout: 15_000 }).toBe(true);
  return status!;
}

/** «التصميم» → `theme` (its own tokens), then «نشر الموقع». */
export async function setSiteTheme(api: Api, theme: SiteThemeKey): Promise<void> {
  await putSettings(api, { themeKey: theme });
  await publishSite(api);
}

export interface BuildOptions {
  nameAr?: string;
  nameEn?: string;
  theme?: SiteThemeKey;
  english?: boolean;
  /** gallery / results / news / custom pages and media (false: the starter pages only) */
  rich?: boolean;
  platform?: string;
  slug?: string;
}

/** A center with a published website (see the header). */
export async function buildCenterSite(owner: Api, opts: BuildOptions = {}): Promise<CenterSite> {
  const english = opts.english ?? true;
  const rich = opts.rich ?? true;
  const center = await provisionCenter(owner, { nameAr: opts.nameAr ?? 'مركز المستقبل التعليمي', nameEn: opts.nameEn ?? 'Al-Mostaqbal Learning Center', platform: opts.platform, slug: opts.slug });
  const api = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  const create = (model: string, values: Record<string, unknown>) => api.post<{ id: number }>(API.m(model), values);

  // the catalog: subjects, teachers, groups with a weekly schedule
  const grades = (await api.search('grade', { fields: ['nameAr'], order: 'sequence asc', limit: 40 })).records;
  const grade = (i: number) => grades[Math.min(grades.length - 1, grades.length - 1 - i)]!;
  const plan = (await api.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]
    ?? await create('payment-plan', { nameAr: 'اشتراك شهري', type: 'monthly', amount: 350 });
  const subjects = [];
  for (const [ar, en] of [['الرياضيات', 'Mathematics'], ['الفيزياء', 'Physics'], ['اللغة الإنجليزية', 'English']] as const) {
    subjects.push(await create('subject', { nameAr: ar, nameEn: en }));
  }
  const teacherDefs = [
    { nameAr: 'أحمد سامي', en: 'Ahmed Samy', headline: l('مدرس الرياضيات للمرحلة الثانوية', 'Secondary mathematics teacher'), years: 12 },
    { nameAr: 'منى عبد الله', en: 'Mona Abdallah', headline: l('مدرسة الفيزياء', 'Physics teacher'), years: 9 },
    { nameAr: 'كريم فؤاد', en: 'Karim Fouad', headline: l('مدرس اللغة الإنجليزية', 'English teacher'), years: 7 },
  ];
  const teacherIds: number[] = [];
  for (const t of teacherDefs) teacherIds.push((await create('teacher', { nameAr: t.nameAr, phone: uniqueMobile().local, title: 'mr' })).id);
  const slots = (days: number[], start: string, end: string): ScheduleSlot[] => days.map((day) => ({ day, start, end }));
  const groupDefs = [
    { name: 'رياضيات الثالث الثانوي', subject: 0, teacher: 0, grade: 0, schedule: slots([6, 2], '16:00', '18:00'), title: l('الرياضيات — الثالث الثانوي', 'Mathematics — Grade 12') },
    { name: 'فيزياء الثاني الثانوي', subject: 1, teacher: 1, grade: 1, schedule: slots([0, 3], '17:00', '19:00'), title: l('الفيزياء — الثاني الثانوي', 'Physics — Grade 11') },
    { name: 'إنجليزي الثالث الإعدادي', subject: 2, teacher: 2, grade: 3, schedule: slots([1, 4], '15:00', '16:30'), title: l('اللغة الإنجليزية — الثالث الإعدادي', 'English — Grade 9') },
    { name: 'رياضيات الثاني الثانوي', subject: 0, teacher: 0, grade: 1, schedule: slots([5], '10:00', '12:00'), title: l('الرياضيات — الثاني الثانوي', 'Mathematics — Grade 11') },
  ];
  const groupIds: number[] = [];
  for (const g of groupDefs) {
    groupIds.push((await create('group', {
      name: g.name, subjectId: subjects[g.subject]!.id, teacherId: teacherIds[g.teacher], gradeId: grade(g.grade).id, defaultPlanId: plan.id,
      capacity: 30, startDate: cairoToday(), schedule: g.schedule,
    })).id);
  }
  // a student with a payment (the receipt link /r/<token>) and a results link (/s/<token>)
  const student = await create('student', { nameAr: 'نورهان سامح الشافعي', gradeId: grade(0).id });
  await api.post(API.groups.enroll(groupIds[0]!), { studentIds: [student.id] });
  const paid = await api.post<CollectPaymentResponse>(API.billing.collect, { studentId: student.id, amount: 350, method: 'cash' });
  const receipt = await api.get<ReceiptData>(API.billing.receipt(paid.paymentId));
  const results = await api.post<ResultsLinkResponse>(API.marks.regenerateLink(student.id));

  // the public side: teacher profiles and courses
  const stamp = runStamp().slice(-4);
  const teachers: string[] = [];
  for (const [i, t] of teacherDefs.entries()) {
    const slug = `${t.en.toLowerCase().replace(/\s+/g, '-')}-${stamp}`;
    await api.put(API.website.teacher(teacherIds[i]!), {
      visible: true, slug, displayName: l(`أ. ${t.nameAr}`, `Mr. ${t.en}`), headline: t.headline,
      bio: l(`خبرة ${t.years} عامًا في التدريس، ومتابعة مستمرة لمستوى كل طالب.`, `${t.years} years of teaching, with close follow-up of every student.`),
      qualifications: [l('بكالوريوس التربية', 'B.Ed.')], yearsExperience: t.years,
    });
    teachers.push(slug);
  }
  const courses: string[] = [];
  for (const [i, g] of groupDefs.entries()) {
    const slug = `course-${i + 1}-${stamp}`;
    await api.put(API.website.group(groupIds[i]!), {
      visible: true, slug, title: g.title,
      description: l('شرح منظم للمنهج مع تدريبات أسبوعية واختبارات دورية.', 'A structured course with weekly practice and regular tests.'),
      showFee: i === 0 ? true : null,
    });
    courses.push(slug);
  }

  // the settings: on, the languages, the contact details (E.164 phones as stored), the map, social links
  await putSettings(api, {
    enabled: true,
    ...(opts.theme ? { themeKey: opts.theme } : {}),
    langs: english ? ['ar', 'en'] : ['ar'],
    contact: {
      address: l('12 شارع التحرير، الدقي، الجيزة', '12 El-Tahrir St., Dokki, Giza'),
      phones: SITE_PHONES.map((p) => p.e164),
      whatsapp: SITE_PHONES[0].e164,
      email: 'info@example.com',
      map: { lat: 30.0384, lng: 31.2113, url: 'https://maps.google.com/?q=30.0384,31.2113' },
      hours: l('يوميًا من 10 صباحًا إلى 9 مساءً عدا الجمعة', 'Daily 10 am – 9 pm, except Friday'),
    },
    social: { facebook: 'https://www.facebook.com/example', instagram: null, youtube: 'https://www.youtube.com/@example', tiktok: null, x: null },
    footer: { text: l('مركز تعليمي لطلاب المرحلتين الإعدادية والثانوية.', 'A learning center for preparatory and secondary students.'), links: [] },
  });

  // extra pages (gallery with a video facade, results, news, a custom page)
  if (rich) {
    const media = [];
    for (let i = 0; i < 4; i++) {
      media.push(await api.upload<{ id: number }>(API.website.media, {
        original: { name: `photo-${i + 1}.png`, mimeType: 'image/png', buffer: photo(i) },
        meta: JSON.stringify({ alt: l(`صورة من أنشطة المركز ${i + 1}`, `A center activity ${i + 1}`) }),
      }));
    }
    const poster = await api.upload<{ id: number }>(API.website.media, {
      original: { name: 'tour-poster.png', mimeType: 'image/png', buffer: photo(5) },
      meta: JSON.stringify({ alt: l('جولة في المركز', 'A tour of the center') }),
    });
    const created = async (kind: CenterPageKind, title: L, slug?: string) =>
      (await api.post<CenterSitePageDto>(API.website.pages, { kind, title, ...(slug ? { slug } : {}) })).id;
    const gallery = await created('gallery', l('معرض الصور', 'Gallery'));
    const resultsPage = await created('results', l('النتائج', 'Results'));
    const news = await created('news', l('الأخبار', 'News'));
    const faq = await created('custom', l('الأسئلة الشائعة', 'FAQ'), 'faq');
    const docs: Record<number, CenterSection[]> = {
      [gallery]: [
        section('gallery', { title: l('من أنشطة المركز', 'Life at the center'), images: media.map((m, i) => ({ media: { mediaId: m.id, alt: l(`صورة من أنشطة المركز ${i + 1}`, `A center activity ${i + 1}`) }, caption: l(`نشاط ${i + 1}`, `Activity ${i + 1}`) })) }),
        section('video', { youtubeId: 'dQw4w9WgXcQ', title: l('جولة في المركز', 'A tour of the center'), poster: { mediaId: poster.id, alt: l('جولة في المركز', 'A tour of the center') } }),
      ],
      [resultsPage]: [
        section('stats', { title: l('أرقامنا', 'Our numbers'), items: [
          { value: '15', prefix: l('', ''), suffix: l(' عامًا', ' years'), label: l('من الخبرة', 'of experience') },
          { value: '1200', prefix: l('', ''), suffix: l('+', '+'), label: l('طالب سنويًا', 'students a year') },
          { value: '98.5', prefix: l('', ''), suffix: l('%', '%'), label: l('نسبة النجاح', 'pass rate') },
        ] }),
        section('achievements', { title: l('إنجازات طلابنا', 'Our students’ achievements'), items: [
          { title: l('المركز الأول على المحافظة', 'First in the governorate'), text: l('في امتحانات الشهادة الإعدادية', 'In the preparatory certificate'), studentName: l('', ''), year: '2026', photo: null, guardianConsent: false, consentStamp: null },
        ] }),
        section('testimonials', { title: l('آراء أولياء الأمور', 'What parents say'), items: [
          { quote: l('متابعة ممتازة وتواصل مستمر مع ولي الأمر.', 'Excellent follow-up and regular contact with parents.'), name: l('أم يوسف', 'Youssef’s mother'), who: 'guardian', role: l('ولي أمر طالب بالصف الثالث الثانوي', 'Parent of a grade 12 student'), photo: null, guardianConsent: false, consentStamp: null },
        ] }),
      ],
      [news]: [
        section('news', { title: l('أخبار المركز', 'News'), items: [
          { date: '2026-09-20', title: l('بدء التسجيل للعام الدراسي الجديد', 'Registration for the new year is open'), text: l('يسعدنا استقبال طلابنا للعام الدراسي 2026/2027.', 'We welcome our students for 2026/2027.'), media: null, link: null },
        ] }),
      ],
      [faq]: [
        section('faq', { title: l('الأسئلة الشائعة', 'Frequently asked questions'), jsonLd: true, items: [
          { q: l('كيف أسجل في مجموعة؟', 'How do I register?'), a: l('املأ نموذج التسجيل، وسيتواصل معك المركز.', 'Fill in the registration form; the center will contact you.') },
          { q: l('هل توجد مجموعات للمرحلة الإعدادية؟', 'Are there preparatory groups?'), a: l('نعم، للصفوف من الأول إلى الثالث الإعدادي.', 'Yes, for grades 7 to 9.') },
        ] }),
        section('rich-text', { body: l('**مواعيد العمل:** يوميًا عدا الجمعة.', '**Opening hours:** daily except Friday.') }),
      ],
    };
    for (const [id, sections] of Object.entries(docs)) {
      await savePublishPage(api, Number(id), (cur) => ({ draft: { ...cur.draft, sections }, langs: english ? ['ar', 'en'] : ['ar'] }));
    }
  }

  // the starter pages (made at provisioning): their languages, then publish every page
  const list = await api.get<CenterSitePageListItem[]>(API.website.pages);
  for (const p of list) {
    if (p.publishedVersionId !== null && (!english || p.langs.includes('en'))) continue;
    await savePublishPage(api, p.id, (cur) => ({ langs: english ? ['ar', 'en'] : ['ar'], draft: cur.draft }));
  }
  await publishSite(api);
  const pages = (await api.get<CenterSitePageListItem[]>(API.website.pages)).map((p) => ({ id: p.id, kind: p.kind, path: pagePath(p) }));
  return {
    center, api, english, pages, courses, teachers,
    receiptToken: new URL(receipt.publicUrl).pathname.split('/r/')[1]!, resultsToken: new URL(results.resultsUrl).pathname.split('/s/')[1]!,
    paymentId: paid.paymentId, studentId: student.id,
  };
}
