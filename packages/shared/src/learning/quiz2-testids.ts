/**
 * OWNER: L-T / Q2 (Phase 9b quiz2). The staff screens' test ids of the P3 question editors, the Word import, the
 * exports, the regrade, the grading and the item analysis (LRN_TID is the step-0 lead's: these sit beside it, prefixed
 * `lrn-q2-`). The e2e learning-quiz*.spec.ts files use them. Moved here from the web app's
 * features/learning/quiz2-tids.ts (which re-exports it) so that «الجولة الإرشادية» can anchor on them: the tour registry
 * spec reads every `*_TID` of @ecms/shared. Lazy like LRN_TID: imported by the learning chunks only.
 */
export const LRN_Q2_TID = {
  question: {
    /** the type's radio group (each radio keeps P1's LRN_TID.bank.questionType + '-' + type) */
    typeSelect: 'lrn-q2-type', typeFixed: 'lrn-q2-type-fixed',
    numericValue: 'lrn-q2-num-value', numericTolerance: 'lrn-q2-num-tolerance', numericMode: 'lrn-q2-num-mode', numericAdd: 'lrn-q2-num-add',
    unitRequired: 'lrn-q2-unit-required', units: 'lrn-q2-units',
    texts: 'lrn-q2-texts', match: 'lrn-q2-match', blank: 'lrn-q2-blank', blankTexts: 'lrn-q2-blank-texts', blankHint: 'lrn-q2-blank-hint',
    prompt: 'lrn-q2-prompt', addPrompt: 'lrn-q2-add-prompt', pair: 'lrn-q2-pair', option: 'lrn-q2-option', addOption: 'lrn-q2-add-option',
    orderItem: 'lrn-q2-order-item', orderUp: 'lrn-q2-order-up', orderDown: 'lrn-q2-order-down', addItem: 'lrn-q2-add-item',
    guide: 'lrn-q2-guide', scoring: 'lrn-q2-scoring',
  },
  bank: {
    wordImport: 'lrn-q2-word-import', wordDialog: 'lrn-q2-word-dialog', wordFile: 'lrn-q2-word-file', wordSummary: 'lrn-q2-word-summary',
    wordRow: 'lrn-q2-word-row', wordCommit: 'lrn-q2-word-commit', wordDone: 'lrn-q2-word-done', export: 'lrn-q2-bank-export',
  },
  quiz: {
    warnReview: 'lrn-q2-warn-review', warnRepublish: 'lrn-q2-warn-republish', help: 'lrn-q2-quiz-help', analysisLink: 'lrn-q2-analysis-link',
    gradingLink: 'lrn-q2-grading-link', printSheet: 'lrn-q2-print-sheet',
  },
  attempts: {
    export: 'lrn-q2-attempts-export', needsGrading: 'lrn-q2-needs-grading', flags: 'lrn-q2-flags', flagsNote: 'lrn-q2-flags-note',
    regrade: 'lrn-q2-regrade', regradeDialog: 'lrn-q2-regrade-dialog', regradeQuestion: 'lrn-q2-regrade-question', regradeRun: 'lrn-q2-regrade-run',
    regradeApply: 'lrn-q2-regrade-apply', regradeRow: 'lrn-q2-regrade-row', regradeSummary: 'lrn-q2-regrade-summary',
    item: 'lrn-q2-attempt-item', gradeScore: 'lrn-q2-grade-score', gradeFeedback: 'lrn-q2-grade-feedback', gradeSave: 'lrn-q2-grade-save', pending: 'lrn-q2-pending',
  },
  analysis: {
    page: 'lrn-q2-analysis', approximate: 'lrn-q2-analysis-approximate', kr20: 'lrn-q2-analysis-kr20', item: 'lrn-q2-analysis-item', empty: 'lrn-q2-analysis-empty',
    /** «الجولة الإرشادية»: «أرقام الاختبار» and «كيف تقرأ هذه الأرقام؟» */
    figures: 'lrn-q2-analysis-figures', legend: 'lrn-q2-analysis-legend',
  },
  /** the queue, a row, the empty card; «الجولة الإرشادية»: the hint under the title */
  grading: { page: 'lrn-q2-grading', row: 'lrn-q2-grading-row', empty: 'lrn-q2-grading-empty', hint: 'lrn-q2-grading-hint' },
  print: { sheet: 'lrn-q2-bubble-sheet', sheetRow: 'lrn-q2-bubble-row' },
} as const;
