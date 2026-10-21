/**
 * Error codes L-A3 needs beyond step 0's LEARNING_ERRORS (@ecms/shared learning/errors.ts is p9-0's file: the lead adds
 * them to the table at integration — the diff is in L-A3's report). Same shape as tableError (status, code, bilingual
 * message, details).
 */
import { apiError } from '../../core/http/errors.js';

/** DELETE LEARNING_PATHS.unit(id) on a unit that still holds lessons (move or delete them first; or write the outline). */
export const LEARN_UNIT_NOT_EMPTY = {
  status: 409,
  message: { ar: 'لا يمكن حذف وحدة بها دروس. انقل الدروس أو احذفها أولًا.', en: 'A unit that has lessons cannot be deleted. Move or delete its lessons first.' },
} as const;

export const unitNotEmpty = (lessons: number) => apiError(LEARN_UNIT_NOT_EMPTY.status, 'learn_unit_not_empty', LEARN_UNIT_NOT_EMPTY.message, { lessons });
