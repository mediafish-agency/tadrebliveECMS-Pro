/**
 * L-Q1 gate «seeded selection determinism» (learning/quiz/layout.ts over @ecms/shared mulberry32 / seededShuffle): the
 * same publication and seed give the same layout (a resume, the review, the print forms); pools draw without replacement
 * and never a question another item holds; pinned choices keep their place; the switches are honoured; and the scoring
 * at submit is the shared pure scoreResponse().
 */
import { describe, expect, it } from 'vitest';
import { PRINT_FORM_SEEDS, scoreResponse } from '@ecms/shared';
import { buildLayout, layoutMax, publicationSize, type LayoutVersion, type PubItem } from '../../src/learning/quiz/layout.js';
import { policyRatio } from '../../src/learning/quiz/exam-link.js';
import { cellToDoc, mapHeaders, parseAnswerLetters, parseTrueFalse } from '../../src/learning/quiz/import.js';
import { docText } from '@ecms/shared';

/** 30 questions: version id = 100 + n, question id = n; four choices, the last one pinned («كل ما سبق»). */
const versions = new Map<number, LayoutVersion>(Array.from({ length: 30 }, (_, i) => {
  const n = i + 1;
  return [100 + n, { id: 100 + n, questionId: n, type: n % 10 === 0 ? 'true_false' : 'mcq_single', points: n % 3 === 0 ? 2 : 1,
    choices: n % 10 === 0 ? [] : [{ id: 'c1', pinned: false }, { id: 'c2', pinned: false }, { id: 'c3', pinned: false }, { id: 'c4', pinned: true }] }];
}));
const items: PubItem[] = [
  { kind: 'question', qv: 101, points: 5 },
  { kind: 'pool', candidates: Array.from({ length: 15 }, (_, i) => 101 + i), count: 6, points: null },
  { kind: 'pool', candidates: Array.from({ length: 20 }, (_, i) => 111 + i), count: 8, points: 1.5 },
  { kind: 'question', qv: 130, points: 2 },
];
const ON = { shuffleItems: true, shuffleChoices: true };

describe('the seeded layout', () => {
  it('is a pure function of the publication and the seed (1000 seeds, twice)', () => {
    for (let seed = 0; seed < 1000; seed++) expect(buildLayout(items, versions, ON, seed * 7919)).toEqual(buildLayout(items, versions, ON, seed * 7919));
  });

  it('different seeds give different quizzes (the draws vary)', () => {
    const shapes = new Set(Array.from({ length: 200 }, (_, s) => JSON.stringify(buildLayout(items, versions, ON, s + 1))));
    expect(shapes.size).toBeGreaterThan(190);
  });

  it('pools draw `count` without replacement and never a question another item holds; the size and the points add up', () => {
    for (let seed = 1; seed < 500; seed++) {
      const l = buildLayout(items, versions, ON, seed);
      expect(l).toHaveLength(publicationSize(items));
      const qs = l.map((x) => versions.get(x.qv)!.questionId);
      expect(new Set(qs).size).toBe(qs.length);
      expect(qs).toContain(1);
      expect(qs).toContain(30);
      const pool2 = l.filter((x) => x.points === 1.5);
      expect(pool2).toHaveLength(8);
      expect(pool2.every((x) => x.qv >= 111 && x.qv <= 130)).toBe(true);
      // the first pool's items keep each version's own points
      for (const x of l.filter((y) => y.qv >= 102 && y.qv <= 115 && y.points !== 1.5)) expect(x.points).toBe(versions.get(x.qv)!.points);
      expect(layoutMax(l)).toBe(Math.round(l.reduce((n, x) => n + x.points, 0) * 100) / 100);
    }
  });

  it('pinned choices keep their index; true / false has no permutation; every permutation is of the version\'s own ids', () => {
    let moved = 0;
    for (let seed = 1; seed < 300; seed++) {
      for (const x of buildLayout(items, versions, ON, seed)) {
        const v = versions.get(x.qv)!;
        if (v.type === 'true_false') {
          expect(x.perm).toEqual([]);
          continue;
        }
        expect(x.perm[3]).toBe('c4');
        expect([...x.perm].sort()).toEqual(['c1', 'c2', 'c3', 'c4']);
        if (x.perm.join() !== 'c1,c2,c3,c4') moved++;
      }
    }
    expect(moved).toBeGreaterThan(1000);
  });

  it('shuffleItems / shuffleChoices off keep the publication\'s order and the choices\' order', () => {
    const fixedOnly: PubItem[] = [{ kind: 'question', qv: 105, points: 1 }, { kind: 'question', qv: 101, points: 1 }, { kind: 'question', qv: 102, points: 1 }];
    const l = buildLayout(fixedOnly, versions, { shuffleItems: false, shuffleChoices: false }, 42);
    expect(l.map((x) => x.qv)).toEqual([105, 101, 102]);
    expect(l.every((x) => x.perm.join() === 'c1,c2,c3,c4')).toBe(true);
  });

  it('the print forms A and B are fixed seeds: always the same two forms, and different from each other', () => {
    const a = buildLayout(items, versions, ON, PRINT_FORM_SEEDS.A);
    expect(buildLayout(items, versions, ON, PRINT_FORM_SEEDS.A)).toEqual(a);
    expect(buildLayout(items, versions, ON, PRINT_FORM_SEEDS.B)).not.toEqual(a);
  });

  it('a pool short of candidates (other items hold them) draws what is left, never a duplicate', () => {
    const tight: PubItem[] = [{ kind: 'question', qv: 101, points: 1 }, { kind: 'pool', candidates: [101, 102, 103], count: 3, points: null }];
    const l = buildLayout(tight, versions, ON, 9);
    expect(l.map((x) => x.qv).sort()).toEqual([101, 102, 103]);
  });
});

describe('scoring and the score policy', () => {
  it('scoreResponse: single, multi (all-or-nothing / proportional), true/false, no answer', () => {
    expect(scoreResponse('mcq_single', { correct: ['c2'] }, { mode: 'all_or_nothing' }, 2, { choice: 'c2' })).toEqual({ correct: true, score: 2 });
    expect(scoreResponse('mcq_single', { correct: ['c2'] }, { mode: 'all_or_nothing' }, 2, { choice: 'c1' })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('mcq_multi', { correct: ['c1', 'c3'] }, { mode: 'proportional' }, 4, { choices: ['c1'] })).toEqual({ correct: false, score: 2 });
    expect(scoreResponse('mcq_multi', { correct: ['c1', 'c3'] }, { mode: 'proportional' }, 4, { choices: ['c1', 'c2'] })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('mcq_multi', { correct: ['c1', 'c3'] }, { mode: 'all_or_nothing' }, 4, { choices: ['c3', 'c1'] })).toEqual({ correct: true, score: 4 });
    expect(scoreResponse('true_false', { value: false }, { mode: 'all_or_nothing' }, 1, { value: false })).toEqual({ correct: true, score: 1 });
    expect(scoreResponse('true_false', { value: false }, { mode: 'all_or_nothing' }, 1, null)).toEqual({ correct: null, score: 0 });
  });

  it('policyRatio: best / last / average over finalized attempts', () => {
    const list = [{ score: 4, maxScore: 10, submittedAt: '2026-10-01T10:00:00Z' }, { score: 9, maxScore: 10, submittedAt: '2026-10-02T10:00:00Z' }, { score: 5, maxScore: 10, submittedAt: '2026-10-03T10:00:00Z' }];
    expect(policyRatio('best', list)).toBe(0.9);
    expect(policyRatio('last', list)).toBe(0.5);
    expect(policyRatio('average', list)).toBeCloseTo(0.6);
    expect(policyRatio('best', [])).toBeNull();
  });
});

describe('the Excel cells (unit)', () => {
  it('$…$, $$…$$, \\ce{…}, \\$ and line breaks become nodes; docText gives the cell back', () => {
    const cell = 'إذا كانت $f(x) = x^2$ فإن \\ce{H2O} تكلف \\$5';
    const d = cellToDoc(cell);
    expect(d.content[0]).toMatchObject({ type: 'paragraph', content: [{ type: 'text' }, { type: 'inlineMath', attrs: { latex: 'f(x) = x^2' } }, { type: 'text' }, { type: 'chem', attrs: { ce: 'H2O' } }, { type: 'text', text: ' تكلف $5' }] });
    expect(docText(d)).toBe('إذا كانت $f(x) = x^2$ فإن \\ce{H2O} تكلف $5');
    const block = cellToDoc('احسب:\n$$\\int_0^1 x\\,dx$$\nثم اختر');
    expect(block.content.map((b) => b.type)).toEqual(['paragraph', 'blockMath', 'paragraph']);
    expect(cellToDoc('\\ce{[Cu(NH3)4]^{2+}} أيون').content[0]).toMatchObject({ content: [{ type: 'chem', attrs: { ce: '[Cu(NH3)4]^{2+}' } }, { type: 'text', text: ' أيون' }] });
    expect(cellToDoc('سطر\nسطر')).toMatchObject({ content: [{ type: 'paragraph', content: [{ type: 'text' }, { type: 'hardBreak' }, { type: 'text' }] }] });
    expect(cellToDoc('$ غير مغلق')).toMatchObject({ content: [{ content: [{ type: 'text', text: '$ غير مغلق' }] }] });
  });

  it('«الإجابة»: Arabic letters, Latin letters, digits, several; «صواب» / «خطأ»; the headers in either language', () => {
    expect(parseAnswerLetters('ب')).toEqual([1]);
    expect(parseAnswerLetters('أ، ج')).toEqual([0, 2]);
    expect(parseAnswerLetters('هـ')).toEqual([4]);
    expect(parseAnswerLetters('C')).toEqual([2]);
    expect(parseAnswerLetters('1,4')).toEqual([0, 3]);
    expect(parseAnswerLetters('٢')).toEqual([1]);
    expect(parseAnswerLetters('z')).toBeNull();
    expect(parseTrueFalse('صواب')).toBe(true);
    expect(parseTrueFalse('خطأ')).toBe(false);
    expect(parseTrueFalse('False')).toBe(false);
    expect(parseTrueFalse('ربما')).toBeNull();
    expect(mapHeaders(['السؤال', 'أ', 'ب', 'ج', 'الإجابة', 'الشرح']).missing).toEqual([]);
    expect(mapHeaders(['Question', 'A', 'B', 'Answer']).map).toMatchObject({ stem: 0, a: 1, b: 2, answer: 3 });
    expect(mapHeaders(['السؤال', 'أ']).missing).toEqual(['b', 'answer']);
  });
});
