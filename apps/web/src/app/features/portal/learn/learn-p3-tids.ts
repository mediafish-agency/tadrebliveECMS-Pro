/**
 * OWNER: L-T (Phase 9b quiz2). The test ids of the learner's P3 takers and review views (learn-p3.ts,
 * learn-p3-review.ts) and of the anti-cheat notice — beside the shared LEARN_TID (read-only for this group). Every value
 * starts with `learn-p3-`. Repeated elements carry a `data-*` attribute naming which one (noted per id).
 */
export const LEARN_P3_TID = {
  /** the taker of one P3 item (inside LEARN_TID.quiz.item); `data-type` = the question type */
  taker: 'learn-p3-taker',
  /** numeric: the number box; the unit box and its hint only when the item says a unit is required */
  number: 'learn-p3-number',
  unit: 'learn-p3-unit',
  unitHint: 'learn-p3-unit-hint',
  /** short_text: the answer box */
  text: 'learn-p3-text',
  /** cloze: one box per blank, `data-blank` = the blank id (b1 …) */
  blank: 'learn-p3-blank',
  /** matching: one select per prompt, `data-prompt` = the prompt's place (p1 …); the options' lettered list items, `data-choice` = c1 … */
  pair: 'learn-p3-pair',
  matchOption: 'learn-p3-match-option',
  /** ordering: the list, its items (`data-choice` = the item's place, in the order shown), the move buttons inside each item, «اعتماد هذا الترتيب» */
  order: 'learn-p3-order',
  orderItem: 'learn-p3-order-item',
  orderUp: 'learn-p3-order-up',
  orderDown: 'learn-p3-order-down',
  orderAccept: 'learn-p3-order-accept',
  /** essay: the text box, the size counter (`data-over` when over the limit), the problem note, the live preview */
  essay: 'learn-p3-essay',
  essayBytes: 'learn-p3-essay-bytes',
  essayProblem: 'learn-p3-essay-problem',
  essayPreview: 'learn-p3-essay-preview',
  /** the visible note after a copy / paste / context menu was prevented in the quiz area */
  clipboardNote: 'learn-p3-clipboard-note',
  review: {
    /** the learner's answer of a P3 item (`data-type`) and, in the full review, the key */
    answer: 'learn-p3-review-answer',
    key: 'learn-p3-review-key',
    /** a cloze blank's row (`data-blank`, `data-right` in the full review) */
    blank: 'learn-p3-review-blank',
    /** a matching prompt's row (`data-prompt`, `data-right` in the full review) */
    pair: 'learn-p3-review-pair',
    /** an ordering item of the learner's order (`data-choice`, `data-right` in the full review) */
    order: 'learn-p3-review-order',
    /** an essay's guide (full review) */
    guide: 'learn-p3-review-guide',
    /** «درجة المدرس: 4 من 5», «بانتظار التصحيح», the grader's note (any item type) */
    grade: 'learn-p3-review-grade',
    pending: 'learn-p3-review-pending',
    feedback: 'learn-p3-review-feedback',
  },
} as const;
