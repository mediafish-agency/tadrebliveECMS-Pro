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
  // cart payments (C0; @ecms/shared saas-orders.ts SAAS_PAY_ERRORS): fixed texts, never an input value (docs/PCI.md)
  order_not_found: { status: 404, message: { ar: 'طلب الاشتراك غير موجود', en: 'Order not found' } },
  order_not_payable: { status: 409, message: { ar: 'لا يمكن دفع هذا الطلب الآن', en: 'This order cannot be paid right now' } },
  order_state_conflict: { status: 409, message: { ar: 'تغيّرت حالة الطلب. حدّث الصفحة.', en: 'The order changed meanwhile. Please reload the page.' } },
  payment_in_progress: { status: 409, message: { ar: 'توجد عملية دفع قيد التحقق على هذا الطلب. انتظر نتيجتها أو ابدأ من جديد.', en: 'A payment is being checked on this order. Wait for its result or start over.' } },
  method_unavailable: { status: 422, message: { ar: 'طريقة الدفع هذه غير متاحة الآن. اختر طريقة أخرى.', en: 'This payment method is not available right now. Please choose another one.' } },
  card_invalid: { status: 400, message: { ar: 'طلب الدفع بالبطاقة غير صحيح. اختر بطاقة محفوظة وحاول مرة أخرى.', en: 'The card payment request is not valid. Choose a saved card and try again.' } },
  // v1.3: ECMS never takes card details (they are typed on Fawry's page only); the text never quotes the request
  card_data_not_accepted: { status: 400, message: { ar: 'لا يقبل ECMS بيانات البطاقة. أضف البطاقة في صفحة فوري الآمنة، ثم ادفع بها.', en: 'ECMS does not accept card details. Add the card on Fawry\'s secure page, then pay with it.' } },
  wallet_phone: { status: 422, message: { ar: 'رقم المحفظة غير صحيح', en: 'The wallet number is not valid' } },
  token_not_found: { status: 404, message: { ar: 'البطاقة المحفوظة غير موجودة', en: 'Saved card not found' } },
  payment_declined: { status: 402, message: { ar: 'رُفضت عملية الدفع. تأكد من البيانات أو استخدم طريقة دفع أخرى.', en: 'The payment was declined. Check the details or use another payment method.' } },
  too_many_attempts: { status: 429, message: { ar: 'محاولات دفع كثيرة. حاول مرة أخرى بعد ساعة.', en: 'Too many payment attempts. Please try again in an hour.' } },
  cart_mode_off: { status: 409, message: { ar: 'الدفع بهذه الطريقة غير متاح الآن', en: 'This payment flow is not available right now' } },
  // «إغلاق محليًا» (close-missing): one fixed text; `details.why` (SAAS_CLOSE_MISSING_REFUSALS) says why, nothing changed
  invoice_close_refused: {
    status: 409,
    message: {
      ar: 'لم تُغلق الفاتورة لأنه تعذّر التأكد من أنها غير موجودة في mediafish. لم يتغير شيء.',
      en: 'The invoice was not closed: it could not be confirmed that it no longer exists in mediafish. Nothing changed.',
    },
  },
};

export function billingError(code: SaasBillingErrorCode, details?: Record<string, unknown>) {
  const m = BILLING_MESSAGES[code];
  return apiError(m.status, code, m.message, details);
}
