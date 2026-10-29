/**
 * SEO-D phase 2 (docs/design/copy/seo-keywords.md §7, §11): the covers of the blog posts 15–24 — one screen of the
 * seeded center per post (`blog.<slug>.cover`, desk, Arabic and English), the post's subject as the app shows it. Each
 * is a screen or a state no other shot captures (the manifest refuses «the same picture as …»), and none changes data.
 */
import { A, DESK, scrollMain, tab, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';

/** Open the list's control panel, apply its filters and its grouping, close it. */
async function listView(k: ShotKit, filters: string[], groupBy: string | null): Promise<void> {
  await k.tid('cp-toggle').click();
  await k.tid(`cp-filter-${filters[0]}`).waitFor({ state: 'visible', timeout: 20_000 });
  for (const f of filters) await k.tid(`cp-filter-${f}`).click();
  if (groupBy) await k.tid(`cp-groupby-${groupBy}`).click();
  await k.page.keyboard.press('Escape');
  await k.settle();
}

export const BLOG_SHOTS: Shot[] = [
  {
    // 15 the pillar: the owner's morning — today's sessions and the students furthest behind (the figures above scrolled away)
    key: 'blog.private-tutoring-center-guide.cover', role: 'owner', path: A('/'), views: DESK, wait: tid('kpi-activeStudents'),
    prepare: async (k) => { await k.tid('dash-sessions').waitFor(); await scrollMain(k, tid('dash-sessions'), 20); await k.settle(); },
    alt: { ar: 'الصفحة الرئيسية لمالك المركز: حصص اليوم وحالة كل حصة، وأكثر الطلاب تأخرًا في السداد وبجوار كل منهم «تحصيل»', en: 'The owner’s home page: today’s sessions and their state, and the students furthest behind on fees, each with Collect' },
  },
  {
    // 16 the register and the absences: this month's absences in «سجل الحضور», by student
    key: 'blog.attendance-register-and-absences.cover', role: 'owner', path: A('/m/attendance'), views: DESK, wait: tid('list-table'),
    prepare: (k) => listView(k, ['this_month', 'absent'], 'studentId'),
    alt: { ar: '«سجل الحضور»: غياب هذا الشهر مجمّعًا حسب الطالب، فيظهر من تكرر غيابه', en: 'The attendance log: this month’s absences grouped by student, showing who keeps missing sessions' },
  },
  {
    // 17 dues and arrears: a student behind on his months, on «خطة الدفع والمدفوعات»
    key: 'blog.student-dues-and-arrears.cover', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['overdueReminded']}`), views: DESK, wait: tid('form-root'),
    prepare: (k) => tab(k, 'خطة الدفع والمدفوعات', 'Plan & payments'),
    alt: { ar: 'طالب متأخر في السداد: المستحق والمتأخرات والرصيد وخطتا الدفع في «خطة الدفع والمدفوعات»', en: 'A student behind on fees: what is due, the overdue amount, the credit and the two payment plans, on Plan & payments' },
  },
  {
    // 18 parents: a parent sends a medical certificate for an absence, the center records it as excused (the chat `c4`,
    // which only a clip shows)
    key: 'blog.following-up-with-parents.cover', role: 'owner', path: (k) => A(`/chat/${k.facts.conversations['c4']}`), views: DESK, wait: tid('chat-thread'),
    alt: { ar: 'محادثة ولي أمر على رقم المركز: شهادة طبية عن غياب ابنه، ورد المركز بتسجيل الغياب بعذر', en: 'A parent’s chat on the center’s number: a medical certificate for an absence, and the center’s reply that it is recorded as excused' },
  },
  {
    // 19 from Excel: the student import's first step, the ready Arabic template beside the file
    key: 'blog.from-excel-to-a-center-system.cover', role: 'owner', path: A('/m/student/import'), views: DESK, wait: 'main',
    alt: { ar: 'استيراد الطلاب من ملف إكسل: رفع الملف أو تنزيل النموذج الجاهز بالعربية', en: 'Importing students from an Excel file: upload it or download the ready Arabic template' },
  },
  {
    // 20 groups: this week's sessions room by room
    key: 'blog.organizing-tutoring-groups.cover', role: 'owner', path: A('/m/session'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => {
      await listView(k, ['this_week'], 'roomId');
      // the first three rooms opened, the last first (a group row's index counts the open rows above it); the fourth and
      // «غير محدد» stay closed
      for (const i of [2, 1, 0]) { await k.tid(`list-group-${i}`).click(); await k.settle(); }
    },
    alt: { ar: 'حصص هذا الأسبوع مجمّعة حسب القاعة: المجموعة والتاريخ والوقت ورقم الحصة في كل قاعة', en: 'This week’s sessions grouped by room: the group, date, time and lesson number in each room' },
  },
  {
    // 21 books and handouts: the free copies handed over, group by group
    key: 'blog.books-and-handouts-distribution.cover', role: 'owner', path: A('/books/reports'), views: DESK, wait: tid('inv-reports'),
    prepare: async (k) => { await k.tid('inv-report-tab-free').click(); await k.tid('inv-report-row-0').waitFor(); await k.settle(); },
    alt: { ar: 'تقرير «النسخ المجانية»: النسخ المسلَّمة من كل صنف لطلاب كل مجموعة، بجوار عدد المشتركين حاليًا', en: 'The Free copies report: the copies of each item handed to each group’s students, beside its current members' },
  },
  {
    // 22 on Google: the website's search-engine readiness card
    key: 'blog.center-website-on-google.cover', role: 'owner', path: A('/settings/website'), views: DESK, wait: tid('website-status'),
    prepare: async (k) => { await k.tid('website-seo-card').waitFor(); await scrollMain(k, tid('website-seo-card'), 110); await k.settle(); },
    alt: { ar: 'بطاقة «جاهزية محركات البحث» في إدارة موقع المركز: ما اكتمل وما ينقص، و«إصلاح» بجوار كل بند ناقص', en: 'The search engine readiness card of the center’s website: what is done, what is missing, and Fix beside each missing item' },
  },
  {
    // 23 a learning platform: the center's courses
    key: 'blog.online-learning-platform-for-teachers.cover', role: 'owner', path: A('/learning/courses'), views: DESK, wait: tid('lrn-courses'),
    prepare: async (k) => { await k.tid('lrn-course-row').first().waitFor(); await k.settle(); },
    alt: { ar: 'مقررات المركز في «التعلّم»: المدرس والدروس المنشورة والمتعلمون وحالة كل مقرر', en: 'The center’s courses in Learning: the teacher, published lessons, learners and status of each' },
  },
  {
    // 24 the team: the accountant's role and its accounting permissions
    key: 'blog.running-the-center-team.cover', role: 'owner', path: A('/settings/center/roles'), views: DESK, wait: tid('perm-matrix'),
    prepare: async (k) => {
      await k.tid('role-accountant').click();
      await k.settle();
      await scrollMain(k, tid('perm-acc:read'), 260);
    },
    alt: { ar: 'الصلاحيات الخاصة لدور «المحاسب»: التحصيل والاسترداد، والتقارير المالية، والقيود وشجرة الحسابات، ووردية الصندوق، والتحويل بين الخزائن، واعتماد المصروفات', en: 'The accountant’s special permissions: collecting and refunds, financial reports, journals and the chart of accounts, cash shifts, treasury transfers and approving expenses' },
  },
];
