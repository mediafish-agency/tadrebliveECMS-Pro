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
 * Phase 6 texts these renders give the Phase 6 fingerprints). Re-record with
 * the branch's own site-kit whenever the platform's output changes deliberately; the center renderer must never move
 * these.
 */
const BASE: Readonly<Record<string, string>> = {
  'page-0-ar': '390701d1ffbcc191',
  'preview-0-ar': 'b70a25e0a7bb68eb',
  'page-0-en': 'a46a9cdf4987ffc6',
  'preview-0-en': 'cefa6dc853c15559',
  'page-1-ar': '2594581fff3abb7e',
  'preview-1-ar': 'a517efdeb1b74875',
  'page-1-en': '893a63ed5af31140',
  'preview-1-en': 'c673ae4800961f14',
  'page-2-ar': 'b1ecdc85e2cdcf6c',
  'preview-2-ar': 'b3f6bee0b450e3e4',
  'page-2-en': 'a5f4fb92f8ec8386',
  'preview-2-en': '6647f35fe06dbf8d',
  'view-blog-index-ar': 'a07555324052fe52',
  'view-blog-index-en': '5d891affec6ea4eb',
  'view-blog-tag-ar': 'aaa8e9b3a8951a6d',
  'view-blog-tag-en': '3f8adec8a72f8ce2',
  'view-blog-post-ar': '270af387aa9ec8ef',
  'view-blog-post-en': '30c0622728714e99',
  'view-help-hub-ar': 'ae9b9a9975a9b5c8',
  'view-help-hub-en': 'cea785a93ac7a250',
  'view-help-category-ar': '4eb188abeb4b22ac',
  'view-help-category-en': '24733dc5d418d857',
  'view-help-article-ar': '1872355e79e5efe1',
  'view-help-article-en': '5b93fc30946638d2',
  'view-help-search-ar': 'd20bdaf9756bfc1d',
  'view-help-search-en': 'a5d869d08805cd3a',
  // Phase 7 (P7-A): /signin no longer links the platform team's sign-in (the console moved to its own host)
  'view-signin-ar': 'ae7569bbd60a091e',
  'view-signin-en': '1037cec2d75760ab',
  'view-signin-find-ar': '53677b95c8a09983',
  'view-signin-find-en': '1692d8b666b2d6ba',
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
