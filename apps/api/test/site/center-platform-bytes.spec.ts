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
 * P7-A: the /signin view without the staff link (its two fingerprints only); then the Phase 7 merge (P7-E, int + P7-C):
 * P7-C's `og:locale:alternate` on every page offered in both languages and the help article's Article JSON-LD — removing
 * exactly those two from the merged renders reproduces every P7-A hash (all 34), so only C's renderer changes moved them
 * (the 404 / 500 views never moved; the fixtures hold no seed content). Re-record with
 * the branch's own site-kit whenever the platform's output changes deliberately; the center renderer must never move
 * these.
 */
const BASE: Readonly<Record<string, string>> = {
  'page-0-ar': '2188ce2a56af7094',
  'preview-0-ar': 'b8c7ad90a0d9b8da',
  'page-0-en': '96c5ae845ad0f5c5',
  'preview-0-en': 'a498c688921543f8',
  'page-1-ar': '45a134b771f9bc63',
  'preview-1-ar': 'e1e1a8ddd4c0a7a8',
  'page-1-en': '0fd233fb4cc0e86c',
  'preview-1-en': '1cdc4b0d875cb465',
  'page-2-ar': '4622f52b55ec0bfa',
  'preview-2-ar': '0f67e7555eb60292',
  'page-2-en': 'fe0828e1e7edb3e2',
  'preview-2-en': '216f361e9ebd39a4',
  'view-blog-index-ar': 'ea3c95dafe3810e5',
  'view-blog-index-en': 'ff2e411721c17cc5',
  'view-blog-tag-ar': '121b8eee23213ee6',
  'view-blog-tag-en': 'b56c6bc32b4c2f73',
  'view-blog-post-ar': 'e3a76d2071cc48e1',
  'view-blog-post-en': 'b4406dec1419f441',
  'view-help-hub-ar': 'cd4c397a2e819788',
  'view-help-hub-en': 'ba72dc41159bb43a',
  'view-help-category-ar': 'bb092bc134322173',
  'view-help-category-en': '85c49b1ed2820f63',
  'view-help-article-ar': 'bcccb027badd31fc',
  'view-help-article-en': '33e3e30081326cdc',
  'view-help-search-ar': 'bea53b49b621829d',
  'view-help-search-en': 'dccd4331ce587f43',
  // Phase 7 (P7-A): /signin no longer links the platform team's sign-in (the console moved to its own host); P7-C: og:locale:alternate
  'view-signin-ar': '38fb7fb64f097442',
  'view-signin-en': 'b0b85ad40892a58a',
  'view-signin-find-ar': '65810ade66b8b78d',
  'view-signin-find-en': '7fa7b94f519cdee5',
  'view-not-found-ar': 'eaa826e6bcf88e56',
  'view-not-found-en': '853b6327d851cc9d',
  'view-error-ar': '4544ce5e995d7cc8',
  'view-error-en': 'aceccdde4475e3ad',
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
