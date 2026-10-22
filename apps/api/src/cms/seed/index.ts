/**
 * The CMS seed (work package C1b; docs/SAAS-DESIGN.md §2.1 «Seed content», §5.1, §5.2): the marketing site's pages,
 * globals, help and blog content as the M1.1 mock and the copy deck (docs/design/copy/**, which mirrors this folder)
 * show them, bilingual, in the shared block catalog. cli/migrate.ts writes it on the first migration that finds
 * `cms_pages` empty (seed.ts). Checked by apps/api/test/cms-seed/** and by the Arabic lint.
 */
export { seedGlobals, SEED_GLOBAL_KEYS, type SeedGlobals } from './globals.js';
export { SEED_PAGES } from './pages/index.js';
export { LEGAL_DRAFT_NOTE, SEED_LEGAL_VERSION, legalBody } from './pages/legal.js';
export { PLAN_TAGLINE_0002, SEED_PLAN_CODE, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE } from './plans.js';
export { SEED_CATEGORIES, SEED_POSTS, postSeo, type SeedPost } from './posts.js';
export {
  checkedSeedPages, describeSeed, migratePlatformAndSeed, NO_MEDIA_CONTEXT, seedCms, seedMarkdown, seedOffer, seedPageDoc, SEED_VERSION_NOTE, type CmsSeedResult, type SeedMediaContext,
} from './seed.js';
export { HELD_REASON, NOTHING_OFFERED, heldLegalText, heldSectionsOf, isOffered, pageHeld, pageUnder, withoutSections, type SeedOffer } from './held.js';
export { SEED_MEDIA } from './media/manifest.js';
export { DEFAULT_SEED_MEDIA_DIR, loadSeedMedia, type SeedMediaLoad } from './media/load.js';
export { NO_SEED_MEDIA, manifestByKey, resolveSeedMarkdown, resolveSeedMarkdownIn, seedMediaKeysIn, seedMediaOf, seedMediaSrc, withMedia } from './media/resolve.js';
export { SEED_MEDIA_KEY_RE, seedManifestProblems, type SeedMedia, type SeedMediaFile, type SeedMediaItem, type SeedPageDoc } from './media/types.js';
export type { SeedArticle, SeedBlogPost, SeedCategory, SeedHeldPage, SeedHeldSection, SeedLegalText, SeedPage, SeedRequires } from './types.js';
export { BLOG_POSTS } from './content/blog.js';
export { HELP_ARTICLES } from './content/help.js';
export { LEGAL_TEXTS } from './content/legal.js';
