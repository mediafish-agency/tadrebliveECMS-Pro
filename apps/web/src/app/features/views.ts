import type { Type } from '@angular/core';

/**
 * OWNER: F3 (the `tenant`, `saas-plan` and `lead` entries are the /admin console's pages, W1). Custom form views per model (lazy). The engine's
 * /m/:model/:id host renders the override instead of the generic FormView. Override components MUST declare
 * `recordId = input.required<string>()` ('new' or the numeric id as a string) — the host passes it.
 */
/**
 * Models created by a page of their own instead of the generic form (no API `create` in the registry): the list
 * still shows its «+ جديد» CTA and it opens this route.
 */
export const CREATE_ROUTES: Record<string, string> = {
  tenant: '/centers/new',
  /** «باقة جديدة» (W1's plan page: the plan, then its prices) */
  'saas-plan': '/plans/new',
  /** pick the group, then «اختبار جديد» (POST /api/exams checks exam:create; ExamForm renders ExamNew for 'new') */
  exam: '/m/exam/new',
  /** «الحسابات» (accounting.ts): the forms of POST API.acc.expenses / income (expense:create / income:create) */
  expense: '/accounting/expenses/new',
  income: '/accounting/income/new',
  /** ACC-2: POST API.acc.vendorBills / vendorPayments (vendor-bill:create / vendor-payment:create) */
  'vendor-bill': '/accounting/vendor-bills/new',
  'vendor-payment': '/accounting/vendor-payments/new',
};

export const FORM_OVERRIDES: Record<string, () => Promise<Type<unknown>>> = {
  tenant: () => import('./admin/centers/center-detail.page').then((m) => m.CenterDetailPage),
  'saas-plan': () => import('./admin/plans/plan-edit.page').then((m) => m.PlanEditPage),
  /** «الإضافة» (Phase 10, W2): the add-on (the storage pack), what it raises per pack, its prices per pack and a preview */
  'saas-addon': () => import('./admin/plans/addon-edit.page').then((m) => m.AddonEditPage),
  lead: () => import('./admin/leads/lead.page').then((m) => m.LeadPage),
  /** «فاتورة اشتراك» (W4): the invoice detail with its Odoo mirror, payments, events, ops and the console actions */
  'saas-invoice': () => import('./admin/billing/invoice-detail.page').then((m) => m.InvoiceDetailPage),
  /** «طلب اشتراك» (cart payments, W2): the order with its Odoo mirror, attempts, mirror invoice, events, ops and actions */
  'saas-order': () => import('./admin/billing/order-detail.page').then((m) => m.OrderDetailPage),
  student: () => import('./students/student-form').then((m) => m.StudentForm),
  group: () => import('./groups/group-form').then((m) => m.GroupForm),
  'lms-subscription': () => import('./lms/lms-subscription-form').then((m) => m.LmsSubscriptionForm),
  exam: () => import('./marks/exam-form').then((m) => m.ExamForm),
  /** «طلب كتب» (inventory.ts): the order with its lines, receipt / slip, «تسليم», «إلغاء الطلب», «إرجاع» → «استرداد» */
  'inv-order': () => import('./inventory/order/order-form').then((m) => m.InvOrderForm),
  /** «طلب التحاق» (Phase 3, W5): the website inquiry with call / WhatsApp and «تسجيل طالب جديد بهذه البيانات» */
  'site-inquiry': () => import('./website/inquiry-form').then((m) => m.InquiryForm),
  /** «قيد» (accounting.ts): the entry with its lines and its document, «عكس القيد» of a manual journal */
  'acc-entry': () => import('./accounting/journal/entry.page').then((m) => m.EntryPage),
};
