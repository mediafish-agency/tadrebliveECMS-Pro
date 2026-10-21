/**
 * «التعلّم»'s HTTP helpers (p9-0, the lead's). Every learning error is a LEARNING_ERRORS code (@ecms/shared
 * learning/errors.ts): `throw learnError('learn_stale', { current })`. `details` carry ids and numbers only.
 */
import type { HttpException } from '@nestjs/common';
import { LEARNING_ERRORS, WORKER_ERRORS, type LearningErrorCode, type WorkerErrorCode } from '@ecms/shared';
import { tableError } from '../core/http/errors.js';

export function learnError(code: LearningErrorCode, details?: Record<string, unknown>): HttpException {
  return tableError(LEARNING_ERRORS, code, details);
}

/** The worker protocol's errors (P2). */
export function workerError(code: WorkerErrorCode, details?: Record<string, unknown>): HttpException {
  return tableError(WORKER_ERRORS, code, details);
}
