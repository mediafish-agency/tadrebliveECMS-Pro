import { RESULT_SEND_PERM, TID, type TourDef } from '@ecms/shared';
import { centerStep, defineTour } from './helpers';

/**
 * The engine models' own record pages. A model whose page is the generic form (FormView in the engine shell: teacher,
 * payment plan, enrollment) or the shell with its own sections (the website inquiry) sets `extends: 'form'`, so the
 * generic steps (breadcrumbs, fields, «حفظ», the pager, «إجراءات») come first while `form` is unseen. The exam page
 * (FORM_OVERRIDES.exam: the shell around the exam sheet; `/m/exam/new` is a group picker without it) and the refund
 * (read only: no «حفظ», no «إجراءات», nothing to type) have tours of their own. Users and roles have no record page in
 * the staff app: «إعدادات المركز» → «المستخدمون» / «الأدوار والصلاحيات» manage them (settings-extra.ts).
 * Each tour's `perms` is its menu item's read permission (navCan: a teacher-limited user never gets refunds or
 * website inquiries).
 */

/**
 * The exam page (help 08 §2–4): the header, «تعديل بيانات الاختبار», the sheet's counters, scores and autosave,
 * «نشر النتائج», the WhatsApp queue (a published exam only). `/m/exam/new` shows only the first step (on the group
 * picker); `ready` is the header, so the tour starts by itself on a saved exam only.
 */
export const FORM_EXAM_TOUR = defineTour({
  id: 'form-exam',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'exam',
  perms: ['exam:read'],
  help: '/help/marks/marks-exams-results',
  ready: TID.exam.header,
  steps: [
    { id: 'header', anchors: [TID.exam.header, TID.exam.newGroup], placement: 'bottom' },
    // the shell saves the exam's own fields (store.canWrite: exam:update)
    { id: 'details', anchors: [TID.exam.details], perms: ['exam:update'], placement: 'bottom' },
    { id: 'summary', anchors: [TID.exam.summary], placement: 'bottom' },
    { id: 'scores', anchors: [TID.exam.rows], perms: ['exam:mark'], placement: 'top' },
    { id: 'autosave', anchors: [TID.exam.saveBar], perms: ['exam:mark'], placement: 'top' },
    // «نشر النتائج» / «إلغاء النشر» (exam:update), else the published state
    { id: 'publish', anchors: [TID.exam.publish, TID.exam.unpublish, TID.exam.state], placement: 'bottom' },
    // only once published, for users who may send results (canSendResults)
    { id: 'whatsapp', anchors: [TID.exam.waQueue], perms: [RESULT_SEND_PERM], placement: 'top' },
  ],
});

/** A teacher (help 26 §2): the name and title, the mobile, the code, the share; the sign-in account is a user. */
export const FORM_TEACHER_TOUR = defineTour({
  id: 'form-teacher',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'teacher',
  extends: 'form',
  perms: ['teacher:read'],
  help: '/help/getting-started/master-data',
  ready: TID.form.field('nameAr'),
  steps: [
    { id: 'name', anchors: [TID.form.field('nameAr')], placement: 'bottom' },
    { id: 'phone', anchors: [TID.form.field('phone')], placement: 'bottom' },
    { id: 'code', anchors: [TID.form.field('code')], placement: 'bottom' },
    { id: 'share', anchors: [TID.form.field('shareType')], placement: 'top' },
    centerStep('account'),
  ],
});

/** A payment plan (help 07 §1; billing.logic generateInstallments): the type, the amount, installments, due day, fee. */
export const FORM_PAYMENT_PLAN_TOUR = defineTour({
  id: 'form-payment-plan',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'payment-plan',
  extends: 'form',
  perms: ['payment-plan:read'],
  help: '/help/payments/plans-credit-refunds',
  ready: TID.form.field('type'),
  steps: [
    { id: 'type', anchors: [TID.form.field('type')], placement: 'bottom' },
    { id: 'amount', anchors: [TID.form.field('amount')], placement: 'bottom' },
    { id: 'installments', anchors: [TID.form.field('installmentsCount')], placement: 'bottom' },
    { id: 'due', anchors: [TID.form.field('dueDay')], placement: 'top' },
    { id: 'fee', anchors: [TID.form.field('registrationFee')], placement: 'top' },
    centerStep('groups'),
  ],
});

/** An enrollment (help 27 §4; domain hooks: the status drives the student's plan, a full group refuses «مشترك»). */
export const FORM_ENROLLMENT_TOUR = defineTour({
  id: 'form-enrollment',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'enrollment',
  extends: 'form',
  perms: ['enrollment:read'],
  help: '/help/getting-started/student-page',
  ready: TID.form.status,
  steps: [
    { id: 'status', anchors: [TID.form.status], placement: 'bottom' },
    { id: 'group', anchors: [TID.form.field('groupId')], placement: 'bottom' },
    { id: 'dates', anchors: [TID.form.field('startDate')], placement: 'bottom' },
    { id: 'withdraw', anchors: [TID.form.field('withdrawReason')], placement: 'top' },
  ],
});

/** A refund (help 07 §4–5): read only — its state, details, cancellation; printing and voiding live on the student. */
export const FORM_REFUND_TOUR = defineTour({
  id: 'form-refund',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'refund',
  perms: ['refund:read'],
  help: '/help/payments/plans-credit-refunds',
  ready: TID.form.body,
  steps: [
    { id: 'status', anchors: [TID.form.status], placement: 'bottom' },
    { id: 'details', anchors: [TID.form.body], placement: 'top' },
    { id: 'void', anchors: [TID.form.field('voidReason')], placement: 'top' },
    centerStep('account'),
  ],
});

/** A website inquiry (help 13 §8): call / WhatsApp, «تسجيل طالب جديد بهذه البيانات», the status, the request, follow-up. */
export const FORM_SITE_INQUIRY_TOUR = defineTour({
  id: 'form-site-inquiry',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'site-inquiry',
  extends: 'form',
  perms: ['site-inquiry:read'],
  help: '/help/website/center-website',
  ready: TID.website.inquiryActions,
  steps: [
    { id: 'actions', anchors: [TID.website.inquiryActions], placement: 'bottom' },
    // only before a student is linked, for student:create
    { id: 'register', anchors: [TID.website.inquiryRegister], perms: ['student:create'], placement: 'bottom' },
    { id: 'status', anchors: [TID.form.status], placement: 'bottom' },
    { id: 'request', anchors: [TID.form.field('kind')], placement: 'bottom' },
    { id: 'follow', anchors: [TID.form.field('assignedTo')], placement: 'top' },
  ],
});

export const MODEL_FORM_TOURS: readonly TourDef[] = [
  FORM_EXAM_TOUR, FORM_TEACHER_TOUR, FORM_PAYMENT_PLAN_TOUR, FORM_ENROLLMENT_TOUR, FORM_REFUND_TOUR, FORM_SITE_INQUIRY_TOUR,
];
