/**
 * The quiz engine's shared pieces (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §8): question types, statuses, the quiz
 * settings (zod, with the §8.3 defaults), the attempt layout, and the PURE scoring and selection helpers the API (Q1),
 * the print page and the specs share.
 *
 * Phase 9b step 0 (p9b-0, the plan's §8.2 P3 types): ALL_QUESTION_TYPES = the P1 choice types + numeric, short_text,
 * cloze, matching, ordering and essay. The tenant check `lrn_questions_type_chk` is widened to them by tenant 0019
 * (`AnyQuestionType`, `AnyQuestionAnswer`, `AnyQuestionResponse`), but QUESTION_TYPES / `QuestionType` — the list the
 * authoring API, the DTOs and the editor ACCEPT — stay the P1 three until L-T (group quiz2) switches its schemas, the
 * DTOs' fields and the schema's jsonb types to the Any* names with the editors, the taker and the grading UI in the
 * same merge. Their keys, responses and scoring rules are below; `scoreResponse()` scores all nine.
 */
import { z } from 'zod';
import { normalizeArabic } from '../eg/arabic.js';
import { toLatinDigits } from '../eg/digits.js';
import type { L } from '../i18n.js';
import type { LrnDoc } from './content.js';

/** P1: the choice types — and the list the authoring API / editor accept until L-T switches to ALL_QUESTION_TYPES. */
export const QUESTION_TYPES = ['mcq_single', 'mcq_multi', 'true_false'] as const;
/** P3 (§8.2; L-T): answered by typing, matching, ordering or writing. */
export const QUESTION_TYPES_P3 = ['numeric', 'short_text', 'cloze', 'matching', 'ordering', 'essay'] as const;
/** Every type the database accepts (tenant 0019's lrn_questions_type_chk). */
export const ALL_QUESTION_TYPES = [...QUESTION_TYPES, ...QUESTION_TYPES_P3] as const;
/** P1's three (every P1 DTO, form and switch keeps it; L-T widens the DTOs to AnyQuestionType with its schemas). */
export type QuestionType = (typeof QUESTION_TYPES)[number];
export type QuestionTypeP3 = (typeof QUESTION_TYPES_P3)[number];
/** Every type the database may hold from tenant 0019 on. */
export type AnyQuestionType = (typeof ALL_QUESTION_TYPES)[number];
/** Types a person grades (`needs_grading`; the attempt is «بانتظار التصحيح» until graded): essay. */
export const MANUAL_QUESTION_TYPES: readonly AnyQuestionType[] = ['essay'];
/** Types whose versions use `choices` (c1…c10): the choice types, matching's options and ordering's items. */
export const CHOICE_BASED_QUESTION_TYPES: readonly AnyQuestionType[] = ['mcq_single', 'mcq_multi', 'true_false', 'matching', 'ordering'];
export const QUESTION_TYPE_LABELS: Readonly<Record<AnyQuestionType, L>> = {
  mcq_single: { ar: 'اختيار من متعدد (إجابة واحدة)', en: 'Multiple choice (one answer)' },
  mcq_multi: { ar: 'اختيار من متعدد (أكثر من إجابة)', en: 'Multiple choice (several answers)' },
  true_false: { ar: 'صواب أو خطأ', en: 'True or false' },
  numeric: { ar: 'إجابة رقمية', en: 'Numeric answer' },
  short_text: { ar: 'إجابة قصيرة', en: 'Short answer' },
  cloze: { ar: 'أكمل الفراغات', en: 'Fill in the blanks' },
  matching: { ar: 'توصيل', en: 'Matching' },
  ordering: { ar: 'ترتيب', en: 'Ordering' },
  essay: { ar: 'سؤال مقالي', en: 'Essay' },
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
  /** a response's JSON (every type but essay) */
  responseMaxBytes: 4096,
  /** an essay's response document (`{doc}`; lrn_attempt_answers_size_chk is 16 KB since tenant 0019) */
  essayMaxBytes: 12 * 1024,
  /** P3 limits: a typed answer, a number's text, a unit, accepted texts per key, blanks, prompts */
  textMax: 200,
  numberTextMax: 40,
  unitMax: 20,
  acceptedMax: 20,
  blanksMax: 20,
  promptsMax: 10,
  numericKeysMax: 5,
  /**
   * an ordering question's items (security review #5): with 2 the learner guesses right half the time; the layout
   * shuffles them uniformly (the order shown equals the key 1 time in n!)
   */
  orderingMin: 3,
  /** the sweeper finalizes attempts past deadline + grace this often (in-process) */
  sweeperSec: 60,
  /** the bank list's page */
  questionsPage: 60,
  /** item analysis is «approximate» below this many finalized attempts (P2) */
  analysisMinAttempts: 30,
} as const;

/** Stable choice ids across versions (regrade depends on it): c1 … c10, never renumbered (a removed choice is retired). */
export const CHOICE_ID_RE = /^c(?:[1-9]|10)$/;
/** matching: the prompts (the left column) p1 … p10, stable across versions like choices (`lrn_question_versions.prompts`). */
export const PROMPT_ID_RE = /^p(?:[1-9]|10)$/;
/** cloze: the stem's `blank` nodes b1 … b20 (content.ts LrnBlank; only in a stem). */
export const BLANK_ID_RE = /^b(?:[1-9]|1[0-9]|20)$/;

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

/** short_text / cloze: `normalized` = normalizeAnswerText (Arabic folding, case, digits, spaces); `exact` = trimmed text. */
export const TEXT_MATCH_MODES = ['normalized', 'exact'] as const;
export type TextMatchMode = (typeof TEXT_MATCH_MODES)[number];
/** numeric: an accepted value within an absolute tolerance, or a relative one (0.05 = 5 %). */
export interface NumericKey {
  value: number;
  tolerance: number;
  mode: 'abs' | 'rel';
}

/**
 * `lrn_question_versions.answer`: the key (never in a learner DTO before the review allows it). P1's three types:
 * mcq_single / mcq_multi {correct}; true_false {value}. `QuestionAnswer` stays exactly P1's union (every P1 caller narrows
 * it); the P3 keys are `QuestionAnswerP3`, and `AnyQuestionAnswer` is what the database may hold from tenant 0019 on —
 * L-T switches the DTOs, the schema's jsonb type and the API to AnyQuestionAnswer with its schemas.
 */
export type QuestionAnswer = { correct: string[] } | { value: boolean };
/**
 * The P3 keys, one shape per type, each with its own key name (the shapes never overlap):
 *   numeric {numeric, unit}; short_text {texts, match}; cloze {blanks: {b1: {texts, match}}}; matching {pairs: {p1: 'c3'}};
 *   ordering {order: ['c2', 'c1', …]}; essay {manual: true, guide} (a guide for the grader, never shown to learners
 *   before the full review).
 */
export type QuestionAnswerP3 =
  | { numeric: NumericKey[]; unit: { accepted: string[]; required: boolean } | null }
  | { texts: string[]; match: TextMatchMode }
  | { blanks: Record<string, { texts: string[]; match: TextMatchMode }> }
  | { pairs: Record<string, string> }
  | { order: string[] }
  | { manual: true; guide: LrnDoc | null };
export type AnyQuestionAnswer = QuestionAnswer | QuestionAnswerP3;
/** `lrn_question_versions.scoring`: all_or_nothing / proportional (mcq_multi, cloze, matching, ordering). */
export interface QuestionScoring { mode: ScoringMode }
/**
 * `lrn_attempt_answers.response` per type (≤ 4 KB): mcq_single {choice}, mcq_multi {choices}, true_false {value} —
 * P1's union, unchanged (`AnyQuestionResponse` adds P3's, as for the keys). Learners name choices and prompts by
 * PLACE (c1 = the first shown; S3 of the P1 review): the API maps them through the attempt's `perm` / `promptPerm`.
 */
export type QuestionResponse = { choice: string } | { choices: string[] } | { value: boolean };
/**
 * P3 responses (an essay ≤ QUIZ_LIMITS.essayMaxBytes): numeric {number, unit?} (the TEXT typed: Arabic-Indic digits and
 * «٫» are read), short_text {text}, cloze {blanks: {b1: '…'}}, matching {pairs: {p1: 'c2'}}, ordering {order}, essay {doc}.
 */
export type QuestionResponseP3 =
  | { number: string; unit?: string }
  | { text: string }
  | { blanks: Record<string, string> }
  | { pairs: Record<string, string> }
  | { order: string[] }
  | { doc: LrnDoc };
export type AnyQuestionResponse = QuestionResponse | QuestionResponseP3;

const shortText = z.string().max(QUIZ_LIMITS.textMax);
const recordOf = (key: RegExp, value: z.ZodType<string>, max: number) =>
  z.record(z.string().regex(key), value).refine((r) => Object.keys(r).length <= max, { message: 'too_many' });

/** The P1 shapes (the union the P1 taker sends; kept as it was). */
export const QuestionResponseSchema = z.union([
  z.strictObject({ choice: z.string().regex(CHOICE_ID_RE) }),
  z.strictObject({ choices: z.array(z.string().regex(CHOICE_ID_RE)).max(QUIZ_LIMITS.choicesMax) }),
  z.strictObject({ value: z.boolean() }),
]);

/**
 * The response schema of ONE type (the API knows each item's type: it validates a save with this, never with a union
 * of every shape). An essay's `doc` is checked further with checkLrnDoc(doc, 'essay') (no images: lrnEssayDocOk).
 */
export function questionResponseSchemaFor(type: AnyQuestionType): z.ZodType<AnyQuestionResponse> {
  switch (type) {
    case 'mcq_single': return z.strictObject({ choice: z.string().regex(CHOICE_ID_RE) });
    case 'mcq_multi': return z.strictObject({ choices: z.array(z.string().regex(CHOICE_ID_RE)).max(QUIZ_LIMITS.choicesMax) });
    case 'true_false': return z.strictObject({ value: z.boolean() });
    case 'numeric': return z.strictObject({ number: z.string().max(QUIZ_LIMITS.numberTextMax), unit: z.string().max(QUIZ_LIMITS.unitMax).optional() });
    case 'short_text': return z.strictObject({ text: shortText });
    case 'cloze': return z.strictObject({ blanks: recordOf(BLANK_ID_RE, z.string().max(100), QUIZ_LIMITS.blanksMax) });
    case 'matching': return z.strictObject({ pairs: recordOf(PROMPT_ID_RE, z.string().regex(CHOICE_ID_RE), QUIZ_LIMITS.promptsMax) });
    case 'ordering': return z.strictObject({ order: z.array(z.string().regex(CHOICE_ID_RE)).max(QUIZ_LIMITS.choicesMax) });
    case 'essay': return z.strictObject({ doc: z.custom<LrnDoc>((d) => !!d && typeof d === 'object' && (d as { type?: unknown }).type === 'doc') });
  }
}

/** The key schema of one type (the question editor's write; the API checks ids against the version's choices / prompts / blanks). */
export function questionAnswerSchemaFor(type: AnyQuestionType): z.ZodType<AnyQuestionAnswer> {
  const texts = z.array(z.string().trim().min(1).max(QUIZ_LIMITS.textMax)).min(1).max(QUIZ_LIMITS.acceptedMax);
  const match = z.enum(TEXT_MATCH_MODES);
  switch (type) {
    case 'mcq_single': return z.strictObject({ correct: z.array(z.string().regex(CHOICE_ID_RE)).length(1) });
    case 'mcq_multi': return z.strictObject({ correct: z.array(z.string().regex(CHOICE_ID_RE)).min(1).max(QUIZ_LIMITS.choicesMax) });
    case 'true_false': return z.strictObject({ value: z.boolean() });
    case 'numeric': return z.strictObject({
      numeric: z.array(z.strictObject({ value: z.number().finite(), tolerance: z.number().finite().min(0), mode: z.enum(['abs', 'rel']) })).min(1).max(QUIZ_LIMITS.numericKeysMax),
      unit: z.strictObject({ accepted: z.array(z.string().trim().min(1).max(QUIZ_LIMITS.unitMax)).max(QUIZ_LIMITS.acceptedMax), required: z.boolean() }).nullable(),
    });
    case 'short_text': return z.strictObject({ texts, match });
    case 'cloze': return z.strictObject({ blanks: z.record(z.string().regex(BLANK_ID_RE), z.strictObject({ texts, match })).refine((r) => { const n = Object.keys(r).length; return n >= 1 && n <= QUIZ_LIMITS.blanksMax; }, { message: 'blanks_count' }) });
    case 'matching': return z.strictObject({ pairs: z.record(z.string().regex(PROMPT_ID_RE), z.string().regex(CHOICE_ID_RE)).refine((r) => { const n = Object.keys(r).length; return n >= 2 && n <= QUIZ_LIMITS.promptsMax; }, { message: 'pairs_count' }) });
    case 'ordering': return z.strictObject({ order: z.array(z.string().regex(CHOICE_ID_RE)).min(QUIZ_LIMITS.orderingMin).max(QUIZ_LIMITS.choicesMax).refine((o) => new Set(o).size === o.length, { message: 'duplicate' }) });
    case 'essay': return z.strictObject({ manual: z.literal(true), guide: z.custom<LrnDoc>((d) => !!d && typeof d === 'object').nullable() });
  }
}

/** The blocks and inline nodes an essay may hold (what the essay box writes: textToEssayDoc). */
const ESSAY_BLOCKS: ReadonlySet<string> = new Set(['paragraph', 'blockMath', 'chemBlock']);
const ESSAY_INLINES: ReadonlySet<string> = new Set(['text', 'hardBreak', 'inlineMath', 'chem']);

/**
 * An essay's document (after checkLrnDoc's schema): ONLY what the essay box writes — paragraphs of plain text (no mark:
 * no link, no bold), hard breaks, math and chemistry, inline or as a block. Security review #9: a hand-made autosave
 * could carry a link (any https URL, clickable in the grader's view and the review), headings, lists, tables, quotes,
 * callouts; never an image, a diagram or a molecule either (learners upload nothing).
 */
export function lrnEssayDocOk(doc: LrnDoc): boolean {
  const d = doc as unknown as { type?: unknown; content?: unknown };
  if (!d || d.type !== 'doc' || !Array.isArray(d.content)) return false;
  return (d.content as { type?: unknown; content?: unknown }[]).every((b) => {
    if (!b || typeof b.type !== 'string' || !ESSAY_BLOCKS.has(b.type)) return false;
    if (b.type !== 'paragraph') return true;
    if (b.content === undefined) return true;
    if (!Array.isArray(b.content)) return false;
    return (b.content as { type?: unknown; marks?: unknown }[]).every((n) =>
      !!n && typeof n.type === 'string' && ESSAY_INLINES.has(n.type) && (n.marks === undefined || (Array.isArray(n.marks) && n.marks.length === 0)));
  });
}

/**
 * A typed answer, folded for matching (short_text / cloze): `exact` = trimmed, inner spaces collapsed; `normalized`
 * = that + normalizeArabic (tashkeel / tatweel removed, أ إ آ ٱ → ا, ى → ي, ة → ه, ؤ → و, ئ → ي, Eastern digits →
 * Western, Latin lower-case) + the punctuation at either end removed.
 */
export function normalizeAnswerText(s: string, match: TextMatchMode): string {
  const t = String(s ?? '').replace(/[\u200e\u200f\u061c\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  if (match === 'exact') return t;
  return normalizeArabic(t).replace(/^[\s.,;:!?،؛؟"'«»()\-]+|[\s.,;:!?،؛؟"'«»()\-]+$/g, '');
}

/**
 * A number as a learner types it → its value (null = not a number): Arabic-Indic / Persian digits; «٫», «.» or ONE «,»
 * as the decimal point (Egyptian schools write «2,5»: `1,250` reads 1.25); «٬», spaces or SEVERAL «,» in groups of
 * three as thousands (`300,000,000`); «−» for minus; a simple fraction `a/b`; an exponent `1.5e-3`. A teacher who wants
 * `1,250` read as 1250 adds both values to the key.
 */
export function parseAnswerNumber(s: string): number | null {
  let t = toLatinDigits(String(s ?? '').replace(/\u066c/g, '')).replace(/[\s_]/g, '').replace(/\u2212/g, '-');
  if (!t) return null;
  if (/^[+-]?\d+,\d+$/.test(t)) t = t.replace(',', '.');
  else if (/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
  const frac = /^([+-]?\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(t);
  if (frac) {
    const d = Number(frac[2]);
    return d === 0 ? null : Number(frac[1]) / d;
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,3})?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export interface ScoredResponse {
  /** null = no response (not answered), or a type a person grades */
  correct: boolean | null;
  score: number;
  /** essay: the score waits for a grader (`needs_grading`; manual_score) */
  manual?: true;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const partial = (mode: ScoringMode, right: number, total: number, points: number): ScoredResponse => {
  const exact = total > 0 && right === total;
  if (mode === 'all_or_nothing' || total <= 0) return { correct: exact, score: exact ? points : 0 };
  return { correct: exact, score: round2(Math.max(0, right / total) * points) };
};

/**
 * Score one response against its version's key (pure; the API at submit, regrade (P2) and the specs). `points` = the
 * item's points (the quiz item's override, else the version's). A response of the wrong shape scores 0.
 *   mcq_single / true_false: full points if correct.
 *   mcq_multi: `all_or_nothing` = only the exact set; `proportional` = max(0, (right − wrong) / correct count) × points.
 *   numeric: full points when the number is within any key's tolerance (abs: |x − v| ≤ t; rel: |x − v| ≤ t × |v|) and,
 *     when the key requires a unit, the unit is one of the accepted ones (normalized); else 0.
 *   short_text: full points when normalizeAnswerText(text) equals one accepted text (same mode).
 *   cloze: per blank as short_text; `proportional` = blanks right / blanks × points; `all_or_nothing` = every blank.
 *   matching: per prompt of the key; `proportional` = pairs right / pairs × points (a wrong pair costs nothing more).
 *   ordering: exact order = full points; `proportional` = the key's adjacent pairs (k[i], k[i+1]) found in that
 *     relative order in the response / (n − 1) × points.
 *   essay: { correct: null, score: 0, manual: true } — the grader's manual_score replaces it.
 * `correct` is true only for full points.
 */
export function scoreResponse(type: AnyQuestionType, answer: AnyQuestionAnswer, scoring: QuestionScoring, points: number, response: AnyQuestionResponse | null | undefined): ScoredResponse {
  if (type === 'essay') return { correct: null, score: 0, manual: true };
  if (!response) return { correct: null, score: 0 };
  const no: ScoredResponse = { correct: false, score: 0 };
  switch (type) {
    case 'true_false': {
      if (!('value' in answer) || !('value' in response)) return no;
      const ok = answer.value === response.value;
      return { correct: ok, score: ok ? points : 0 };
    }
    case 'mcq_single': {
      if (!('correct' in answer) || !('choice' in response)) return no;
      const key = new Set(answer.correct);
      const ok = key.size === 1 && key.has(response.choice);
      return { correct: ok, score: ok ? points : 0 };
    }
    case 'mcq_multi': {
      if (!('correct' in answer) || !('choices' in response)) return no;
      const key = new Set(answer.correct);
      const chosen = new Set(response.choices);
      if (!chosen.size) return { correct: null, score: 0 };
      const right = [...chosen].filter((c) => key.has(c)).length;
      const wrong = chosen.size - right;
      const exact = wrong === 0 && right === key.size;
      if (scoring.mode === 'all_or_nothing' || !key.size) return { correct: exact, score: exact ? points : 0 };
      return { correct: exact, score: round2(Math.max(0, (right - wrong) / key.size) * points) };
    }
    case 'numeric': {
      if (!('numeric' in answer) || !('number' in response)) return no;
      if (!response.number.trim()) return { correct: null, score: 0 };
      const x = parseAnswerNumber(response.number);
      if (x === null) return no;
      const near = answer.numeric.some((k) => Math.abs(x - k.value) <= (k.mode === 'abs' ? k.tolerance : k.tolerance * Math.abs(k.value)) + 1e-12);
      const unitOk = !answer.unit?.required || answer.unit.accepted.some((u) => normalizeAnswerText(u, 'normalized') === normalizeAnswerText(response.unit ?? '', 'normalized'));
      const ok = near && unitOk;
      return { correct: ok, score: ok ? points : 0 };
    }
    case 'short_text': {
      if (!('texts' in answer) || !('text' in response)) return no;
      const got = normalizeAnswerText(response.text, answer.match);
      if (!got) return { correct: null, score: 0 };
      const ok = answer.texts.some((t) => normalizeAnswerText(t, answer.match) === got);
      return { correct: ok, score: ok ? points : 0 };
    }
    case 'cloze': {
      if (!('blanks' in answer) || !('blanks' in response) || typeof Object.values(answer.blanks)[0] !== 'object') return no;
      const key = answer.blanks as Record<string, { texts: string[]; match: TextMatchMode }>;
      const got = response.blanks as Record<string, string>;
      const ids = Object.keys(key);
      if (!ids.some((id) => (got[id] ?? '').trim())) return { correct: null, score: 0 };
      const right = ids.filter((id) => {
        const g = normalizeAnswerText(got[id] ?? '', key[id]!.match);
        return !!g && key[id]!.texts.some((t) => normalizeAnswerText(t, key[id]!.match) === g);
      }).length;
      return partial(scoring.mode, right, ids.length, points);
    }
    case 'matching': {
      if (!('pairs' in answer) || !('pairs' in response)) return no;
      const ids = Object.keys(answer.pairs);
      if (!Object.keys(response.pairs).length) return { correct: null, score: 0 };
      const right = ids.filter((p) => response.pairs[p] === answer.pairs[p]).length;
      return partial(scoring.mode, right, ids.length, points);
    }
    case 'ordering': {
      if (!('order' in answer) || !('order' in response)) return no;
      const key = answer.order;
      const got = response.order;
      if (!got.length) return { correct: null, score: 0 };
      if (key.length < 2) return no;
      const exact = got.length === key.length && key.every((c, i) => got[i] === c);
      if (exact) return { correct: true, score: points };
      if (scoring.mode === 'all_or_nothing') return no;
      const at = new Map(got.map((c, i) => [c, i] as const));
      let ordered = 0;
      for (let i = 0; i + 1 < key.length; i++) {
        const a = at.get(key[i]!);
        const b = at.get(key[i + 1]!);
        if (a !== undefined && b !== undefined && a < b) ordered++;
      }
      return { correct: false, score: round2((ordered / (key.length - 1)) * points) };
    }
  }
  return no;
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
  /** matching (P3): the prompts' order as shown (p ids); absent for every other type and every P1 attempt */
  promptPerm?: string[];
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
