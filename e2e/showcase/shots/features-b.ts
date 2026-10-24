/**
 * Phase 11 (docs/PHASE11-PLAN.md «W1: website»): the feature pages' second set of screens — the new pages
 * `/features/dashboard`, `/features/groups-schedules` and `/features/students`, and the screens the expanded pages show
 * («التعلّم»'s staff tools and its print pages, the guardian's «التعلّم» tab, the newer permissions, the lists' filters
 * and the other imports, the custom domain's DNS records, every tab of the reception screen, «سجل الحضور»), plus the
 * three new pages' share images. Keys `feat.<page slug>.<screen>` and `og.feat.<slug>` (cms/seed/pages/feature-shots.ts).
 *
 * Nothing here changes what another view or shot sees: the PIN slips are issued to students who are not the learners'
 * (each view re-issues them), the domain is added and removed by the same shot, and every other shot only looks.
 */
import { API, type AttendanceSheet } from '@ecms/shared';
import { A, ALL, DESK, OG_SIZE, OG_VIEW, PHONE, reveal, scrollMain, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import { portalGuardianHome, posCard } from './features.js';

const og = (key: string, s: Omit<Shot, 'key' | 'views' | 'viewport'>): Shot => ({ key, views: OG_VIEW, viewport: OG_SIZE, ...s });

const LRN = (k: ShotKit) => {
  const f = k.facts.learning;
  if (!f) throw new Error('seed.json has no learning facts: rerun the seed (scripts/showcase/seed.ts)');
  return f;
};
/** the learners' student ids (their code + PIN must stay the seed's) */
const learnerIds = (k: ShotKit) => new Set(Object.values(LRN(k).learners).map((x) => x.studentId));

/** A student of today's physics session who is checked in and is no learner (the reception screen's marks tab). */
async function checkedInToday(k: ShotKit): Promise<number> {
  const api = await k.owner();
  const sheet = await api.get<AttendanceSheet>(API.attendance.sheet(k.facts.today['phys12']!));
  const skip = learnerIds(k);
  const row = sheet.rows.find((r) => (r.status === 'present' || r.status === 'late') && !skip.has(r.studentId) && r.studentId !== k.facts.students['star']);
  if (!row) throw new Error('no student checked in to today’s physics session');
  return row.studentId;
}

/** Four third-secondary physics students who are no learners: the PIN slips' print page. */
async function slipStudents(k: ShotKit): Promise<number[]> {
  const api = await k.owner();
  const sheet = await api.get<AttendanceSheet>(API.attendance.sheet(k.facts.today['phys12']!));
  const skip = learnerIds(k);
  return sheet.rows.map((r) => r.studentId).filter((id) => !skip.has(id) && id !== k.facts.students['star']).slice(-4);
}

/** Sorts a list ascending by a column (its header clicked until `aria-sort` says so). */
async function sortAscending(k: ShotKit, label: string): Promise<void> {
  const th = k.page.getByRole('columnheader', { name: label }).first();
  for (let i = 0; i < 3 && (await th.getAttribute('aria-sort')) !== 'ascending'; i++) {
    await th.click();
    await k.settle();
  }
}

const DOMAIN = 'alnour.example.com';
async function removeDomain(k: ShotKit): Promise<void> {
  const api = await k.owner();
  const list = await api.get<{ id: number; domain: string }[] | { items: { id: number; domain: string }[] }>(API.settings.domains);
  const rows = Array.isArray(list) ? list : list.items;
  for (const d of rows.filter((x) => x.domain === DOMAIN)) await api.raw('DELETE', `${API.settings.domains}/${d.id}`);
}

export const FEATURE_SHOTS_B: Shot[] = [
  /* ---------------------------------------------------------------- dashboard (the home page, notifications, announcements) */
  {
    key: 'feat.dashboard.bell', role: 'owner', path: A('/'), views: DESK, wait: tid('notif-bell'),
    prepare: async (k) => { await k.tid('notif-bell').click(); await k.tid('notif-panel').waitFor(); await k.settle(); },
    alt: { ar: 'جرس الإشعارات مفتوحًا: التحصيل والحضور وأحداث المجموعات لحظة وقوعها', en: 'The notifications bell open: payments, attendance and group events as they happen' },
  },
  {
    key: 'feat.dashboard.announcements', role: 'owner', path: A('/settings/center/announcements'), views: DESK, wait: tid('announce-title'),
    alt: { ar: 'الإعلانات: رسالة من الإدارة إلى كل المستخدمين أو إلى أدوار محددة، والإعلانات السابقة ومن قرأها', en: 'Announcements: a message to every user or to chosen roles, and the earlier ones with who read them' },
  },

  /* ---------------------------------------------------------------- groups, schedules, master data */
  {
    key: 'feat.groups-schedules.list', role: 'owner', path: A('/m/group'), views: ALL, wait: '[data-testid="list-table"], ecms-mobile-cards',
    alt: { ar: 'المجموعات: المادة والمدرس والصف وعدد المشتركين والقيمة والحالة', en: 'Groups: subject, teacher, grade, enrolled students, fee and status' },
  },
  {
    key: 'feat.groups-schedules.group', role: 'owner', path: (k) => A(`/m/group/${k.facts.groups['phys12']}`), views: DESK, wait: tid('group-enroll'),
    alt: { ar: 'صفحة مجموعة الفيزياء: الأماكن المشغولة من السعة، و«تسجيل طلاب» و«توليد الحصص» و«طباعة بطاقات الطلاب»، وبيانات المجموعة', en: 'The physics group page: seats taken of the capacity, Enroll students, Generate sessions, Print student cards, and the group’s details' },
  },
  {
    key: 'feat.groups-schedules.schedule', role: 'owner', path: (k) => A(`/m/group/${k.facts.groups['phys12']}`), views: DESK, wait: tid('field-schedule'),
    prepare: async (k) => { await scrollMain(k, tid('field-schedule'), 220); },
    alt: { ar: 'مواعيد المجموعة الأسبوعية وتاريخ البداية وخطة الدفع', en: 'The group’s weekly schedule, start date and payment plan' },
  },
  {
    key: 'feat.groups-schedules.sessions', role: 'owner', path: A('/m/session'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => {
      await k.tid('cp-toggle').click();
      await k.tid('cp-filter-this_month').click();
      await k.page.keyboard.press('Escape');
      await k.settle();
      await sortAscending(k, k.t('التاريخ', 'Date'));
    },
    alt: { ar: 'حصص هذا الشهر: المجموعة والتاريخ والوقت ورقم الحصة وعنوان الدرس والحضور والغياب', en: 'This month’s sessions: group, date, time, lesson number and title, present and absent' },
  },
  {
    key: 'feat.groups-schedules.teachers', role: 'owner', path: A('/m/teacher'), views: DESK, wait: tid('list-table'),
    alt: { ar: 'المدرسون: الكود واللقب والاسم ورقم المحمول', en: 'Teachers: code, title, name and mobile' },
  },
  {
    key: 'feat.groups-schedules.grades', role: 'owner', path: A('/m/grade'), views: DESK, wait: tid('list-table'),
    alt: { ar: 'الصفوف الدراسية مرتبة من رياض الأطفال إلى الثالث الثانوي، ولكل صف مرحلته', en: 'The grades in order from kindergarten to Secondary 3, each with its stage' },
  },

  /* ---------------------------------------------------------------- students (the student page and its tabs) */
  {
    key: 'feat.students.profile', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['star']}`), views: ALL, wait: tid('form-root'),
    alt: { ar: 'صفحة الطالب: الكود والحالة والمجموعات ونسبة الحضور والمستحق، وتبويباتها', en: 'The student page: code, status, groups, attendance rate and amount due, with its tabs' },
  },
  {
    key: 'feat.students.guardian', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['star']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-guardian').click(); await k.settle(); },
    alt: { ar: 'تبويب «ولي الأمر»: اسمه ورقم محموله وصلة القرابة', en: 'The Guardian tab: name, mobile number and relation' },
  },
  {
    key: 'feat.students.groups', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['star']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-groups').click(); await k.settle(); },
    alt: { ar: 'تبويب «المجموعات»: اشتراكات الطالب بمجموعاتها ومدرسيها، و«إضافة إلى مجموعة»', en: 'The Groups tab: the student’s enrollments with their groups and teachers, and Add to a group' },
  },
  {
    key: 'feat.students.attendance', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['star']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-attendance').click(); await k.settle(); },
    alt: { ar: 'تبويب «الحضور»: عدد كل حالة ونسبة الحضور وسجل حضور الطالب', en: 'The Attendance tab: each status counted, the attendance rate and the student’s log' },
  },
  {
    key: 'feat.students.marks', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['star']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-marks').click(); await k.settle(); },
    alt: { ar: 'تبويب «الدرجات»: نتائج كل مادة والاختبارات ورابط النتائج', en: 'The Marks tab: results per subject, the exams and the results link' },
  },
  {
    key: 'feat.students.learning', role: 'owner', path: (k) => A(`/m/student/${LRN(k).learners['learn.ar-desk']!.studentId}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-learning').click(); await k.tid('lrn-student-tab').waitFor(); await k.settle(); },
    alt: { ar: 'تبويب «التعلّم» في صفحة الطالب: بيانات دخوله إلى التعلّم وأجهزته', en: 'The Learning tab of the student page: their sign-in details for learning and their devices' },
  },

  /* ---------------------------------------------------------------- «التعلّم»: the staff tools, the print pages */
  {
    key: 'feat.learning.question-types', role: 'owner', path: (k) => A(`/learning/bank/questions/new?bankId=${LRN(k).bankId}`), views: DESK, wait: tid('lrn-q2-type'),
    alt: { ar: 'سؤال جديد في بنك الأسئلة: أنواع الأسئلة التسعة، ولكل نوع وصفه', en: 'A new question in the question bank: the nine question types, each with its description' },
  },
  {
    key: 'feat.learning.bank', role: 'owner', path: A('/learning/bank'), views: DESK, wait: tid('lrn-bank'),
    prepare: async (k) => { await k.page.locator(`${tid('lrn-bank-row')}, ${tid('lrn-bank-item')}`).first().waitFor().catch(() => undefined); await k.settle(); },
    alt: { ar: 'بنك الأسئلة: أسئلة الفيزياء بأنواعها ودرجاتها، والاستيراد من Word وExcel', en: 'The question bank: the physics questions with their types and points, and importing from Word and Excel' },
  },
  {
    key: 'feat.learning.print', role: 'owner', path: (k) => `/print/learning/quiz/${LRN(k).quizzes.unit}?form=B&sheet=1`, views: DESK, wait: tid('lrn-print-form-badge'),
    alt: { ar: 'اختبار الوحدة الأولى مطبوعًا: «نموذج B» بشعار المركز وزمن الاختبار ودرجة كل سؤال، ومفتاحا «مفتاح الإجابة» و«ورقة الإجابة»', en: 'The Unit 1 quiz on paper: form B with the center’s logo, the time and each question’s points, and the Answer key and Answer sheet switches' },
  },
  {
    key: 'feat.learning.answer-sheet', role: 'owner', path: (k) => `/print/learning/quiz/${LRN(k).quizzes.unit}?form=B&sheet=1`, views: DESK, wait: tid('lrn-q2-bubble-sheet'),
    crop: { kind: 'selector', selector: tid('lrn-q2-bubble-sheet'), pad: 32 },
    alt: { ar: 'ورقة الإجابة: دائرة لكل اختيار، وخانتا اسم الطالب وكوده', en: 'The answer sheet: a bubble for each choice, and boxes for the student’s name and code' },
  },
  {
    key: 'feat.learning.analysis', role: 'owner', path: (k) => A(`/learning/quizzes/${LRN(k).quizzes.quick}/analysis`), views: DESK, wait: tid('lrn-q2-analysis'),
    prepare: async (k) => { await k.page.locator(`${tid('lrn-q2-analysis-item')}, ${tid('lrn-q2-analysis-empty')}`).first().waitFor(); await k.settle(); },
    alt: { ar: 'تحليل الأسئلة: نسبة الإجابة الصحيحة ومعامل التمييز وتوزيع الاختيارات لكل سؤال', en: 'Item analysis: the share of correct answers, the discrimination and how the choices were picked, per question' },
  },
  {
    key: 'feat.learning.attempts', role: 'owner', path: (k) => A(`/learning/quizzes/${LRN(k).quizzes.quick}/attempts`), views: DESK, wait: tid('lrn-quiz-attempts'),
    prepare: async (k) => { await k.tid('lrn-quiz-attempt').first().click(); await k.tid('lrn-quiz-attempt-detail').waitFor(); await k.settle(); },
    alt: { ar: '«المحاولات والتصحيح»: درجة كل طالب ومؤشراته، و«إعادة التصحيح» و«تصدير إلى Excel»', en: 'Attempts and grading: each student’s score and signals, Regrade and Export to Excel' },
  },
  {
    key: 'feat.learning.pin-slips', role: 'owner', path: '/print/learning/credentials', views: DESK, wait: 'body',
    prepare: async (k) => {
      const ids = await slipStudents(k);
      await k.go(`/print/learning/credentials?ids=${ids.join(',')}`);
      await k.tid('lrn-print-slips-issue').click();
      await k.tid('confirm-ok').click();
      await k.page.locator(tid('lrn-print-slip')).first().waitFor({ timeout: 20_000 });
      await k.settle();
    },
    crop: { kind: 'selector', selector: tid('lrn-print-slips'), pad: 24 },
    alt: { ar: 'بطاقات بيانات الدخول إلى التعلّم: كود الطالب والرقم السري ورمز QR يفتح صفحة الدخول', en: 'Learning sign-in slips: the student code, the PIN and a QR code that opens the sign-in page' },
  },
  {
    key: 'feat.learning.settings', role: 'owner', path: A('/learning/settings'), views: DESK, wait: tid('lrn-settings'),
    prepare: async (k) => { await scrollMain(k, '[data-testid^="lrn-settings-sign-in-"]', 220); },
    alt: { ar: '«إعدادات التعلّم»: طريقة دخول الطالب، وهل يفتح ولي الأمر الدروس، وتسجيل نتائج الاختبارات الإلكترونية في «الاختبارات»', en: 'Learning settings: how students sign in, whether guardians open lessons, and recording online quiz results in Exams' },
  },

  /* ---------------------------------------------------------------- the portal: the guardian's «التعلّم» tab */
  {
    key: 'feat.portal.learning-tab', role: 'public', path: '/portal', views: PHONE, wait: 'body',
    prepare: async (k) => {
      const id = LRN(k).learners['learn.ar-desk']!.studentId;
      await portalGuardianHome(k, id);
      await k.tid(`portal-child-${id}`).click();
      await k.page.waitForURL(/\/portal\/s\//);
      await k.tid('portal-tab-learning').click();
      await k.page.locator(`${tid('learn-notice')}, ${tid('learn-guardian-tab')}`).first().waitFor({ timeout: 20_000 });
      if (await k.tid('learn-notice').isVisible().catch(() => false)) await k.tid('learn-notice-accept').click();
      await k.tid('learn-guardian-course').first().waitFor({ timeout: 20_000 });
      await k.settle();
    },
    alt: { ar: 'تبويب «التعلّم» على هاتف ولي الأمر: تقدّم ابنه في كل مقرر ونتائج اختباراته الإلكترونية', en: 'The Learning tab on a parent’s phone: their child’s progress in each course and online quiz results' },
  },

  /* ---------------------------------------------------------------- roles: the special permissions */
  {
    key: 'feat.roles.special', role: 'owner', path: A('/settings/center/roles'), views: DESK, wait: tid('perm-matrix'),
    prepare: async (k) => {
      await k.tid('role-secretary').click().catch(() => undefined);
      await k.settle();
      await scrollMain(k, tid('perm-portal:manage'), 260);
    },
    alt: { ar: 'الصلاحيات الخاصة: الموقع الإلكتروني والبوابة وواتساب للأعمال ومحادثات واتساب والتعلّم', en: 'The special permissions: the website, the portal, WhatsApp Business, WhatsApp chats and learning' },
  },

  /* ---------------------------------------------------------------- lists and imports */
  {
    key: 'feat.import-export.filters', role: 'owner', path: A('/m/student'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => { await k.tid('cp-toggle').click(); await k.settle(); },
    alt: { ar: 'التصفية والتجميع والمفضلة في قائمة الطلاب', en: 'Filters, group by and favorites on the students list' },
  },
  {
    key: 'feat.import-export.groups', role: 'owner', path: A('/m/group/import'), views: DESK, wait: tid('import-file'),
    alt: { ar: 'استيراد المجموعات من ملف إكسل: رفع الملف أو تنزيل النموذج الجاهز', en: 'Importing groups from an Excel file: upload it or download the ready template' },
  },

  /* ---------------------------------------------------------------- the center address: a custom domain's DNS records */
  {
    key: 'feat.center-address.dns', role: 'owner', path: A('/settings/center/domain'), views: DESK, wait: tid('domain-input'),
    prepare: async (k) => {
      await removeDomain(k);
      await k.tid('domain-input').fill(DOMAIN);
      await k.tid('domain-add').click();
      await k.tid(`domain-verification-${DOMAIN}`).waitFor({ timeout: 20_000 });
      // the A record of a root domain carries the stack's own address (127.0.0.1): not shown (this domain is a subdomain)
      await k.page.locator(`${tid(`domain-verification-${DOMAIN}`)} .alt`).evaluate((el) => { (el as HTMLElement).style.display = 'none'; }).catch(() => undefined);
      await reveal(k, tid(`domain-verification-${DOMAIN}`));
    },
    after: removeDomain,
    alt: { ar: 'نطاق خاص بانتظار التحقق: سجل TXT وسجل CNAME للنسخ، ثم «تحقق»', en: 'A custom domain waiting to be verified: a TXT and a CNAME record to copy, then Verify' },
  },

  /* ---------------------------------------------------------------- the reception screen: every tab */
  {
    key: 'feat.reception.attendance', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => { await posCard(k, await checkedInToday(k)); await k.tid('pos-tab-attendance').click(); await k.settle(); },
    // the session's phase is the server's real clock, not the scene's 10:30 (docs/SHOWCASE.md §4)
    hide: ['article.tile .phase'],
    alt: { ar: 'تبويب «الحضور» في شاشة الاستقبال: حصص الطالب اليوم وتسجيل حضوره', en: 'The Attendance tab of the reception screen: the student’s sessions today and checking them in' },
  },
  {
    key: 'feat.reception.marks', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => {
      await posCard(k, await checkedInToday(k));
      await k.tid('pos-tab-marks').click();
      await k.settle();
      // typed, not saved: the boxes as the desk fills them
      const boxes = k.page.locator('input[data-testid^="pos-score-"]');
      await boxes.nth(0).fill('9');
      await boxes.nth(1).fill('8');
      await k.settle();
    },
    alt: { ar: 'تبويب «التسميع والواجب» في شاشة الاستقبال', en: 'The Recitation & homework tab of the reception screen' },
  },
  {
    key: 'feat.reception.exams', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => { await posCard(k, await checkedInToday(k)); await k.tid('pos-tab-exams').click(); await k.settle(); },
    alt: { ar: 'تبويب «الاختبارات» في شاشة الاستقبال: درجة الطالب في اختبارات مجموعاته', en: 'The Exams tab of the reception screen: the student’s score in their groups’ exams' },
  },

  /* ---------------------------------------------------------------- attendance: «سجل الحضور» */
  {
    key: 'feat.attendance.log', role: 'owner', path: A('/m/attendance'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => {
      await k.tid('cp-toggle').click();
      await k.tid('cp-filter-this_week').click();
      await k.page.keyboard.press('Escape');
      await k.settle();
    },
    alt: { ar: '«سجل الحضور»: كل تسجيل بتاريخه ومجموعته وطالبه وحالته، مع التصفية والتجميع', en: 'The attendance log: every record with its date, group, student and status, with filters and grouping' },
  },

  /* ---------------------------------------------------------------- the new pages' share images */
  og('og.feat.dashboard', { role: 'owner', path: A('/'), wait: tid('kpi-activeStudents'),
    prepare: async (k) => { await reveal(k, 'section.panel.sessions', 'start'); },
    alt: { ar: 'لوحة المتابعة: حصص اليوم بحالاتها', en: 'The dashboard: today’s sessions and their phase' } }),
  og('og.feat.groups-schedules', { role: 'owner', path: (k) => A(`/m/group/${k.facts.groups['phys12']}`), wait: tid('group-enroll'),
    alt: { ar: 'المجموعات والمواعيد: صفحة مجموعة', en: 'Groups and schedules: a group’s page' } }),
  og('og.feat.students', { role: 'owner', path: (k) => A(`/m/student/${k.facts.students['star']}`), wait: tid('form-root'),
    alt: { ar: 'الطلاب: صفحة الطالب وتبويباتها', en: 'Students: the student page and its tabs' } }),
];
