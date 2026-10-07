/**
 * The `exam` model's engine hooks (registered from ExamsModule, merged with any other by registerHooks):
 * - beforeUpdate: the maximum never drops below the highest score already entered (409 exam_max_below_scores,
 *   details.highest). The engine locked the exam row first, and PUT API.exams.results holds that same lock while it
 *   checks scores against the maximum, so neither can slip past the other;
 * - beforeDelete: a published exam is not deleted (409 exam_published_delete: unpublish it first). Its rows are locked,
 *   so a publish cannot land between the check and the delete.
 * Creating goes through POST API.exams.create only (the registry has `crud.create: false`).
 */
import { sql } from 'drizzle-orm';
import { EXAM_ERRORS, toHundredths } from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { registerHooks, type Values } from '../../registry/hooks.js';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../billing/sql.js';
import { highestScore } from './exams.service.js';

export async function examBeforeUpdate(id: number, values: Values, tx: TenantConn): Promise<Values> {
  if (values['maxScore'] === undefined || values['maxScore'] === null) return values;
  const max = Number(values['maxScore']);
  if (!Number.isFinite(max)) return values; // the engine's validation answers for a malformed value
  const highest = await highestScore(tx, id);
  if (highest !== null && toHundredths(max) < toHundredths(highest)) throw tableError(EXAM_ERRORS, 'exam_max_below_scores', { highest });
  return values;
}

export async function examBeforeDelete(ids: number[], tx: TenantConn): Promise<void> {
  if (!ids.length) return;
  const locked = await rows<{ id: number; published: boolean }>(tx, sql`
    select id, published_at is not null as published from exams where id = any(${pgArray(ids)}::int[]) order by id for update`);
  const published = locked.filter((x) => x.published).map((x) => x.id);
  if (published.length) throw tableError(EXAM_ERRORS, 'exam_published_delete', { examIds: published });
}

let registered = false;

/** Register the exam hooks (idempotent). */
export function registerExamHooks(): void {
  if (registered) return;
  registered = true;
  registerHooks('exam', { beforeUpdate: examBeforeUpdate, beforeDelete: examBeforeDelete });
}
