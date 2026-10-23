/**
 * The numbered steps of the help articles 11–16 (cms/seed/content/help.ts slugs) and of the four new ones (P7-E writes
 * their text): 17 groups-and-schedules «إعداد المجموعات والمواعيد», 18 notifications «الإشعارات», 19 dashboard «الصفحة
 * الرئيسية ومؤشراتها», 20 center-settings «إعدادات المركز: الهوية والشعار والإيصال». Keys `help.<slug>.step<n>`; where an
 * article numbers its sections (12: ٥–٩), the step keeps the article's number.
 */
import { API, type PortalLoginLinkResponse } from '@ecms/shared';
import { A, DESK, OG_SIZE, PHONE, block, button, reveal, scrollMain, scrollTo, tab, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import { CENTER_URL } from '../lib/world.js';

/** The guardian of the view's portal family (a different family per view: each one meets the privacy notice once). */
async function portalFamily(k: ShotKit): Promise<{ studentId: number; phone: string }> {
  const studentId = k.actor('portal');
  const api = await k.owner();
  const s = await api.get<{ guardianPhone: string }>(`/api/m/student/${studentId}`);
  // stored E.164; typed as a parent would, the local way (010…)
  return { studentId, phone: s.guardianPhone.startsWith('+20') ? `0${s.guardianPhone.slice(3)}` : s.guardianPhone };
}

/** A staff sign-in link to the portal for the view's guardian, opened in the guardian's browser. */
async function portalByLink(k: ShotKit): Promise<number> {
  const { studentId, phone } = await portalFamily(k);
  const api = await k.owner();
  const link = await api.post<PortalLoginLinkResponse>(API.portalAdmin.links, { studentId, phone });
  // the API names the door's host; the link's token works on it as it is
  await k.page.goto(link.url.replace(/^https?:\/\/[^/]+/, CENTER_URL));
  await k.page.locator(`${tid('portal-notice')}, ${tid(`portal-child-${studentId}`)}`).first().waitFor({ timeout: 30_000 });
  await k.settle();
  return studentId;
}

async function portalHome(k: ShotKit): Promise<number> {
  const studentId = k.actor('portal');
  if (!(await k.page.getByTestId(`portal-child-${studentId}`).isVisible().catch(() => false))) {
    if (!(await k.page.getByTestId('portal-notice').isVisible().catch(() => false))) await portalByLink(k);
    if (await k.page.getByTestId('portal-notice').isVisible().catch(() => false)) await k.tid('portal-notice-accept').click();
    await k.tid(`portal-child-${studentId}`).waitFor({ timeout: 30_000 });
    await k.settle();
  }
  return studentId;
}

export const HELP_SHOTS_B: Shot[] = [
  /* ================= 11 learning-platform «ربط المنصة التعليمية» */
  {
    key: 'help.learning-platform.step1', role: 'owner', path: A('/settings/center/lms'), views: DESK, wait: tid('lms-settings'),
    highlights: [{ target: tid('lms-public-key'), step: 1 }, { target: tid('lms-test'), step: 2 }],
    alt: { ar: 'مفاتيح المنصة التعليمية: المفتاح العام والمفتاح السري، ثم «اختبار الاتصال»', en: 'The learning platform keys: public key and secret key, then Test connection' },
  },
  {
    key: 'help.learning-platform.step2', role: 'owner', path: A('/settings/center/lms'), views: DESK, wait: tid('lms-settings'),
    prepare: async (k) => { await reveal(k, tid('lms-instance')); },
    highlights: [{ target: tid('lms-instance'), step: 3 }, { target: tid('lms-sync-from'), step: 4 }],
    alt: { ar: 'الموقع التعليمي والبيئة و«المزامنة ابتداءً من شهر»', en: 'The LMS site, the environment and «Sync from month»' },
  },
  {
    key: 'help.learning-platform.step3', role: 'owner', path: A('/lms/courses'), views: DESK, wait: tid('lms-mapping-grid'), viewport: { width: 1440, height: 1180 },
    highlights: (k) => [{ target: tid(`lms-cell-${k.facts.grades['sec3']}-${k.facts.anchor.slice(0, 7)}`), step: 5 }],
    alt: { ar: 'ربط الدورات بالصفوف: دورة لكل صف في كل شهر، أو «بدون دورة»', en: 'Mapping courses to grades: a course per grade each month, or «No course»' },
  },
  {
    key: 'help.learning-platform.step4', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await tab(k, 'المنصة', 'LMS'); },
    highlights: [{ target: tid('lms-account'), step: 6 }],
    alt: { ar: 'تبويب «المنصة» في صفحة الطالب: رقم حساب المنصة واشتراكاته', en: 'The student page’s LMS tab: the platform account number and its enrollments' },
  },
  {
    key: 'help.learning-platform.step5', role: 'owner', path: A('/lms/subscriptions'), views: DESK, wait: tid('lms-subscriptions-page'),
    highlights: [{ target: tid('lms-summary-attention'), step: 7 }],
    alt: { ar: '«اشتراكات المنصة»: حالة كل اشتراك، و«تحتاج متابعة» لما يحتاج إلى تدخل', en: 'Platform enrollments: each one’s status, and Needs attention for what needs a hand' },
  },

  /* ================= 12 whatsapp-business «ربط رقم المركز على واتساب للأعمال» (the in-app sections ٥–٩) */
  {
    key: 'help.whatsapp-business.step5', role: 'owner', path: A('/settings/center/whatsapp-business'), views: DESK, wait: tid('wa-section'),
    prepare: async (k) => { await scrollTo(k, '#wa-creds', 90); },
    highlights: [{ target: tid('wa-test'), step: 5 }],
    alt: { ar: '«بيانات الربط»: المعرّفات ورمز الوصول والمفتاح السري، ثم «اختبار الاتصال»', en: 'The credentials: the IDs, the access token and the app secret, then Test connection' },
  },
  {
    key: 'help.whatsapp-business.step6', role: 'owner', path: A('/settings/center/whatsapp-business'), views: DESK, wait: tid('wa-section'),
    prepare: async (k) => { await scrollTo(k, '#wa-webhook', 90); },
    highlights: [{ target: '#wa-webhook', step: 6 }],
    alt: { ar: '«الاستقبال»: ضبط الاستقبال تلقائيًا، وحالته «تم التحقق»', en: 'Receiving: the automatic setup of the webhook, and its Verified status' },
  },
  {
    key: 'help.whatsapp-business.step7', role: 'owner', path: A('/settings/center/whatsapp-business'), views: DESK, wait: tid('wa-section'),
    prepare: async (k) => { await scrollTo(k, '#wa-templates', 90); },
    highlights: [{ target: tid('wa-templates'), step: 7 }],
    alt: { ar: 'قوالب الرسائل: «إرسال القوالب للمراجعة» ثم «تحديث الحالة» حتى تصبح «معتمد»', en: 'Message templates: Submit for review, then Refresh status until they read Approved' },
  },
  {
    key: 'help.whatsapp-business.step8', role: 'owner', path: A('/settings/center/whatsapp-business'), views: DESK, wait: tid('wa-section'),
    prepare: async (k) => { await scrollTo(k, '#wa-notice', 90); },
    highlights: [{ target: '#wa-notice', step: 8 }],
    alt: { ar: 'إشعار معالجة بيانات واتساب للأعمال، مقبولًا من مالك المركز', en: 'The WhatsApp Business data processing notice, accepted by the center’s owner' },
  },
  {
    key: 'help.whatsapp-business.step9', role: 'owner', path: A('/settings/center/whatsapp-business'), views: DESK, wait: tid('wa-section'),
    prepare: async (k) => { await scrollTo(k, '#wa-enable', 90); },
    highlights: [{ target: '#wa-enable', step: 9 }],
    alt: { ar: 'تفعيل واتساب للأعمال: الإرسال التلقائي والمحادثات وإشعارات القراءة', en: 'Turning WhatsApp Business on: automatic sends, chats and read receipts' },
  },

  /* ================= 13 center-website «إنشاء موقع المركز ونشره» */
  {
    key: 'help.center-website.step1', role: 'trial-owner', path: '/settings/website/pages', views: DESK, wait: '[data-testid^="website-page-"]',
    highlights: [{ target: '[data-testid^="website-page-"]', step: 1 }],
    alt: { ar: 'الموقع المبدئي لمركز جديد: صفحات جاهزة من بيانات المركز، محفوظة مسودات حتى تُنشر', en: 'A new center’s starter site: pages drafted from the center’s data, kept as drafts until published' },
  },
  {
    key: 'help.center-website.step2', role: 'owner', path: A('/settings/website/theme'), views: DESK, wait: tid('website-theme-academic'),
    highlights: [{ target: tid('website-theme-academic'), step: 2 }],
    alt: { ar: '«التصميم»: أربعة تصميمات، ثم الألوان وشكل الزوايا والخط', en: 'The design: four themes, then the colors, the corners and the font' },
  },
  {
    key: 'help.center-website.step3', role: 'owner', path: A('/settings/website/pages'), views: DESK, wait: '[data-testid^="website-page-"]',
    highlights: (k) => [{ target: tid(`website-page-${k.facts.site.pages.find((p) => p.kind === 'home')!.id}`), step: 3 }],
    alt: { ar: '«الصفحات»: صفحات الموقع وحالة نشر كل صفحة', en: 'Pages: the site’s pages and each one’s publishing state' },
  },
  {
    key: 'help.center-website.step4', role: 'owner', path: A('/settings/website/teachers'), views: DESK, wait: '[data-testid^="website-teacher-"]',
    alt: { ar: '«المدرسون»: من يظهر في الموقع، ونبذة كل مدرس ومؤهلاته', en: 'Teachers: who appears on the site, with each teacher’s bio and qualifications' },
  },
  {
    key: 'help.center-website.step5', role: 'owner', path: A('/settings/website/groups'), views: DESK, wait: '[data-testid^="website-group-"]',
    alt: { ar: '«المجموعات الدراسية»: المجموعات المعروضة للزوار وإظهار الرسوم', en: 'Courses: the groups shown to visitors, and showing the fees' },
  },
  {
    key: 'help.center-website.step6', role: 'owner', path: A('/settings/website/settings'), views: DESK, wait: tid('website-settings-save'),
    alt: { ar: '«الإعدادات»: بيانات التواصل والخريطة والنسخة الإنجليزية', en: 'Settings: the contact details, the map and the English version' },
  },
  {
    key: 'help.center-website.step7', role: 'owner', path: A('/settings/website'), views: DESK, wait: tid('website-status'),
    highlights: [{ target: tid('website-publish-site'), step: 7 }],
    alt: { ar: '«نظرة عامة»: تفعيل الموقع و«نشر الموقع»', en: 'Overview: turning the site on and Publish the site' },
  },
  {
    key: 'help.center-website.step8', role: 'owner', path: A('/m/site-inquiry'), views: DESK, wait: tid('list-table'),
    highlights: [{ target: tid('list-row-0'), step: 8 }],
    alt: { ar: '«طلبات الالتحاق» الواردة من نموذج الموقع', en: 'The inquiries sent through the site’s form' },
  },

  /* ================= 14 portal «تفعيل بوابة الطلاب وأولياء الأمور» */
  {
    key: 'help.portal.step1', role: 'owner', path: A('/settings/center/portal'), views: DESK, wait: tid('portal-admin-section'),
    highlights: [{ target: block('pa-notice-title'), step: 1 }],
    alt: { ar: 'إشعار معالجة البيانات: يقرؤه مالك المركز ويقبله', en: 'The data processing notice, read and accepted by the center’s owner' },
  },
  {
    key: 'help.portal.step2', role: 'owner', path: A('/settings/center/portal'), views: DESK, wait: tid('portal-admin-section'),
    prepare: async (k) => { await scrollTo(k, block('pa-who-title'), 90); },
    highlights: [{ target: block('pa-who-title'), step: 2 }, { target: block('pa-show-title'), step: 3 }],
    alt: { ar: 'من يمكنه الدخول، وما يظهر في البوابة', en: 'Who can sign in, and what the portal shows' },
  },
  {
    key: 'help.portal.step3', role: 'owner', path: A('/settings/center/portal'), views: DESK, wait: tid('portal-admin-section'),
    prepare: async (k) => { await scrollTo(k, block('pa-otp-title'), 90); },
    highlights: [{ target: block('pa-otp-title'), step: 4 }],
    alt: { ar: 'رمز التحقق: القنوات والحد اليومي', en: 'The verification code: channels and the daily cap' },
  },
  {
    key: 'help.portal.step4', role: 'guardian', path: '/portal/login', views: PHONE, wait: tid('portal-phone'),
    prepare: async (k) => { await k.tid('portal-phone').fill((await portalFamily(k)).phone); await k.settle(); },
    highlights: [{ target: tid('portal-request-code'), step: 1 }],
    alt: { ar: 'ولي الأمر يُدخل رقم محموله ويضغط «إرسال الرمز»', en: 'A parent types their mobile number and presses Send code' },
  },
  {
    key: 'help.portal.step5', role: 'guardian', path: '/portal/login', views: PHONE, wait: tid('portal-phone'),
    prepare: async (k) => {
      await k.tid('portal-phone').fill((await portalFamily(k)).phone);
      await k.tid('portal-request-code').click();
      await k.page.locator(`[data-testid="portal-code"], [data-testid="portal-code"] input`).first().waitFor({ timeout: 30_000 });
      await k.settle();
    },
    highlights: [{ target: tid('portal-code'), step: 2 }],
    alt: { ar: 'إدخال رمز التحقق الذي وصل على واتساب أو في رسالة نصية', en: 'Typing the verification code received on WhatsApp or by text message' },
  },
  {
    key: 'help.portal.step6', role: 'guardian', path: '/portal/login', views: PHONE, wait: tid('portal-phone'),
    prepare: async (k) => { await portalByLink(k); await reveal(k, tid('portal-notice-accept'), 'center'); },
    highlights: [{ target: tid('portal-notice-accept'), step: 3 }],
    alt: { ar: 'إشعار الخصوصية عند أول دخول، ثم «موافق»', en: 'The privacy notice at the first sign-in, then I agree' },
  },
  {
    key: 'help.portal.step7', role: 'guardian', path: '/portal', views: PHONE, wait: tid('portal-shell'),
    prepare: async (k) => { await portalHome(k); },
    highlights: (k) => [{ target: tid(`portal-child-${k.actor('portal')}`), step: 4 }],
    alt: { ar: '«الطلاب»: أبناء ولي الأمر في المركز، ومنها تُفتح صفحة كل طالب', en: 'Students: the parent’s children at the center; each one opens their page' },
  },
  {
    key: 'help.portal.step8', role: 'guardian', path: '/portal', views: PHONE, wait: tid('portal-shell'),
    prepare: async (k) => {
      const id = await portalHome(k);
      await k.tid(`portal-child-${id}`).click();
      await k.page.waitForURL(/\/portal\/s\//);
      await k.settle();
    },
    alt: { ar: '«نظرة عامة» للطالب في البوابة: نسبة الحضور والحصة القادمة وآخر الدرجات', en: 'A student’s overview in the portal: attendance rate, next session and latest marks' },
  },
  {
    key: 'help.portal.step9', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['portalChild']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-portal').click(); await k.settle(); },
    highlights: [{ target: '[data-testid^="portal-link-"]', step: 5 }],
    alt: { ar: 'من صفحة الطالب: «إرسال رابط الدخول» لولي الأمر', en: 'From the student page: Send login link to the parent' },
  },

  /* ================= 15 whatsapp-chat «محادثات واتساب: الرد على أولياء الأمور من النظام» */
  {
    key: 'help.whatsapp-chat.step1', role: 'owner', path: A('/chat'), views: DESK, wait: tid('chat-list'),
    highlights: [{ target: '[data-testid^="chat-filter-"]', step: 1 }],
    alt: { ar: '«محادثات واتساب»: القائمة والتصفية: الكل، غير المقروءة، المسندة إليّ', en: 'WhatsApp chats: the list and its filters: all, unread, assigned to me' },
  },
  {
    key: 'help.whatsapp-chat.step2', role: 'owner', path: (k) => A(`/chat/${k.facts.conversations['c1']}`), views: DESK, wait: tid('chat-thread'),
    prepare: async (k) => { await k.tid('chat-text').fill(k.t('نعم، والموعد يوم الخميس في القاعة 1.', 'Yes — Thursday, in room 1.')); await k.settle(); },
    highlights: [{ target: tid('chat-text'), step: 2 }, { target: tid('chat-attach'), step: 3 }],
    alt: { ar: 'الرد من خانة «اكتب رسالة»، أو إرفاق صورة أو مستند', en: 'Answering in «Type a message», or attaching a photo or a document' },
  },
  {
    key: 'help.whatsapp-chat.step3', role: 'owner', path: (k) => A(`/chat/${k.facts.conversations['closed']}`), views: DESK, wait: tid('chat-thread'),
    highlights: [{ target: tid('chat-window'), step: 4 }],
    alt: { ar: 'انتهت نافذة الرد (24 ساعة): المتابعة بقالب معتمد', en: 'The 24-hour reply window has closed: continue with an approved template' },
  },
  {
    key: 'help.whatsapp-chat.step4', role: 'owner', path: A('/chat'), views: DESK, wait: tid('chat-list'),
    prepare: async (k) => { await k.tid('chat-start').click(); await k.settle(); },
    alt: { ar: '«محادثة جديدة» مع ولي أمر طالب', en: 'New conversation with a student’s parent' },
  },
  {
    key: 'help.whatsapp-chat.step5', role: 'owner', path: (k) => A(`/chat/${k.facts.conversations['c2']}`), views: DESK, wait: tid('chat-thread'),
    highlights: [{ target: tid('chat-assign'), step: 5 }, { target: tid('chat-close'), step: 6 }],
    alt: { ar: 'بيانات المحادثة: الطالب المرتبط، و«إسناد إلى»، و«إغلاق المحادثة»', en: 'The conversation details: the student, Assign to and Close the conversation' },
  },
  {
    key: 'help.whatsapp-chat.step6', role: 'owner', path: (k) => A(`/chat/${k.facts.conversations['optOut']}`), views: DESK, wait: tid('chat-thread'),
    highlights: [{ target: tid('chat-opt-out'), step: 7 }],
    alt: { ar: 'رقم طلب إيقاف الرسائل: لا يرسل إليه المركز حتى يُسمح بالرسائل مرة أخرى', en: 'A number that asked to stop messages: the center sends it nothing until messages are allowed again' },
  },

  /* ================= 16 subscription-and-payment «اشتراك المركز والدفع عبر فوري» — Phase 10: the two plans, cart payments */
  {
    key: 'help.subscription-and-payment.step1', role: 'trial-owner', path: '/subscription', views: DESK, wait: tid('subscription-checkout-card'),
    prepare: async (k) => { await scrollMain(k, tid('subscription-checkout-card'), 24); },
    highlights: [{ target: tid('subscription-plan-option-learning'), step: 1 }, { target: tid('subscription-period-month') }],
    alt: { ar: 'اختيار الباقة: الباقة الأساسية أو باقة التعلّم، ثم دورة الدفع: شهري أو سنوي، والأسعار شاملة الضريبة', en: 'Choosing the plan, the Basic plan or the Learning plan, then the billing period, monthly or yearly, VAT included' },
  },
  {
    key: 'help.subscription-and-payment.step2', role: 'trial-owner', path: '/subscription', views: DESK, wait: tid('subscription-checkout-card'),
    prepare: async (k) => { await scrollMain(k, tid('subscription-billing-details'), 24); },
    highlights: [{ target: tid('subscription-details-legalName'), step: 2 }, { target: tid('cart-continue'), step: 3 }],
    alt: { ar: '«بيانات الفاتورة»، ثم الانتقال إلى صفحة الدفع الآمنة', en: 'The invoice details, then on to the secure payment page' },
  },
  {
    key: 'help.subscription-and-payment.step3', role: 'fawry-owner', path: (k) => `/subscription/pay/${k.facts.fawryOrderRef}/reference`, views: DESK, wait: tid('cart-reference-number'),
    highlights: [{ target: tid('cart-reference-number'), step: 4 }],
    alt: { ar: 'الدفع في منافذ فوري: الرقم المرجعي وصلاحيته', en: 'Paying at a Fawry outlet: the reference number and until when it is valid' },
  },
  {
    key: 'help.subscription-and-payment.step4', role: 'owner', path: A('/subscription'), views: DESK, wait: tid('subscription-invoices'),
    prepare: async (k) => { await scrollMain(k, tid('subscription-invoices'), 120); },
    highlights: [{ target: tid('subscription-invoices'), step: 5 }],
    alt: { ar: 'الفواتير: فاتورة اشتراك المركز المدفوعة وبنودها ونسختها PDF', en: 'Invoices: the paid subscription invoice, its lines and its PDF' },
  },
  {
    key: 'help.subscription-and-payment.step5', role: 'owner', path: A('/subscription'), views: DESK, wait: tid('subscription-cancel'),
    prepare: async (k) => { await scrollMain(k, tid('subscription-cancel'), 420); },
    highlights: [{ target: tid('subscription-cancel'), step: 6 }],
    alt: { ar: '«إلغاء الاشتراك» في نهاية الفترة، مع إمكان التراجع', en: 'Cancel the subscription at the end of the period, which can be undone' },
  },

  /* ================= 17 groups-and-schedules «إعداد المجموعات والمواعيد» (new) */
  {
    key: 'help.groups-and-schedules.step1', role: 'owner', path: A('/m/group'), views: DESK, wait: tid('list-table'),
    highlights: [{ target: tid('cp-new'), step: 1 }],
    alt: { ar: 'المجموعات: المادة والمدرس والصف والقيمة وعدد المشتركين', en: 'Groups: subject, teacher, grade, fee and how many are enrolled' },
  },
  {
    key: 'help.groups-and-schedules.step2', role: 'owner', path: A('/m/group/new'), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await k.tid('field-name').locator('input').first().fill(k.t('كيمياء الثالث الثانوي', 'Chemistry — Secondary 3')).catch(async () => k.tid('field-name').fill('كيمياء الثالث الثانوي')); await k.settle(); },
    highlights: [{ target: '[data-testid^="schedule-"], app-schedule-editor, ecms-schedule-editor', step: 2 }],
    alt: { ar: 'مجموعة جديدة: البيانات والمواعيد الأسبوعية وخطة الدفع', en: 'A new group: its details, weekly schedule and payment plan' },
  },
  {
    key: 'help.groups-and-schedules.step3', role: 'owner', path: (k) => A(`/m/group/${k.facts.groups['phys12']}`), views: DESK, wait: tid('group-enroll'),
    highlights: [{ target: tid('group-enroll'), step: 3 }, { target: tid('group-generate-sessions'), step: 4 }],
    alt: { ar: 'صفحة المجموعة: «تسجيل طلاب» و«توليد الحصص»', en: 'The group page: Enroll students and Generate sessions' },
  },
  {
    key: 'help.groups-and-schedules.step4', role: 'owner', path: (k) => A(`/m/group/${k.facts.groups['phys12']}`), views: DESK, wait: tid('group-enroll'),
    prepare: async (k) => { await k.tid('group-enroll').click(); await k.settle(); },
    alt: { ar: 'تسجيل طلاب في المجموعة مع تاريخ البداية وخطة الدفع والخصم', en: 'Enrolling students with the start date, payment plan and discount' },
  },
  {
    key: 'help.groups-and-schedules.step5', role: 'owner', path: (k) => A(`/m/group/${k.facts.groups['phys12']}`), views: DESK, wait: tid('form-tab-sessions'),
    prepare: async (k) => { await k.tid('form-tab-sessions').click(); await k.settle(); },
    alt: { ar: '«الحصص القادمة» للمجموعة بعد توليد الحصص', en: 'The group’s upcoming sessions once generated' },
  },

  /* ================= 18 notifications «الإشعارات» (new) */
  {
    key: 'help.notifications.step1', role: 'owner', path: A('/'), views: DESK, wait: tid('notif-bell'),
    prepare: async (k) => { await k.tid('notif-bell').click(); await k.tid('notif-panel').waitFor(); await k.settle(); },
    highlights: [{ target: tid('notif-bell'), step: 1 }],
    alt: { ar: 'جرس الإشعارات وآخر ما حدث في المركز', en: 'The notifications bell and the latest events at the center' },
  },
  {
    key: 'help.notifications.step2', role: 'owner', path: A('/notifications'), views: DESK, wait: tid('notif-page'),
    highlights: [{ target: '[data-testid^="notif-category-"]', step: 2 }],
    alt: { ar: 'صفحة الإشعارات: التصفية حسب النوع، و«تحديد الكل كمقروء»', en: 'The notifications page: filtering by kind, and Mark all as read' },
  },
  {
    key: 'help.notifications.step3', role: 'owner', path: A('/settings/me'), views: DESK, wait: '[data-testid^="notif-mute-"]',
    prepare: async (k) => { await reveal(k, '[data-testid^="notif-mute-"]'); },
    highlights: [{ target: '[data-testid^="notif-mute-"]', step: 3 }],
    alt: { ar: 'إعداداتي: الإشعارات التي أريد استلامها وإشعارات سطح المكتب', en: 'My settings: which notifications to receive, and desktop notifications' },
  },
  {
    key: 'help.notifications.step4', role: 'owner', path: A('/settings/center/announcements'), views: DESK, wait: tid('announce-title'),
    highlights: [{ target: tid('announce-send'), step: 4 }],
    alt: { ar: 'الإعلانات: رسالة من الإدارة إلى جميع المستخدمين أو إلى أدوار محددة', en: 'Announcements: a message from the administration to all users or to chosen roles' },
  },

  /* ================= 19 dashboard «الصفحة الرئيسية ومؤشراتها» (new) */
  {
    key: 'help.dashboard.step1', role: 'owner', path: A('/'), views: DESK, wait: tid('kpi-activeStudents'),
    highlights: [{ target: '.kpis', step: 1 }],
    alt: { ar: 'مؤشرات الصفحة الرئيسية: الطلاب المستمرون وحصص اليوم ونسبة الحضور وصافي المحصّل والمتأخرات', en: 'The home page figures: active students, today’s sessions, attendance rate, net collected and overdue' },
  },
  {
    key: 'help.dashboard.step2', role: 'owner', path: A('/'), views: DESK, wait: tid('kpi-activeStudents'),
    highlights: [{ target: 'section.panel.sessions', step: 2 }],
    alt: { ar: 'حصص اليوم بحالاتها: انتهت، جارية الآن، قادمة، وعدد الحاضرين', en: 'Today’s sessions with their phase — over, running now, upcoming — and how many are present' },
  },
  {
    key: 'help.dashboard.step3', role: 'owner', path: A('/'), views: DESK, wait: tid('kpi-activeStudents'),
    highlights: [{ target: 'section.panel.overdue', step: 3 }],
    alt: { ar: 'أكثر الطلاب تأخرًا في السداد، مع زر التحصيل لكل طالب', en: 'The students most behind on fees, each with a Collect button' },
  },
  {
    key: 'help.dashboard.step4', role: 'owner', path: A('/'), views: DESK, wait: tid('kpi-activeStudents'),
    highlights: [{ target: 'nav.quick', step: 4 }],
    alt: { ar: 'الاختصارات: تحصيل، طالب جديد، استيراد طلاب، تسجيل الحضور', en: 'The shortcuts: Collect, New student, Import students, Take attendance' },
  },

  /* ================= 20 center-settings «إعدادات المركز: الهوية والشعار والإيصال» (new) */
  {
    key: 'help.center-settings.step1', role: 'owner', path: A('/settings/center/identity'), views: DESK, wait: tid('settings-save'),
    highlights: [{ target: '#logo-label', step: 1, pad: 10 }],
    alt: { ar: '«الهوية»: اسم المركز بالعربية والإنجليزية، والشعار', en: 'Identity: the center’s name in Arabic and English, and the logo' },
  },
  {
    key: 'help.center-settings.step2', role: 'owner', path: A('/settings/center/contact'), views: DESK, wait: tid('settings-save'),
    alt: { ar: '«التواصل»: الهاتف والعنوان اللذان يظهران على الإيصال', en: 'Contact: the phone and the address printed on the receipt' },
  },
  {
    key: 'help.center-settings.step3', role: 'owner', path: A('/settings/center/finance'), views: DESK, wait: tid('settings-save'),
    highlights: [{ target: '#paper-label', step: 3, pad: 10 }],
    alt: { ar: '«المالية»: طرق الدفع ومقاس ورق الإيصال ونص التذييل', en: 'Finance: payment methods, receipt paper and the footer text' },
  },
  {
    key: 'help.center-settings.step4', role: 'owner', path: (k) => `/print/receipt/${k.facts.paymentIds['today3']}`, views: DESK, wait: tid('receipt-doc'),
    crop: { kind: 'selector', selector: tid('receipt-doc'), pad: 24 },
    highlights: [{ target: tid('receipt-logo'), step: 4 }],
    alt: { ar: 'الإيصال بشعار المركز وبياناته', en: 'The receipt with the center’s logo and details' },
  },
  {
    key: 'help.center-settings.step5', role: 'owner', path: A('/settings/center/academic'), views: DESK, wait: tid('settings-save'),
    alt: { ar: '«الدراسة»: أيام العمل والعام الدراسي ووقت احتساب التأخير', en: 'Academic: working days, the school year and when a student counts as late' },
  },
];

void button; void OG_SIZE;
