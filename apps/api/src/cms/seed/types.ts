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
   * Phase 9b (item 7): the document to write instead of `doc` while its `requires` is not offered (held.ts) — the
   * privacy policy without its section on the apps. Data, like `doc` (a spec clones the seed).
   */
  whileHeld?: SeedHeldPage;
}

/**
 * Phase 9b (item 7, the CMS seed's app gate): seed content that describes something the platform does not offer yet.
 * `apps` = the «ECMS Pro» mobile and desktop apps (Phase 8, paused): offered once the platform setting `apps` lists a
 * center (`appsAnyMobile`). Until then cms-sync and the first seed never write such content (held.ts, seed.ts
 * seedOffer(), cli/cms-sync.ts «held (app not offered)»).
 */
export type SeedRequires = 'apps';

/** A section of a legal text held while its `requires` is not offered: its `### ` heading line in each language. */
export interface SeedHeldSection {
  requires: SeedRequires;
  heading: L;
}

/** A page's held form (SeedPage.whileHeld). */
export interface SeedHeldPage {
  requires: SeedRequires;
  doc: SitePageDoc;
  /** the held sections' Arabic headings (without `### `), for the sync's plan line */
  sections: string[];
}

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
  /** Phase 9b (item 7): held — never synced or seeded — until this is offered (SeedRequires) */
  requires?: SeedRequires;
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
  /** Markdown */
  body: L;
  /**
   * Phase 9b (item 7): sections left out of the page while their `requires` is not offered (held.ts heldLegalText():
   * the heading through the line before the next heading; the later sections renumbered). `body` stays the full text
   * (the deck mirror).
   */
  heldSections?: readonly SeedHeldSection[];
}
