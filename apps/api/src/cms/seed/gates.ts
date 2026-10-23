/**
 * Seed content held back until what it describes is offered (Phase 7 R5, 2026-10-22; docs/OPS.md §14 «Content held until
 * the app ships»). The owner paused the ECMS Pro mobile app, but the seed carries Phase 8's texts about it — the help
 * article «جهاز لوحي للحضور الذاتي بتطبيق المحمول» (`help/kiosk-tablet`, `requires: 'apps'`: «نزّل تطبيق ECMS Pro من Google
 * Play أو App Store») and the privacy policy's «تطبيقات ECMS Pro» section (`gated`). Neither may reach the public site
 * while the app is not offered. A gate is CLOSED unless something opens it:
 *  - the fresh seed (seed.ts: `migrate` on an empty CMS) opens none;
 *  - cms-sync opens `apps` when the platform setting `apps.mobile` lists a center (the app then works for someone, so the
 *    privacy policy must describe it, docs/PHASE8-APPS-PLAN.md D12), or with `--include-app-content`; otherwise it plans
 *    the gated items `held` («app not offered») and publishes the privacy policy without the section.
 * p9b-int (2026-10-22): the gate `video` holds help article 23 «دروس الفيديو المحمي» (`help/protected-video`, `requires:
 * 'video'`) until protected video is offered to a center — cms-sync opens it when the platform setting `learning.video`
 * gives protected video to at least one center (learningVideoAny), or with `--include-video-content`. No other article
 * links to it while it is held.
 * Phase 10 (B2): with the setting's `byPlan` on, «gives protected video to a center» is THE availability rule over the
 * centers' entitlements — a DB question the caller answers (`videoEntitledAny`: core/limits videoOnSql over the active
 * centers, learning-state.ts learningVideoOfferedAny); without that answer the gate stays CLOSED (fail closed: the claims
 * rule, docs/LEARNING.md §3). With `byPlan` off nothing changes (learningVideoAny of the setting alone).
 * A gated page section is a `### <n>. …` heading and everything up to the next `### ` heading; the later sections are
 * numbered down, so the published text is the one the lawyer approved (version 2 has no apps section).
 */
import { appsAnyMobile, learningVideoAny, type AppsPlatformSetting, type L, type LearningPlatformSetting } from '@ecms/shared';
import type { SeedGate, SeedLegalText, SeedPage } from './types.js';

export type { SeedGate } from './types.js';
export const SEED_GATES: readonly SeedGate[] = ['apps', 'video'];
/** The gates a run opens. */
export type SeedGates = ReadonlySet<SeedGate>;
/** Every gate closed: the fresh seed, and cms-sync while nothing opens one. */
export const NO_GATES: SeedGates = new Set<SeedGate>();
export const ALL_GATES: SeedGates = new Set<SeedGate>(SEED_GATES);
/** Why an item of a closed gate is held (cms-sync's plan). */
export const GATE_HELD: Readonly<Record<SeedGate, string>> = { apps: 'app not offered', video: 'video not offered' };

/** An item may be published under these gates. */
export const isOffered = (requires: SeedGate | undefined, open: SeedGates): boolean => !requires || open.has(requires);

/**
 * Is protected video offered to at least one center? `byPlan` off: learningVideoAny (Phase 9). On: the caller's answer
 * of THE rule over the centers (`videoEntitledAny`), and nothing without it (fail closed).
 */
export function learningVideoOffered(learning: Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'video' | 'byPlan'>, videoEntitledAny?: boolean | null): boolean {
  if (!learning.byPlan) return learningVideoAny(learning);
  return videoEntitledAny === true;
}

/**
 * The gates cms-sync opens: `apps` once the platform setting `apps.mobile` lists a center (or every center), or when
 * the operator includes the app content by hand (`--include-app-content`); `video` (p9b-int) once the platform setting
 * `learning.video` gives protected video to a center (Phase 10: learningVideoOffered — by plan when the setting says so),
 * or with `--include-video-content`.
 */
export function seedGatesOf(
  apps: Pick<AppsPlatformSetting, 'mobile'>, includeAppContent: boolean,
  learning: Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'video' | 'byPlan'> | null = null, includeVideoContent = false,
  videoEntitledAny?: boolean | null,
): SeedGates {
  const open = new Set<SeedGate>();
  if (includeAppContent || appsAnyMobile(apps)) open.add('apps');
  if (includeVideoContent || (learning !== null && learningVideoOffered(learning, videoEntitledAny))) open.add('video');
  return open;
}

/* ------------------------------------------------------------------ gated sections of a Markdown text */

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const HEADING_RE = /^### ([0-9]+|[٠-٩]+)\. /;
const isArabicNumber = (s: string): boolean => /^[٠-٩]+$/.test(s);
const numberOf = (s: string): number => Number([...s].map((c) => (isArabicNumber(c) ? String(AR_DIGITS.indexOf(c)) : c)).join(''));
const spell = (n: number, arabic: boolean): string => (arabic ? [...String(n)].map((d) => AR_DIGITS[Number(d)]!).join('') : String(n));
/** «البند ٩» / «section 9»: a reference to a section by its number */
const REFERENCE_RE = /البند ([٠-٩]+)|\bsection (\d+)/gi;

/**
 * One language's Markdown without the sections whose heading line is in `headings` (`### ١١. تطبيقات ECMS Pro`), every
 * later `### <n>.` heading numbered down by the sections left out before it. Throws when a heading is not in the text, is
 * not a numbered section, or when the text left refers to a section number that moved («البند ١٢», «section 12»).
 */
export function withoutSections(md: string, headings: readonly string[]): string {
  if (!headings.length) return md;
  const out: string[] = [];
  const found = new Set<string>();
  let removed = 0;
  let firstRemoved = Infinity;
  let skipping = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('### ')) skipping = false;
    const m = HEADING_RE.exec(line);
    if (headings.includes(line)) {
      if (!m) throw new Error(`cms seed: a gated section must be a numbered «### <n>.» heading: ${line}`);
      found.add(line);
      removed++;
      firstRemoved = Math.min(firstRemoved, numberOf(m[1]!));
      skipping = true;
      continue;
    }
    if (skipping) continue;
    out.push(m && removed ? line.replace(HEADING_RE, `### ${spell(numberOf(m[1]!) - removed, isArabicNumber(m[1]!))}. `) : line);
  }
  const missing = headings.filter((h) => !found.has(h));
  if (missing.length) throw new Error(`cms seed: gated section(s) not in the text: ${missing.join(', ')}`);
  while (out.length && !out[out.length - 1]!.trim()) out.pop();
  const text = out.join('\n');
  for (const r of text.matchAll(REFERENCE_RE)) {
    const n = numberOf(r[1] ?? r[2]!);
    if (n >= firstRemoved) throw new Error(`cms seed: «${r[0]}» refers to a section that a gate moves; reword it`);
  }
  return text;
}

/** A legal text as published under these gates: its closed gates' sections left out (both languages). */
export function legalTextFor(t: Pick<SeedLegalText, 'body' | 'gated'>, open: SeedGates): L {
  const closed = (t.gated ?? []).filter((g) => !open.has(g.requires));
  return { ar: withoutSections(t.body.ar, closed.map((g) => g.heading.ar)), en: withoutSections(t.body.en, closed.map((g) => g.heading.en)) };
}

/* ------------------------------------------------------------------ pages and posts under the gates */

/** The page as published under these gates: its gated document once the gate is open, else its own. */
export function pageFor(p: SeedPage, open: SeedGates): SeedPage {
  if (!p.gated || !open.has(p.gated.requires)) return p;
  const { gated, ...rest } = p;
  return { ...rest, doc: gated.doc };
}

/** What of the page a closed gate holds back, for cms-sync's plan (null: nothing). */
export function heldPartOf(p: SeedPage, open: SeedGates): string | null {
  return p.gated && !open.has(p.gated.requires) ? `${p.gated.what} held (${GATE_HELD[p.gated.requires]})` : null;
}

/** The posts the gates let through. */
export const offeredPosts = <T extends { requires?: SeedGate }>(posts: readonly T[], open: SeedGates): T[] => posts.filter((p) => isOffered(p.requires, open));
