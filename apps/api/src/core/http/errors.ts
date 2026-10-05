import { HttpException } from '@nestjs/common';
import type { L } from '@ecms/shared';

/** Throw a structured API error: `throw apiError(409, 'group_full', { ar: 'المجموعة مكتملة', en: 'Group is full' })`. */
export function apiError(status: number, code: string, message?: L, details?: Record<string, unknown>): HttpException {
  return new HttpException({ statusCode: status, code, message, details }, status);
}
