import { describe, expect, it } from 'vitest';
import type { LrnDoc } from '@ecms/shared';
import { blankQuestion, newChoice, nextChoiceId, parseTags, questionProblems, questionWrite, removeChoice, toggleCorrect, withType } from './question-model';

const text = (t: string): LrnDoc => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });

describe('the question editor\'s rules', () => {
  it('choice ids are the lowest free c1 … c10, never more than ten', () => {
    const f = blankQuestion(1);
    expect(nextChoiceId(f.choices)).toBe('c5');
    expect(nextChoiceId(removeChoice(f, 'c2').choices)).toBe('c2');
    const ten = Array.from({ length: 10 }, (_, i) => ({ id: `c${i + 1}`, doc: text('x'), pinned: false }));
    expect(newChoice(ten)).toBeNull();
  });

  it('single answer keeps one correct choice; several toggles; removing a choice drops it from the key', () => {
    let f = blankQuestion(1);
    f = toggleCorrect(f, 'c1');
    f = toggleCorrect(f, 'c3');
    expect(f.correct).toEqual(['c3']);
    f = withType(f, 'mcq_multi');
    f = toggleCorrect(f, 'c1');
    expect(f.correct).toEqual(['c3', 'c1']);
    f = toggleCorrect(f, 'c3');
    expect(f.correct).toEqual(['c1']);
    expect(removeChoice(f, 'c1').correct).toEqual([]);
    expect(withType({ ...f, correct: ['c1', 'c2'] }, 'mcq_single').correct).toEqual(['c1']);
  });

  it('what blocks saving', () => {
    const f = blankQuestion(null);
    expect(questionProblems(f)).toEqual(['bank', 'stem', 'choice_empty', 'correct']);
    const ok = { ...blankQuestion(1), stem: text('كم يساوي 2 + 2؟'), choices: ['3', '4'].map((t, i) => ({ id: `c${i + 1}`, doc: text(t), pinned: false })), correct: ['c2'] };
    expect(questionProblems(ok)).toEqual([]);
    expect(questionProblems({ ...ok, choices: ok.choices.slice(0, 1), correct: ['c1'] })).toEqual(['choices_count']);
    expect(questionProblems({ ...ok, points: 101 })).toEqual(['points']);
    const tf = withType({ ...ok }, 'true_false');
    expect(questionProblems(tf)).toEqual(['value']);
    expect(questionProblems({ ...tf, value: false })).toEqual([]);
  });

  it('the API body: true / false has no choices; tags trimmed and unique; labels cleaned; scoring only for multi', () => {
    const ok = { ...blankQuestion(1), stem: text('س'), choices: ['أ', 'ب'].map((t, i) => ({ id: `c${i + 1}`, doc: text(t), pinned: i === 1 })), correct: ['c2', 'c9'], tags: [' جبر ', 'جبر', ''], unitLabel: '  ', scoring: 'proportional' as const };
    const w = questionWrite(ok);
    expect(w.answer).toEqual({ correct: ['c2'] });
    expect(w.tags).toEqual(['جبر']);
    expect(w.unitLabel).toBeNull();
    expect(w.scoring).toEqual({ mode: 'all_or_nothing' });
    expect(questionWrite({ ...ok, type: 'mcq_multi' }).scoring).toEqual({ mode: 'proportional' });
    expect(questionWrite({ ...ok, type: 'true_false', value: true })).toMatchObject({ choices: [], answer: { value: true } });
    expect(parseTags('جبر، معادلات, linear')).toEqual(['جبر', 'معادلات', 'linear']);
  });
});
