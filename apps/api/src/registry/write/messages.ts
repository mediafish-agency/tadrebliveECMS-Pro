import type { L } from '@ecms/shared';
import type { WriteIssueCode } from './coerce.js';

/** Field-level validation messages (Egyptian colloquial Arabic first). */
export const ISSUE_MESSAGES: Record<WriteIssueCode, L> = {
  required: { ar: 'الحقل ده مطلوب', en: 'This field is required' },
  invalid_type: { ar: 'القيمة دي مش مظبوطة', en: 'Invalid value' },
  too_long: { ar: 'الكلام أطول من المسموح', en: 'Too long' },
  too_small: { ar: 'الرقم أصغر من المسموح', en: 'Value is too small' },
  too_big: { ar: 'الرقم أكبر من المسموح', en: 'Value is too large' },
  not_integer: { ar: 'لازم يكون رقم صحيح', en: 'Must be a whole number' },
  invalid_number: { ar: 'اكتب رقم صحيح', en: 'Enter a valid number' },
  invalid_mobile: { ar: 'رقم الموبايل مش مظبوط (لازم يبدأ بـ 010 أو 011 أو 012 أو 015)', en: 'Invalid Egyptian mobile number' },
  invalid_phone: { ar: 'رقم التليفون مش مظبوط', en: 'Invalid Egyptian phone number' },
  invalid_nid: { ar: 'الرقم القومي مش مظبوط (14 رقم)', en: 'Invalid national ID (14 digits)' },
  invalid_email: { ar: 'الإيميل مش مظبوط', en: 'Invalid email address' },
  invalid_option: { ar: 'اختار قيمة من القايمة', en: 'Pick a value from the list' },
  invalid_date: { ar: 'التاريخ مش مظبوط', en: 'Invalid date' },
  invalid_time: { ar: 'الوقت مش مظبوط', en: 'Invalid time' },
  invalid_schedule: { ar: 'المواعيد مش مظبوطة (اليوم ووقت البداية قبل النهاية)', en: 'Invalid schedule (day, start before end)' },
  invalid_reference: { ar: 'العنصر المختار مش موجود', en: 'Selected record does not exist' },
  duplicate: { ar: 'القيمة دي متسجلة قبل كده', en: 'This value already exists' },
};

export const VALIDATION_MESSAGE: L = { ar: 'راجع البيانات المكتوبة', en: 'Please check the highlighted fields' };
