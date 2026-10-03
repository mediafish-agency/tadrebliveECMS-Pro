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
  domain_invalid: { ar: 'الفلتر مش مظبوط', en: 'Invalid filter' },
  domain_too_deep: { ar: 'الفلتر متداخل أكتر من اللازم', en: 'Filter is nested too deeply' },
  domain_too_many_leaves: { ar: 'الفلتر فيه شروط كتير أوي', en: 'Filter has too many conditions' },
  domain_too_many_values: { ar: 'القيم المختارة كتير أوي', en: 'Too many values in one condition' },
  field_unknown: { ar: 'الحقل ده مش موجود', en: 'Unknown field' },
  op_not_allowed: { ar: 'العملية دي مش مسموحة على الحقل ده', en: 'Operator not allowed for this field' },
  value_invalid: { ar: 'القيمة مش مظبوطة', en: 'Invalid value' },
  token_unknown: { ar: 'متغير مش معروف في الفلتر', en: 'Unknown filter token' },
  order_invalid: { ar: 'الترتيب ده مش مسموح', en: 'Invalid sort order' },
  group_by_invalid: { ar: 'التجميع ده مش مسموح', en: 'Invalid group-by' },
};

/** 400 with a stable `code` and the offending bits in `details` (never echoes SQL). */
export function queryError(code: QueryErrorCode, details?: Record<string, unknown>): HttpException {
  return apiError(400, code, MESSAGES[code], details);
}
