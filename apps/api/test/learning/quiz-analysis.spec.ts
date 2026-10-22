/**
 * Q2 gate «the analysis formulas against a fixture with known values» (learning/quiz/analysis.ts; docs/PHASE9-LMS-PLAN.md
 * §8.7). Every expected number below was worked out BY HAND from the fixture (the working is in the comments), never by
 * running the code: p, D (27 % groups), the corrected point-biserial, the distractor counts and flags, KR-20, the mean and
 * the population SD, «تقريبية» below 30 attempts; pools are counted per version over the attempts that drew it.
 */
import { describe, expect, it } from 'vitest';
import { analyse, groups, kr20, pearson, type AnalysisAttempt, type AnalysisVersion } from '../../src/learning/quiz/analysis.js';

/*
 * Four attempts, four one-point items (every attempt drew all four):
 *            11 (mcq, key c2)   12 (t/f)   13 (t/f)   14 (mcq, key c1)   total
 *   A1         c2 ✓               ✓          ✓          c3 ✗               3
 *   A2         c2 ✓               ✓          ✗          c1 ✓               3
 *   A3         c2 ✓               ✗          ✗          c1 ✓               2
 *   A4         c1 ✗               ✗          ✗          c2 ✗               0
 * k = round(0.27 × 4) = 1 → upper = [A1] (A1 and A2 tie at 3/3: the lower id first), lower = [A4].
 */
const it1 = (qv: number, ok: boolean, chosen: string[] = []) => ({ qv, score: ok ? 1 : 0, points: 1, chosen });
const attempts: AnalysisAttempt[] = [
  { id: 1, score: 3, maxScore: 4, items: [it1(11, true, ['c2']), it1(12, true), it1(13, true), it1(14, false, ['c3'])] },
  { id: 2, score: 3, maxScore: 4, items: [it1(11, true, ['c2']), it1(12, true), it1(13, false), it1(14, true, ['c1'])] },
  { id: 3, score: 2, maxScore: 4, items: [it1(11, true, ['c2']), it1(12, false), it1(13, false), it1(14, true, ['c1'])] },
  { id: 4, score: 0, maxScore: 4, items: [it1(11, false, ['c1']), it1(12, false), it1(13, false), it1(14, false, ['c2'])] },
];
const mcq = (qv: number, ids: string[], key: string[]): AnalysisVersion => ({
  qv, questionId: qv - 10, versionNo: 1, type: 'mcq_single', stemPreview: `س${qv}`, dichotomous: true,
  choices: ids.map((id, i) => ({ id, letter: ['أ', 'ب', 'ج', 'د'][i]! })), key,
});
const tf = (qv: number): AnalysisVersion => ({ qv, questionId: qv - 10, versionNo: 1, type: 'true_false', stemPreview: `س${qv}`, dichotomous: true, choices: [], key: [] });
const versions = [mcq(11, ['c1', 'c2', 'c3', 'c4'], ['c2']), tf(12), tf(13), mcq(14, ['c1', 'c2', 'c3'], ['c1'])];

describe('item analysis (§8.7) on the hand-worked fixture', () => {
  const dto = analyse(77, attempts, versions, '2026-10-22T10:00:00.000Z');
  const item = (qv: number) => dto.items.find((i) => i.qv === qv)!;

  it('the quiz: 4 attempts, approximate (< 30); mean 2 and SD √1.5; KR-20 = (4/3)(1 − 0.875/1.5)', () => {
    // totals 3, 3, 2, 0 → mean 2; population variance (1 + 1 + 0 + 4) / 4 = 1.5 → SD 1.2247
    // Σpq = .75·.25 + .5·.5 + .25·.75 + .5·.5 = .875 → KR-20 = 1.3333 × .41667 = 0.5556
    expect(dto).toMatchObject({ quizId: 77, attempts: 4, approximate: true, mean: 2, sd: 1.2247, kr20: 0.5556, computedAt: '2026-10-22T10:00:00.000Z' });
  });

  it('item 11: p 0.75, D 1, r_pb 0.8704, two choices nobody took (distractor_unused)', () => {
    // x = [1,1,1,0], rest = total − x = [2,2,1,0]: Sxy = 1.25, Sxx = .75, Syy = 2.75 → 1.25 / √2.0625 = 0.8704
    expect(item(11)).toMatchObject({ n: 4, p: 0.75, d: 1, rpb: 0.8704, flags: ['distractor_unused'] });
    expect(item(11).distractors).toEqual([
      { choiceId: 'c1', letter: 'أ', isKey: false, upper: 0, lower: 1, all: 1 },
      { choiceId: 'c2', letter: 'ب', isKey: true, upper: 1, lower: 0, all: 3 },
      { choiceId: 'c3', letter: 'ج', isKey: false, upper: 0, lower: 0, all: 0 },
      { choiceId: 'c4', letter: 'د', isKey: false, upper: 0, lower: 0, all: 0 },
    ]);
  });

  it('item 12 (true / false): p 0.5, D 1, r_pb 1/√3 = 0.5774; no distractors', () => {
    // x = [1,1,0,0], rest = [2,2,2,0]: Sxy = 1, Sxx = 1, Syy = 3
    expect(item(12)).toMatchObject({ n: 4, p: 0.5, d: 1, rpb: 0.5774, flags: [], distractors: [] });
  });

  it('item 13: p 0.25, D 1, r_pb 0.1325', () => {
    // x = [1,0,0,0], rest = [2,3,2,0]: Sxy = .25, Sxx = .75, Syy = 4.75 → .25 / √3.5625
    expect(item(13)).toMatchObject({ p: 0.25, d: 1, rpb: 0.1325, flags: [] });
  });

  it('item 14: p 0.5, D 0, r_pb 0 → low discrimination, a non-positive r_pb, a distractor the upper group preferred', () => {
    // upper A1 chose c3 (wrong), lower A4 chose c2 (wrong): D = 0 − 0; x = [0,1,1,0], rest = [3,2,1,0]: Sxy = 0
    expect(item(14)).toMatchObject({ p: 0.5, d: 0, rpb: 0, flags: ['low_discrimination', 'negative_rpb', 'distractor_upper'] });
    expect(item(14).distractors.map((d) => [d.choiceId, d.upper, d.lower, d.all])).toEqual([['c1', 0, 0, 2], ['c2', 0, 1, 1], ['c3', 1, 0, 1]]);
  });

  it('the thresholds: p < 0.20 too hard, p > 0.95 too easy', () => {
    const many: AnalysisAttempt[] = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, score: i, maxScore: 40, items: [it1(21, i < 39), it1(22, i === 0)] }));
    const d = analyse(1, many, [tf(21), tf(22)], 'x');
    expect(d.approximate).toBe(false);
    expect(d.items.find((x) => x.qv === 21)!.flags).toContain('too_easy'); // 39 / 40 = 0.975
    expect(d.items.find((x) => x.qv === 22)!.flags).toContain('too_hard'); // 1 / 40
  });
});

describe('the pieces', () => {
  it('groups: 27 % each side, at least one, ranked by score ÷ max (pools may differ in max)', () => {
    const list = Array.from({ length: 11 }, (_, i) => ({ id: i + 1, score: i, maxScore: i % 2 ? 10 : 20 }));
    const g = groups(list);
    expect(g.upper).toHaveLength(3); // round(2.97)
    expect(g.lower).toHaveLength(3);
    expect(g.upper.map((x) => x.id)).toEqual([10, 8, 6]); // 9/10, 7/10, 5/10
    expect(groups([{ id: 1, score: 1, maxScore: 1 }])).toEqual({ upper: [{ id: 1, score: 1, maxScore: 1 }], lower: [{ id: 1, score: 1, maxScore: 1 }] });
  });

  it('pearson: null without variance; exact on a line', () => {
    expect(pearson([1, 1, 1], [1, 2, 3])).toBeNull();
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 12);
    expect(pearson([1, 2, 3], [6, 4, 2])).toBeCloseTo(-1, 12);
  });

  it('KR-20 uses only the dichotomous items EVERY attempt drew (a pool item drawn by some is left out)', () => {
    const withPool = attempts.map((a) => (a.id <= 2 ? { ...a, items: [...a.items, it1(15, a.id === 1)] } : a));
    expect(kr20(withPool, new Set([11, 12, 13, 14, 15]))).toBeCloseTo(kr20(attempts, new Set([11, 12, 13, 14]))!, 12);
    expect(kr20(attempts, new Set([11]))).toBeNull(); // fewer than 2 items
    expect(kr20(attempts.slice(3), new Set([11, 12]))).toBeNull(); // one attempt
  });

  it('a pool version is counted over the attempts that drew it (n, p, D within them)', () => {
    const withPool = attempts.map((a) => (a.id <= 2 ? { ...a, items: [...a.items, it1(15, a.id === 1)] } : a));
    const d = analyse(1, withPool, [...versions, tf(15)], 'x');
    expect(d.items.find((x) => x.qv === 15)).toMatchObject({ n: 2, p: 0.5, d: 1 });
  });

  it('partial credit counts as not full credit for p; no attempts → nothing to say', () => {
    const partial: AnalysisAttempt[] = [{ id: 1, score: 0.5, maxScore: 1, items: [{ qv: 31, score: 0.5, points: 1, chosen: [] }] }, { id: 2, score: 1, maxScore: 1, items: [{ qv: 31, score: 1, points: 1, chosen: [] }] }];
    expect(analyse(1, partial, [{ ...tf(31), type: 'cloze', dichotomous: false }], 'x').items[0]).toMatchObject({ n: 2, p: 0.5 });
    expect(analyse(1, [], versions, 'x')).toMatchObject({ attempts: 0, kr20: null, mean: null, sd: null, items: [{ n: 0, p: null, d: null, rpb: null }, {}, {}, {}] });
  });
});
