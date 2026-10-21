/**
 * The seeded layout of an attempt or a print form (L-Q1; docs/PHASE9-LMS-PLAN.md §8.4, §8.8; @ecms/shared quiz.ts
 * mulberry32 / seededShuffle): PURE — the same publication and the same seed give the same quiz, so a resume, the review,
 * a regrade (P2) and the print forms A / B (PRINT_FORM_SEEDS) see exactly the same questions in the same order.
 *   1. fixed items keep their question; their questions are reserved first;
 *   2. each pool, in order, draws `count` versions WITHOUT replacement from its frozen candidates, never a question
 *      another item already holds (a seeded Fisher–Yates over the eligible candidates, then the first `count`);
 *   3. the item order is shuffled (unless shuffleItems is false), then each question's choices (unless shuffleChoices is
 *      false; pinned choices — «كل ما سبق» — keep their index; true / false has no choices).
 * One PRNG stream, consumed in that order: changing the order of the steps changes every stored layout's meaning.
 */
import { mulberry32, seededShuffle, type AttemptLayoutItem, type QuestionType } from '@ecms/shared';

/** A frozen publication item (lrn_quiz_publications.items). */
export type PubItem = { kind: 'question'; qv: number; points: number } | { kind: 'pool'; candidates: number[]; count: number; points: number | null };

/** What the layout needs of a version. */
export interface LayoutVersion {
  id: number;
  questionId: number;
  type: QuestionType;
  choices: { id: string; pinned: boolean }[];
  points: number;
}

export interface LayoutSettings {
  shuffleItems: boolean;
  shuffleChoices: boolean;
}

export function buildLayout(items: readonly PubItem[], versions: ReadonlyMap<number, LayoutVersion>, settings: LayoutSettings, seed: number): AttemptLayoutItem[] {
  const rand = mulberry32(seed);
  const held = new Set<number>();
  for (const it of items) if (it.kind === 'question') held.add(versions.get(it.qv)?.questionId ?? -it.qv);
  const drawn: { qv: number; points: number }[] = [];
  for (const it of items) {
    if (it.kind === 'question') {
      drawn.push({ qv: it.qv, points: it.points });
      continue;
    }
    const eligible = it.candidates.filter((qv) => {
      const v = versions.get(qv);
      return v && !held.has(v.questionId);
    });
    for (const qv of seededShuffle(eligible, rand).slice(0, it.count)) {
      const v = versions.get(qv)!;
      held.add(v.questionId);
      drawn.push({ qv, points: it.points ?? v.points });
    }
  }
  const ordered = settings.shuffleItems ? seededShuffle(drawn, rand) : drawn;
  return ordered.map(({ qv, points }) => {
    const v = versions.get(qv)!;
    const perm = v.type === 'true_false' ? [] : settings.shuffleChoices ? seededShuffle(v.choices, rand, (c) => c.pinned).map((c) => c.id) : v.choices.map((c) => c.id);
    return { qv, perm, points };
  });
}

/** Σ points of a layout (an attempt's max score). */
export const layoutMax = (layout: readonly AttemptLayoutItem[]): number => Math.round(layout.reduce((n, x) => n + x.points, 0) * 100) / 100;

/** How many questions a publication's attempt holds (fixed items + every pool's count). */
export const publicationSize = (items: readonly PubItem[]): number => items.reduce((n, it) => n + (it.kind === 'question' ? 1 : it.count), 0);
