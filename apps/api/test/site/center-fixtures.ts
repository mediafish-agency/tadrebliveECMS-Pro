/**
 * The demo center site of the S2 specs and visual checks: «مركز النور التعليمي» (the example center of the design docs,
 * never a real customer), a published snapshot (`CenterSitePayload` v1) as A5 writes it — every fixed page, a custom
 * page, EVERY center block in EVERY layout, a public catalog of Egyptian secondary / preparatory groups, teachers,
 * consented achievements and testimonials, contact with a map, English on. Built through the shared schemas
 * (newCenterSection + parseCenterPageDoc), exactly as the builder stores a page. Arabic is Egyptian MSA.
 */
import {
  CENTER_BLOCK_TYPES, CENTER_BLOCKS, DEFAULT_CENTER_SITE_SETTINGS, emptySeo, newCenterSection, parseCenterPageDoc, resolveCenterTheme,
  type BlockDef, type CenterBlockType, type CenterPageDoc, type CenterPageKind, type CenterSection, type CenterSiteMediaView, type CenterSitePageView,
  type CenterSitePayload, type L, type PublicCourse, type PublicTeacher, type SiteThemeKey,
} from '@ecms/shared';

export const l = (ar: string, en: string): L => ({ ar, en });
export const TENANT_ID = 7;
export const SLUG = 'nour';
export const ORIGIN = 'https://nour.ecms.tadreb.live';
const STAMP = { at: '2026-10-01T09:00:00Z', by: 1 };

/** Media ids 1–9: hero, about, cover images, gallery shots (the files: /files/t7/site/<name>-<w>.webp). */
export const MEDIA_FILES: { id: number; name: string; w: number; h: number; alt: L }[] = [
  { id: 1, name: 'hero', w: 1600, h: 1200, alt: l('طلاب في قاعة الدراسة بمركز النور', 'Students in a classroom at Al Nour') },
  { id: 2, name: 'about', w: 1600, h: 1200, alt: l('قاعة دراسة مجهزة', 'An equipped classroom') },
  { id: 3, name: 'math', w: 1200, h: 800, alt: l('سبورة عليها معادلات', 'A whiteboard with equations') },
  { id: 4, name: 'physics', w: 1200, h: 800, alt: l('أدوات معمل الفيزياء', 'Physics lab tools') },
  { id: 5, name: 'chem', w: 1200, h: 800, alt: l('أدوات معمل الكيمياء', 'Chemistry lab tools') },
  { id: 6, name: 'g1', w: 1200, h: 900, alt: l('حفل تكريم المتفوقين', 'The top students’ ceremony') },
  { id: 7, name: 'g2', w: 900, h: 1200, alt: l('مكتبة المركز', 'The center’s library') },
  { id: 8, name: 'g3', w: 1200, h: 800, alt: l('قاعة المراجعات النهائية', 'The final-revision hall') },
  { id: 9, name: 'g4', w: 1200, h: 900, alt: l('ركن القراءة', 'The reading corner') },
];

export function demoMedia(tenantId = TENANT_ID): CenterSiteMediaView[] {
  return MEDIA_FILES.map((f) => {
    const widths = [640, 1280].filter((w) => w <= f.w);
    return {
      id: f.id, mime: 'image/webp', width: f.w, height: f.h,
      variants: widths.map((w) => ({ w, h: Math.round((w * f.h) / f.w), path: `/files/t${tenantId}/site/${f.name}-${w}.webp`, sha256: `${f.name}${w}`, bytes: 1000 })),
      ogVariant: { w: 1200, h: 630, path: `/files/t${tenantId}/site/${f.name}-og.jpg`, sha256: `${f.name}og`, bytes: 1000 },
      alt: f.alt, focal: null,
    } as CenterSiteMediaView;
  });
}

/* ------------------------------------------------------------------ the catalog */

const G = {
  prep3: { id: 23, name: l('الثالث الإعدادي', 'Preparatory 3'), sequence: 23 },
  sec1: { id: 31, name: l('الأول الثانوي', 'Secondary 1'), sequence: 31 },
  sec2: { id: 32, name: l('الثاني الثانوي', 'Secondary 2'), sequence: 32 },
  sec3: { id: 33, name: l('الثالث الثانوي', 'Secondary 3'), sequence: 33 },
};
const S = {
  math: { id: 1, name: l('الرياضيات', 'Mathematics') },
  physics: { id: 2, name: l('الفيزياء', 'Physics') },
  chem: { id: 3, name: l('الكيمياء', 'Chemistry') },
  english: { id: 4, name: l('اللغة الإنجليزية', 'English') },
  arabic: { id: 5, name: l('اللغة العربية', 'Arabic') },
  bio: { id: 6, name: l('الأحياء', 'Biology') },
};
const T = {
  ahmed: { displayName: l('أ. أحمد عبد الرحمن', 'Mr Ahmed Abdelrahman'), title: l('أ.', 'Mr'), slug: 'ahmed-abdelrahman' },
  mona: { displayName: l('أ. منى السيد', 'Ms Mona Elsayed'), title: l('أ.', 'Ms'), slug: 'mona-elsayed' },
  mahmoud: { displayName: l('أ. محمود حسن', 'Mr Mahmoud Hassan'), title: l('أ.', 'Mr'), slug: 'mahmoud-hassan' },
  sara: { displayName: l('أ. سارة علي', 'Ms Sara Ali'), title: l('أ.', 'Ms'), slug: 'sara-ali' },
  khaled: { displayName: l('أ. خالد يوسف', 'Mr Khaled Youssef'), title: l('أ.', 'Mr'), slug: null },
};

export function demoCourses(): PublicCourse[] {
  const c = (o: Partial<PublicCourse> & Pick<PublicCourse, 'slug' | 'title' | 'subject' | 'grade' | 'teacher' | 'schedule'>, sort: number): PublicCourse => ({
    description: l('', ''), audience: 'mixed', startDate: '2026-10-17', fee: null, seats: 'available', coverMediaId: null, sort, ...o,
  });
  return [
    c({
      slug: 'math-sec3', title: l('الرياضيات البحتة – الثالث الثانوي', 'Pure Mathematics – Secondary 3'), subject: S.math, grade: G.sec3, teacher: T.ahmed,
      description: l('شرح كامل لمنهج التفاضل والتكامل والجبر مع حل نماذج الامتحانات السابقة أسبوعيًا، واختبار شهري لقياس المستوى.\n\nتُسلَّم مذكرة الشرح وكراسة التدريبات مع أول حصة.', 'The full calculus and algebra syllabus with weekly past-paper practice and a monthly test.\n\nThe notes and the workbook are handed out in the first session.'),
      schedule: [{ day: 6, start: '16:00', end: '17:30' }, { day: 2, start: '16:00', end: '17:30' }], fee: { amount: 350, type: 'monthly' }, seats: 'limited', coverMediaId: 3,
    }, 1),
    c({
      slug: 'physics-sec3', title: l('الفيزياء – الثالث الثانوي', 'Physics – Secondary 3'), subject: S.physics, grade: G.sec3, teacher: T.mona,
      schedule: [{ day: 0, start: '18:00', end: '19:30' }, { day: 3, start: '18:00', end: '19:30' }], fee: { amount: 80, type: 'per_session' }, coverMediaId: 4,
      description: l('الكهربية والمغناطيسية والفيزياء الحديثة، مع تجارب عملية في معمل المركز.', 'Electricity, magnetism and modern physics, with experiments in the center’s lab.'),
    }, 2),
    c({
      slug: 'chemistry-sec2', title: l('الكيمياء – الثاني الثانوي', 'Chemistry – Secondary 2'), subject: S.chem, grade: G.sec2, teacher: T.mahmoud, audience: 'girls',
      schedule: [{ day: 1, start: '14:30', end: '16:00' }, { day: 4, start: '14:30', end: '16:00' }], fee: { amount: 2700, type: 'installments', installmentsCount: 3 }, coverMediaId: 5,
    }, 3),
    c({
      slug: 'english-prep3', title: l('اللغة الإنجليزية – الثالث الإعدادي', 'English – Preparatory 3'), subject: S.english, grade: G.prep3, teacher: T.sara, audience: 'boys',
      schedule: [{ day: 6, start: '12:00', end: '13:30' }], fee: { amount: 2500, type: 'full_course' },
    }, 4),
    c({
      slug: 'math-sec1', title: l('', ''), subject: S.math, grade: G.sec1, teacher: T.ahmed,
      schedule: [{ day: 0, start: '15:00', end: '16:30' }, { day: 2, start: '18:00', end: '19:30' }], seats: 'available',
    }, 5),
    c({ slug: 'arabic-sec3', title: l('اللغة العربية – الثالث الثانوي', 'Arabic – Secondary 3'), subject: S.arabic, grade: G.sec3, teacher: T.khaled, schedule: [{ day: 1, start: '19:00', end: '20:30' }], seats: 'full' }, 6),
    c({ slug: 'biology-sec2', title: l('الأحياء – الثاني الثانوي', 'Biology – Secondary 2'), subject: S.bio, grade: G.sec2, teacher: T.mona, schedule: [{ day: 5, start: '11:00', end: '12:30' }], seats: null, startDate: '' }, 7),
  ];
}

export function demoTeachers(): PublicTeacher[] {
  return [
    {
      slug: 'ahmed-abdelrahman', displayName: T.ahmed.displayName, headline: l('مدرس أول الرياضيات للمرحلة الثانوية', 'Senior mathematics teacher, secondary school'),
      bio: l('يدرّس الرياضيات منذ أكثر من **15 عامًا**، ويركز على الفهم قبل الحفظ.\n\n- مراجعات أسبوعية\n- اختبار شهري\n- متابعة مع ولي الأمر', 'He has taught mathematics for **15 years**, putting understanding before memorising.\n\n- Weekly reviews\n- A monthly test\n- Follow-up with parents'),
      photoMediaId: null, qualifications: [l('بكالوريوس العلوم والتربية – جامعة عين شمس', 'BSc in Science and Education – Ain Shams University')], yearsExperience: 15,
      subjects: [S.math.name], sort: 1,
    },
    {
      slug: 'mona-elsayed', displayName: T.mona.displayName, headline: l('مدرسة الفيزياء والأحياء', 'Physics and biology teacher'), bio: l('', ''),
      photoMediaId: null, qualifications: [], yearsExperience: 9, subjects: [S.physics.name, S.bio.name], sort: 2,
    },
    {
      slug: 'mahmoud-hassan', displayName: T.mahmoud.displayName, headline: l('مدرس الكيمياء', 'Chemistry teacher'), bio: l('', ''),
      photoMediaId: null, qualifications: [l('ماجستير الكيمياء العضوية', 'MSc in organic chemistry')], yearsExperience: 11, subjects: [S.chem.name], sort: 3,
    },
    {
      slug: 'sara-ali', displayName: T.sara.displayName, headline: l('مدرسة اللغة الإنجليزية للمرحلة الإعدادية', 'English teacher, preparatory school'), bio: l('', ''),
      photoMediaId: null, qualifications: [], yearsExperience: null, subjects: [S.english.name], sort: 4,
    },
  ];
}

/* ------------------------------------------------------------------ sections */

let seq = 0;
const sid = (type: string) => `${type.replace(/[^a-z]/g, '').slice(0, 10)}${String(++seq).padStart(4, '0')}`;
function section<T extends CenterBlockType>(type: T, data: Partial<CenterSection<T>['data']>, over: Partial<CenterSection<T>> = {}): CenterSection<T> {
  const s = newCenterSection(type, sid(type));
  return { ...s, ...over, data: { ...s.data, ...data } } as CenterSection<T>;
}

const link = (ar: string, en: string, href: string) => ({ label: l(ar, en), href });

function docOf(sections: CenterSection[], seo: Partial<CenterPageDoc['seo']> = {}): CenterPageDoc {
  const r = parseCenterPageDoc({ sections, seo: { ...emptySeo(), ...seo } });
  if (!r.success) throw new Error(`demo doc invalid: ${r.error.message}`);
  return r.data;
}

function page(id: number, kind: CenterPageKind, sections: CenterSection[], over: Partial<CenterSitePageView> = {}, seo: Partial<CenterPageDoc['seo']> = {}): CenterSitePageView {
  return {
    id, kind, slug: '', title: l('', ''), nav: { header: false, footer: false, order: id }, langs: ['ar', 'en'], doc: docOf(sections, seo),
    publishedAt: '2026-10-10T12:00:00Z', ...over,
  };
}

export function demoPages(): CenterSitePageView[] {
  seq = 0;
  const hero = section('hero', {
    eyebrow: l('التسجيل مفتوح للعام الدراسي 2026/2027', 'Registration open for 2026/2027'),
    title: l('تفوّق بثقة مع أفضل المدرسين', 'Excel with confidence'),
    subtitle: l('مجموعات صغيرة للمرحلتين الإعدادية والثانوية في الدقي، ومتابعة أسبوعية مع ولي الأمر، واختبارات دورية تقيس المستوى بدقة.', 'Small groups for preparatory and secondary students in Dokki, weekly follow-up with parents and regular tests.'),
    media: { mediaId: 1 },
    badges: [{ icon: 'users', text: l('مجموعات صغيرة', 'Small groups') }, { icon: 'clipboard-check', text: l('اختبار شهري', 'A monthly test') }, { icon: 'message-circle', text: l('متابعة مع ولي الأمر', 'Parent follow-up') }],
  }, { variant: 'split' });
  const stats = section('stats', {
    title: l('', ''),
    items: [
      { value: '15', prefix: l('', ''), suffix: l(' عامًا', ' years'), label: l('من الخبرة في التدريس', 'of teaching experience') },
      { value: '12', prefix: l('', ''), suffix: l('', ''), label: l('مجموعة دراسية هذا العام', 'courses this year') },
      { value: '98', prefix: l('', ''), suffix: l('%', '%'), label: l('نسبة النجاح العام الماضي', 'pass rate last year') },
      { value: '6', prefix: l('', ''), suffix: l('', ''), label: l('مواد للمرحلتين', 'subjects') },
    ],
  });
  const courses = section('courses', { title: l('المجموعات المتاحة', 'Open courses'), subtitle: l('اختر المادة والصف المناسبين، ثم سجّل في دقيقة.', 'Pick your subject and grade, then register in a minute.'), limit: 6, more: link('عرض كل المجموعات', 'See all courses', '/courses') });
  const teachers = section('teachers', { title: l('مدرسونا', 'Our teachers'), subtitle: l('نخبة من المدرسين أصحاب الخبرة في المنهج المصري.', 'Experienced teachers of the Egyptian curriculum.'), limit: 0, more: link('تعرّف على المدرسين', 'Meet the teachers', '/teachers') });
  const ach = section('achievements', {
    title: l('إنجازات طلابنا', 'Our students’ achievements'), subtitle: l('نفخر بطلابنا الذين حققوا مراكز متقدمة.', 'We are proud of our top students.'),
    items: [
      { title: l('الأول على الجمهورية – الثانوية العامة', 'First nationwide – Thanaweya Amma'), text: l('مجموع 99.8% في الشعبة العلمية.', '99.8% in the science track.'), studentName: l('يوسف محمد', 'Youssef Mohamed'), year: '2025', photo: null, guardianConsent: true, consentStamp: STAMP },
      { title: l('المركز الثالث في أولمبياد الرياضيات', 'Third in the Mathematics Olympiad'), text: l('على مستوى محافظة الجيزة.', 'Giza governorate.'), studentName: l('مريم أحمد', 'Mariam Ahmed'), year: '2025/2026', photo: null, guardianConsent: true, consentStamp: STAMP },
      { title: l('35 طالبًا بمجموع أعلى من 95%', '35 students above 95%'), text: l('في امتحانات الشهادة الإعدادية.', 'In the preparatory certificate exams.'), studentName: l('', ''), year: '2025', photo: null, guardianConsent: false, consentStamp: null },
    ],
  });
  const quotes = section('testimonials', {
    title: l('ماذا يقول أولياء الأمور', 'What parents say'),
    items: [
      { quote: l('تحسّن مستوى ابني في الرياضيات خلال شهرين، والمتابعة الأسبوعية طمأنتني كثيرًا.', 'My son’s maths improved within two months, and the weekly updates reassured me.'), name: l('أم يوسف', 'Youssef’s mother'), who: 'guardian', role: l('ولية أمر طالب بالصف الثالث الثانوي', 'Mother of a Secondary 3 student'), photo: null, guardianConsent: false, consentStamp: null },
      { quote: l('المجموعات صغيرة والمدرس يتابع كل طالب بنفسه.', 'Small groups, and the teacher follows every student.'), name: l('محمد سامي', 'Mohamed Samy'), who: 'guardian', role: l('ولي أمر', 'Parent'), photo: null, guardianConsent: false, consentStamp: null },
      { quote: l('أفضل شرح للفيزياء حضرته، والتجارب العملية جعلت المادة أسهل.', 'The best physics lessons I have had; the experiments made it easier.'), name: l('ندى خالد', 'Nada Khaled'), who: 'student', role: l('طالبة بالصف الثالث الثانوي', 'Secondary 3 student'), photo: null, guardianConsent: true, consentStamp: STAMP },
    ],
  });
  const faq = section('faq', {
    items: [
      { q: l('كيف أسجل في مجموعة؟', 'How do I register?'), a: l('املأ نموذج التسجيل في صفحة **التسجيل**، وسيتواصل معك المركز لتأكيد الموعد.', 'Fill in the form on the **Register** page and the center will call you to confirm.') },
      { q: l('هل يمكن حضور حصة تجريبية؟', 'Can I attend a trial session?'), a: l('نعم، الحصة الأولى مجانية لكل طالب جديد.', 'Yes, the first session is free for every new student.') },
      { q: l('كيف أتابع مستوى ابني؟', 'How do I follow my child’s progress?'), a: l('تصلك رسالة على واتساب بعد كل اختبار بالدرجة والتقدير.', 'You get a WhatsApp message after every test with the mark.') },
    ],
  });
  const cta = section('cta-band', { title: l('مكانك محجوز في المجموعة المناسبة', 'Your seat in the right group'), text: l('الأماكن محدودة في مجموعات الثالث الثانوي.', 'Places are limited in the Secondary 3 groups.'), primary: link('سجّل الآن', 'Register now', '/register'), secondary: link('تواصل معنا', 'Contact us', '/contact'), whatsappLink: link('أو راسلنا عبر واتساب', 'Or message us on WhatsApp', 'https://wa.me/201012345678') }, { variant: 'brand' });
  const contact = section('contact', { title: l('تواصل معنا', 'Contact us'), text: l('زُرنا في المركز أو اتصل بنا في مواعيد العمل.', 'Visit us or call during opening hours.') }, { variant: 'split' });
  const about = section('about', {
    title: l('عن مركز النور', 'About Al Nour'),
    body: l('تأسس **مركز النور التعليمي** عام 2012 في الدقي، ويقدم مجموعات دراسية للمرحلتين الإعدادية والثانوية في المواد العلمية واللغات.\n\nنؤمن بأن كل طالب يستطيع التفوق إذا وجد الشرح الواضح والمتابعة المستمرة.', '**Al Nour Learning Center** opened in Dokki in 2012 and runs courses for preparatory and secondary students in science and languages.\n\nWe believe every student can excel with clear teaching and steady follow-up.'),
    media: { mediaId: 2 },
    highlights: [{ icon: 'school', text: l('قاعات مكيفة ومجهزة', 'Air-conditioned, equipped rooms') }, { icon: 'shield-check', text: l('بيئة آمنة ومنضبطة', 'A safe, disciplined place') }, { icon: 'book-open', text: l('مذكرات شرح لكل مادة', 'Notes for every subject') }],
  }, { variant: 'image-side' });
  const statsDark = section('stats', { title: l('مركز النور بالأرقام', 'Al Nour in numbers'), items: [{ value: '2012', prefix: l('', ''), suffix: l('', ''), label: l('عام التأسيس', 'founded') }, { value: '8', prefix: l('', ''), suffix: l('', ''), label: l('قاعات دراسية', 'classrooms') }, { value: '20', prefix: l('', ''), suffix: l('', ''), label: l('طالبًا كحد أقصى في المجموعة', 'students at most per group') }] }, { variant: 'contrast' });
  const video = section('video', { youtubeId: 'dQw4w9WgXcQ', title: l('جولة داخل المركز', 'A tour of the center'), poster: { mediaId: 8 } });
  const gallery = section('gallery', {
    title: l('من داخل المركز', 'Inside the center'),
    images: [6, 7, 8, 9, 2, 1].map((id, i) => ({ media: { mediaId: id }, caption: i === 0 ? l('حفل تكريم المتفوقين 2025', 'The 2025 top students’ ceremony') : l('', '') })),
    showsStudents: true, guardianConsent: true, consentStamp: STAMP,
  }, { variant: 'masonry' });
  const inquiry = section('inquiry-form', { form: 'inquiry', title: l('أرسل استفسارك', 'Send us a question'), text: l('اكتب سؤالك وسنرد عليك في أقرب وقت.', 'Write your question and we will reply soon.'), askCourse: false, askSubject: true }, { variant: 'card' });
  const register = section('inquiry-form', { form: 'registration', title: l('طلب التسجيل', 'Registration request'), text: l('أدخل البيانات وسيتصل بك المركز لتأكيد المجموعة والموعد.', 'Enter your details and the center will call to confirm.') }, { variant: 'split' });
  const news = section('news', {
    title: l('آخر الأخبار', 'Latest news'),
    items: [
      { date: '2026-10-05', title: l('بدء التسجيل في مجموعات الثالث الثانوي', 'Secondary 3 registration opens'), text: l('يبدأ التسجيل يوم **السبت 10 أكتوبر**، والأماكن محدودة.', 'Registration starts on **Saturday 10 October**; places are limited.'), media: { mediaId: 3 }, link: link('سجّل الآن', 'Register now', '/register') },
      { date: '2026-09-20', title: l('مراجعة مجانية قبل امتحانات الشهر', 'A free review before the monthly tests'), text: l('مراجعة شاملة لكل المواد يوم الجمعة.', 'A full review of every subject on Friday.'), media: { mediaId: 8 }, link: null },
      { date: '2026-09-01', title: l('افتتاح قاعة المراجعات الجديدة', 'The new revision hall opens'), text: l('', ''), media: { mediaId: 9 }, link: null },
    ],
  }, { variant: 'cards' });
  const schedule = section('schedule', { title: l('جدول المواعيد الأسبوعي', 'Weekly timetable'), subtitle: l('مواعيد كل المجموعات المتاحة هذا الفصل الدراسي.', 'Every course’s times this term.'), note: l('المواعيد قابلة للتغيير، وسيتم إبلاغ الطلاب بأي تعديل.', 'Times may change; students are told of any change.') }, { variant: 'weekly' });
  const scheduleGrades = section('schedule', { title: l('المواعيد حسب الصف الدراسي', 'Times by grade'), subtitle: l('', ''), note: l('', '') }, { variant: 'by-grade' });
  const rich = section('rich-text', { body: l('## ماذا يقدم المعسكر؟\n\n- مراجعة مكثفة لمنهج الصف القادم\n- أنشطة علمية ومسابقات أسبوعية\n- شهادة حضور لكل طالب\n\nيبدأ المعسكر يوم **1 يوليو** ويستمر **6 أسابيع**.', '## What the camp offers\n\n- An intensive preview of next year’s syllabus\n- Science activities and weekly contests\n- A certificate for every student\n\nThe camp starts on **1 July** and runs for **6 weeks**.') });
  const campHero = section('hero', { eyebrow: l('صيف 2026', 'Summer 2026'), title: l('المعسكر الصيفي للمتفوقين', 'The summer camp for top students'), subtitle: l('ستة أسابيع من التعلم والمرح للمرحلة الإعدادية.', 'Six weeks of learning and fun for preparatory students.'), primary: link('احجز مكانك', 'Book your place', '/register'), secondary: null }, { variant: 'centered' });
  const campCta = section('cta-band', { title: l('الأماكن محدودة', 'Places are limited'), text: l('سجّل قبل 20 يونيو.', 'Register before 20 June.'), primary: link('سجّل الآن', 'Register now', '/register'), secondary: null, whatsappLink: null }, { variant: 'contrast' });
  const teachersAll = section('teachers', { title: l('', ''), subtitle: l('', ''), limit: 0, more: null }, { variant: 'grid' });
  const coursesTabs = section('courses', { title: l('', ''), subtitle: l('', ''), limit: 0, more: null }, { variant: 'grade-tabs' });
  const coursesList = section('courses', { title: l('كل المجموعات', 'Every course'), subtitle: l('', ''), limit: 0, more: null }, { variant: 'list' });
  const teachersList = section('teachers', { title: l('قائمة المدرسين', 'Teachers list'), subtitle: l('', ''), limit: 0, more: null }, { variant: 'list' });
  const achList = section('achievements', { ...ach.data, title: l('لوحة الشرف', 'Honour roll') }, { variant: 'list' });
  const quotesCarousel = section('testimonials', { ...quotes.data }, { variant: 'carousel' });
  const faq2 = section('faq', { ...faq.data, title: l('أسئلة عن التسجيل', 'Registration questions'), jsonLd: false }, { variant: 'two-columns' });
  const galleryGrid = section('gallery', { ...gallery.data, title: l('صور الفعاليات', 'Events') }, { variant: 'grid' });
  const contactStacked = section('contact', { title: l('العنوان والخريطة', 'Address and map'), text: l('', ''), showWhatsapp: false }, { variant: 'stacked' });
  const ctaLight = section('cta-band', { title: l('هل لديك سؤال؟', 'Have a question?'), text: l('', ''), primary: link('تواصل معنا', 'Contact us', '/contact'), secondary: null, whatsappLink: null }, { variant: 'light' });
  const newsList = section('news', { ...news.data, title: l('أرشيف الأخبار', 'News archive') }, { variant: 'list' });
  const richWide = section('rich-text', { body: l('**ملحوظة:** تُعلن نتائج الاختبارات الشهرية في أول أسبوع من كل شهر.', '**Note:** monthly test results are announced in the first week of each month.') }, { variant: 'wide' });
  const aboutText = section('about', { ...about.data, title: l('رسالتنا', 'Our mission'), media: null, highlights: [] }, { variant: 'text' });
  const heroImage = section('hero', { ...hero.data, eyebrow: l('', ''), title: l('معرض الصور', 'Gallery'), subtitle: l('لقطات من الفصول والفعاليات.', 'Moments from our classes and events.'), primary: null, secondary: null, badges: [], media: { mediaId: 6 } }, { variant: 'image' });

  return [
    page(1, 'home', [hero, stats, courses, teachers, ach, quotes, faq, cta, contact], { title: l('الرئيسية', 'Home'), nav: { header: false, footer: false, order: 0 } },
      { title: l('مركز النور التعليمي – مجموعات الإعدادي والثانوي في الدقي', 'Al Nour Learning Center – preparatory and secondary courses in Dokki'), description: l('مجموعات دراسية صغيرة في الرياضيات والعلوم واللغات للمرحلتين الإعدادية والثانوية في الدقي بالجيزة.', 'Small courses in maths, science and languages for preparatory and secondary students in Dokki, Giza.'), ogImageMediaId: 1 }),
    page(2, 'courses', [coursesTabs, coursesList, ctaLight], { title: l('المجموعات الدراسية', 'Courses'), nav: { header: true, footer: true, order: 1 } }),
    page(3, 'teachers', [teachersAll, teachersList], { title: l('المدرسون', 'Teachers'), nav: { header: true, footer: true, order: 2 } }),
    page(4, 'schedule', [schedule, scheduleGrades], { title: l('المواعيد', 'Schedule'), nav: { header: true, footer: true, order: 3 } }),
    page(5, 'about', [about, statsDark, video, aboutText, richWide], { title: l('عن المركز', 'About'), nav: { header: true, footer: true, order: 6 } }),
    page(6, 'contact', [contact, inquiry, faq2], { title: l('تواصل معنا', 'Contact'), nav: { header: true, footer: true, order: 7 } }),
    page(7, 'register', [register], { title: l('التسجيل', 'Register'), nav: { header: false, footer: true, order: 8 } }),
    page(8, 'gallery', [heroImage, gallery, galleryGrid], { title: l('معرض الصور', 'Gallery'), nav: { header: false, footer: true, order: 5 } }),
    page(9, 'results', [achList, quotesCarousel], { title: l('النتائج والإنجازات', 'Results'), nav: { header: true, footer: true, order: 4 } }),
    page(10, 'news', [news, newsList], { title: l('الأخبار', 'News'), nav: { header: false, footer: true, order: 9 } }),
    page(11, 'custom', [campHero, rich, campCta, contactStacked], { slug: 'summer-camp', title: l('المعسكر الصيفي', 'Summer camp'), nav: { header: false, footer: false, order: 10 } }),
  ];
}

/** Every block type appears in the demo pages (the spec checks it), and every layout of each. */
export function demoBlockCoverage(pages: CenterSitePageView[]): Map<CenterBlockType, Set<string>> {
  const out = new Map<CenterBlockType, Set<string>>();
  for (const p of pages) for (const s of p.doc.sections) {
    const v = s.variant ?? (CENTER_BLOCKS[s.type] as unknown as BlockDef).variants[0]?.value ?? 'default';
    out.set(s.type, (out.get(s.type) ?? new Set()).add(v));
  }
  return out;
}
export const ALL_CENTER_BLOCKS = CENTER_BLOCK_TYPES;

export interface DemoOptions { theme?: SiteThemeKey; english?: boolean; tenantId?: number; slug?: string; canonicalDomain?: string | null }

/** The published snapshot of the demo center (a fresh deep copy every call: specs mutate it freely). */
export function demoPayload(o: DemoOptions = {}): CenterSitePayload {
  return structuredClone(buildPayload(o));
}

function buildPayload(o: DemoOptions): CenterSitePayload {
  const theme = o.theme ?? 'signal';
  const tenantId = o.tenantId ?? TENANT_ID;
  const english = o.english ?? true;
  const pages = demoPages().map((p) => (english ? p : { ...p, langs: ['ar' as const] }));
  return {
    v: 1, tenantId, slug: o.slug ?? SLUG, version: 4, publishedAt: '2026-10-10T12:00:00Z', dataRefreshedAt: '2026-10-11T08:00:00Z',
    center: { name: l('مركز النور التعليمي', 'Al Nour Learning Center'), logoUrl: null },
    canonicalDomain: o.canonicalDomain ?? null,
    langs: english ? ['ar', 'en'] : ['ar'],
    theme: { key: theme, tokens: resolveCenterTheme(theme) },
    settings: {
      ...DEFAULT_CENTER_SITE_SETTINGS,
      header: { nav: [], cta: link('سجّل الآن', 'Register now', '/register'), staffLogin: true },
      footer: { text: l('مركز تعليمي للمرحلتين الإعدادية والثانوية في الدقي منذ 2012.', 'A learning center for preparatory and secondary students in Dokki since 2012.'), links: [] },
      contact: {
        address: l('15 شارع التحرير، الدقي، الجيزة', '15 El Tahrir St, Dokki, Giza'), phones: ['01012345678', '0233456789'], whatsapp: '01012345678',
        email: 'info@alnour.example', map: { lat: 30.0384, lng: 31.2101, url: null }, hours: l('من السبت إلى الخميس: 2:00 م – 10:00 م', 'Saturday to Thursday: 2:00 PM – 10:00 PM'),
      },
      social: { facebook: 'https://www.facebook.com/alnour.example', instagram: null, youtube: 'https://www.youtube.com/@alnour.example', tiktok: null, x: null },
      seoDefaults: { description: l('مركز النور التعليمي في الدقي: مجموعات دراسية للمرحلتين الإعدادية والثانوية.', 'Al Nour Learning Center in Dokki: courses for preparatory and secondary students.'), ogImageMediaId: 1, verification: [{ name: 'google-site-verification', value: 'abc123' }] },
      showFees: true, showSeats: true, poweredBy: true,
    },
    pages,
    catalog: {
      courses: demoCourses(), teachers: demoTeachers(), grades: Object.values(G), subjects: Object.values(S),
    },
    media: demoMedia(tenantId),
  };
}
