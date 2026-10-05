import type { HttpException } from '@nestjs/common';
import type { L } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';

/** Error codes raised while compiling a client query (domain, order, fields, group-by). All map to HTTP 400. */
export type QueryErrorCode =
  | 'domain_invalid'
  | 'domain_too_deep'
  | 'domain_too_many_leaves'
  | 'domain_too_many_values'
  | 'field_unknown'
  | 'op_not_allowed'
  | 'value_invalid'
  | 'token_unknown'
  | 'order_invalid'
  | 'group_by_invalid';

const MESSAGES: Record<QueryErrorCode, L> = {
  domain_invalid: { ar: 'التصفية غير صحيحة', en: 'Invalid filter' },
  domain_too_deep: { ar: 'التصفية متداخلة أكثر من اللازم', en: 'Filter is nested too deeply' },
  domain_too_many_leaves: { ar: 'التصفية تحتوي على شروط أكثر من اللازم', en: 'Filter has too many conditions' },
  domain_too_many_values: { ar: 'عدد القيم المختارة كبير جدًا', en: 'Too many values in one condition' },
  field_unknown: { ar: 'هذا الحقل غير موجود', en: 'Unknown field' },
  op_not_allowed: { ar: 'هذه العملية غير مسموح بها على هذا الحقل', en: 'Operator not allowed for this field' },
  value_invalid: { ar: 'القيمة غير صحيحة', en: 'Invalid value' },
  token_unknown: { ar: 'متغير غير معروف في التصفية', en: 'Unknown filter token' },
  order_invalid: { ar: 'هذا الترتيب غير مسموح به', en: 'Invalid sort order' },
  group_by_invalid: { ar: 'هذا التجميع غير مسموح به', en: 'Invalid group-by' },
};

/** 400 with a stable `code` and the offending bits in `details` (never echoes SQL). */
export function queryError(code: QueryErrorCode, details?: Record<string, unknown>): HttpException {
  return apiError(400, code, MESSAGES[code], details);
}
