import { LEARNING_ERRORS, type LearningErrorCode } from '@ecms/shared';
import { errorCode, errorDetails, loadProblem, portalMessage, type LoadProblem, type PortalMessage } from '@ecms/client/portal/portal-errors';

/**
 * OWNER: L-W3. What a failed «التعلّم» call means for the learner: the learning codes carry their bilingual message in
 * @ecms/shared LEARNING_ERRORS (shown as is); everything else is the portal's (portal-errors.ts).
 */
export const isLearningErrorCode = (code: string): code is LearningErrorCode => Object.prototype.hasOwnProperty.call(LEARNING_ERRORS, code);

export function learnMessage(e: unknown): PortalMessage {
  const code = errorCode(e);
  if (isLearningErrorCode(code)) return { kind: 'text', text: LEARNING_ERRORS[code].message, code };
  return portalMessage(e);
}

/**
 * How a failed page load is drawn: the portal's problems (offline, a student outside the scope, other), or a learning
 * answer: the content is gone (`gone`), not for this student (`no_access`), not open yet (`locked`, with its details).
 */
export type LearnProblem = LoadProblem | 'gone' | 'no_access' | 'locked' | 'notice';

export function learnProblem(e: unknown): LearnProblem {
  const code = errorCode(e);
  if (code === 'learn_not_found' || code === 'learn_item_not_found' || code === 'learn_disabled') return 'gone';
  if (code === 'learn_no_access') return 'no_access';
  if (code === 'learn_lesson_locked' || code === 'learn_views_used') return 'locked';
  if (code === 'learn_notice_required') return 'notice';
  return loadProblem(e);
}

/** A lesson that is not open yet: why, from learn_lesson_locked's details ({opensAt} / {after} / {lock}). */
export interface LessonLock {
  lock: 'date' | 'sequential' | 'session' | 'views' | null;
  opensAt: string | null;
  after: number | null;
}

export function lessonLock(e: unknown): LessonLock {
  if (errorCode(e) === 'learn_views_used') return { lock: 'views', opensAt: null, after: null };
  const d = errorDetails(e);
  const opensAt = typeof d['opensAt'] === 'string' ? d['opensAt'] : null;
  const after = typeof d['after'] === 'number' ? d['after'] : null;
  const lock = opensAt ? 'date' : after !== null ? 'sequential' : d['lock'] === 'session' || d['lock'] === 'views' || d['lock'] === 'date' ? d['lock'] : null;
  return { lock, opensAt, after };
}
