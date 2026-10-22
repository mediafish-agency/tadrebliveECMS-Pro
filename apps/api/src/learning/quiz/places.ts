/**
 * Choices and prompts BY PLACE (L-Q1's rule, p9-int security review S3; extended to the P3 types by L-T): a learner
 * names a choice by its place in the attempt (`c1` = the first shown) and a matching prompt by its place (`p1` = the
 * first prompt shown), never by the stored ids (stored ids keep the author's order — often the key's own order — so
 * serving them would undo the shuffle). The attempt's layout translates both ways: `perm` (stored choice ids in display
 * order) and, for matching, `promptPerm` (stored prompt ids in display order). Responses are stored and scored with the
 * stored ids; a response's SHAPE is checked by the item's type (@ecms/shared questionResponseSchemaFor — never a union of
 * every shape). PURE (quiz-places.spec.ts).
 */
import {
  CHOICE_ID_RE, PROMPT_ID_RE, QUIZ_LIMITS, checkLrnDoc, docText, lrnDocBlanks, lrnEssayDocOk, questionResponseSchemaFor,
  type AnyQuestionAnswer, type AnyQuestionResponse, type AnyQuestionType, type AttemptLayoutItem, type LrnDoc,
} from '@ecms/shared';

type Placed = Pick<AttemptLayoutItem, 'perm' | 'promptPerm'>;

const shownAt = (list: readonly string[], stored: string, prefix: 'c' | 'p'): string => {
  const i = list.indexOf(stored);
  return i < 0 ? stored : `${prefix}${i + 1}`;
};
const storedAt = (list: readonly string[], shown: string, prefix: 'c' | 'p'): string | null => {
  const m = (prefix === 'c' ? /^c([1-9][0-9]?)$/ : /^p([1-9][0-9]?)$/).exec(shown);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= list.length ? list[n - 1]! : null;
};

/** The stored choice id at a learner's place (null: a place the item does not have). */
export const storedChoice = (perm: readonly string[], shown: string): string | null => storedAt(perm, shown, 'c');
/** The learner's place of a stored choice id. */
export const shownChoice = (perm: readonly string[], stored: string): string => shownAt(perm, stored, 'c');

/**
 * A learner's response (places) → the stored ids; null when it names a place the item does not have. The caller checks
 * the shape by the item's type FIRST (questionResponseSchemaFor; security review #14b); a value of another shape still
 * answers null here, never a throw.
 */
export function toStored(l: Placed, r: AnyQuestionResponse): AnyQuestionResponse | null {
  if (!r || typeof r !== 'object') return null;
  if ('choice' in r) {
    if (typeof r.choice !== 'string') return null;
    const c = storedAt(l.perm, r.choice, 'c');
    return c ? { choice: c } : null;
  }
  if ('choices' in r) {
    if (!Array.isArray(r.choices) || !r.choices.every((c) => typeof c === 'string')) return null;
    const cs = r.choices.map((c) => storedAt(l.perm, c, 'c'));
    return cs.every((c): c is string => !!c) ? { choices: cs } : null;
  }
  if ('pairs' in r) {
    if (!r.pairs || typeof r.pairs !== 'object' || Array.isArray(r.pairs)) return null;
    const out: Record<string, string> = {};
    for (const [p, c] of Object.entries(r.pairs)) {
      const sp = storedAt(l.promptPerm ?? [], p, 'p');
      const sc = typeof c === 'string' ? storedAt(l.perm, c, 'c') : null;
      if (!sp || !sc) return null;
      out[sp] = sc;
    }
    return { pairs: out };
  }
  if ('order' in r) {
    if (!Array.isArray(r.order) || !r.order.every((c) => typeof c === 'string')) return null;
    const cs = r.order.map((c) => storedAt(l.perm, c, 'c'));
    return cs.every((c): c is string => !!c) ? { order: cs } : null;
  }
  return r;
}

/** A stored response → the learner's places. */
export function toShown(l: Placed, r: AnyQuestionResponse | null): AnyQuestionResponse | null {
  if (!r) return r;
  if ('choice' in r) return { choice: shownAt(l.perm, r.choice, 'c') };
  if ('choices' in r) return { choices: r.choices.map((c) => shownAt(l.perm, c, 'c')) };
  if ('pairs' in r) return { pairs: Object.fromEntries(Object.entries(r.pairs).map(([p, c]) => [shownAt(l.promptPerm ?? [], p, 'p'), shownAt(l.perm, c, 'c')])) };
  if ('order' in r) return { order: r.order.map((c) => shownAt(l.perm, c, 'c')) };
  return r;
}

/** The key in the learner's places (the full review): choices, matching's pairs and ordering's order by place. */
export function answerShown(l: Placed, a: AnyQuestionAnswer): AnyQuestionAnswer {
  if ('correct' in a) return { correct: a.correct.map((c) => shownAt(l.perm, c, 'c')) };
  if ('pairs' in a) {
    const order = l.promptPerm ?? Object.keys(a.pairs);
    return { pairs: Object.fromEntries(order.filter((p) => a.pairs[p]).map((p) => [shownAt(order, p, 'p'), shownAt(l.perm, a.pairs[p]!, 'c')])) };
  }
  if ('order' in a) return { order: a.order.map((c) => shownAt(l.perm, c, 'c')) };
  return a;
}

/** What a response must fit besides its type's shape: the version's stem (cloze's blanks). */
export interface FitVersion {
  type: AnyQuestionType;
  stem: LrnDoc;
}

/** Why a STORED response does not fit its item, or null when it does. */
export function responseProblem(v: FitVersion, l: Placed, r: AnyQuestionResponse): string | null {
  const shape = questionResponseSchemaFor(v.type).safeParse(r);
  if (!shape.success) return 'shape';
  const bytes = Buffer.byteLength(JSON.stringify(r));
  if (bytes > (v.type === 'essay' ? QUIZ_LIMITS.essayMaxBytes : QUIZ_LIMITS.responseMaxBytes)) return 'too_large';
  switch (v.type) {
    case 'true_false': return null;
    case 'mcq_single': return l.perm.includes((r as { choice: string }).choice) ? null : 'choice';
    case 'mcq_multi': {
      const cs = (r as { choices: string[] }).choices;
      return new Set(cs).size === cs.length && cs.every((c) => l.perm.includes(c)) ? null : 'choice';
    }
    case 'matching': {
      const pairs = (r as { pairs: Record<string, string> }).pairs;
      return Object.entries(pairs).every(([p, c]) => (l.promptPerm ?? []).includes(p) && PROMPT_ID_RE.test(p) && CHOICE_ID_RE.test(c) && l.perm.includes(c)) ? null : 'pair';
    }
    case 'ordering': {
      const o = (r as { order: string[] }).order;
      return o.length === l.perm.length && new Set(o).size === o.length && o.every((c) => l.perm.includes(c)) ? null : 'order';
    }
    case 'cloze': {
      const blanks = lrnDocBlanks(v.stem);
      return Object.keys((r as { blanks: Record<string, string> }).blanks).every((b) => blanks.includes(b)) ? null : 'blank';
    }
    case 'essay': {
      const doc = (r as { doc: LrnDoc }).doc;
      const c = checkLrnDoc(doc, 'essay');
      return c.ok && lrnEssayDocOk(c.doc) ? null : 'essay';
    }
    default: return null;
  }
}

/** Does a response carry an answer (an empty set, order, pairs, text or document does not)? */
export function hasAnswer(r: AnyQuestionResponse | null | undefined): boolean {
  if (!r) return false;
  if ('choices' in r) return r.choices.length > 0;
  if ('order' in r) return r.order.length > 0;
  if ('pairs' in r) return Object.keys(r.pairs).length > 0;
  if ('blanks' in r) return Object.values(r.blanks).some((t) => !!String(t).trim());
  if ('text' in r) return !!r.text.trim();
  if ('number' in r) return !!r.number.trim();
  if ('doc' in r) return !!docText(r.doc).trim();
  return true;
}
