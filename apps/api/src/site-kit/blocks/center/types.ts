/** The render context of a center page and what every center block renderer receives (S2). */
import type { CenterBlockType, CenterSection, Lang } from '@ecms/shared';
import type { CspNeeds } from '../../csp.js';
import type { SafeHtml } from '../../html.js';
import type { CenterModel, CenterPageModel } from './model.js';

/** The bands of a page: surface and surface-2 alternate; ink and brand for the contrast variants. */
export type CenterBand = 'surface' | 'paper' | 'ink' | 'brand';

export interface CenterCtx {
  lang: Lang;
  preview: boolean;
  /** canonical origin (`https://<canonical domain | slug.base>`, development: the Host as requested), no trailing slash */
  origin: string;
  /** the public path rendered (no query) */
  path: string;
  /** the allowlisted query keys the page reads (`sent`, `error`) */
  query: Readonly<Record<string, string>>;
  /** the landing URL's campaign keys, only on a page with an inquiry form (never cached then) */
  tracking: Readonly<Record<string, string>>;
  m: CenterModel;
  page: CenterPageModel | null;
  /** the center's name in this language (Arabic when English is empty) */
  name: string;
  /** the marketing site's origin («Powered by tadreb.live») */
  platformOrigin: string;
  /** what the CSP must allow (set by the blocks while rendering: the video / map facades) */
  needs: CspNeeds;
  /** the page's h1 is out */
  h1: boolean;
  /** JSON-LD objects the blocks contribute (FAQPage …) */
  jsonLd: Record<string, unknown>[];
  /** the page holds an inquiry form (site.js wires it) */
  forms: boolean;
  /** the media CDN origin stored `/files/…` paths are linked through (Phase 5); null = same-origin, as before */
  mediaBase: string | null;
  /**
   * SEO-B: the page's LCP image (the first image rendered with `priority`: the hero's, a course cover, a teacher's
   * photo) — the head preloads it with its srcset; null / absent = none
   */
  lcp?: { src: string; srcset: string; sizes: string } | null;
}

export interface CenterBlockArgs<T extends CenterBlockType> {
  s: CenterSection<T>;
  ctx: CenterCtx;
  band: CenterBand;
  /** the section's layout (`variant`, or the block's first) */
  variant: string;
}

/**
 * A block renderer: the section's markup, or an EMPTY SafeHtml when it has nothing to show live (a data-bound block
 * without published data); the composer then leaves it out (and flags it in the preview).
 */
export type CenterBlockRenderer<T extends CenterBlockType> = (a: CenterBlockArgs<T>) => SafeHtml;
