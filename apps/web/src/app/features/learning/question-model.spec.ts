import { describe, expect, it } from 'vitest';
import type { LrnDoc } from '@ecms/shared';
import type { LrnQuestionDto } from '@ecms/shared';
import {
  blankQuestion, formNumber, moveChoice, newChoice, newPrompt, nextChoiceId, parseTags, questionForm, questionProblems, questionWrite, removeChoice, removePrompt,
  toggleCorrect, withType,
} from './question-model';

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

describe('the P3 types (L-T)', () => {
  const blank = (id: string) => ({ type: 'blank', attrs: { id } }) as never;
  const cloze = (): LrnDoc => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'يغلي الماء عند ' }, blank('b2'), { type: 'text', text: ' ويتجمد عند ' }, blank('b1')] }] });

  it('a saved question never offers a retired id back: the next id goes above every id it held', () => {
    const f = blankQuestion(1);
    expect(nextChoiceId(f.choices, ['c1', 'c2', 'c4'])).toBe('c5');
    expect(newPrompt([{ id: 'p1', doc: text('a') }], ['p1', 'p3'])!.id).toBe('p4');
    expect(newPrompt([{ id: 'p1', doc: text('a') }])!.id).toBe('p2');
  });

  it('numeric: a key with a value; a required unit needs its spellings; the body', () => {
    let f = withType({ ...blankQuestion(1), stem: text('عجلة الجاذبية') }, 'numeric');
    expect(questionProblems(f)).toEqual(['numeric_key']);
    f = { ...f, numeric: [{ value: formNumber('٩٫٨'), tolerance: 0.1, mode: 'abs' }], unitRequired: true };
    expect(questionProblems(f)).toEqual(['unit']);
    f = { ...f, units: [' م/ث² ', 'm/s²', 'm/s²'] };
    expect(questionProblems(f)).toEqual([]);
    expect(questionWrite(f)).toMatchObject({ choices: [], answer: { numeric: [{ value: 9.8, tolerance: 0.1, mode: 'abs' }], unit: { accepted: ['م/ث²', 'm/s²'], required: true } }, scoring: { mode: 'all_or_nothing' } });
    expect(formNumber('2,5')).toBe(2.5);
    expect(formNumber('x')).toBeNull();
  });

  it('short_text and cloze: accepted answers per blank, in the stem\'s order', () => {
    const s = withType({ ...blankQuestion(1), stem: text('عاصمة مصر') }, 'short_text');
    expect(questionProblems(s)).toEqual(['texts']);
    expect(questionWrite({ ...s, texts: ['القاهرة', ' القاهرة ', ''], match: 'exact' }).answer).toEqual({ texts: ['القاهرة'], match: 'exact' });
    const c = { ...withType(blankQuestion(1), 'cloze'), stem: cloze(), scoring: 'proportional' as const };
    expect(questionProblems(c)).toEqual(['blank_texts']);
    const ok = { ...c, blanks: { b1: { texts: ['0'], match: 'normalized' as const }, b2: { texts: ['100', 'مئة'], match: 'normalized' as const }, b9: { texts: ['x'], match: 'exact' as const } } };
    expect(questionProblems(ok)).toEqual([]);
    expect(questionWrite(ok)).toMatchObject({ answer: { blanks: { b2: { texts: ['100', 'مئة'] }, b1: { texts: ['0'] } } }, scoring: { mode: 'proportional' } });
    expect(Object.keys((questionWrite(ok).answer as { blanks: object }).blanks)).toEqual(['b2', 'b1']);
    expect(questionProblems({ ...ok, stem: text('بلا فراغات') })).toEqual(['blanks']);
  });

  it('matching: prompts against options, a pair each; removing an option or a prompt drops its pairs', () => {
    let f = withType({ ...blankQuestion(1), stem: text('صل') }, 'matching');
    f = { ...f, choices: ['أ', 'ب', 'ج'].map((t, i) => ({ id: `c${i + 1}`, doc: text(t), pinned: i === 0 })), prompts: ['1', '2'].map((t, i) => ({ id: `p${i + 1}`, doc: text(t) })) };
    expect(questionProblems(f)).toEqual(['pairs']);
    f = { ...f, pairs: { p1: 'c2', p2: 'c3' } };
    expect(questionProblems(f)).toEqual([]);
    const w = questionWrite(f);
    expect(w).toMatchObject({ prompts: [{ id: 'p1' }, { id: 'p2' }], answer: { pairs: { p1: 'c2', p2: 'c3' } } });
    expect(w.choices.every((c) => !c.pinned)).toBe(true);
    expect(removeChoice(f, 'c2').pairs).toEqual({ p2: 'c3' });
    expect(removePrompt(f, 'p2')).toMatchObject({ prompts: [{ id: 'p1' }], pairs: { p1: 'c2' } });
  });

  it('ordering: the list is the key; moving an item changes the order', () => {
    let f = withType({ ...blankQuestion(1), stem: text('رتب') }, 'ordering');
    f = { ...f, choices: ['أول', 'ثان', 'ثالث'].map((t, i) => ({ id: `c${i + 1}`, doc: text(t), pinned: false })) };
    expect(questionWrite(f).answer).toEqual({ order: ['c1', 'c2', 'c3'] });
    f = moveChoice(f, 2, -1);
    expect(questionWrite(f).answer).toEqual({ order: ['c1', 'c3', 'c2'] });
    expect(moveChoice(f, 0, -1)).toBe(f);
  });

  it('ordering needs at least 3 items (security review #5): switching to it tops the list up; 2 items cannot be saved', () => {
    const two = { ...blankQuestion(1), stem: text('رتب'), choices: blankQuestion(1).choices.slice(0, 2) };
    const f = withType(two, 'ordering');
    expect(f.choices.map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
    const filled = { ...f, choices: f.choices.map((c, i) => ({ ...c, doc: text(`عنصر ${i + 1}`) })) };
    expect(questionProblems(filled)).toEqual([]);
    expect(questionProblems(removeChoice(filled, 'c3'))).toEqual(['ordering_count']);
    // an mcq of 2 choices is still fine
    expect(questionProblems({ ...filled, type: 'mcq_single', choices: filled.choices.slice(0, 2), correct: ['c1'] })).toEqual([]);
  });

  it('essay: the guide only; reading a saved question back gives the same body (every type)', () => {
    const e = { ...withType({ ...blankQuestion(1), stem: text('اشرح') }, 'essay'), guide: text('المفتاح') };
    expect(questionProblems(e)).toEqual([]);
    expect(questionWrite(e)).toMatchObject({ choices: [], answer: { manual: true, guide: text('المفتاح') } });
    const dto = (type: string, answer: unknown, extra: Partial<LrnQuestionDto['current']> = {}): LrnQuestionDto => ({
      docMedia: {}, id: 1, bankId: 1, type: type as never, status: 'active', gradeId: null, subjectId: null, unitLabel: null, lessonLabel: null, tags: [], difficulty: null,
      current: { id: 1, versionNo: 1, stem: text('س'), choices: [], answer: answer as never, explanation: null, points: 2, scoring: { mode: 'all_or_nothing' }, createdAt: '', ...extra },
      history: [], usedBy: 0,
    });
    const ord = questionForm(dto('ordering', { order: ['c2', 'c1'] }, { choices: [{ id: 'c1', doc: text('a'), pinned: false }, { id: 'c2', doc: text('b'), pinned: false }] }));
    expect(ord.choices.map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(questionWrite(ord).answer).toEqual({ order: ['c2', 'c1'] });
    const num = dto('numeric', { numeric: [{ value: 3, tolerance: 0.05, mode: 'rel' }], unit: null });
    expect(questionWrite(questionForm(num)).answer).toEqual({ numeric: [{ value: 3, tolerance: 0.05, mode: 'rel' }], unit: null });
    const mat = dto('matching', { pairs: { p1: 'c1', p2: 'c2' } }, { choices: [{ id: 'c1', doc: text('a'), pinned: false }, { id: 'c2', doc: text('b'), pinned: false }], prompts: [{ id: 'p1', doc: text('x') }, { id: 'p2', doc: text('y') }] });
    const mf = questionForm(mat);
    expect(mf.knownIds).toEqual(['c1', 'c2', 'p1', 'p2']);
    expect(questionWrite(mf)).toMatchObject({ prompts: [{ id: 'p1' }, { id: 'p2' }], answer: { pairs: { p1: 'c1', p2: 'c2' } } });
  });
});
