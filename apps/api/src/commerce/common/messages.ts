/**
 * The messages of the commerce endpoints (`ApiError.code` = SAAS_ERROR_CODES of @ecms/shared commerce.ts), in Egyptian
 * Modern Standard Arabic (docs/ARABIC-STYLE.md) and English. The web shows its own i18n text by code when it has one.
 */
import type { L, SaasErrorCode } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';

export const SAAS_MESSAGES: Record<SaasErrorCode, { status: number; message: L }> = {
  signup_closed: { status: 403, message: { ar: 'التسجيل من الموقع غير متاح الآن. تواصل معنا لإنشاء حساب مركزك.', en: 'Self-serve signup is closed right now. Contact us to open your center account.' } },
  signup_rate_limited: { status: 429, message: { ar: 'محاولات كثيرة. حاول مرة أخرى بعد ساعة.', en: 'Too many attempts. Please try again in an hour.' } },
  signup_not_found: { status: 404, message: { ar: 'طلب التسجيل غير موجود أو انتهت صلاحيته', en: 'Signup not found or expired' } },
  signup_bad_state: { status: 409, message: { ar: 'لا يمكن تنفيذ هذه الخطوة الآن. ابدأ التسجيل من جديد.', en: 'This step is not possible now. Please start the signup again.' } },
  signup_token_invalid: { status: 401, message: { ar: 'انتهت جلسة التسجيل. أكّد رقم المحمول مرة أخرى.', en: 'Your signup session ended. Please verify your mobile number again.' } },
  signup_expired: { status: 410, message: { ar: 'انتهت صلاحية طلب التسجيل. ابدأ من جديد.', en: 'This signup expired. Please start again.' } },
  slug_invalid: { status: 422, message: { ar: 'الرابط غير صالح. استخدم حروفًا إنجليزية صغيرة وأرقامًا والشرطة (-)، وابدأ بحرف.', en: 'Invalid address. Use lowercase English letters, digits and dashes, starting with a letter.' } },
  slug_reserved: { status: 422, message: { ar: 'هذا الرابط محجوز. اختر رابطًا آخر.', en: 'This address is reserved. Please choose another one.' } },
  slug_taken: { status: 409, message: { ar: 'هذا الرابط مستخدم بالفعل. اختر رابطًا آخر.', en: 'This address is already taken. Please choose another one.' } },
  otp_invalid: { status: 422, message: { ar: 'الرمز غير صحيح', en: 'Wrong code' } },
  otp_expired: { status: 410, message: { ar: 'انتهت صلاحية الرمز. اطلب رمزًا جديدًا.', en: 'The code expired. Please ask for a new one.' } },
  otp_attempts_exceeded: { status: 429, message: { ar: 'تكررت المحاولات الخاطئة. اطلب رمزًا جديدًا.', en: 'Too many wrong codes. Please ask for a new one.' } },
  otp_resend_too_soon: { status: 429, message: { ar: 'انتظر قليلًا قبل طلب رمز جديد.', en: 'Please wait a little before asking for a new code.' } },
  otp_rate_limited: { status: 429, message: { ar: 'طُلبت رموز كثيرة. حاول مرة أخرى لاحقًا.', en: 'Too many codes were requested. Please try again later.' } },
  otp_budget_exhausted: { status: 503, message: { ar: 'خدمة إرسال الرموز غير متاحة الآن. حاول مرة أخرى غدًا أو تواصل معنا.', en: 'Verification codes are unavailable right now. Please try again tomorrow or contact us.' } },
  otp_not_configured: { status: 503, message: { ar: 'خدمة إرسال الرموز غير متاحة الآن. تواصل معنا.', en: 'Verification codes are unavailable right now. Please contact us.' } },
  otp_delivery_failed: { status: 502, message: { ar: 'تعذّر إرسال الرمز. حاول مرة أخرى بعد دقيقة.', en: 'The code could not be sent. Please try again in a minute.' } },
  handoff_invalid: { status: 401, message: { ar: 'انتهت صلاحية رابط الدخول. سجّل الدخول برقم المحمول وكلمة المرور.', en: 'This sign-in link expired. Please sign in with your mobile number and password.' } },
  lead_rate_limited: { status: 429, message: { ar: 'طلبات كثيرة. حاول مرة أخرى بعد ساعة، أو تواصل معنا عبر واتساب.', en: 'Too many requests. Please try again in an hour, or message us on WhatsApp.' } },
  form_rejected: { status: 422, message: { ar: 'تعذّر إرسال النموذج. أعد تحميل الصفحة وحاول مرة أخرى.', en: 'The form could not be sent. Please reload the page and try again.' } },
  plan_not_found: { status: 422, message: { ar: 'الباقة غير موجودة', en: 'Plan not found' } },
  plan_not_billable: { status: 409, message: { ar: 'هذه الباقة مجانية ولا تُصدر لها فواتير', en: 'This plan is free and is never invoiced' } },
  price_immutable: { status: 409, message: { ar: 'لا يمكن تعديل هذه البيانات لأنها مستخدمة في اشتراكات المراكز', en: 'This cannot change: center subscriptions use it' } },
  subscription_not_found: { status: 404, message: { ar: 'لا يوجد اشتراك لهذا المركز', en: 'This center has no subscription' } },
  subscription_conflict: { status: 409, message: { ar: 'تغيّر اشتراك المركز أثناء التعديل. أعد تحميل الصفحة وحاول مرة أخرى.', en: 'The subscription changed meanwhile. Reload and try again.' } },
  subscription_override_invalid: { status: 409, message: { ar: 'لا يمكن تنفيذ هذا الإجراء على اشتراك المركز في حالته الحالية', en: 'This action is not possible in the subscription\'s current state' } },
  subscription_read_only: { status: 402, message: { ar: 'اشتراك المركز للقراءة فقط الآن. جدّد اشتراك المركز لإجراء التعديلات.', en: 'The center subscription is read-only. Renew it to make changes.' } },
  subscription_billing_only: { status: 402, message: { ar: 'انتهى اشتراك المركز. تواصل مع مالك المركز.', en: 'The center subscription ended. Contact the center owner.' } },
  owner_only: { status: 403, message: { ar: 'هذه الصفحة متاحة لمالك المركز فقط', en: 'Only the center owner can open this page' } },
  billing_unavailable: { status: 503, message: { ar: 'خدمة الدفع غير متاحة الآن. حاول مرة أخرى بعد دقائق.', en: 'Payments are unavailable right now. Please try again in a few minutes.' } },
};

/** The API error of a commerce code: `throw saasError('slug_taken')`. */
export function saasError(code: SaasErrorCode, details?: Record<string, unknown>) {
  const m = SAAS_MESSAGES[code];
  return apiError(m.status, code, m.message, details);
}

/** «استُخدمت الفترة التجريبية…»: 409 signup_bad_state with details.reason 'trial_used' (only after the phone is proven). */
export const TRIAL_USED_MESSAGE: L = {
  ar: 'استُخدمت الفترة التجريبية لهذا الرقم من قبل. تواصل معنا لإضافة مركز آخر.',
  en: 'This mobile number already had a free trial. Contact us to add another center.',
};
