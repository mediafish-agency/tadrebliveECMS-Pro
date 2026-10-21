/**
 * OWNER: L-W2. The publish checks of a course / lesson (§9.1; LRN_PUBLISH_CHECK_CODES, learn_publish_blocked's
 * details.checks) as the sentences the staff read.
 */
import type { LrnPublishCheck } from '@ecms/shared';

export interface CheckTranslator {
  t(key: string, params?: Record<string, unknown>): string;
}

export function publishCheckText(c: LrnPublishCheck, i18n: CheckTranslator): string {
  return i18n.t(`learning.publish.checks.${c.code}`);
}
