/**
 * The answer-key leak check of «التعلّم» (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md D19, §11.3). Every learner spec runs
 * BOTH walkers over every learner answer: `forbiddenPortalKeys()` (portal.ts: phones, tokens, teacher ids, money…) and
 * `forbiddenLearnKeys(payload, phase)` below; an e2e runs them over the network log of a whole attempt. Learner DTOs are
 * whitelists, so a hit is a bug in the DTO, never something to filter.
 *
 * Phases (what the learner may see at that moment):
 *   - `learn`   course / lesson / quiz intro / an attempt in progress (before submit): no key, no correctness, no score,
 *               no points, no explanation;
 *   - `result`  after submit, review modes `score` and `answers_after_submit`: the score and right / wrong per item, but
 *               never the key or an explanation;
 *   - `review`  `full_after_close` after the quiz closed: the key and explanations too.
 * In every phase: never a question's other versions, the bank, a storage key / path / manifest, a content key, a PIN
 * hash, a device ref hash. NOTE: a learner DTO never uses `key` as an ordinary field name (it is banned before review).
 *
 * Phase 9b security review #14c — what an attempt's layout and its ids are named is banned in every phase: `perm`,
 * `promptPerm` (the stored ids in display order: they undo the places), `layout`, `qv` / `qvId` / `qv_id` (a version
 * id). Checked first that no learner DTO carries them (dto.ts Learn* / Attempt* / QuizIntro, playback.ts, the API's
 * learner builders). NOT banned, and why: `seed` — PlayStart's `watermark.seed` (the watermark's motion) is a learner
 * field; `order`, `pairs`, `blanks` — a learner's own response carries them (`response: {order}`), so they are banned
 * before the full review EVERYWHERE BUT directly under a `response` key (LEARN_KEY_SHAPES): key data under any other
 * name (`expected: {order}`) is a hit.
 */

export const LEARN_PHASES = ['learn', 'result', 'review'] as const;
export type LearnPhase = (typeof LEARN_PHASES)[number];

/** Banned in every phase (compared case-insensitively, at any depth). */
export const LEARN_ALWAYS_FORBIDDEN_KEYS = [
  'versions', 'version_id', 'bank', 'bankId', 'banks', 'hash', 'searchText', 'keySealed', 'key_sealed', 'srcKey', 'srcUrl', 'srcSha256', 'uploadId',
  'cdnPrefix', 'manifest', 'storageKey', 'pinHash', 'pin', 'refHash', 'ipHash', 'uaHash', 'createdBy', 'updatedBy', 'grantedBy', 'issuedBy',
  /* security review #14c: an attempt's layout and version ids (no learner DTO carries them) */
  'perm', 'promptPerm', 'layout', 'qv', 'qvId', 'qv_id',
] as const;
/**
 * The P3 keys' shapes (`order`, `pairs`, `blanks`): a learner's response has them too, so before the full review they
 * are a hit everywhere EXCEPT as the direct children of a `response` (security review #14c).
 */
export const LEARN_KEY_SHAPES = ['order', 'pairs', 'blanks'] as const;
/** Banned before submit (`learn`), on top of the always list. */
export const LEARN_PRE_SUBMIT_KEYS = [
  'answer', 'answers_key', 'correct', 'isCorrect', 'explanation', 'key', 'score', 'maxScore', 'points', 'scoring', 'totalPoints',
  /* Phase 9b: the P3 keys' inner names (quiz.ts QuestionAnswer), defense in depth beside `answer` (`accepted` is NOT
     banned: LearnMe's `notice.accepted`; quiz2's specs check it outside the documents themselves) */
  'texts', 'tolerance', 'guide', 'manualScore', 'numeric', 'match', 'manual',
] as const;
/** Banned in `result` (score and right / wrong allowed). */
export const LEARN_RESULT_KEYS = ['answer', 'answers_key', 'explanation', 'key', 'scoring', 'texts', 'tolerance', 'guide', 'numeric', 'match', 'manual'] as const;

/** The paths (`a.b[2].c`) of every forbidden key — [] = clean. */
export function forbiddenLearnKeys(payload: unknown, phase: LearnPhase = 'learn'): string[] {
  const extra: readonly string[] = phase === 'learn' ? LEARN_PRE_SUBMIT_KEYS : phase === 'result' ? LEARN_RESULT_KEYS : [];
  const banned = new Set<string>([...LEARN_ALWAYS_FORBIDDEN_KEYS, ...extra].map((k) => k.toLowerCase()));
  const shapes = new Set<string>(phase === 'review' ? [] : LEARN_KEY_SHAPES);
  const hits: string[] = [];
  const walk = (v: unknown, path: string, parent: string): void => {
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${path}[${i}]`, parent));
      return;
    }
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const p = path ? `${path}.${k}` : k;
      const key = k.toLowerCase();
      if (banned.has(key) || (shapes.has(key) && parent !== 'response')) hits.push(p);
      walk(x, p, key);
    }
  };
  walk(payload, '', '');
  return hits;
}
