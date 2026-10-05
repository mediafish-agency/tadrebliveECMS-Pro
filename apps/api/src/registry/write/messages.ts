import type { L } from '@ecms/shared';
import type { WriteIssueCode } from './coerce.js';

/** Field-level validation messages (formal Arabic first, docs/ARABIC-STYLE.md). */
export const ISSUE_MESSAGES: Record<WriteIssueCode, L> = {
  required: { ar: 'هذا الحقل مطلوب', en: 'This field is required' },
  invalid_type: { ar: 'هذه القيمة غير صحيحة', en: 'Invalid value' },
  too_long: { ar: 'النص أطول من المسموح به', en: 'Too long' },
  too_small: { ar: 'الرقم أصغر من الحد المسموح به', en: 'Value is too small' },
  too_big: { ar: 'الرقم أكبر من الحد المسموح به', en: 'Value is too large' },
  not_integer: { ar: 'يجب أن يكون عددًا صحيحًا', en: 'Must be a whole number' },
  invalid_number: { ar: 'أدخل رقمًا صحيحًا', en: 'Enter a valid number' },
  invalid_mobile: { ar: 'رقم المحمول غير صحيح (يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015)', en: 'Invalid Egyptian mobile number' },
  invalid_phone: { ar: 'رقم الهاتف غير صحيح', en: 'Invalid Egyptian phone number' },
  invalid_nid: { ar: 'الرقم القومي غير صحيح (14 رقمًا)', en: 'Invalid national ID (14 digits)' },
  invalid_email: { ar: 'البريد الإلكتروني غير صحيح', en: 'Invalid email address' },
  invalid_option: { ar: 'اختر قيمة من القائمة', en: 'Pick a value from the list' },
  invalid_date: { ar: 'التاريخ غير صحيح', en: 'Invalid date' },
  invalid_time: { ar: 'الوقت غير صحيح', en: 'Invalid time' },
  invalid_schedule: { ar: 'المواعيد غير صحيحة (حدد اليوم، واجعل وقت البداية قبل وقت النهاية)', en: 'Invalid schedule (day, start before end)' },
  invalid_reference: { ar: 'العنصر المختار غير موجود', en: 'Selected record does not exist' },
  duplicate: { ar: 'هذه القيمة مسجلة من قبل', en: 'This value already exists' },
};

export const VALIDATION_MESSAGE: L = { ar: 'راجع البيانات المدخلة', en: 'Please check the highlighted fields' };
