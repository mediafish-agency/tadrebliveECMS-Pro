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
export { checkedSeedPages, describeSeed, migratePlatformAndSeed, seedCms, SEED_VERSION_NOTE, type CmsSeedResult } from './seed.js';
export type { SeedArticle, SeedBlogPost, SeedCategory, SeedLegalText, SeedPage } from './types.js';
export { BLOG_POSTS } from './content/blog.js';
export { HELP_ARTICLES } from './content/help.js';
export { LEGAL_TEXTS } from './content/legal.js';
