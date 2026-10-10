/**
 * The billing endpoints' errors (`ApiError.code` = SAAS_BILLING_ERROR_CODES of @ecms/shared saas-billing.ts), in
 * Egyptian Modern Standard Arabic (docs/ARABIC-STYLE.md) and English. `billing_unavailable` (503, «خدمة الدفع غير
 * متاحة الآن. حاول مرة أخرى بعد دقائق.») and `owner_only` are commerce's (common/messages.ts saasError).
 */
import type { L, SaasBillingErrorCode } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';

export const BILLING_MESSAGES: Record<SaasBillingErrorCode, { status: number; message: L }> = {
  checkout_blocked: { status: 409, message: { ar: 'لا يمكن الاشتراك من هذه الصفحة الآن. تواصل معنا.', en: 'Subscribing is not possible from this page right now. Please contact us.' } },
  invoice_not_found: { status: 404, message: { ar: 'الفاتورة غير موجودة', en: 'Invoice not found' } },
  invoice_not_payable: { status: 409, message: { ar: 'لا يمكن دفع هذه الفاتورة الآن', en: 'This invoice cannot be paid right now' } },
  invoice_state_conflict: { status: 409, message: { ar: 'تغيّرت حالة الفاتورة. حدّث الصفحة.', en: 'The invoice changed meanwhile. Please reload the page.' } },
  payment_pending: { status: 409, message: { ar: 'توجد عملية دفع قيد الانتظار على هذه الفاتورة. ادفع الرقم المرجعي أو ألغِه أولًا.', en: 'A payment is pending on this invoice. Pay or cancel the reference first.' } },
  no_pending_reference: { status: 409, message: { ar: 'لا يوجد رقم مرجعي قيد الانتظار على هذه الفاتورة', en: 'There is no pending payment reference on this invoice' } },
  details_required: { status: 422, message: { ar: 'أدخل بيانات الفاتورة أولًا', en: 'Please enter the billing details first' } },
  details_invalid: { status: 422, message: { ar: 'بيانات الفاتورة غير صحيحة. راجعها وحاول مرة أخرى.', en: 'The billing details are not valid. Please check them and try again.' } },
  credit_amount_invalid: { status: 422, message: { ar: 'المبلغ يجب أن يكون أكبر من صفر ولا يزيد على إجمالي الفاتورة', en: 'The amount must be positive and at most the invoice total' } },
  billing_reason_required: { status: 422, message: { ar: 'اكتب سبب الإجراء', en: 'Please give a reason' } },
  readiness_failed: { status: 422, message: { ar: 'لا يمكن تفعيل الفوترة قبل اكتمال قائمة «جاهزية الفوترة»', en: 'Billing cannot be enabled before the readiness checklist passes' } },
  invalid_signature: { status: 401, message: { ar: 'توقيع الإشعار غير صحيح', en: 'Invalid signature' } },
  invalid_body: { status: 400, message: { ar: 'محتوى الإشعار غير صالح', en: 'Invalid body' } },
};

export function billingError(code: SaasBillingErrorCode, details?: Record<string, unknown>) {
  const m = BILLING_MESSAGES[code];
  return apiError(m.status, code, m.message, details);
}
