/**
 * OWNER: L-W2. The question editor's pure rules (question-model.spec.ts; docs/PHASE9-LMS-PLAN.md §8.1–§8.2): choice ids
 * are stable (c1 … c10; a new choice takes the lowest free id, a removed one frees its id only for the next question
 * version — the API keeps ids across versions), the answer per type (one correct choice / at least one / true or
 * false), what blocks saving, and the form ⇄ LrnQuestionWrite.
 */
import {
  QUIZ_LIMITS, emptyLrnDoc, isEmptyLrnDoc, type LrnDoc, type LrnQuestionChoice, type LrnQuestionDto, type LrnQuestionWrite, type QuestionType, type ScoringMode,
} from '@ecms/shared';

export interface QuestionForm {
  bankId: number | null;
  type: QuestionType;
  stem: LrnDoc;
  choices: LrnQuestionChoice[];
  /** mcq: the correct choice ids */
  correct: string[];
  /** true_false */
  value: boolean | null;
  explanation: LrnDoc | null;
  points: number;
  scoring: ScoringMode;
  difficulty: number | null;
  tags: string[];
  unitLabel: string;
  lessonLabel: string;
  gradeId: number | null;
  subjectId: number | null;
}

/** The lowest choice id not taken (c1 … c10), or null when ten are used. */
export function nextChoiceId(choices: readonly LrnQuestionChoice[]): string | null {
  for (let i = 1; i <= QUIZ_LIMITS.choicesMax; i++) if (!choices.some((c) => c.id === `c${i}`)) return `c${i}`;
  return null;
}

export function newChoice(choices: readonly LrnQuestionChoice[]): LrnQuestionChoice | null {
  const id = nextChoiceId(choices);
  return id ? { id, doc: emptyLrnDoc(), pinned: false } : null;
}

export function blankQuestion(bankId: number | null): QuestionForm {
  const c1 = { id: 'c1', doc: emptyLrnDoc(), pinned: false };
  const c2 = { id: 'c2', doc: emptyLrnDoc(), pinned: false };
  return {
    bankId, type: 'mcq_single', stem: emptyLrnDoc(), choices: [c1, c2, { id: 'c3', doc: emptyLrnDoc(), pinned: false }, { id: 'c4', doc: emptyLrnDoc(), pinned: false }],
    correct: [], value: null, explanation: null, points: 1, scoring: 'all_or_nothing', difficulty: null, tags: [], unitLabel: '', lessonLabel: '', gradeId: null, subjectId: null,
  };
}

export function questionForm(q: LrnQuestionDto): QuestionForm {
  const a = q.current.answer;
  return {
    bankId: q.bankId, type: q.type, stem: q.current.stem, choices: q.current.choices.map((c) => ({ ...c })),
    correct: 'correct' in a ? [...a.correct] : [], value: 'value' in a ? a.value : null, explanation: q.current.explanation,
    points: q.current.points, scoring: q.current.scoring.mode, difficulty: q.difficulty, tags: [...q.tags], unitLabel: q.unitLabel ?? '',
    lessonLabel: q.lessonLabel ?? '', gradeId: q.gradeId, subjectId: q.subjectId,
  };
}

/** Switching type keeps what still fits: single keeps one correct choice, true / false drops the choices' key. */
export function withType(f: QuestionForm, type: QuestionType): QuestionForm {
  if (type === f.type) return f;
  if (type === 'true_false') return { ...f, type, correct: [], value: f.value };
  return { ...f, type, correct: type === 'mcq_single' ? f.correct.slice(0, 1) : f.correct, choices: f.choices.length ? f.choices : blankQuestion(null).choices };
}

/** Toggle a choice as correct (single: it becomes the only one). */
export function toggleCorrect(f: QuestionForm, id: string): QuestionForm {
  if (f.type === 'mcq_single') return { ...f, correct: [id] };
  return { ...f, correct: f.correct.includes(id) ? f.correct.filter((x) => x !== id) : [...f.correct, id] };
}

export function removeChoice(f: QuestionForm, id: string): QuestionForm {
  return { ...f, choices: f.choices.filter((c) => c.id !== id), correct: f.correct.filter((x) => x !== id) };
}

export type QuestionProblem = 'bank' | 'stem' | 'choices_count' | 'choice_empty' | 'correct' | 'value' | 'points';

/** What blocks saving (empty = it can be saved). */
export function questionProblems(f: QuestionForm): QuestionProblem[] {
  const out: QuestionProblem[] = [];
  if (!f.bankId) out.push('bank');
  if (isEmptyLrnDoc(f.stem)) out.push('stem');
  if (f.type === 'true_false') {
    if (f.value === null) out.push('value');
  } else {
    if (f.choices.length < QUIZ_LIMITS.choicesMin || f.choices.length > QUIZ_LIMITS.choicesMax) out.push('choices_count');
    if (f.choices.some((c) => isEmptyLrnDoc(c.doc))) out.push('choice_empty');
    const correct = f.correct.filter((id) => f.choices.some((c) => c.id === id));
    if (f.type === 'mcq_single' ? correct.length !== 1 : correct.length < 1) out.push('correct');
  }
  if (!Number.isFinite(f.points) || f.points < 0 || f.points > QUIZ_LIMITS.pointsMax) out.push('points');
  return out;
}

const clean = (s: string): string | null => (s.trim() ? s.trim().slice(0, QUIZ_LIMITS.labelMax) : null);

/** The API body (the choices of a true / false question are none). */
export function questionWrite(f: QuestionForm): LrnQuestionWrite {
  const tf = f.type === 'true_false';
  return {
    bankId: f.bankId!, type: f.type, stem: f.stem, choices: tf ? [] : f.choices, answer: tf ? { value: !!f.value } : { correct: f.correct.filter((id) => f.choices.some((c) => c.id === id)) },
    explanation: f.explanation && !isEmptyLrnDoc(f.explanation) ? f.explanation : null, points: f.points,
    scoring: { mode: f.type === 'mcq_multi' ? f.scoring : 'all_or_nothing' },
    difficulty: f.difficulty, tags: [...new Set(f.tags.map((t) => t.trim()).filter(Boolean).map((t) => t.slice(0, QUIZ_LIMITS.tagMax)))].slice(0, QUIZ_LIMITS.tagsMax),
    unitLabel: clean(f.unitLabel), lessonLabel: clean(f.lessonLabel), gradeId: f.gradeId, subjectId: f.subjectId,
  };
}

/** Tags typed as «جبر، معادلات, linear» → ['جبر', 'معادلات', 'linear']. */
export const parseTags = (s: string): string[] => s.split(/[,،]/).map((t) => t.trim()).filter(Boolean);
