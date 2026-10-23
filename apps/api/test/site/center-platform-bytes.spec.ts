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
 * page 2 and its preview only (with the mock's old name these renders give the previous hashes). Re-record with
 * the branch's own site-kit whenever the platform's output changes deliberately; the center renderer must never move
 * these.
 */
const BASE: Readonly<Record<string, string>> = {
  'page-0-ar': '1ffb02e2ad103dde',
  'preview-0-ar': 'c5adf2604de8554b',
  'page-0-en': 'ff4016443768446c',
  'preview-0-en': '7913cd5b6c143ca8',
  'page-1-ar': '65064a95cf0b79c1',
  'preview-1-ar': '5da988ae0742aa31',
  'page-1-en': '65c7ed3ae8d02bb9',
  'preview-1-en': 'df0f8a57aaa0ce09',
  'page-2-ar': 'e5073a28a97e2f05',
  'preview-2-ar': '62e0d299eaa34299',
  'page-2-en': '470f9195aa917841',
  'preview-2-en': '5f49b94c4f29cf0e',
  'view-blog-index-ar': 'ad8709376c6268d3',
  'view-blog-index-en': 'b778eaf7f2e1752a',
  'view-blog-tag-ar': 'd1ade2b741d3445a',
  'view-blog-tag-en': '376bfc687ff7b1c8',
  'view-blog-post-ar': 'fa74faacc378424a',
  'view-blog-post-en': 'c903dcbd8568142d',
  'view-help-hub-ar': 'aadd3d075dde9e47',
  'view-help-hub-en': 'edc59546af785b7a',
  'view-help-category-ar': 'd3d84e4bf854829f',
  'view-help-category-en': 'a903536ea1d57ce9',
  'view-help-article-ar': '6da09579f0c3c7f4',
  'view-help-article-en': '454a057c406fb49b',
  'view-help-search-ar': '7814cb3675ca02c0',
  'view-help-search-en': '941f9155db8886dd',
  // Phase 7 (P7-A): /signin no longer links the platform team's sign-in (the console moved to its own host)
  'view-signin-ar': '13e20caf7aeb7528',
  'view-signin-en': '5cde929ff06c8dbd',
  'view-signin-find-ar': '9701833ee270cacb',
  'view-signin-find-en': '1fef46c6ff2c7335',
  'view-not-found-ar': '7b8260f127a917c4',
  'view-not-found-en': '79277d887e8d0819',
  'view-error-ar': '159df072fdbbd3b9',
  'view-error-en': 'e92b5994caa842af',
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
