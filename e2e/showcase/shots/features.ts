/**
 * Feature-page screenshots (docs/PHASE7-PLAN.md §E: «feature-rows with framed real screenshots»): one or more per
 * feature page of the marketing site (apps/api/src/cms/seed/pages/features.ts slugs), plus the dashboard and the
 * center's subscription. Keys `feat.<slug>.<screen>`.
 */
import { addDays, and } from '@ecms/shared';
import { A, ALL, DESK, PHONE, button, reveal, scrollTo, studentCode, tab, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import { CENTER_URL } from '../lib/world.js';

/** A scanner: the code typed fast, then Enter, with no text field focused (the page itself catches it). */
export async function scan(k: ShotKit, code: string, blur = true): Promise<void> {
  if (blur) await k.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await k.page.keyboard.type(code, { delay: 15 });
  await k.page.keyboard.press('Enter');
  await k.settle();
}

/** The reception screen with a student's card open (the code typed in the search box, as a scanner does it). */
export async function posCard(k: ShotKit, studentId: number): Promise<void> {
  const code = await studentCode(k, studentId);
  await k.tid('pos-scan').fill(code);
  await k.tid('pos-scan').press('Enter');
  await k.tid('pos-card').waitFor();
  await k.settle();
}

/** A real session of physics 12 around NOW (the kiosk decides by the server's clock); deleted by `kioskCleanup`. */
export async function kioskSession(k: ShotKit): Promise<number> {
  const api = await k.owner();
  const now = new Date();
  const hm = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  const start = new Date(now.getTime() - 5 * 60_000);
  // up to 80 minutes, never past the Cairo day's last minute (a session lies within one day)
  let end = new Date(now.getTime() + 80 * 60_000);
  if (hm(end) < hm(start)) end = new Date(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now)}T23:59:00+03:00`));
  if (hm(end) <= hm(now)) throw new Error('the kiosk shots need a session around now within one Cairo day: not in the day\'s last minutes');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now);
  const s = await api.post<{ id: number }>('/api/m/session', { groupId: k.facts.groups['phys12'], date: today, startTime: hm(start), endTime: hm(end), kind: 'makeup' });
  (k.stage as unknown as { tempSession?: number }).tempSession = s.id;
  return s.id;
}
export async function kioskCleanup(k: ShotKit): Promise<void> {
  const id = (k.stage as unknown as { tempSession?: number }).tempSession;
  if (!id) return;
  const api = await k.owner();
  await api.raw('DELETE', `/api/m/session/${id}`);
  (k.stage as unknown as { tempSession?: number }).tempSession = undefined;
}

/** The portal's home for `studentId`'s guardian, signed in with a staff link (the privacy notice accepted). */
export async function portalGuardianHome(k: ShotKit, studentId: number): Promise<number> {
  if (await k.page.getByTestId(`portal-child-${studentId}`).isVisible().catch(() => false)) return studentId;
  const api = await k.owner();
  const s = await api.get<{ guardianPhone: string }>(`/api/m/student/${studentId}`);
  const link = await api.post<{ url: string }>('/api/portal-admin/links', { studentId, phone: s.guardianPhone });
  await k.page.goto(link.url.replace(/^https?:\/\/[^/]+/, CENTER_URL));
  await k.page.locator(`[data-testid="portal-notice"], [data-testid="portal-child-${studentId}"]`).first().waitFor({ timeout: 30_000 });
  if (await k.page.getByTestId('portal-notice').isVisible().catch(() => false)) await k.tid('portal-notice-accept').click();
  await k.tid(`portal-child-${studentId}`).waitFor({ timeout: 30_000 });
  await k.settle();
  return studentId;
}

export const FEATURE_SHOTS: Shot[] = [
  /* ---------------------------------------------------------------- dashboard */
  {
    key: 'feat.dashboard.home', role: 'owner', path: A('/'), views: ALL, wait: tid('kpi-activeStudents'),
    alt: { ar: 'الصفحة الرئيسية لمركز النور التعليمي: مؤشرات اليوم وحصصه وأكثر الطلاب تأخرًا في السداد', en: 'The home page of Al-Nour Learning Center: today’s figures, its sessions and the students most behind on fees' },
  },

  /* ---------------------------------------------------------------- attendance (+ the kiosk and the cards) */
  {
    key: 'feat.attendance.day', role: 'owner', path: A('/attendance'), views: ALL, wait: tid('att-card-0'),
    alt: { ar: 'حصص اليوم في «تسجيل الحضور»: حصة انتهت، وحصة جارية الآن، وحصتان قادمتان', en: 'Today’s sessions in Take attendance: one over, one running now and two upcoming' },
  },
  {
    key: 'feat.attendance.sheet', role: 'owner', path: (k) => A(`/attendance/${k.facts.today['phys12']}`), views: ALL, wait: tid('att-scan'),
    alt: { ar: 'كشف حضور حصة الفيزياء الجارية: من حضر، ومن تأخر، ومن لم يُسجَّل بعد، مع التسميع والواجب', en: 'The register of the running physics session: present, late and not marked yet, with recitation and homework' },
  },
  {
    key: 'feat.attendance.sheet-done', role: 'owner', path: (k) => A(`/attendance/${k.facts.today['math12a']}`), views: DESK, wait: tid('att-scan'),
    alt: { ar: 'كشف حصة الرياضيات بعد تسجيل الحضور: الغائبون ورسائل واتساب المرسلة إلى أولياء أمورهم', en: 'The mathematics register once taken: the absent students and the WhatsApp messages sent to their parents' },
  },
  {
    key: 'feat.attendance.covered', role: 'owner', path: (k) => A(`/attendance/${k.facts.sessions['covered']}`), views: DESK, wait: tid('att-scan'),
    prepare: async (k) => { await reveal(k, tid(`att-row-${k.facts.students['coveredStudent']}`)); },
    highlights: (k) => [{ target: tid(`att-row-${k.facts.students['coveredStudent']}`) }],
    alt: { ar: 'طالب غاب عن حصته وحضر الدرس نفسه في المجموعة (ب): حالته «حضر في مجموعة أخرى»', en: 'A student who missed the session but attended the same lesson in group B: «Attended in another group»' },
  },
  {
    key: 'feat.attendance.kiosk', role: 'kiosk', path: '/kiosk', views: DESK, wait: tid('kiosk-prompt'),
    alt: { ar: 'جهاز الحضور الذاتي عند مدخل المركز: «امسح بطاقتك»', en: 'The self check-in device at the center’s entrance: «Scan your card»' },
  },
  {
    key: 'feat.attendance.kiosk-ok', role: 'kiosk', path: '/kiosk', views: DESK, clock: 'real',
    prepare: async (k) => {
      await kioskSession(k);
      const code = await studentCode(k, k.actor('kiosk'));
      await k.page.waitForTimeout(600);
      await scan(k, code, false);
      await k.tid('kiosk-greeting').waitFor();
      await k.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    },
    after: kioskCleanup, now: true,
    alt: { ar: 'الطالب يمسح بطاقته فيرحب به الجهاز ويسجل حضوره في حصته', en: 'A student scans the card: the device greets them and checks them in to their session' },
  },
  {
    key: 'feat.attendance.cards', role: 'owner', path: (k) => `/print/cards?groupId=${k.facts.groups['phys12']}`, views: DESK, wait: tid('cards-page'),
    alt: { ar: 'بطاقات طلاب مجموعة الفيزياء جاهزة للطباعة، لكل بطاقة رمز QR ورمز شريطي', en: 'The physics group’s student cards ready to print, each with a QR code and a barcode' },
  },

  /* ---------------------------------------------------------------- reception (the POS) */
  {
    key: 'feat.reception.card', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => { await posCard(k, k.actor('collect')); },
    alt: { ar: 'شاشة الاستقبال بعد مسح بطاقة الطالب: المستحق الآن، وحصص اليوم، والتحصيل بلوحة الأرقام', en: 'The reception screen after a card scan: what is due now, today’s sessions and collecting on the keypad' },
  },
  {
    key: 'feat.reception.receipt', role: 'owner', path: (k) => `/print/receipt/${k.facts.paymentIds['today1']}`, views: DESK, wait: tid('receipt-doc'),
    crop: { kind: 'selector', selector: tid('receipt-doc'), pad: 24 },
    alt: { ar: 'إيصال حراري 80 مم بشعار المركز، ورمز QR يفتح الإيصال على الإنترنت', en: 'An 80 mm thermal receipt with the center’s logo and a QR code that opens it online' },
  },
  {
    key: 'feat.reception.summary', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => { await k.tid('pos-summary').click(); await k.tid('pos-summary-dialog').waitFor(); await k.settle(); },
    alt: { ar: '«ملخص اليوم» لموظف الاستقبال: التحصيل حسب طريقة الدفع وكل إيصال', en: 'Today’s summary for the front desk: collections by payment method and every receipt' },
  },

  /* ---------------------------------------------------------------- payments */
  {
    key: 'feat.payments.student', role: 'owner', path: (k) => A(`/m/student/${k.actor('installments')}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await tab(k, 'خطة الدفع والمدفوعات', 'Plan & payments'); },
    alt: { ar: 'خطة دفع الطالب بالتقسيط: الأقساط المدفوعة والمستحقة وسجل المدفوعات', en: 'A student’s installment plan: paid and due installments and the payment history' },
  },
  {
    key: 'feat.payments.list', role: 'owner', path: A('/m/payment'), views: DESK, wait: tid('list-table'),
    alt: { ar: 'سجل المدفوعات: رقم الإيصال والتاريخ والطالب والمبلغ وطريقة الدفع', en: 'The payments register: receipt number, date, student, amount and payment method' },
  },
  {
    key: 'feat.payments.overdue', role: 'owner', path: A('/m/student'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => {
      await k.tid('cp-toggle').click();
      await k.tid('cp-filter-overdue').click();
      await k.page.keyboard.press('Escape');
      await k.settle();
    },
    alt: { ar: 'الطلاب المتأخرون في السداد مع المستحق على كل طالب', en: 'The students behind on their fees, with what each one owes' },
  },
  {
    key: 'feat.payments.refund', role: 'owner', path: (k) => `/print/refund/${k.facts.refundId}`, views: DESK, wait: tid('refund-voucher'),
    crop: { kind: 'selector', selector: tid('refund-voucher'), pad: 24 },
    alt: { ar: 'إيصال استرداد: المبلغ المسترد والمبلغ المستقطع وسحب الطالب من مجموعته', en: 'A refund voucher: the amount refunded, the deduction kept and the student withdrawn from the group' },
  },

  /* ---------------------------------------------------------------- marks and exams */
  {
    key: 'feat.marks.results-phone', role: 'public', path: (k) => `/s/${k.facts.resultsTokens[String(k.facts.students['star'])]}`, views: PHONE, wait: tid('results-page'),
    alt: { ar: 'صفحة نتائج الطالب على هاتف ولي الأمر: الحضور والتسميع والواجب والاختبارات لكل مادة', en: 'A student’s results page on a parent’s phone: attendance, recitation, homework and exams per subject' },
  },
  {
    key: 'feat.marks.results-desk', role: 'public', path: (k) => `/s/${k.facts.resultsTokens[String(k.facts.students['star'])]}`, views: DESK, wait: tid('results-page'),
    alt: { ar: 'صفحة نتائج الطالب: الحضور والتسميع والواجب والاختبارات لكل مادة', en: 'A student’s results page: attendance, recitation, homework and exams per subject' },
  },
  {
    key: 'feat.marks.exam-sheet', role: 'owner', path: (k) => A(`/m/exam/${k.facts.exams.find((e) => e.groupKey === 'phys12')!.id}`), views: DESK, wait: tid('exam-sheet'),
    alt: { ar: 'كشف درجات اختبار الفيزياء بعد نشر النتائج، مع التقدير لكل طالب', en: 'The physics exam’s score sheet with its results published and each student’s rating' },
  },
  {
    key: 'feat.marks.scores', role: 'owner', path: (k) => A(`/attendance/${k.facts.lastSession['math12b']}`), views: DESK, wait: tid('att-scan'),
    prepare: async (k) => { await scrollTo(k, '.rows', 160); },
    alt: { ar: 'درجات التسميع والواجب في كشف الحصة لكل طالب حاضر', en: 'Recitation and homework scores on the session register for every student present' },
  },

  /* ---------------------------------------------------------------- WhatsApp reminders */
  {
    key: 'feat.reminders.absences', role: 'owner', path: A('/reminders'), views: ALL, wait: '[data-testid^="rem-row-"]',
    alt: { ar: 'رسائل الغياب: أُرسلت إلى أولياء الأمور بضغطة واحدة من رقم المركز، وتظهر حالتها: تم التسليم، تمت القراءة', en: 'Absence messages sent to parents in one click from the center’s number, with their status: delivered, read' },
  },
  {
    key: 'feat.reminders.dues', role: 'owner', path: A('/reminders'), views: DESK, wait: '[data-testid^="rem-row-"]',
    prepare: async (k) => { await k.tid('rem-tab-due').click(); await k.settle(); await k.page.locator('[data-testid^="rem-row-"]').first().waitFor(); },
    alt: { ar: 'رسائل المستحقات للطلاب المتأخرين في السداد، وحالة كل رسالة', en: 'Fee reminders for the students behind on their fees, with each message’s status' },
  },

  /* ---------------------------------------------------------------- WhatsApp Business */
  {
    key: 'feat.whatsapp-business.settings', role: 'owner', path: A('/settings/center/whatsapp-business'), views: DESK, wait: tid('wa-section'),
    alt: { ar: 'ربط رقم المركز على واتساب للأعمال: بيانات الربط ونتيجة الاختبار وتقييم الجودة', en: 'Connecting the center’s WhatsApp Business number: the credentials, the test result and the quality rating' },
  },
  {
    key: 'feat.whatsapp-business.templates', role: 'owner', path: A('/settings/center/whatsapp-business'), views: DESK, wait: tid('wa-section'),
    prepare: async (k) => { await scrollTo(k, '#wa-templates', 90); },
    crop: { kind: 'selector', selector: '#wa-templates', pad: 28 },
    alt: { ar: 'قوالب الرسائل المعتمدة من Meta: الغياب والمستحقات والدرجات والاختبارات', en: 'The message templates approved by Meta: absences, fees, marks and exams' },
  },
  {
    key: 'feat.whatsapp-business.sending', role: 'owner', path: A('/settings/center/whatsapp-business'), views: DESK, wait: tid('wa-section'),
    prepare: async (k) => { await scrollTo(k, '#wa-enable', 90); },
    crop: { kind: 'selector', selector: '#wa-enable', pad: 28 },
    alt: { ar: 'الإرسال التلقائي ورسائل البوابة والحد اليومي للرسائل المباشرة', en: 'Automatic sends, portal codes and the daily cap of direct messages' },
  },
  {
    key: 'feat.whatsapp-business.ticks', role: 'owner', path: (k) => A(`/attendance/${k.facts.today['math12a']}`), views: DESK, wait: tid('att-scan'),
    prepare: async (k) => { await reveal(k, tid(`att-row-${k.facts.students['absentToday']}`)); },
    highlights: (k) => [{ target: tid(`att-row-${k.facts.students['absentToday']}`) }],
    alt: { ar: 'رسالة الغياب أُرسلت من كشف الحصة مباشرة، وحالتها «تمت القراءة»', en: 'The absence message sent straight from the register, marked «Read»' },
  },

  /* ---------------------------------------------------------------- WhatsApp chat */
  {
    key: 'feat.whatsapp-chat.inbox', role: 'owner', path: (k) => A(`/chat/${k.facts.conversations['c2']}`), views: DESK, wait: tid('chat-thread'),
    alt: { ar: '«محادثات واتساب»: ولي أمر يرسل صورة واجب ابنه ويصله الرد من رقم المركز', en: 'WhatsApp chats: a parent sends a photo of the homework and gets the answer from the center’s number' },
  },
  {
    key: 'feat.whatsapp-chat.list-phone', role: 'secretary', path: A('/chat'), views: PHONE, wait: tid('chat-list'),
    alt: { ar: 'قائمة المحادثات على الهاتف: الطالب المرتبط بكل رقم وعدد الرسائل غير المقروءة', en: 'The chats on a phone: the student each number belongs to and the unread count' },
  },
  {
    key: 'feat.whatsapp-chat.thread-phone', role: 'secretary', path: (k) => A(`/chat/${k.facts.conversations['c3']}`), views: PHONE, wait: tid('chat-thread'),
    alt: { ar: 'محادثة على الهاتف: رسالة صوتية من ولي الأمر ورد المركز', en: 'A chat on a phone: a parent’s voice note and the center’s answer' },
  },
  {
    key: 'feat.whatsapp-chat.absence-reply', role: 'owner', path: (k) => A(`/chat/${k.facts.conversations['absence']}`), views: DESK, wait: tid('chat-thread'),
    alt: { ar: 'ولي أمر يرد على رسالة الغياب، فتصل رسالته إلى «محادثات واتساب»', en: 'A parent answers the absence message, and the reply arrives in WhatsApp chats' },
  },

  /* ---------------------------------------------------------------- the center's website */
  {
    key: 'feat.center-website.public', role: 'public', path: (k) => (k.lang === 'en' ? '/en' : '/'), views: ALL, wait: 'main',
    alt: { ar: 'موقع مركز النور التعليمي كما يراه الزوار، بتصميم «أكاديمي»', en: 'Al-Nour Learning Center’s website as visitors see it, in the «Academic» design' },
  },
  {
    key: 'feat.center-website.courses', role: 'public', path: (k) => (k.lang === 'en' ? '/en/courses' : '/courses'), views: DESK, wait: 'main',
    alt: { ar: 'صفحة المجموعات الدراسية على موقع المركز: المادة والصف والمدرس والمواعيد والرسوم', en: 'The courses page of the center’s site: subject, grade, teacher, schedule and fee' },
  },
  {
    key: 'feat.center-website.builder', role: 'owner', path: A('/settings/website'), views: DESK, wait: tid('website-status'),
    alt: { ar: 'إدارة موقع المركز: الحالة والنشر والصفحات والمدرسون والمجموعات وطلبات الالتحاق', en: 'Managing the center’s website: status, publishing, pages, teachers, courses and inquiries' },
  },
  {
    key: 'feat.center-website.editor', role: 'owner', path: (k) => A(`/settings/website/pages/${k.facts.site.pages.find((p) => p.kind === 'home')!.id}`), views: DESK, wait: tid('cms-outline'),
    alt: { ar: 'محرر صفحات الموقع: الأقسام على اليمين والمعاينة الحية على الشاشة', en: 'The page editor: the sections beside a live preview' },
  },
  {
    key: 'feat.center-website.theme', role: 'owner', path: A('/settings/website/theme'), views: DESK, wait: tid('website-theme-academic'),
    alt: { ar: 'اختيار تصميم الموقع وألوانه وخطه من أربعة تصميمات جاهزة', en: 'Choosing the site’s design, colors and font from four ready designs' },
  },
  {
    key: 'feat.center-website.inquiries', role: 'owner', path: A('/m/site-inquiry'), views: DESK, wait: tid('list-table'),
    alt: { ar: 'طلبات الالتحاق الواردة من نموذج الموقع، مع حالة كل طلب', en: 'The inquiries sent through the site’s form, each with its status' },
  },

  /* ---------------------------------------------------------------- the portal */
  {
    key: 'feat.portal.settings', role: 'owner', path: A('/settings/center/portal'), views: DESK, wait: tid('portal-admin-section'),
    alt: { ar: 'إعدادات بوابة الطلاب وأولياء الأمور: من يدخل، وما يظهر، ورمز التحقق', en: 'The student and guardian portal settings: who signs in, what it shows and the verification code' },
  },
  {
    key: 'feat.portal.student-tab', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['portalChild']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-portal').click(); await k.settle(); },
    alt: { ar: 'تبويب «البوابة» في صفحة الطالب: أرقام المحمول المسموح لها ورابط الدخول', en: 'The Portal tab of a student page: the mobiles allowed in and the sign-in link' },
  },

  {
    key: 'feat.portal.home-phone', role: 'public', path: '/portal', views: PHONE, wait: 'body',
    prepare: async (k) => { await portalGuardianHome(k, k.actor('portalFeat')); },
    alt: { ar: 'البوابة على هاتف ولي الأمر: أبناؤه في المركز', en: 'The portal on a parent’s phone: their children at the center' },
  },
  {
    key: 'feat.portal.student-phone', role: 'public', path: '/portal', views: PHONE, wait: 'body',
    prepare: async (k) => {
      const id = await portalGuardianHome(k, k.actor('portalFeat'));
      await k.tid(`portal-child-${id}`).click();
      await k.page.waitForURL(/\/portal\/s\//);
      await k.settle();
    },
    alt: { ar: 'صفحة الطالب في البوابة: نسبة الحضور والحصة القادمة والدرجات والمستحقات', en: 'A student in the portal: attendance rate, next session, marks and dues' },
  },

  /* ---------------------------------------------------------------- the subscription */
  {
    key: 'feat.subscription.active', role: 'owner', path: A('/subscription'), views: DESK, wait: tid('subscription-page'),
    alt: { ar: '«اشتراك المركز» ساري: الباقة وفترة الاشتراك والفواتير المدفوعة', en: 'The center’s subscription, active: the plan, the period and the paid invoices' },
  },
  {
    key: 'feat.subscription.checkout', role: 'trial-owner', path: '/subscription', views: DESK, wait: tid('subscription-checkout'),
    alt: { ar: 'الاشتراك الآن: شهري أو سنوي، والأسعار شاملة ضريبة القيمة المضافة، والدفع بالبطاقة أو في منافذ فوري', en: 'Subscribe now: monthly or yearly, VAT included, paid by card or at Fawry outlets' },
  },
  {
    key: 'feat.subscription.fawry', role: 'fawry-owner', path: '/subscription', views: DESK, wait: tid('subscription-reference'),
    alt: { ar: 'الرقم المرجعي للدفع في منافذ فوري وصلاحيته', en: 'The reference number for paying at a Fawry outlet, and until when it is valid' },
  },

  /* ---------------------------------------------------------------- users and roles */
  {
    key: 'feat.roles.users', role: 'owner', path: A('/settings/center/users'), views: DESK, wait: tid('users-table'),
    alt: { ar: 'مستخدمو المركز وأدوارهم: المالك والسكرتير والاستقبال والمدرسون وجهاز الحضور الذاتي', en: 'The center’s users and their roles: owner, secretary, reception, teachers and the self check-in device' },
  },
  {
    key: 'feat.roles.roles', role: 'owner', path: A('/settings/center/roles'), views: DESK, wait: 'table, [role="table"], .roles',
    alt: { ar: 'الأدوار والصلاحيات: ما يستطيع كل دور رؤيته وتعديله', en: 'Roles and permissions: what each role can see and change' },
  },
  {
    key: 'feat.roles.teacher-view', role: 'teacher', path: A('/'), views: DESK, wait: tid('shell-sidebar'),
    alt: { ar: 'ما يراه المدرس: مجموعاته وحصصه فقط، دون أي مبالغ', en: 'What a teacher sees: their own groups and sessions only, and no money' },
  },

  /* ---------------------------------------------------------------- the LMS */
  {
    key: 'feat.lms.mapping', role: 'owner', path: A('/lms/courses'), views: DESK, wait: tid('lms-mapping-grid'),
    prepare: async (k) => { await scrollTo(k, `[data-testid^="lms-cell-${k.facts.grades['prep3']}-"]`, 260); },
    alt: { ar: 'ربط دورات المنصة التعليمية بالصفوف الدراسية لكل شهر', en: 'Mapping the learning platform’s courses to the grades, month by month' },
  },
  {
    key: 'feat.lms.subscriptions', role: 'owner', path: A('/lms/subscriptions'), views: DESK, wait: tid('lms-subscriptions-page'),
    prepare: async (k) => { await k.tid('lms-summary-live').click(); await k.settle(); },
    alt: { ar: 'اشتراكات المنصة: يشترك الطالب في دورته تلقائيًا عند سداد الشهر', en: 'Platform enrollments: a student is enrolled in the course automatically once the month is paid' },
  },

  /* ---------------------------------------------------------------- import / export */
  {
    key: 'feat.import-export.export', role: 'owner', path: A('/m/student'), views: DESK, wait: tid('list-table'),
    prepare: async (k) => {
      await k.tid('cp-actions').click();
      await k.tid('cp-export').click();
      await k.tid('export-dialog').waitFor();
      await k.settle();
    },
    alt: { ar: 'تصدير قائمة الطلاب إلى ملف إكسل بالأعمدة التي تختارها', en: 'Exporting the students list to an Excel file with the columns you choose' },
  },
  {
    key: 'feat.import-export.students', role: 'owner', path: A('/m/student'), views: ALL, wait: '[data-testid="list-table"], ecms-mobile-cards',
    alt: { ar: 'قائمة الطلاب: الكود والصف ورقم المحمول والمستحق والحالة، مع البحث والتصفية', en: 'The students list: code, grade, mobile, amount due and status, with search and filters' },
  },

  /* ---------------------------------------------------------------- the center's address */
  {
    key: 'feat.center-address.domain', role: 'owner', path: A('/settings/center/domain'), views: DESK, wait: 'main',
    alt: { ar: 'رابط المركز الخاص alnour.ecms.tadreb.live وإضافة نطاق خاص', en: 'The center’s own address alnour.ecms.tadreb.live, and adding its own domain' },
  },
];

export { addDays, and, button, CENTER_URL };
