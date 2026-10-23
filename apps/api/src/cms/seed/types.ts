/**
 * Shapes of the CMS seed (docs/SAAS-DESIGN.md §2.1 «Seed content»): what seed.ts writes into the platform DB on the first
 * migration that finds `cms_pages` empty. Texts are `L` ({ar, en}); page documents are the block catalog's
 * (packages/shared/src/site/blocks.ts), already in the form `parsePageDoc()` returns.
 */
import type { CmsPageKind, CmsPageNav, CmsPostKind, L, SitePageDoc } from '@ecms/shared';
import type { SeedMedia } from './media/types.js';

/**
 * A marketing page. Its public path is `/` + `slug` (`/en/` + `slug` in English), except the home page (`/`) and the
 * system pages, which ecms-site looks up by `kind` and never serves at a path of their own.
 */
export interface SeedPage {
  slug: string;
  kind: CmsPageKind;
  /** the editor's page name (and breadcrumbs) */
  title: L;
  nav: CmsPageNav;
  langs: ('ar' | 'en')[];
  /** legal pages: the version recorded with consents; the effective date is the published version's `published_at` */
  legalVersion: string | null;
  /** the document as it is without any library media (what a run without the manifest's media writes) */
  doc: SitePageDoc;
  /**
   * Phase 7 (docs/PHASE7-PLAN.md §C.5): the document built with the library ids of the manifest's media (`m.ref(key)`);
   * cms-sync and the fresh seed use it when present. Write both with `...withMedia((m) => ({ … }))` (media/resolve.ts).
   */
  media?: (m: SeedMedia) => SitePageDoc;
  /**
   * R5 (gates.ts): the page WITH a part that needs a gate (the privacy policy's apps section). `doc` is the page without
   * it — what is published while the gate is closed; this document replaces it once the gate opens. No media builder.
   */
  gated?: { requires: SeedGate; doc: SitePageDoc; what: string };
}

/**
 * What a part of the seed needs before it may be published (R5, cms/seed/gates.ts): `apps` — the ECMS Pro apps are
 * offered (the owner paused the mobile app on 2026-10-22).
 */
export type SeedGate = 'apps' | 'video';

/** A blog or help category (`cms_categories`). */
export interface SeedCategory {
  kind: CmsPostKind;
  slug: string;
  name: L;
  description: L;
  /** Lucide icon name */
  icon: string | null;
  sort: number;
}

/** A help-center article: content/help.ts (docs/design/copy/help/<file> mirrors it). */
export interface SeedArticle {
  /** the deck file that mirrors it */
  file: string;
  slug: string;
  /** a help category slug */
  category: string;
  title: L;
  /** the SEO title part when the title does not fit « | ECMS Pro» in 60 characters (front matter `seo_title_*`) */
  seoTitle?: L;
  excerpt: L;
  /** Markdown */
  body: L;
  /** R5: held back (never created by the fresh seed, `held` in cms-sync) until this gate opens (gates.ts) */
  requires?: SeedGate;
}

/** A launch post: content/blog.ts (docs/design/copy/blog/<file> mirrors it). */
export interface SeedBlogPost extends SeedArticle {
  tags: string[];
  author: L;
}

/** A legal page's text: content/legal.ts (docs/design/copy/legal/<file> mirrors it). */
export interface SeedLegalText {
  file: string;
  key: 'terms' | 'privacy' | 'refund' | 'cookies';
  /** the version recorded with the signup consents (`cms_pages.legal_version`); absent = pages/legal.ts SEED_LEGAL_VERSION */
  version?: string;
  /** Markdown — the full text (the deck's) */
  body: L;
  /**
   * R5 (gates.ts): sections of `body` (`### <n>. …`, named by their heading line) that need a gate: while it is closed
   * the page leaves them out and numbers the later sections down
   */
  gated?: readonly { requires: SeedGate; heading: L }[];
}
