/**
 * The CMS seed's app gate (Phase 9b item 7; docs/OPS.md «cms-sync»): seed content that describes what the platform
 * does not offer yet is HELD — never written by cms-sync or the first seed — until it is offered. Today one requirement
 * exists, `apps` (the «ECMS Pro» mobile and desktop apps, Phase 8, paused): offered once the platform setting `apps`
 * lists a center (seed.ts seedOffer(): `appsAnyMobile`, fail-closed). Held:
 *  - a help or blog post with `requires` (SeedArticle.requires): help article 22 «جهاز لوحي للحضور الذاتي بتطبيق
 *    المحمول», which tells the reader to install the app from Google Play or the App Store;
 *  - a SECTION of a legal text (SeedLegalText.heldSections): the privacy policy's «تطبيقات ECMS Pro». The page is
 *    written without it, and the sections after it are renumbered (`### ١٢.` → `### ١١.`, `### 12.` → `### 11.`), so its
 *    numbering stays coherent (a spec checks that no in-text reference points at a removed or renumbered section).
 * The seed modules keep the FULL texts (the copy deck mirrors them: deck-sync.spec.ts); only what is written is held.
 * Pure: no database (seed.ts reads the setting).
 */
import type { L } from '@ecms/shared';
import type { SeedHeldSection, SeedLegalText, SeedPage, SeedRequires } from './types.js';

/** What is offered now: the requirements met. */
export type SeedOffer = ReadonlySet<SeedRequires>;

/** Nothing offered (a fresh platform: the setting's default). */
export const NOTHING_OFFERED: SeedOffer = new Set<SeedRequires>();

/** Why held content is held, as cms-sync prints it («held (app not offered)»). */
export const HELD_REASON: Readonly<Record<SeedRequires, string>> = { apps: 'app not offered' };

/** Is `requires` (if any) offered? */
export const isOffered = (offer: SeedOffer, requires: SeedRequires | undefined): boolean => !requires || offer.has(requires);

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
/** A numbered heading: `### 11. …` / `### ١١. …` */
const NUMBERED = /^(#{2,3} )([0-9]{1,3}|[٠-٩]{1,3})(\.\s)/;
/** Where a section ends: the next `##` / `###` heading. */
const isBoundary = (line: string): boolean => /^#{2,3} /.test(line);

const toInt = (digits: string): number => Number([...digits].map((ch) => (AR_DIGITS.includes(ch) ? String(AR_DIGITS.indexOf(ch)) : ch)).join(''));
/** n in the digits `like` uses (Arabic-Indic or Western). */
const digitsLike = (n: number, like: string): string => (/[٠-٩]/.test(like) ? String(n).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]!) : String(n));

/**
 * A Markdown text without the sections whose heading line is one of `headings` (the heading through the line before
 * the next `##` / `###` heading), every later numbered heading renumbered down by the numbered sections removed before
 * it. Throws on a heading that is not there (a seed mistake: never publish half a gate).
 */
export function withoutSections(md: string, headings: readonly string[]): string {
  const want = new Set(headings);
  const found = new Set<string>();
  const out: string[] = [];
  let skipping = false;
  let removed = 0;
  for (const raw of md.split('\n')) {
    let line = raw;
    if (isBoundary(line)) {
      skipping = want.has(line);
      if (skipping) {
        found.add(line);
        if (NUMBERED.test(line)) removed++;
        continue;
      }
      const m = NUMBERED.exec(line);
      if (m && removed) line = `${m[1]}${digitsLike(toInt(m[2]!) - removed, m[2]!)}${m[3]}${line.slice(m[0].length)}`;
    }
    if (!skipping) out.push(line);
  }
  const missing = headings.filter((h) => !found.has(h));
  if (missing.length) throw new Error(`cms seed: held section(s) not found: ${missing.join(' | ')}`);
  return out.join('\n');
}

/** The sections of a legal text held under `offer` (its heldSections whose requirement is not offered). */
export const heldSectionsOf = (t: Pick<SeedLegalText, 'heldSections'>, offer: SeedOffer): SeedHeldSection[] =>
  (t.heldSections ?? []).filter((s) => !offer.has(s.requires));

/** A legal text as written under `offer`: the full body, or the body without its held sections (renumbered). */
export function heldLegalText(t: Pick<SeedLegalText, 'body' | 'heldSections'>, offer: SeedOffer = NOTHING_OFFERED): L {
  const held = heldSectionsOf(t, offer);
  if (!held.length) return t.body;
  return { ar: withoutSections(t.body.ar, held.map((s) => s.heading.ar)), en: withoutSections(t.body.en, held.map((s) => s.heading.en)) };
}

/** A seed page as written under `offer`: its held form while its requirement is not offered. */
export function pageUnder(p: SeedPage, offer: SeedOffer): SeedPage {
  if (!p.whileHeld || offer.has(p.whileHeld.requires)) return p;
  const { media: _builder, whileHeld, ...rest } = p;
  return { ...rest, doc: whileHeld.doc };
}

/** Does a page hold something back under `offer`? (its held form is written) */
export const pageHeld = (p: SeedPage, offer: SeedOffer): boolean => !!p.whileHeld && !offer.has(p.whileHeld.requires);
