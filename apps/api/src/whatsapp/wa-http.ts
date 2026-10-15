/** The WhatsApp / inbox error answers (WA_ERRORS in @ecms/shared) and the wa-0 skeletons' 501. */
import type { HttpException } from '@nestjs/common';
import { WA_ERRORS, type WaErrorCode } from '@ecms/shared';
import { apiError, tableError } from '../core/http/errors.js';

/** `throw waError('wa_use_link', { kind })` — the status and the bilingual message of WA_ERRORS. */
export const waError = (code: WaErrorCode, details?: Record<string, unknown>): HttpException => tableError(WA_ERRORS, code, details);

/** The wa-0 skeletons' answer until a work package replaces a body: 501 `not_implemented`. */
export const waNotImplemented = (): HttpException => apiError(501, 'not_implemented', { ar: 'هذه الخدمة غير متاحة بعد', en: 'Not implemented yet' });
