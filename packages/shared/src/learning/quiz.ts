/**
 * The quiz engine's shared pieces (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §8): question types, statuses, the quiz
 * settings (zod, with the §8.3 defaults), the attempt layout, and the PURE scoring and selection helpers the API (Q1),
 * the print page and the specs share. P1 types are mcq_single, mcq_multi and true_false; P3 widens QUESTION_TYPES
 * (the tenant check `lrn_questions_type_chk` is widened by a later migration then).
 */
import { z } from 'zod';
import type { L } from '../i18n.js';

export const QUESTION_TYPES = ['mcq_single', 'mcq_multi', 'true_false'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const QUESTION_TYPE_LABELS: Readonly<Record<QuestionType, L>> = {
  mcq_single: { ar: 'اختيار من متعدد (إجابة واحدة)', en: 'Multiple choice (one answer)' },
  mcq_multi: { ar: 'اختيار من متعدد (أكثر من إجابة)', en: 'Multiple choice (several answers)' },
  true_false: { ar: 'صواب أو خطأ', en: 'True or false' },
};

export const QUESTION_STATUSES = ['draft', 'active', 'retired'] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];
export const QUIZ_STATUSES = ['draft', 'published', 'closed', 'archived'] as const;
export type QuizStatus = (typeof QUIZ_STATUSES)[number];
export const ATTEMPT_STATUSES = ['in_progress', 'submitted', 'auto_submitted', 'graded', 'void'] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];
/** Finalized attempts (scored; they count for scorePolicy and the exams link). */
export const FINAL_ATTEMPT_STATUSES: readonly AttemptStatus[] = ['submitted', 'auto_submitted', 'graded'];

export const REVIEW_MODES = ['none', 'score', 'answers_after_submit', 'full_after_close'] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];
export const SCORE_POLICIES = ['best', 'last', 'average'] as const;
export type ScorePolicy = (typeof SCORE_POLICIES)[number];
export const SCORING_MODES = ['all_or_nothing', 'proportional'] as const;
export type ScoringMode = (typeof SCORING_MODES)[number];

/** Engine limits (§8). */
export const QUIZ_LIMITS = {
  choicesMax: 10,
  choicesMin: 2,
  pointsMax: 100,
  tagsMax: 20,
  tagMax: 40,
  labelMax: 120,
  difficultyMin: 1,
  difficultyMax: 5,
  attemptsMax: 10,
  timeLimitMinSec: 60,
  timeLimitMaxSec: 14_400,
  poolCountMax: 100,
  itemsMax: 200,
  /** the client autosaves at least this often (and on page change / hidden / pagehide) */
  autosaveSec: 10,
  /** a response's JSON */
  responseMaxBytes: 4096,
  /** the sweeper finalizes attempts past deadline + grace this often (in-process) */
  sweeperSec: 60,
  /** the bank list's page */
  questionsPage: 60,
  /** item analysis is «approximate» below this many finalized attempts (P2) */
  analysisMinAttempts: 30,
} as const;

/** Stable choice ids across versions (regrade depends on it): c1 … c10, never renumbered (a removed choice is retired). */
export const CHOICE_ID_RE = /^c(?:[1-9]|10)$/;

/* ------------------------------------------------------------------ quiz settings (lrn_quizzes.settings, zod) */

const instant = z.iso.datetime({ offset: true });

/** §8.3, with the defaults; `allowBack: false` only with `onePerPage`. A stored row is parsed with this (defaults fill gaps). */
export const QuizSettingsSchema = z.strictObject({
  timeLimitSec: z.number().int().min(QUIZ_LIMITS.timeLimitMinSec).max(QUIZ_LIMITS.timeLimitMaxSec).nullable().default(null),
  availableFrom: instant.nullable().default(null),
  availableUntil: instant.nullable().default(null),
  attempts: z.number().int().min(1).max(QUIZ_LIMITS.attemptsMax).default(1),
  scorePolicy: z.enum(SCORE_POLICIES).default('best'),
  shuffleItems: z.boolean().default(true),
  shuffleChoices: z.boolean().default(true),
  onePerPage: z.boolean().default(false),
  allowBack: z.boolean().default(true),
  review: z.enum(REVIEW_MODES).default('full_after_close'),
  showExplanations: z.boolean().default(true),
  passPct: z.number().int().min(1).max(100).nullable().default(null),
  graceSec: z.number().int().min(0).max(300).default(30),
  /** P2: flags only, never an automatic fail */
  antiCheat: z.strictObject({ recordEvents: z.boolean().default(true), fastAnswerSec: z.number().int().min(1).max(60).default(3) })
    .default({ recordEvents: true, fastAnswerSec: 3 }),
  /** P2: the learner's name and code faint on the quiz page */
  watermark: z.boolean().default(true),
}).refine((s) => s.allowBack || s.onePerPage, { message: 'allowBack_needs_onePerPage', path: ['allowBack'] })
  .refine((s) => !s.availableFrom || !s.availableUntil || s.availableFrom < s.availableUntil, { message: 'window_order', path: ['availableUntil'] });
export type QuizSettings = z.infer<typeof QuizSettingsSchema>;
export const DEFAULT_QUIZ_SETTINGS: QuizSettings = QuizSettingsSchema.parse({});

/* ------------------------------------------------------------------ questions: answers, responses, scoring */

/** `lrn_question_versions.answer`: the key (never in a learner DTO before the review allows it). */
export type QuestionAnswer = { correct: string[] } | { value: boolean };
/** `lrn_question_versions.scoring` */
export interface QuestionScoring { mode: ScoringMode }
/** `lrn_attempt_answers.response` per type (≤ 4 KB): mcq_single {choice}, mcq_multi {choices}, true_false {value}. */
export type QuestionResponse = { choice: string } | { choices: string[] } | { value: boolean };

export const QuestionResponseSchema = z.union([
  z.strictObject({ choice: z.string().regex(CHOICE_ID_RE) }),
  z.strictObject({ choices: z.array(z.string().regex(CHOICE_ID_RE)).max(QUIZ_LIMITS.choicesMax) }),
  z.strictObject({ value: z.boolean() }),
]);

export interface ScoredResponse {
  /** null = no response (not answered) */
  correct: boolean | null;
  score: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Score one response against its version's key (pure; the API at submit, regrade (P2) and the specs). `points` = the
 * item's points (the quiz item's override, else the version's). mcq_multi `proportional` = max(0, (right − wrong) /
 * correct count) × points; `all_or_nothing` = full points only for the exact set. A response of the wrong shape scores 0.
 */
export function scoreResponse(type: QuestionType, answer: QuestionAnswer, scoring: QuestionScoring, points: number, response: QuestionResponse | null | undefined): ScoredResponse {
  if (!response) return { correct: null, score: 0 };
  if (type === 'true_false') {
    if (!('value' in answer) || !('value' in response)) return { correct: false, score: 0 };
    const ok = answer.value === response.value;
    return { correct: ok, score: ok ? points : 0 };
  }
  if (!('correct' in answer)) return { correct: false, score: 0 };
  const key = new Set(answer.correct);
  if (type === 'mcq_single') {
    if (!('choice' in response)) return { correct: false, score: 0 };
    const ok = key.size === 1 && key.has(response.choice);
    return { correct: ok, score: ok ? points : 0 };
  }
  if (!('choices' in response)) return { correct: false, score: 0 };
  const chosen = new Set(response.choices);
  if (!chosen.size) return { correct: null, score: 0 };
  const right = [...chosen].filter((c) => key.has(c)).length;
  const wrong = chosen.size - right;
  const exact = wrong === 0 && right === key.size;
  if (scoring.mode === 'all_or_nothing' || !key.size) return { correct: exact, score: exact ? points : 0 };
  return { correct: exact, score: round2(Math.max(0, (right - wrong) / key.size) * points) };
}

/* ------------------------------------------------------------------ seeded selection (attempts, print forms) */

/** mulberry32: a 32-bit seeded PRNG in [0, 1). The attempt's `seed` (crypto.randomInt) makes its layout reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates with a seeded PRNG; items whose `pinned(item)` is true keep their index (e.g. «كل ما سبق»). */
export function seededShuffle<T>(items: readonly T[], rand: () => number, pinned: (item: T) => boolean = () => false): T[] {
  const out = [...items];
  const free = out.map((x, i) => (pinned(x) ? -1 : i)).filter((i) => i >= 0);
  for (let k = free.length - 1; k > 0; k--) {
    const j = Math.floor(rand() * (k + 1));
    const a = free[k]!;
    const b = free[j]!;
    [out[a], out[b]] = [out[b]!, out[a]!];
  }
  return out;
}

/** The fixed seeds of the print forms A and B (§8.8). */
export const PRINT_FORM_SEEDS = { A: 0x41_17_2026, B: 0x42_17_2026 } as const;

/**
 * One entry of `lrn_attempts.layout` (stored at start: a resume, the review and a regrade see exactly the same quiz):
 * the question version, the choice permutation (choice ids in display order; [] for true_false) and the item's points.
 */
export interface AttemptLayoutItem {
  qv: number;
  perm: string[];
  points: number;
}

/* ------------------------------------------------------------------ the Excel import (P1, §8.8) */

/**
 * The template's columns in order (the wizard's mapping step suggests these headers). «الإجابة» accepts أ/ب/ج/د/هـ,
 * A–E, 1–5, or several separated by «،» / «,» for mcq_multi; `$…$` / `$$…$$` in a cell become math nodes and `\ce{…}`
 * a chem node.
 */
export const QUESTION_IMPORT_COLUMNS = [
  { key: 'stem', header: { ar: 'السؤال', en: 'Question' }, required: true },
  { key: 'a', header: { ar: 'أ', en: 'A' }, required: true },
  { key: 'b', header: { ar: 'ب', en: 'B' }, required: true },
  { key: 'c', header: { ar: 'ج', en: 'C' }, required: false },
  { key: 'd', header: { ar: 'د', en: 'D' }, required: false },
  { key: 'e', header: { ar: 'هـ', en: 'E' }, required: false },
  { key: 'answer', header: { ar: 'الإجابة', en: 'Answer' }, required: true },
  { key: 'points', header: { ar: 'الدرجة', en: 'Points' }, required: false },
  { key: 'difficulty', header: { ar: 'الصعوبة', en: 'Difficulty' }, required: false },
  { key: 'unit', header: { ar: 'الوحدة', en: 'Unit' }, required: false },
  { key: 'lesson', header: { ar: 'الدرس', en: 'Lesson' }, required: false },
  { key: 'tags', header: { ar: 'الوسوم', en: 'Tags' }, required: false },
  { key: 'explanation', header: { ar: 'الشرح', en: 'Explanation' }, required: false },
] as const satisfies readonly { key: string; header: L; required: boolean }[];
export type QuestionImportColumn = (typeof QUESTION_IMPORT_COLUMNS)[number]['key'];

/** The answer letters of the template, in choice order (c1 = أ = A = 1). */
export const ANSWER_LETTERS = { ar: ['أ', 'ب', 'ج', 'د', 'هـ'], en: ['A', 'B', 'C', 'D', 'E'] } as const;
