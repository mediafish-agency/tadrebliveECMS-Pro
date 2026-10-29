/**
 * The platform marketing site stays BYTE-IDENTICAL with the center renderer in (S2): every showcase page (all platform
 * blocks in all layouts) in both languages, live and preview, and every built-in view, rendered at a fixed clock, must
 * fingerprint exactly as on the base of S2 (int 15ba05d, p3-0) — status, headers and the whole document. The expected
 * values were produced by running center-platform-renders.ts against the base commit's own site-kit.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { platformFingerprints } from './center-platform-renders.js';

/**
 * Recorded on 15ba05d (`git archive 15ba05d apps/api/src/site-kit apps/api/test/site/fixtures.ts`), then re-recorded by
 * Phase 6 (WP-A, the marketing launch), which changes the platform renderer on purpose: five new mock screens (the
 * showcase grew a third page), the footer's contact line (the fixtures' globals have a phone, so every view changed),
 * the WhatsApp button and the phones' CTA bar on the marketing pages, the hero's inbox card, the badges; then the
 * integration QA: the plan card's monthly note «… التحويل إلى السنوي عند التجديد» (page 0, the only byte that moved); then Phase 7
 * P7-A: the /signin view without the staff link (its two fingerprints only); then Phase 7 (P7-B): the built-in consent
 * texts v2 (they name Google Analytics, Google Ads, Meta and TikTok) and their version 2 in every page's config block —
 * the fixtures publish no consent_texts, and no tag ids, so nothing else moved (re-checked: with version 1 and the
 * Phase 6 texts these renders give the Phase 6 fingerprints); then the Phase 7 merge (P7-E, int + P7-C): P7-C's
 * `og:locale:alternate` on every page offered in both languages and the help article's Article JSON-LD — removing
 * exactly those two from the merged renders reproduces every P7-A hash (all 34), so only C's renderer changes moved them
 * (the 404 / 500 views never moved; the fixtures hold no seed content); then P7-Q's integration of the two (B's consent
 * defaults put back to version 1 AND C's two additions stripped reproduce all 34 P7-A hashes); then Phase 10 (C1): the
 * «اشتراك المركز» mock screen names the Basic plan («الباقة الأساسية» / "Basic plan", site-kit/mocks/screens-p6.ts) —
 * page 2 and its preview only (with the mock's old name these renders give the previous hashes); then the owner's consent
 * decision of 2026-10-25: «قبول الكل» the primary button, the banner's hidden asking line and its tabindex — every live
 * render (the previews have no banner and never moved; those three changes undone reproduce every previous hash); then the
 * owner's report of 2026-10-29: each plan feature shows its own icon from /admin/plans (`<li class="has-icon">`) — page 0
 * (the plan cards) and its preview only, AR and EN (with the icon branch off these renders give the previous hashes); then
 * SEO-A (docs/SITE.md §12), on purpose, every render: the robots meta (`max-image-preview:large` / `noindex, follow`),
 * og:image:alt, the web manifest link (on every live render, the 404 / 500 views included), the views' own SEO titles and
 * descriptions, the listings' CollectionPage JSON-LD, the help category's BreadcrumbList, hreflang only where both
 * languages answer, the hero's `.sr-only` h1. Merged (seo-tech × main df60b7e5): the two together move only page 0 and its
 * preview from SEO-A's own recording (with the icon branch off, the merged renders give SEO-A's 34 hashes); then acc-content
 * (2026-10-29): the INTERACTIVE mock screen `accounting` (MOCK_SCREENS' 14th) — the showcase's mock-screen blocks gain its
 * two (with and without a device), on page 2: page 2 and its preview only, AR and EN (with `accounting` left out of the
 * showcase, these renders give every previous hash, all 34); then SEO-D phase 2 (2026-10-29, docs/design/copy/seo-keywords.md
 * §6), on purpose: the blog index's and the help hub's h1, <title> and description (site-kit/i18n.ts blogH1 / blogSeo* /
 * helpH1 / helpSeo*; the help search view shows the hub's h1) — six fingerprints, the blog index and the help hub and search,
 * AR and EN (with those texts as they were, these renders give every previous hash, all 34: the post's FAQPage and the
 * breadcrumb's own key «blogCrumb» move none). Re-record with
 * the branch's own site-kit whenever the platform's output changes deliberately; the center renderer must never move
 * these.
 */
const BASE: Readonly<Record<string, string>> = {
  'page-0-ar': '2afbc266709a2f60',
  'preview-0-ar': '3869ff0bc93727d0',
  'page-0-en': '51c7cdb86543b684',
  'preview-0-en': '1c0d8a8969504b94',
  'page-1-ar': '2910a00d4ed8ba30',
  'preview-1-ar': '653f9d3eb4d98c64',
  'page-1-en': '3f113fef40f6c41c',
  'preview-1-en': '724d28e321b3cb79',
  'page-2-ar': 'ecb455d4371701df',
  'preview-2-ar': '140f7cc628a874cc',
  'page-2-en': '08400fa310cfd684',
  'preview-2-en': 'c766b19937518bf3',
  'view-blog-index-ar': 'ee9031e5229f0bbf',
  'view-blog-index-en': '52c8cddf8d85bc68',
  'view-blog-tag-ar': '33462e25c4c8b53a',
  'view-blog-tag-en': 'd9cae6c0e14ac37b',
  'view-blog-post-ar': '0325534e881590d4',
  'view-blog-post-en': '89d235d7b3962120',
  'view-help-hub-ar': '1f1bf25cea2e3dfb',
  'view-help-hub-en': 'b299e46e286c09d8',
  'view-help-category-ar': '1101c7b6995f379b',
  'view-help-category-en': 'b747885299727aa9',
  'view-help-article-ar': '6f6444e68fc232d8',
  'view-help-article-en': '6deb368418cbff5a',
  'view-help-search-ar': '87a561a50c45d476',
  'view-help-search-en': '7693ddf8f1f9aaad',
  // Phase 7 (P7-A): /signin no longer links the platform team's sign-in (the console moved to its own host)
  'view-signin-ar': 'f17ddfa072b747f8',
  'view-signin-en': '6c28ed15829615dd',
  'view-signin-find-ar': 'f508f45a439c1876',
  'view-signin-find-en': '2df0abd390e8377a',
  'view-not-found-ar': '7ae567994177caf0',
  'view-not-found-en': '21508b0fc2b1b3ba',
  'view-error-ar': '01e11d6de09b90da',
  'view-error-en': 'f21311504387bf06',
};

describe('the platform marketing renders are byte-identical to the base of S2', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-11T10:00:00Z'));
  });
  afterAll(() => { vi.useRealTimers(); });

  it('every showcase page (AR / EN, live / preview) and every built-in view', () => {
    expect(platformFingerprints()).toEqual(BASE);
  });
});
