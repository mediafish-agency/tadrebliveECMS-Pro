/**
 * The campaign kit's copy gates (docs/CAMPAIGNS.md §12, scripts/campaign/check.ts) in the suite: the Google RSA counts
 * and every platform limit, the MSA lint and the claims guard over every visible text, the UTM convention of every
 * ready URL, the keywords against the negatives, the budget under the owner's ceiling, and docs/campaigns/*.csv +
 * the generated blocks of docs/CAMPAIGNS.md equal to what scripts/campaign/docs.ts generates. Phase 11: every concept's
 * storyboards in both languages, the landings read from the CMS seed, «التعلّم» only with «باقة التعلّم», the music's
 * licence record, and the tour's deck and storyboard. (The rendered kit's specs are checked by `check.ts --kit` in
 * scripts/campaign/run.sh, the tour's by tour.ts: the binaries are not in git.)
 */
import { describe, expect, it } from 'vitest';
import { AD_GROUPS, CAMPAIGN_RE, CONTENT_RE, RSA_LIMITS, campaignName, nextMonth } from '../campaign/copy';
import { ALLOWED_PATHS, budgetProblems, claimsFile, csvProblems, keywordProblems, languageProblems, lengthProblems, storyboardProblems, textProblems, utmProblems } from '../campaign/check';
import { CONCEPTS, COMMON, LEARN_PRICE, X264, videoConcepts } from '../campaign/kit';
import { AD_BEDS, musicProblems, musicRecord } from '../campaign/music';
import { featureSlugs } from '../campaign/pages';
import { TOUR, srtOf, tourStoryboardProblems } from '../campaign/tour-board';
import { TOUR_PLAN, tourDeck, tourDeckProblems } from '../campaign/tour-deck';
import { PRICE } from '../campaign/prices';
import { PHASE10_LAUNCH_PRICES } from '../../apps/api/src/cms/seed/plans';
import { parseCsv, toCsv } from '../campaign/docs';

const t2 = (text: string) => textProblems({ where: 't', lang: 'ar', text });

describe('campaign copy', () => {
  it('every RSA has 15 headlines ≤ 30 and 4 descriptions ≤ 90, counted in code points', () => {
    for (const g of AD_GROUPS) {
      expect(g.headlines).toHaveLength(RSA_LIMITS.headlines);
      expect(g.descriptions).toHaveLength(RSA_LIMITS.descriptions);
      for (const h of g.headlines) expect([...h].length, h).toBeLessThanOrEqual(30);
      for (const d of g.descriptions) expect([...d].length, d).toBeLessThanOrEqual(90);
    }
    expect(lengthProblems()).toEqual([]);
  });

  it('every visible text is MSA, with Western digits and only the owner\'s facts', () => {
    expect(languageProblems()).toEqual([]);
  });

  it('the lint and the claims guard catch what they must', () => {
    const t = (text: string, lang: 'ar' | 'en' = 'ar') => textProblems({ where: 't', lang, text });
    expect(t('جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع')).toEqual([]);
    expect(t('عشان تبعت الرسالة')).not.toEqual([]);
    expect(t('أفضل برنامج سنتر')).toHaveLength(2);
    expect(t('وفّر 30% من وقتك')).not.toEqual([]);
    expect(t('١٤ يومًا مجانًا')).not.toEqual([]);
    expect(t('Trusted by thousands of centers', 'en')).not.toEqual([]);
    expect(t('اضافة طالب')).not.toEqual([]);
  });

  // Phase 10 (S7): «التعلّم»'s protection only in the owner's approved P2 words (claims.md), never DRM or «cannot be recorded»
  it('the protection guard takes only the approved P2 lines, and they are claims.md\'s', () => {
    const t = (text: string, lang: 'ar' | 'en' = 'ar') => textProblems({ where: 't', lang, text });
    expect(claimsFile()).toEqual([]);
    expect(t('فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو.')).toEqual([]);
    expect(t('ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة')).toEqual([]);
    expect(t('Encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices', 'en')).toEqual([]);
    expect(t('فيديوهات مشفّرة تمامًا')).not.toEqual([]);
    expect(t('علامة مائية باسم الطالب')).not.toEqual([]);
    expect(t('حماية DRM لفيديوهاتك')).not.toEqual([]);
    expect(t('لا يمكن تسجيل الفيديو')).not.toEqual([]);
    expect(t('Videos cannot be recorded', 'en')).not.toEqual([]);
  });

  it('the prices are the shared data\'s (PHASE10_LAUNCH_PRICES), never typed', () => {
    const egp = (n: number) => n.toLocaleString('en-US');
    expect(PRICE.basic.month).toBe(egp(PHASE10_LAUNCH_PRICES.standard.month));
    expect(PRICE.learning.month).toBe(egp(PHASE10_LAUNCH_PRICES.learning.month));
    expect(PRICE.pack.month).toBe(egp(PHASE10_LAUNCH_PRICES.learning_storage_5gb.month));
    expect(COMMON.price.ar).toContain(`${PRICE.basic.month} ج.م`);
    expect(LEARN_PRICE.chip.ar).toContain(`${PRICE.learning.month} ج.م`);
    expect(LEARN_PRICE.end.ar).toContain(`${PRICE.pack.month} ج.م`);
    // a number that is no price of the shared data is refused
    expect(t2('باقة التعلّم 1,690 ج.م شهريًا')).not.toEqual([]);
  });

  it('every ready URL follows the UTM convention', () => {
    expect(utmProblems()).toEqual([]);
    expect(CAMPAIGN_RE.test(campaignName('leads', 'owners', '202611'))).toBe(true);
    expect(CAMPAIGN_RE.test('leads_owners_202611')).toBe(false);
    expect(CONTENT_RE.test('wa-v15_1x1_v1')).toBe(true);
    expect(CONTENT_RE.test('wa_v15')).toBe(false);
    expect(nextMonth('202612')).toBe('202701');
  });

  it('no negative keyword blocks a keyword; no duplicate', () => {
    expect(keywordProblems()).toEqual([]);
  });

  it('the plan stays under 15,000 EGP a month, every phase at 100%', () => {
    expect(budgetProblems()).toEqual([]);
  });

  it('docs/campaigns/*.csv parse and equal what docs.ts generates', () => {
    expect(csvProblems()).toEqual([]);
    const csv = toCsv(['a', 'b'], [['x, "y"', 'line\nbreak'], ['عربي', 1]]);
    expect(parseCsv(csv)).toEqual([['a', 'b'], ['x, "y"', 'line\nbreak'], ['عربي', '1']]);
    expect(() => parseCsv('a,"b\n')).toThrow();
  });

  // Phase 11 (K): the full kit with music, the tour
  it('every concept has a 15 s and a 30 s storyboard in Arabic and English, and every video its music', () => {
    expect(storyboardProblems()).toEqual([]);
    for (const lang of ['ar', 'en'] as const) expect(videoConcepts(lang)).toEqual(CONCEPTS.map((c) => c.id));
    expect(X264).not.toContain('-an');
    // each concept on one of the three ad tracks from its own offset
    const slots = Object.values(AD_BEDS).map((b) => `${b.role}#${b.slot}`);
    expect(new Set(slots).size).toBe(CONCEPTS.length);
    expect(Object.keys(AD_BEDS).sort()).toEqual(CONCEPTS.map((c) => c.id).sort());
  });

  it('the music record names the library, the licence (with its snapshot) and every track with its sha256', () => {
    expect(musicProblems(false)).toEqual([]);
    const rec = musicRecord();
    expect(rec.tracks.map((t) => t.role).sort()).toEqual(['ads-a', 'ads-b', 'ads-c', 'tour']);
    expect(rec.licence.allows).toMatch(/ads/);
    for (const t of rec.tracks) expect(t.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the ads land on the fixed pages and the live feature pages of the CMS seed, never the «قريبًا» desktop page', () => {
    expect(featureSlugs()).toContain('marks');
    expect(featureSlugs()).not.toContain('desktop');
    for (const s of featureSlugs()) { expect(ALLOWED_PATHS.has(`/features/${s}`)).toBe(true); expect(ALLOWED_PATHS.has(`/en/features/${s}`)).toBe(true); }
    expect(ALLOWED_PATHS.has('/features/desktop')).toBe(false);
    expect(ALLOWED_PATHS.has('/features/nope')).toBe(false);
  });

  it('«التعلّم» is named only with «باقة التعلّم»', () => {
    expect(t2('التعلّم في بوابة مركزك')).not.toEqual([]);
    expect(t2('في باقة التعلّم: مقررات ودروس واختبارات إلكترونية في بوابة المركز')).toEqual([]);
  });

  it('the tour: the deck holds the contract\'s 16 chapters (182 s), the storyboard shows every caption, the SRT follows it', () => {
    expect(tourDeckProblems()).toEqual([]);
    expect(tourStoryboardProblems()).toEqual([]);
    const deck = tourDeck();
    expect(deck.map((c) => c.seconds)).toEqual([...TOUR_PLAN]);
    expect(TOUR.reduce((a, c) => a + c.scenes.reduce((x, s) => x + s.dur, 0), 0)).toBe(182);
    // chapter 12 «في باقة التعلّم», protection in the P2 lines only; chapter 14's prices are the shared data's
    expect(deck[12]!.caps[0]!.ar).toContain('في باقة التعلّم');
    expect(deck[14]!.caps.map((c) => c.ar).join(' ')).toContain(`${PRICE.basic.month} ج.م`);
    for (const lang of ['ar', 'en'] as const) {
      const cues = srtOf(lang).trim().split(/\n\n/);
      const times = cues.map((c) => c.split('\n')[1]!);
      expect(times.every((x) => /^\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}$/.test(x))).toBe(true);
      expect(times.at(-1)! < '00:03:02,001').toBe(true);
      expect(cues.length).toBe(deck.reduce((a, c) => a + (c.n === 0 || c.n === 15 ? 1 : c.caps.length), 0));
    }
  });
});
