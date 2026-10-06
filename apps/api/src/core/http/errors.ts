import { HttpException } from '@nestjs/common';
import type { L } from '@ecms/shared';

/** Throw a structured API error: `throw apiError(409, 'group_full', { ar: 'المجموعة مكتملة', en: 'Group is full' })`. */
export function apiError(status: number, code: string, message?: L, details?: Record<string, unknown>): HttpException {
  return new HttpException({ statusCode: status, code, message, details }, status);
}

/** An entry of a shared error table ({ code: { status, message } }, e.g. RECEIPT_ERRORS) as an API error. */
export function tableError<K extends string>(table: Readonly<Record<K, { status: number; message: L }>>, code: K, details?: Record<string, unknown>): HttpException {
  const e = table[code];
  return apiError(e.status, code, e.message, details);
}
