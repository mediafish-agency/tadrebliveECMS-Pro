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
 * the WhatsApp button and the phones' CTA bar on the marketing pages, the hero's inbox card, the badges. Re-record with
 * the branch's own site-kit whenever the platform's output changes deliberately; the center renderer must never move
 * these.
 */
const BASE: Readonly<Record<string, string>> = {
  'page-0-ar': 'ec46a601adb9e539',
  'preview-0-ar': '06c27ab858325987',
  'page-0-en': 'fab95dd99ddc7f60',
  'preview-0-en': 'e36d13e5ddea92c9',
  'page-1-ar': 'f4bb4ecf665c3758',
  'preview-1-ar': '3f6cbcb2e94a23e2',
  'page-1-en': 'a7e91652e5fcf0aa',
  'preview-1-en': '56c2ffbb8a23a883',
  'page-2-ar': '0556584ac5e7ed6e',
  'preview-2-ar': '3bf7573329433eab',
  'page-2-en': '0324d0e1d4eb803b',
  'preview-2-en': '9d714454b5617917',
  'view-blog-index-ar': '9606a23da4b4526a',
  'view-blog-index-en': 'b9433889abd5c7e7',
  'view-blog-tag-ar': '460805f235f90ded',
  'view-blog-tag-en': '90f444d6ea12e766',
  'view-blog-post-ar': 'e1b62b7eb6eb0c32',
  'view-blog-post-en': 'c3cc65d869d7bffe',
  'view-help-hub-ar': 'c22aea0be72722c6',
  'view-help-hub-en': '59faa12ec5508eca',
  'view-help-category-ar': '3c5589b3abef048c',
  'view-help-category-en': '801cb4232c4ff767',
  'view-help-article-ar': '5a84c172c0ddbde5',
  'view-help-article-en': '62d3a3f07ed5244b',
  'view-help-search-ar': 'ec3445fa734b84d1',
  'view-help-search-en': '3a5df9c5a3083e42',
  'view-signin-ar': '3d2cd713a8251c0e',
  'view-signin-en': '639305d58cfc8564',
  'view-signin-find-ar': 'c064a99a4b6ca2f1',
  'view-signin-find-en': '78e49d20f1ee5bb4',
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
