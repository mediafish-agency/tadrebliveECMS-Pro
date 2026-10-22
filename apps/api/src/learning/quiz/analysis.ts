/**
 * «تحليل الأسئلة» — item analysis (Q2; docs/PHASE9-LMS-PLAN.md §8.7; @ecms/shared LrnItemAnalysisDto). PURE: the
 * service hands it the finalized attempts and their items; quiz-analysis.spec.ts checks every formula against a fixture
 * whose values were worked out by hand.
 *
 * Per question VERSION (pools: across every attempt that drew it), over the n attempts that drew it:
 *   - p (difficulty) = the share of FULL-CREDIT answers (an unanswered item counts as not full credit);
 *   - D (discrimination) = p(upper) − p(lower), the upper / lower groups = the top / bottom 27 % of those n attempts by
 *     their score ratio (score ÷ max: pools may make maxima differ), k = max(1, round(0.27 n)) each; ties broken by the
 *     attempt id (stable);
 *   - r_pb (corrected point-biserial) = Pearson's r between the item's credit (score ÷ points: 0/1 for a dichotomous
 *     item — then it IS the point-biserial — or partial) and the REST score (the attempt's score minus the item's);
 *     null when either has no variance;
 *   - distractors (the choice types): per stored choice id, how many of the upper / lower group / everyone chose it;
 *   - flags: p < 0.20 too_hard, p > 0.95 too_easy, D < 0.20 low_discrimination, r_pb ≤ 0 negative_rpb, a wrong choice
 *     nobody chose distractor_unused, a wrong choice the upper group chose more than the key distractor_upper.
 * The quiz:
 *   - KR-20 = (k / (k − 1)) × (1 − Σ p q ÷ σ²) over the DICHOTOMOUS items every attempt drew (fixed items scored all or
 *     nothing; σ² = the population variance of the attempts' totals over those items); null below 2 such items or
 *     without variance; < 0.6 «ثبات منخفض» (the page's);
 *   - mean and sd (population) of the attempts' scores;
 *   - approximate below QUIZ_LIMITS.analysisMinAttempts (30) attempts: «النتائج تقريبية لقلة عدد المحاولات».
 */
import { QUIZ_LIMITS, type AnyQuestionType, type LrnItemAnalysisDto } from '@ecms/shared';

export type AnalysisFlag = LrnItemAnalysisDto['items'][number]['flags'][number];

/** One drawn item of one attempt. */
export interface AnalysisItem {
  qv: number;
  /** the item's score (manual ?? automatic) and its points */
  score: number;
  points: number;
  /** stored choice ids picked (the choice types); [] otherwise or unanswered */
  chosen: string[];
}
export interface AnalysisAttempt {
  id: number;
  score: number;
  maxScore: number;
  items: AnalysisItem[];
}
export interface AnalysisVersion {
  qv: number;
  questionId: number;
  versionNo: number;
  type: AnyQuestionType;
  stemPreview: string;
  /** dichotomous: every answer is full credit or nothing (all_or_nothing scoring, or a type without partial credit) */
  dichotomous: boolean;
  /** the choice types: the choices in the authored order and the key's ids */
  choices: { id: string; letter: string }[];
  key: string[];
}

const round = (n: number | null, d = 4): number | null => (n === null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const EPS = 1e-9;
const full = (it: AnalysisItem): boolean => it.points > 0 && it.score >= it.points - EPS;
const credit = (it: AnalysisItem): number => (it.points > 0 ? Math.max(0, Math.min(1, it.score / it.points)) : 0);

function meanSd(xs: readonly number[]): { mean: number; sd: number } {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const v = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length;
  return { mean, sd: Math.sqrt(v) };
}

/** Pearson's r (null without variance on either side). */
export function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  if (xs.length < 2 || xs.length !== ys.length) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx < EPS || syy < EPS) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** The upper and lower 27 % of attempts by score ratio (k each, at least one). */
export function groups<T extends { id: number; score: number; maxScore: number }>(list: readonly T[]): { upper: T[]; lower: T[] } {
  if (!list.length) return { upper: [], lower: [] };
  const ratio = (a: T) => (a.maxScore > 0 ? a.score / a.maxScore : 0);
  const sorted = [...list].sort((a, b) => ratio(b) - ratio(a) || a.id - b.id);
  const k = Math.max(1, Math.round(0.27 * list.length));
  return { upper: sorted.slice(0, k), lower: sorted.slice(-k) };
}

/** KR-20 over the dichotomous items every attempt drew (see the file comment). */
export function kr20(attempts: readonly AnalysisAttempt[], dichotomous: ReadonlySet<number>): number | null {
  if (attempts.length < 2) return null;
  const common = [...dichotomous].filter((qv) => attempts.every((a) => a.items.some((it) => it.qv === qv)));
  const k = common.length;
  if (k < 2) return null;
  const totals = attempts.map((a) => common.reduce((n, qv) => n + (full(a.items.find((it) => it.qv === qv)!) ? 1 : 0), 0));
  const variance = meanSd(totals).sd ** 2;
  if (variance < EPS) return null;
  const sumPq = common.reduce((n, qv) => {
    const p = attempts.filter((a) => full(a.items.find((it) => it.qv === qv)!)).length / attempts.length;
    return n + p * (1 - p);
  }, 0);
  return (k / (k - 1)) * (1 - sumPq / variance);
}

/** The analysis of a quiz's finalized attempts (items in `versions`' order). */
export function analyse(quizId: number, attempts: readonly AnalysisAttempt[], versions: readonly AnalysisVersion[], computedAt: string): LrnItemAnalysisDto {
  const scores = attempts.map((a) => a.score);
  const ms = scores.length ? meanSd(scores) : null;
  const items = versions.map((v) => {
    const drew = attempts.filter((a) => a.items.some((it) => it.qv === v.qv));
    const itemOf = (a: AnalysisAttempt) => a.items.find((it) => it.qv === v.qv)!;
    const n = drew.length;
    const p = n ? drew.filter((a) => full(itemOf(a))).length / n : null;
    const { upper, lower } = groups(drew);
    const pIn = (g: AnalysisAttempt[]) => (g.length ? g.filter((a) => full(itemOf(a))).length / g.length : 0);
    const d = n >= 2 ? pIn(upper) - pIn(lower) : null;
    const rpb = pearson(drew.map((a) => credit(itemOf(a))), drew.map((a) => a.score - itemOf(a).score));
    const count = (g: AnalysisAttempt[], id: string) => g.filter((a) => itemOf(a).chosen.includes(id)).length;
    const distractors = v.choices.map((c) => ({ choiceId: c.id, letter: c.letter, isKey: v.key.includes(c.id), upper: count(upper, c.id), lower: count(lower, c.id), all: count(drew, c.id) }));
    const flags: AnalysisFlag[] = [];
    if (p !== null && p < 0.2) flags.push('too_hard');
    if (p !== null && p > 0.95) flags.push('too_easy');
    if (d !== null && d < 0.2) flags.push('low_discrimination');
    if (rpb !== null && rpb <= 0) flags.push('negative_rpb');
    const keys = distractors.filter((x) => x.isKey);
    const wrong = distractors.filter((x) => !x.isKey);
    if (n && wrong.some((x) => x.all === 0)) flags.push('distractor_unused');
    if (keys.length && wrong.some((x) => x.upper > Math.min(...keys.map((k) => k.upper)))) flags.push('distractor_upper');
    return {
      qv: v.qv, questionId: v.questionId, versionNo: v.versionNo, type: v.type, stemPreview: v.stemPreview, n,
      p: round(p), d: round(d), rpb: round(rpb), flags, distractors,
    };
  });
  return {
    quizId, attempts: attempts.length, approximate: attempts.length < QUIZ_LIMITS.analysisMinAttempts,
    kr20: round(kr20(attempts, new Set(versions.filter((v) => v.dichotomous).map((v) => v.qv)))),
    mean: ms ? round(ms.mean) : null, sd: ms ? round(ms.sd) : null, items, computedAt,
  };
}
