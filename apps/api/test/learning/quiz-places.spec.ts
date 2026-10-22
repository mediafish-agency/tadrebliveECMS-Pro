/**
 * L-T / Q2 pure pieces: the P3 layout (matching's options always shuffled, its prompts with shuffleChoices; ordering
 * shuffled UNIFORMLY — security review #5: the order shown equals the key 1 time in n!, like every other order; the
 * written types without choices; P1 layouts unchanged), the places both ways for
 * every type (places.ts), the response checks by type, and the anti-cheat helpers (anti-cheat.ts: flags only).
 */
import { describe, expect, it } from 'vitest';
import { mulberry32, seededShuffle, type AttemptLayoutItem, type LrnDoc } from '@ecms/shared';
import { addEvents, medianAnswerMs, noteWriter, samePattern, signalFlags } from '../../src/learning/quiz/anti-cheat.js';
import { buildLayout, type LayoutVersion, type PubItem } from '../../src/learning/quiz/layout.js';
import { answerShown, hasAnswer, responseProblem, toShown, toStored } from '../../src/learning/quiz/places.js';

const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, pinned: false }));
const versions = new Map<number, LayoutVersion>([
  [1, { id: 1, questionId: 1, type: 'mcq_single', points: 1, choices: [...ids(3), { id: 'c4', pinned: true }] }],
  [2, { id: 2, questionId: 2, type: 'matching', points: 2, choices: ids(5), prompts: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] }],
  [3, { id: 3, questionId: 3, type: 'ordering', points: 2, choices: ids(4), order: ['c1', 'c2', 'c3', 'c4'] }],
  [4, { id: 4, questionId: 4, type: 'numeric', points: 1, choices: [] }],
  [5, { id: 5, questionId: 5, type: 'essay', points: 5, choices: [] }],
  [6, { id: 6, questionId: 6, type: 'cloze', points: 2, choices: [] }],
  [7, { id: 7, questionId: 7, type: 'short_text', points: 1, choices: [] }],
]);
const items: PubItem[] = [...versions.keys()].map((qv) => ({ kind: 'question', qv, points: versions.get(qv)!.points }));

describe('the P3 layout', () => {
  it('a P1-only publication is laid out exactly as before (P3 items consume the stream only for themselves)', () => {
    const p1: PubItem[] = [{ kind: 'question', qv: 1, points: 1 }];
    const only = new Map([[1, versions.get(1)!]]);
    // the P1 rule: pinned c4 stays last, the rest shuffled; and the layout carries no promptPerm
    for (let seed = 1; seed < 200; seed++) {
      const [x] = buildLayout(p1, only, { shuffleItems: true, shuffleChoices: true }, seed);
      expect(x!.perm[3]).toBe('c4');
      expect(Object.keys(x!)).toEqual(['qv', 'perm', 'points']);
    }
  });

  it('matching: options always shuffled, prompts only with shuffleChoices; ordering shuffled; written types have no perm', () => {
    let optionsMoved = 0;
    let promptsMoved = 0;
    for (let seed = 1; seed < 300; seed++) {
      const on = buildLayout(items, versions, { shuffleItems: false, shuffleChoices: true }, seed);
      const off = buildLayout(items, versions, { shuffleItems: false, shuffleChoices: false }, seed);
      const m = on[1]!;
      expect([...m.perm].sort()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
      expect([...m.promptPerm!].sort()).toEqual(['p1', 'p2', 'p3']);
      if (m.perm.join() !== 'c1,c2,c3,c4,c5') optionsMoved++;
      if (m.promptPerm!.join() !== 'p1,p2,p3') promptsMoved++;
      expect(off[1]!.promptPerm).toEqual(['p1', 'p2', 'p3']);
      expect(off[1]!.perm.join()).not.toBe('');
      for (const l of [on[2]!, off[2]!]) expect([...l.perm].sort()).toEqual(['c1', 'c2', 'c3', 'c4']);
      for (const i of [3, 4, 5, 6]) expect(on[i]!.perm).toEqual([]);
    }
    expect(optionsMoved).toBeGreaterThan(250);
    expect(promptsMoved).toBeGreaterThan(150);
  });
});

describe('security review #5: ordering is a plain uniform shuffle', () => {
  const ordering = (n: number, order: string[]): Map<number, LayoutVersion> => new Map([[1, { id: 1, questionId: 1, type: 'ordering', points: 1, choices: ids(n), order }]]);
  const one: PubItem[] = [{ kind: 'question', qv: 1, points: 1 }];

  it('the perm is Fisher–Yates on the attempt\'s stream, whatever the key (never turned when it lands on it)', () => {
    for (let seed = 1; seed < 500; seed++) {
      const [l] = buildLayout(one, ordering(3, ['c1', 'c2', 'c3']), { shuffleItems: false, shuffleChoices: true }, seed);
      expect(l!.perm, String(seed)).toEqual(seededShuffle(ids(3), mulberry32(seed)).map((c) => c.id));
    }
  });

  it('over many seeds every order — the key\'s too — is shown 1 time in n! (3 items: 1/6; 4 items: 1/24)', () => {
    for (const [n, key, seeds] of [[3, ['c1', 'c2', 'c3'], 60_000], [3, ['c3', 'c1', 'c2'], 60_000], [4, ['c2', 'c4', 'c1', 'c3'], 96_000]] as const) {
      const seen = new Map<string, number>();
      let asKey = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        const [l] = buildLayout(one, ordering(n, [...key]), { shuffleItems: false, shuffleChoices: false }, seed);
        const p = l!.perm.join();
        seen.set(p, (seen.get(p) ?? 0) + 1);
        if (p === key.join()) asKey++;
      }
      const orders = n === 3 ? 6 : 24;
      const expected = seeds / orders;
      // 5 standard deviations of a binomial count
      const tolerance = 5 * Math.sqrt(seeds * (1 / orders) * (1 - 1 / orders));
      expect(seen.size, `${n} items`).toBe(orders);
      for (const [p, count] of seen) expect(Math.abs(count - expected), `${n} items, ${p}: ${count}`).toBeLessThan(tolerance);
      expect(Math.abs(asKey - expected), `${n} items, the key ${key.join()} shown ${asKey} times of ${seeds}`).toBeLessThan(tolerance);
    }
  });
});

describe('security review #14b: toStored never throws on a response of another shape', () => {
  it('a string or a number where a list or a text goes answers null', () => {
    const l: AttemptLayoutItem = { qv: 3, perm: ['c3', 'c1', 'c2'], promptPerm: ['p2', 'p1'], points: 1 };
    for (const r of [{ choices: 'c1' }, { order: 5 }, { order: 'c1c2' }, { choice: 3 }, { pairs: ['c1'] }, { pairs: null }, { choices: [1, 2] }, { order: [{}] }]) {
      expect(() => toStored(l, r as never), JSON.stringify(r)).not.toThrow();
      expect(toStored(l, r as never), JSON.stringify(r)).toBeNull();
    }
    expect(toStored(l, { order: ['c1', 'c2', 'c3'] })).toEqual({ order: ['c3', 'c1', 'c2'] });
  });
});

describe('places both ways (S3 of the P1 review, for every type)', () => {
  const l: AttemptLayoutItem = { qv: 2, perm: ['c3', 'c1', 'c5', 'c2', 'c4'], promptPerm: ['p2', 'p3', 'p1'], points: 2 };
  it('matching: the learner\'s p1 / c1 are the first shown; stored ids back and forth; the key in places', () => {
    const shown = { pairs: { p1: 'c2', p3: 'c1' } };
    const stored = toStored(l, shown);
    expect(stored).toEqual({ pairs: { p2: 'c1', p1: 'c3' } });
    expect(toShown(l, stored)).toEqual(shown);
    expect(answerShown(l, { pairs: { p1: 'c3', p2: 'c1', p3: 'c5' } })).toEqual({ pairs: { p1: 'c2', p2: 'c3', p3: 'c1' } });
    expect(toStored(l, { pairs: { p4: 'c1' } })).toBeNull();
    expect(toStored(l, { pairs: { p1: 'c9' } })).toBeNull();
  });
  it('ordering and the choice types; the written types pass through', () => {
    expect(toStored(l, { order: ['c1', 'c2', 'c3', 'c4', 'c5'] })).toEqual({ order: ['c3', 'c1', 'c5', 'c2', 'c4'] });
    expect(answerShown(l, { order: ['c1', 'c2', 'c3', 'c4', 'c5'] })).toEqual({ order: ['c2', 'c4', 'c1', 'c5', 'c3'] });
    expect(toStored(l, { choice: 'c2' })).toEqual({ choice: 'c1' });
    expect(toStored(l, { choices: ['c1', 'c6'] })).toBeNull();
    for (const r of [{ number: '٣٫٥', unit: 'م' }, { text: 'القاهرة' }, { blanks: { b1: 'x' } }, { value: true }]) expect(toStored(l, r)).toEqual(r);
  });
});

describe('a response is checked by its item\'s type (never a union of shapes)', () => {
  const stem = (blanks: string[]): LrnDoc => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: blanks.map((id) => ({ type: 'blank', attrs: { id } })) as never }] });
  const mat: AttemptLayoutItem = { qv: 2, perm: ['c1', 'c2', 'c3'], promptPerm: ['p1', 'p2'], points: 1 };
  const ord: AttemptLayoutItem = { qv: 3, perm: ['c1', 'c2', 'c3'], points: 1 };
  const none: AttemptLayoutItem = { qv: 4, perm: [], points: 1 };
  const essay = (text: string, extra: unknown[] = []) => ({ doc: { type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }, ...extra] } as LrnDoc });
  it('accepts the right shapes', () => {
    expect(responseProblem({ type: 'matching', stem: stem([]) }, mat, { pairs: { p1: 'c2' } })).toBeNull();
    expect(responseProblem({ type: 'ordering', stem: stem([]) }, ord, { order: ['c3', 'c1', 'c2'] })).toBeNull();
    expect(responseProblem({ type: 'cloze', stem: stem(['b1', 'b2']) }, none, { blanks: { b2: 'x' } })).toBeNull();
    expect(responseProblem({ type: 'numeric', stem: stem([]) }, none, { number: '1,5', unit: 'kg' })).toBeNull();
    expect(responseProblem({ type: 'essay', stem: stem([]) }, none, essay('الإجابة'))).toBeNull();
  });
  it('refuses another type\'s shape, foreign ids, a partial order, an unknown blank, an image in an essay, a big answer', () => {
    expect(responseProblem({ type: 'numeric', stem: stem([]) }, none, { text: '5' })).toBe('shape');
    expect(responseProblem({ type: 'matching', stem: stem([]) }, mat, { pairs: { p3: 'c1' } })).toBe('pair');
    expect(responseProblem({ type: 'ordering', stem: stem([]) }, ord, { order: ['c1', 'c2'] })).toBe('order');
    expect(responseProblem({ type: 'cloze', stem: stem(['b1']) }, none, { blanks: { b2: 'x' } })).toBe('blank');
    expect(responseProblem({ type: 'essay', stem: stem([]) }, none, essay('x', [{ type: 'image', attrs: { mediaId: 1, alt: 'x', width: 50 } }]))).toBe('essay');
    expect(responseProblem({ type: 'short_text', stem: stem([]) }, none, { text: 'x'.repeat(201) })).toBe('shape');
    expect(responseProblem({ type: 'essay', stem: stem([]) }, none, essay('ب'.repeat(7000)))).toBe('too_large');
  });
  it('an answer is an answer (an empty set, order, text or document is not)', () => {
    expect([null, { choices: [] }, { order: [] }, { pairs: {} }, { blanks: { b1: ' ' } }, { text: ' ' }, { number: '' }, essay(' ')].map((r) => hasAnswer(r as never))).toEqual(Array(8).fill(false));
    expect([{ value: false }, { choice: 'c1' }, { number: '0' }, essay('x')].map((r) => hasAnswer(r as never))).toEqual([true, true, true, true]);
  });
});

describe('anti-cheat: flags only (signals, never proof)', () => {
  it('the client counters add up under their flag names; P1\'s camelCase names read the same; bookkeeping keys stay hidden', () => {
    const f = addEvents(addEvents({}, { hidden: 2, hiddenMs: 4000, contextMenu: 1 }), { hidden: 1, otherTab: 1, paste: 0 });
    expect(f).toEqual({ hidden: 3, hidden_ms: 4000, context_menu: 1, other_tab: 1 });
    expect(signalFlags({ ...f, _fam: 5, _ip: 6, _median_ms: 900, extraAttempts: 1, fullscreenExit: 2, fast_answers: 1 }))
      .toEqual({ hidden: 3, hidden_ms: 4000, context_menu: 1, other_tab: 1, fullscreen_exit: 2, fast_answers: 1 });
  });
  it('a write from another session counts a device change; from another address a reconnect', () => {
    let f = noteWriter({}, { fam: 1, ip: 10 });
    f = noteWriter(f, { fam: 1, ip: 10 });
    expect(signalFlags(f)).toEqual({});
    f = noteWriter(f, { fam: 2, ip: 11 });
    f = noteWriter(f, { fam: 2, ip: 12 });
    expect(signalFlags(f)).toEqual({ device_change: 1, reconnects: 2 });
  });
  it('the median time per answer: one per page from the saves, else the time on the page shared; nothing below 3 answers', () => {
    const saves = [{ itemNo: 1, savedAt: 2_000, answered: true }, { itemNo: 2, savedAt: 3_000, answered: true }, { itemNo: 3, savedAt: 13_000, answered: true }, { itemNo: 4, savedAt: 14_000, answered: false }];
    expect(medianAnswerMs({ cursor: true, startedAt: 0, submittedAt: 20_000, hiddenMs: 0, saves })).toBe(2_000); // 2000, 1000, 10000 → 2000
    expect(medianAnswerMs({ cursor: false, startedAt: 0, submittedAt: 30_000, hiddenMs: 6_000, saves })).toBe(8_000); // (30000 − 6000) / 3
    expect(medianAnswerMs({ cursor: false, startedAt: 0, submittedAt: 30_000, hiddenMs: 0, saves: saves.slice(0, 2) })).toBeNull();
  });
  it('the same pattern needs 5 common answers, 90 % identical and 3 identical WRONG ones', () => {
    expect(samePattern({ common: 10, same: 9, wrongSame: 3 })).toBe(true);
    expect(samePattern({ common: 10, same: 10, wrongSame: 2 })).toBe(false); // everyone right is not a pattern
    expect(samePattern({ common: 4, same: 4, wrongSame: 4 })).toBe(false);
    expect(samePattern({ common: 10, same: 8, wrongSame: 5 })).toBe(false);
  });
});
