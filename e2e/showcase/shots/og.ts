/**
 * Open Graph pictures (docs/PHASE7-PLAN.md §E «OG images»): 1200 × 630 CSS px at 2x, captured once (ar-desk); the
 * media's `og` file is then the same picture at 1200 × 630. A default, one per feature page, one per help category and
 * one per landing page — each a different screen (the manifest refuses two items with the same picture).
 */
import { A, OG_SIZE, OG_VIEW, scrollMain, scrollTo, tab, tid, type Shot } from '../lib/shot-kit.js';
import { playLecture } from './learning.js';
import { posCard } from './features.js';

const og = (key: string, s: Omit<Shot, 'key' | 'views' | 'viewport'>): Shot => ({ key, views: OG_VIEW, viewport: OG_SIZE, ...s });

export const OG_SHOTS: Shot[] = [
  og('og.default', { role: 'owner', path: A('/'), wait: tid('kpi-activeStudents'),
    alt: { ar: 'ECMS Pro: إدارة المراكز التعليمية — الصفحة الرئيسية لمركز النور التعليمي', en: 'ECMS Pro: education center management — the home page of Al-Nour Learning Center' } }),

  /* ---------------- the feature pages */
  og('og.feat.attendance', { role: 'owner', path: (k) => A(`/attendance/${k.facts.today['phys12']}`), wait: tid('att-scan'),
    alt: { ar: 'تسجيل الحضور من كشف الحصة', en: 'Taking attendance on the session register' } }),
  og('og.feat.reception', { role: 'reception', path: '/pos', wait: tid('pos-page'), prepare: async (k) => { await posCard(k, k.facts.students['overdueNotReminded']!); },
    alt: { ar: 'شاشة الاستقبال: التحصيل والإيصال من بطاقة الطالب', en: 'The reception screen: collecting and printing from the student’s card' } }),
  og('og.feat.payments', { role: 'owner', path: (k) => A(`/m/student/${k.actor('installments')}`), wait: tid('form-root'),
    prepare: async (k) => { await tab(k, 'خطة الدفع والمدفوعات', 'Plan & payments'); },
    alt: { ar: 'خطط الدفع والأقساط والمدفوعات', en: 'Payment plans, installments and payments' } }),
  og('og.feat.marks', { role: 'public', path: (k) => `/s/${k.facts.resultsTokens[String(k.facts.students['star'])]}`, wait: tid('results-page'),
    alt: { ar: 'نتائج الطالب: الحضور والتسميع والواجب والاختبارات', en: 'A student’s results: attendance, recitation, homework and exams' } }),
  og('og.feat.reminders', { role: 'owner', path: A('/reminders'), wait: '[data-testid^="rem-row-"]',
    alt: { ar: 'رسائل الغياب والمستحقات عبر واتساب', en: 'Absence and fee messages on WhatsApp' } }),
  og('og.feat.whatsapp-business', { role: 'owner', path: A('/settings/center/whatsapp-business'), wait: tid('wa-section'),
    alt: { ar: 'ربط رقم المركز على واتساب للأعمال', en: 'Connecting the center’s WhatsApp Business number' } }),
  og('og.feat.whatsapp-chat', { role: 'owner', path: (k) => A(`/chat/${k.facts.conversations['c2']}`), wait: tid('chat-thread'),
    alt: { ar: 'محادثات واتساب مع أولياء الأمور', en: 'WhatsApp chats with parents' } }),
  og('og.feat.center-website', { role: 'public', path: '/', wait: 'main',
    alt: { ar: 'موقع المركز على الإنترنت', en: 'The center’s own website' } }),
  og('og.feat.portal', { role: 'owner', path: A('/settings/center/portal'), wait: tid('portal-admin-section'),
    alt: { ar: 'بوابة الطلاب وأولياء الأمور', en: 'The student and guardian portal' } }),
  og('og.feat.lms', { role: 'owner', path: A('/lms/subscriptions'), wait: tid('lms-subscriptions-page'),
    alt: { ar: 'الربط مع المنصة التعليمية', en: 'The learning platform integration' } }),
  og('og.feat.roles', { role: 'owner', path: A('/settings/center/roles'), wait: 'main',
    alt: { ar: 'المستخدمون والأدوار والصلاحيات', en: 'Users, roles and permissions' } }),
  og('og.feat.import-export', { role: 'owner', path: A('/m/student'), wait: tid('list-table'),
    alt: { ar: 'الطلاب: الاستيراد والتصدير بملفات إكسل', en: 'Students: import and export with Excel files' } }),
  og('og.feat.center-address', { role: 'owner', path: A('/settings/center/domain'), wait: 'main',
    alt: { ar: 'رابط المركز الخاص ونطاقه', en: 'The center’s own address and domain' } }),
  // Phase 10: «التعلّم» — the course with its units and lessons (the staff side)
  og('og.feat.learning', { role: 'owner', path: (k) => A(`/learning/courses/${k.facts.learning!.courses.physics}`), wait: '[data-testid^="lrn-course-unit"]',
    prepare: async (k) => { await scrollMain(k, '[data-testid^="lrn-course-tab"]', 16); },
    alt: { ar: 'التعلّم: مقرر بوحداته ودروسه في ECMS Pro', en: 'Learning: a course with its units and lessons in ECMS Pro' } }),
  og('og.feat.desktop', { role: 'reception', path: '/pos', wait: tid('pos-page'),
    alt: { ar: 'تطبيق الكمبيوتر وشاشة الاستقبال', en: 'The desktop app and the reception screen' } }),

  /* ---------------- the help categories */
  og('og.help.getting-started', { role: 'trial-owner', path: '/', wait: tid('onboarding-card'),
    alt: { ar: 'البدء: ابدأ مركزك في خمس خطوات', en: 'Getting started: start your center in five steps' } }),
  og('og.help.attendance', { role: 'owner', path: (k) => A(`/attendance/${k.facts.sessions['covered']}`), wait: tid('att-scan'),
    alt: { ar: 'الحضور: الكشف ورقم الحصة', en: 'Attendance: the register and the lesson number' } }),
  og('og.help.reception', { role: 'reception', path: '/pos', wait: tid('pos-page'),
    prepare: async (k) => { await k.tid('pos-summary').click(); await k.tid('pos-summary-dialog').waitFor(); await k.settle(); },
    alt: { ar: 'الاستقبال والتحصيل: ملخص اليوم', en: 'Front desk and payments: today’s summary' } }),
  og('og.help.payments', { role: 'owner', path: A('/m/installment'), wait: tid('list-table'),
    alt: { ar: 'المدفوعات: المستحقات والأقساط', en: 'Payments: dues and installments' } }),
  og('og.help.marks', { role: 'owner', path: (k) => A(`/m/exam/${k.facts.exams.find((e) => e.groupKey === 'math11')!.id}`), wait: tid('exam-sheet'),
    alt: { ar: 'الدرجات والنتائج: كشف الاختبار', en: 'Marks and results: the exam sheet' } }),
  og('og.help.messages', { role: 'owner', path: A('/reminders'), wait: '[data-testid^="rem-row-"]',
    prepare: async (k) => { await k.tid('rem-tab-due').click(); await k.settle(); },
    alt: { ar: 'رسائل أولياء الأمور: رسائل المستحقات', en: 'Messages to parents: fee reminders' } }),
  og('og.help.website', { role: 'owner', path: A('/settings/website'), wait: tid('website-status'),
    alt: { ar: 'موقع المركز: الحالة والنشر', en: 'The center website: status and publishing' } }),
  og('og.help.portal', { role: 'owner', path: (k) => A(`/m/student/${k.facts.students['portalChild']}`), wait: tid('form-root'),
    prepare: async (k) => { await k.tid('form-tab-portal').click(); await k.settle(); },
    alt: { ar: 'البوابة: رابط الدخول لولي الأمر', en: 'The portal: the parent’s sign-in link' } }),
  og('og.help.subscription', { role: 'owner', path: A('/subscription'), wait: tid('subscription-page'),
    alt: { ar: 'اشتراك المركز', en: 'The center’s subscription' } }),
  og('og.help.admin', { role: 'owner', path: A('/settings/center/users'), wait: tid('users-table'),
    alt: { ar: 'الإدارة: المستخدمون والأدوار', en: 'Administration: users and roles' } }),

  /* ---------------- the landing pages */
  og('og.landing.whatsapp-messages', { role: 'owner', path: (k) => A(`/chat/${k.facts.conversations['absence']}`), wait: tid('chat-thread'),
    alt: { ar: 'رسالة الغياب ورد ولي الأمر على واتساب', en: 'The absence message and the parent’s reply on WhatsApp' } }),
  og('og.landing.attendance-reception', { role: 'owner', path: A('/attendance'), wait: tid('att-card-0'),
    alt: { ar: 'حصص اليوم وتسجيل الحضور', en: 'Today’s sessions and taking attendance' } }),
  og('og.landing.fees-receipts', { role: 'owner', path: A('/m/payment'), wait: tid('list-table'),
    alt: { ar: 'المدفوعات والإيصالات', en: 'Payments and receipts' } }),
  // Phase 10: /p/learning-video — the student's protected lecture with its moving watermark
  og('og.landing.learning-video', { role: 'learner', path: (k) => `/portal/learn/s/${k.facts.learning!.learners['learn.ar-desk']!.studentId}/l/${k.facts.learning!.lessons.lecture}`,
    wait: tid('learn-player-start'), prepare: async (k) => { await playLecture(k, 12); await scrollMain(k, tid('learn-player'), 8); },
    alt: { ar: 'محاضرة فيديو محمية في بوابة الطالب، وعليها علامة مائية متحركة', en: 'A protected video lecture in the student’s portal, with a moving watermark' } }),
  og('og.landing.center-website', { role: 'owner', path: (k) => A(`/settings/website/pages/${k.facts.site.pages.find((p) => p.kind === 'home')!.id}`), wait: tid('cms-outline'),
    alt: { ar: 'محرر موقع المركز', en: 'The center website editor' } }),
];

void scrollTo;
