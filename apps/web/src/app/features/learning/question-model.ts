/**
 * OWNER: L-W2 (P1) · L-T (Phase 9b quiz2: the P3 types). The question editor's pure rules (question-model.spec.ts;
 * docs/PHASE9-LMS-PLAN.md §8.1–§8.2): choice ids are stable (c1 … c10; a new choice takes the lowest free id — on a
 * saved question the next id above every id it holds, so an id an earlier version retired is never offered again: the
 * API refuses it), the answer per type, what blocks saving, and the form ⇄ LrnQuestionWrite. P3:
 *   numeric — keys {value, tolerance, abs | rel} and the units (required or not); short_text — the accepted answers and
 *   the match (normalized / exact); cloze — per blank of the stem (the editor's «فراغ»), its accepted answers; matching —
 *   prompts p1 … p10 (stable like choices) against the options (`choices`), a pair per prompt; ordering — the items
 *   (`choices`) IN THE RIGHT ORDER (the key is their order; the taker shuffles them); essay — the grader's guide.
 */
import {
  QUIZ_LIMITS, emptyLrnDoc, isEmptyLrnDoc, lrnDocBlanks,
  type AnyQuestionType, type LrnDoc, type LrnQuestionChoice, type LrnQuestionDto, type LrnQuestionPrompt, type LrnQuestionWrite, type ScoringMode,
  type TextMatchMode,
} from '@ecms/shared';

/** numeric: one accepted value (the form's: value null while typed empty). */
export interface NumericRow {
  value: number | null;
  tolerance: number;
  mode: 'abs' | 'rel';
}

export interface QuestionForm {
  bankId: number | null;
  type: AnyQuestionType;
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
  /* ---- P3 (L-T) */
  numeric: NumericRow[];
  unitRequired: boolean;
  units: string[];
  /** short_text */
  texts: string[];
  match: TextMatchMode;
  /** cloze: the accepted answers per blank id (the stem's blanks decide which are written) */
  blanks: Record<string, { texts: string[]; match: TextMatchMode }>;
  /** matching: the left column; `pairs` prompt id → option (choice) id */
  prompts: LrnQuestionPrompt[];
  pairs: Record<string, string>;
  /** essay: the grader's guide */
  guide: LrnDoc | null;
  /** ids the saved question holds (a new item never takes a retired one back) */
  knownIds: string[];
}

const NO_CHOICES: ReadonlySet<AnyQuestionType> = new Set(['true_false', 'numeric', 'short_text', 'cloze', 'essay']);
const PARTIAL: ReadonlySet<AnyQuestionType> = new Set(['mcq_multi', 'cloze', 'matching', 'ordering']);
/** The type answers by picking among `choices` (the choice types, matching's options, ordering's items). */
export const hasChoices = (t: AnyQuestionType): boolean => !NO_CHOICES.has(t);
/** The type may score in part (`proportional`). */
export const hasPartialScoring = (t: AnyQuestionType): boolean => PARTIAL.has(t);
/** The type's choices may be pinned («كل ما سبق»). */
export const hasPins = (t: AnyQuestionType): boolean => t === 'mcq_single' || t === 'mcq_multi';

/**
 * The next id of a list (`c` choices, `p` prompts): the lowest free one; with `known` (a saved question's ids) the one
 * above every id held or known, so a retired id is never offered back (else the lowest free one not known). null at
 * the maximum (ten).
 */
export function nextId(prefix: 'c' | 'p', taken: readonly { id: string }[], known: readonly string[] = []): string | null {
  const max = prefix === 'c' ? QUIZ_LIMITS.choicesMax : QUIZ_LIMITS.promptsMax;
  const num = (id: string) => (id.startsWith(prefix) ? Number(id.slice(1)) || 0 : 0);
  const free = (i: number) => !taken.some((x) => x.id === `${prefix}${i}`) && !known.includes(`${prefix}${i}`);
  if (known.some((k) => k.startsWith(prefix))) {
    const top = Math.max(0, ...taken.map((x) => num(x.id)), ...known.map(num));
    if (top < max) return `${prefix}${top + 1}`;
  }
  for (let i = 1; i <= max; i++) if (free(i)) return `${prefix}${i}`;
  return null;
}

/** The lowest choice id not taken (c1 … c10), or null when ten are used. */
export function nextChoiceId(choices: readonly LrnQuestionChoice[], known: readonly string[] = []): string | null {
  return nextId('c', choices, known);
}

export function newChoice(choices: readonly LrnQuestionChoice[], known: readonly string[] = []): LrnQuestionChoice | null {
  const id = nextChoiceId(choices, known);
  return id ? { id, doc: emptyLrnDoc(), pinned: false } : null;
}

export function newPrompt(prompts: readonly LrnQuestionPrompt[], known: readonly string[] = []): LrnQuestionPrompt | null {
  const id = nextId('p', prompts, known);
  return id ? { id, doc: emptyLrnDoc() } : null;
}

export function blankQuestion(bankId: number | null): QuestionForm {
  const c1 = { id: 'c1', doc: emptyLrnDoc(), pinned: false };
  const c2 = { id: 'c2', doc: emptyLrnDoc(), pinned: false };
  return {
    bankId, type: 'mcq_single', stem: emptyLrnDoc(), choices: [c1, c2, { id: 'c3', doc: emptyLrnDoc(), pinned: false }, { id: 'c4', doc: emptyLrnDoc(), pinned: false }],
    correct: [], value: null, explanation: null, points: 1, scoring: 'all_or_nothing', difficulty: null, tags: [], unitLabel: '', lessonLabel: '', gradeId: null, subjectId: null,
    numeric: [{ value: null, tolerance: 0, mode: 'abs' }], unitRequired: false, units: [], texts: [''], match: 'normalized', blanks: {},
    prompts: [], pairs: {}, guide: null, knownIds: [],
  };
}

export function questionForm(q: LrnQuestionDto): QuestionForm {
  const a = q.current.answer;
  let choices = q.current.choices.map((c) => ({ ...c }));
  // ordering: the editor lists the items in the key's order (the list IS the key)
  if ('order' in a) choices = a.order.map((id) => choices.find((c) => c.id === id)).filter((c): c is LrnQuestionChoice => !!c);
  const prompts = (q.current.prompts ?? []).map((p) => ({ ...p }));
  return {
    ...blankQuestion(q.bankId),
    type: q.type, stem: q.current.stem, choices,
    correct: 'correct' in a ? [...a.correct] : [], value: 'value' in a ? a.value : null, explanation: q.current.explanation,
    points: q.current.points, scoring: q.current.scoring.mode, difficulty: q.difficulty, tags: [...q.tags], unitLabel: q.unitLabel ?? '',
    lessonLabel: q.lessonLabel ?? '', gradeId: q.gradeId, subjectId: q.subjectId,
    ...('numeric' in a ? { numeric: a.numeric.map((k) => ({ ...k })), unitRequired: !!a.unit?.required, units: [...(a.unit?.accepted ?? [])] } : {}),
    ...('texts' in a ? { texts: [...a.texts], match: a.match } : {}),
    ...('blanks' in a ? { blanks: Object.fromEntries(Object.entries(a.blanks).map(([id, b]) => [id, { texts: [...b.texts], match: b.match }])) } : {}),
    ...('pairs' in a ? { pairs: { ...a.pairs } } : {}),
    ...('manual' in a ? { guide: a.guide } : {}),
    prompts,
    knownIds: [...q.current.choices.map((c) => c.id), ...prompts.map((p) => p.id)],
  };
}

/** Switching type keeps what still fits: single keeps one correct choice, true / false drops the choices' key. */
export function withType(f: QuestionForm, type: AnyQuestionType): QuestionForm {
  if (type === f.type) return f;
  if (!hasChoices(type)) return { ...f, type, correct: [] };
  const choices = f.choices.length ? f.choices : blankQuestion(null).choices;
  if (type === 'matching') {
    const prompts = f.prompts.length ? f.prompts : [1, 2, 3].map((i) => ({ id: `p${i}`, doc: emptyLrnDoc() }));
    return { ...f, type, choices: choices.map((c) => ({ ...c, pinned: false })), prompts, correct: [] };
  }
  if (type === 'ordering') {
    // at least 3 items (security review #5): the missing ones are added empty
    const items = choices.map((c) => ({ ...c, pinned: false }));
    while (items.length < QUIZ_LIMITS.orderingMin) {
      const c = newChoice(items, f.knownIds);
      if (!c) break;
      items.push(c);
    }
    return { ...f, type, choices: items, correct: [] };
  }
  return { ...f, type, correct: type === 'mcq_single' ? f.correct.slice(0, 1) : f.correct, choices };
}

/** Toggle a choice as correct (single: it becomes the only one). */
export function toggleCorrect(f: QuestionForm, id: string): QuestionForm {
  if (f.type === 'mcq_single') return { ...f, correct: [id] };
  return { ...f, correct: f.correct.includes(id) ? f.correct.filter((x) => x !== id) : [...f.correct, id] };
}

export function removeChoice(f: QuestionForm, id: string): QuestionForm {
  return {
    ...f, choices: f.choices.filter((c) => c.id !== id), correct: f.correct.filter((x) => x !== id),
    pairs: Object.fromEntries(Object.entries(f.pairs).filter(([, c]) => c !== id)),
  };
}

export function removePrompt(f: QuestionForm, id: string): QuestionForm {
  const pairs = { ...f.pairs };
  delete pairs[id];
  return { ...f, prompts: f.prompts.filter((p) => p.id !== id), pairs };
}

/** ordering: move an item up / down (the list IS the key's order). */
export function moveChoice(f: QuestionForm, index: number, step: -1 | 1): QuestionForm {
  const to = index + step;
  if (to < 0 || to >= f.choices.length) return f;
  const choices = [...f.choices];
  [choices[index], choices[to]] = [choices[to]!, choices[index]!];
  return { ...f, choices };
}

/** A typed number (Arabic-Indic digits, «٫» or one «,» as the decimal point), or null. */
export function formNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace('٫', '.').replace(/^([+-]?\d+),(\d+)$/, '$1.$2').replace('−', '-');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Accepted texts as the API takes them: trimmed, unique, ≤ 20 of ≤ 200 characters. */
export const cleanTexts = (texts: readonly string[]): string[] =>
  [...new Set(texts.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, QUIZ_LIMITS.acceptedMax).map((t) => t.slice(0, QUIZ_LIMITS.textMax));

export type QuestionProblem =
  | 'bank' | 'stem' | 'choices_count' | 'choice_empty' | 'correct' | 'value' | 'points'
  | 'numeric_key' | 'unit' | 'texts' | 'blanks' | 'blank_texts' | 'prompts_count' | 'prompt_empty' | 'pairs' | 'ordering_count';

/** What blocks saving (empty = it can be saved). */
export function questionProblems(f: QuestionForm): QuestionProblem[] {
  const out: QuestionProblem[] = [];
  if (!f.bankId) out.push('bank');
  if (isEmptyLrnDoc(f.stem) && !(f.type === 'cloze' && lrnDocBlanks(f.stem).length)) out.push('stem');
  switch (f.type) {
    case 'true_false':
      if (f.value === null) out.push('value');
      break;
    case 'numeric':
      if (!f.numeric.some((k) => k.value !== null && Number.isFinite(k.value))) out.push('numeric_key');
      if (f.unitRequired && !cleanTexts(f.units).length) out.push('unit');
      break;
    case 'short_text':
      if (!cleanTexts(f.texts).length) out.push('texts');
      break;
    case 'cloze': {
      const ids = lrnDocBlanks(f.stem);
      if (!ids.length) out.push('blanks');
      else if (ids.some((id) => !cleanTexts(f.blanks[id]?.texts ?? []).length)) out.push('blank_texts');
      break;
    }
    case 'essay':
      break;
    default: {
      if (f.type === 'ordering' && (f.choices.length < QUIZ_LIMITS.orderingMin || f.choices.length > QUIZ_LIMITS.choicesMax)) out.push('ordering_count');
      else if (f.choices.length < QUIZ_LIMITS.choicesMin || f.choices.length > QUIZ_LIMITS.choicesMax) out.push('choices_count');
      if (f.choices.some((c) => isEmptyLrnDoc(c.doc))) out.push('choice_empty');
      if (f.type === 'mcq_single' || f.type === 'mcq_multi') {
        const correct = f.correct.filter((id) => f.choices.some((c) => c.id === id));
        if (f.type === 'mcq_single' ? correct.length !== 1 : correct.length < 1) out.push('correct');
      }
      if (f.type === 'matching') {
        if (f.prompts.length < 2 || f.prompts.length > QUIZ_LIMITS.promptsMax) out.push('prompts_count');
        if (f.prompts.some((p) => isEmptyLrnDoc(p.doc))) out.push('prompt_empty');
        if (f.prompts.some((p) => !f.choices.some((c) => c.id === f.pairs[p.id]))) out.push('pairs');
      }
    }
  }
  if (!Number.isFinite(f.points) || f.points < 0 || f.points > QUIZ_LIMITS.pointsMax) out.push('points');
  return out;
}

const clean = (s: string): string | null => (s.trim() ? s.trim().slice(0, QUIZ_LIMITS.labelMax) : null);

/** The key of the form's type (the API checks it by the type again). */
export function formAnswer(f: QuestionForm): LrnQuestionWrite['answer'] {
  switch (f.type) {
    case 'true_false': return { value: !!f.value };
    case 'numeric': {
      const units = cleanTexts(f.units).map((u) => u.slice(0, QUIZ_LIMITS.unitMax));
      return {
        numeric: f.numeric.filter((k) => k.value !== null && Number.isFinite(k.value)).slice(0, QUIZ_LIMITS.numericKeysMax)
          .map((k) => ({ value: k.value!, tolerance: Math.max(0, Number(k.tolerance) || 0), mode: k.mode })),
        unit: f.unitRequired || units.length ? { accepted: units, required: f.unitRequired } : null,
      };
    }
    case 'short_text': return { texts: cleanTexts(f.texts), match: f.match };
    case 'cloze': return { blanks: Object.fromEntries(lrnDocBlanks(f.stem).map((id) => [id, { texts: cleanTexts(f.blanks[id]?.texts ?? []), match: f.blanks[id]?.match ?? 'normalized' }])) };
    case 'matching': return { pairs: Object.fromEntries(f.prompts.map((p) => [p.id, f.pairs[p.id] ?? ''])) };
    case 'ordering': return { order: f.choices.map((c) => c.id) };
    case 'essay': return { manual: true, guide: f.guide && !isEmptyLrnDoc(f.guide) ? f.guide : null };
    default: return { correct: f.correct.filter((id) => f.choices.some((c) => c.id === id)) };
  }
}

/** The API body (the types without choices send none; matching sends its prompts). */
export function questionWrite(f: QuestionForm): LrnQuestionWrite {
  return {
    bankId: f.bankId!, type: f.type, stem: f.stem,
    choices: !hasChoices(f.type) ? [] : f.choices.map((c) => (hasPins(f.type) ? c : { ...c, pinned: false })),
    ...(f.type === 'matching' ? { prompts: f.prompts } : {}),
    answer: formAnswer(f),
    explanation: f.explanation && !isEmptyLrnDoc(f.explanation) ? f.explanation : null, points: f.points,
    scoring: { mode: hasPartialScoring(f.type) ? f.scoring : 'all_or_nothing' },
    difficulty: f.difficulty, tags: [...new Set(f.tags.map((t) => t.trim()).filter(Boolean).map((t) => t.slice(0, QUIZ_LIMITS.tagMax)))].slice(0, QUIZ_LIMITS.tagsMax),
    unitLabel: clean(f.unitLabel), lessonLabel: clean(f.lessonLabel), gradeId: f.gradeId, subjectId: f.subjectId,
  };
}

/** Tags typed as «جبر، معادلات, linear» → ['جبر', 'معادلات', 'linear']. */
export const parseTags = (s: string): string[] => s.split(/[,،]/).map((t) => t.trim()).filter(Boolean);
