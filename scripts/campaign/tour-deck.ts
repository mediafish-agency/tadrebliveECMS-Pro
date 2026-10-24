/**
 * The tour's captions, read from their deck docs/design/copy/tour.md (Phase 11, docs/PHASE11-PLAN.md «K»): every
 * `## <n>. <name> (<s> s)` chapter, its `title` row and its numbered captions, in Arabic and English. The prices are the
 * shared data's (`{{basic.month}}`, `{{learning.month}}` → prices.ts), never typed. check.ts runs every text through the
 * kit's rules (`tourTexts`) and holds the deck to the contract's sixteen chapters (`tourDeckProblems`); tour.ts shows
 * them on its storyboard.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, type Bi } from './kit.js';
import { PRICE } from './prices.js';

export const TOUR_DECK = resolve(ROOT, 'docs/design/copy/tour.md');

export interface TourChapterCopy {
  n: number;
  /** the deck's heading name (English, for the logs) and its seconds */
  name: string;
  seconds: number;
  title: Bi;
  /** captions by number (1-based in the deck) */
  caps: Bi[];
}

/** The contract's chapters and seconds (docs/PHASE11-PLAN.md «K»): 182 s in all. */
export const TOUR_PLAN: readonly number[] = [6, 12, 12, 12, 14, 12, 12, 12, 12, 12, 12, 12, 16, 10, 10, 6];

const PRICE_TOKENS: Record<string, string> = {
  'basic.month': PRICE.basic.month, 'basic.year': PRICE.basic.year,
  'learning.month': PRICE.learning.month, 'learning.year': PRICE.learning.year,
  'pack.month': PRICE.pack.month,
};

/** `{{basic.month}}` → the shared data's figure; an unknown token throws. */
export function fillPrices(text: string): string {
  return text.replace(/\{\{([a-z.]+)\}\}/g, (_, k: string) => {
    const v = PRICE_TOKENS[k];
    if (v == null) throw new Error(`tour.md: unknown price token {{${k}}}`);
    return v;
  });
}

/** The deck's chapters, in order. */
export function tourDeck(md = existsSync(TOUR_DECK) ? readFileSync(TOUR_DECK, 'utf8') : ''): TourChapterCopy[] {
  const out: TourChapterCopy[] = [];
  const parts = md.split(/^## /m).slice(1);
  for (const part of parts) {
    const head = /^(\d+)\.\s+(.+?)\s+\((\d+(?:\.\d+)?) s\)\s*$/m.exec(part.split('\n')[0]!);
    if (!head) continue;
    const rows = part.split('\n').filter((l) => /^\|\s*(?:title|\d+)\s*\|/.test(l)).map((l) => l.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim()));
    const title = rows.find((r) => r[0] === 'title');
    const caps = rows.filter((r) => /^\d+$/.test(r[0]!)).map((r) => ({ n: Number(r[0]), text: { ar: fillPrices(r[1] ?? ''), en: fillPrices(r[2] ?? '') } }));
    caps.forEach((c, i) => { if (c.n !== i + 1) throw new Error(`tour.md chapter ${head[1]}: caption ${c.n} out of order`); });
    out.push({
      n: Number(head[1]), name: head[2]!, seconds: Number(head[3]),
      title: { ar: fillPrices(title?.[1] ?? ''), en: fillPrices(title?.[2] ?? '') },
      caps: caps.map((c) => c.text),
    });
  }
  return out;
}

/** Every text of the deck, for check.ts's language and claims rules. */
export function tourTexts(): { where: string; lang: 'ar' | 'en'; text: string }[] {
  return tourDeck().flatMap((ch) => [
    ...(['ar', 'en'] as const).map((lang) => ({ where: `tour ch.${ch.n} title`, lang, text: ch.title[lang] })),
    ...ch.caps.flatMap((c, i) => (['ar', 'en'] as const).map((lang) => ({ where: `tour ch.${ch.n} caption ${i + 1}`, lang, text: c[lang] }))),
  ]);
}

/** The deck holds the contract's chapters with their seconds, a title and 1–4 captions each, every text in both languages. */
export function tourDeckProblems(): string[] {
  if (!existsSync(TOUR_DECK)) return ['docs/design/copy/tour.md (the tour deck) is missing'];
  const p: string[] = [];
  const deck = tourDeck();
  if (deck.map((c) => c.n).join() !== TOUR_PLAN.map((_, i) => i).join()) p.push(`tour.md: chapters ${deck.map((c) => c.n).join(', ')}, want 0–${TOUR_PLAN.length - 1}`);
  for (const ch of deck) {
    if (TOUR_PLAN[ch.n] !== ch.seconds) p.push(`tour.md chapter ${ch.n}: ${ch.seconds} s, the contract says ${TOUR_PLAN[ch.n]} s`);
    if (!ch.title.ar || !ch.title.en) p.push(`tour.md chapter ${ch.n}: no title in both languages`);
    if (ch.caps.length < 1 || ch.caps.length > 4) p.push(`tour.md chapter ${ch.n}: ${ch.caps.length} captions (1–4)`);
    ch.caps.forEach((c, i) => { if (!c.ar || !c.en) p.push(`tour.md chapter ${ch.n} caption ${i + 1}: not in both languages`); });
  }
  const total = deck.reduce((a, c) => a + c.seconds, 0);
  if (total < 175 || total > 190) p.push(`tour.md: ${total} s in all, want 175–190`);
  return p;
}
