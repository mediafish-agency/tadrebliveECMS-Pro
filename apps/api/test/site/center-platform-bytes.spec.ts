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
 * (the plan cards) and its preview only, AR and EN (with the icon branch off these renders give the previous hashes). Re-record with
 * the branch's own site-kit whenever the platform's output changes deliberately; the center renderer must never move
 * these.
 */
const BASE: Readonly<Record<string, string>> = {
  'page-0-ar': 'f05687df735e3cf4',
  'preview-0-ar': 'e31efbf4af07b9da',
  'page-0-en': '77830b3889e85375',
  'preview-0-en': '879071b6c6fcf4db',
  'page-1-ar': '0429d4cb058733ea',
  'preview-1-ar': '5da988ae0742aa31',
  'page-1-en': 'aae9f94ebce31a85',
  'preview-1-en': 'df0f8a57aaa0ce09',
  'page-2-ar': '7e8f5109c40586ec',
  'preview-2-ar': '62e0d299eaa34299',
  'page-2-en': '18a36cfe8310fd50',
  'preview-2-en': '5f49b94c4f29cf0e',
  'view-blog-index-ar': '5ef03ae2da6c974b',
  'view-blog-index-en': '34ced13b92b7bfa2',
  'view-blog-tag-ar': '867c948cdb00d46c',
  'view-blog-tag-en': '4a5024a4eb353248',
  'view-blog-post-ar': '9beda06c66fb5d22',
  'view-blog-post-en': 'b691f954c37e54ca',
  'view-help-hub-ar': '4f3b552e97dcaf3f',
  'view-help-hub-en': '51dc25bef8c49f6a',
  'view-help-category-ar': '2bc65eb769e1aa51',
  'view-help-category-en': '6a67cd7227330bb0',
  'view-help-article-ar': 'dad23b53645fb159',
  'view-help-article-en': '9d0c6069598e425d',
  'view-help-search-ar': '8ae9a094a7ad33a2',
  'view-help-search-en': 'abc5c648ffdbdce8',
  // Phase 7 (P7-A): /signin no longer links the platform team's sign-in (the console moved to its own host)
  'view-signin-ar': '7b656b9a2bd16b21',
  'view-signin-en': 'c32c7d76dc4ec11b',
  'view-signin-find-ar': 'de448dc3330623c1',
  'view-signin-find-en': '8e3e8964530484b5',
  'view-not-found-ar': '8a79697f4de9cb8b',
  'view-not-found-en': '57f43663bbb98dd6',
  'view-error-ar': 'ff12bc5af773727f',
  'view-error-en': '9a588acec67444b2',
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
