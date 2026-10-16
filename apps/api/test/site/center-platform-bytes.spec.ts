/**
 * The platform marketing site stays BYTE-IDENTICAL with the center renderer in (S2): every showcase page (all platform
 * blocks in all layouts) in both languages, live and preview, and every built-in view, rendered at a fixed clock, must
 * fingerprint exactly as on the base of S2 (int 15ba05d, p3-0) — status, headers and the whole document. The expected
 * values were produced by running center-platform-renders.ts against the base commit's own site-kit.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { platformFingerprints } from './center-platform-renders.js';

/**
 * Recorded on 15ba05d (`git archive 15ba05d apps/api/src/site-kit apps/api/test/site/fixtures.ts`). Phase 6 step 0 added
 * five mock screens, so the showcase's second page grew and a third one exists (`page-1`, `page-2`, re-recorded with
 * the contract commit's site-kit); every other entry is still the base's.
 */
const BASE: Readonly<Record<string, string>> = {
  'page-0-ar': 'a44f338779d41813',
  'preview-0-ar': 'f628d29844d7e6dd',
  'page-0-en': '6d1ff3a1975a3674',
  'preview-0-en': 'd445a770db0dd47f',
  'page-1-ar': '3ec845174d654029',
  'preview-1-ar': '5e36f93f47b75851',
  'page-1-en': 'c8db4d1d90891f00',
  'preview-1-en': '01c0654f4e648f79',
  'page-2-ar': '5c8f692f8718c980',
  'preview-2-ar': 'a3e7ad2b733c2a87',
  'page-2-en': 'dcf966d9ce8c9050',
  'preview-2-en': '6ce783dbfd788ca6',
  'view-blog-index-ar': '0283e876af094d1d',
  'view-blog-index-en': '7f70a07fd2e9410e',
  'view-blog-tag-ar': 'd575188bd0dc4024',
  'view-blog-tag-en': '97b22017e8f8d2e7',
  'view-blog-post-ar': 'd7b2b60a29f4c976',
  'view-blog-post-en': '2e8d06d9b5536f8c',
  'view-help-hub-ar': '7dedd82c542f6dd7',
  'view-help-hub-en': 'ed0cd8fc60f9fb18',
  'view-help-category-ar': '05797b82d7d1a2ea',
  'view-help-category-en': '6321c5232c2cebd1',
  'view-help-article-ar': '1e11259aed4c9664',
  'view-help-article-en': '9027b5c9bad60511',
  'view-help-search-ar': 'd9c8d8eef20af150',
  'view-help-search-en': '2c739ae71cbc9b50',
  'view-signin-ar': 'ab5208b145fa6a4d',
  'view-signin-en': 'dffdc433b93625a7',
  'view-signin-find-ar': 'c53d9bfb250b2dc8',
  'view-signin-find-en': '6c788a3f90591ccb',
  'view-not-found-ar': 'e9e882a3b956a986',
  'view-not-found-en': 'ab421222ad59fbc3',
  'view-error-ar': '01c1160188a281a9',
  'view-error-en': 'e6b81e1fabc2b8cd',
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
