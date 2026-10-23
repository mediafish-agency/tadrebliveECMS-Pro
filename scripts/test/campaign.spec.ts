/**
 * The campaign kit's copy gates (docs/CAMPAIGNS.md §12, scripts/campaign/check.ts) in the suite: the Google RSA counts
 * and every platform limit, the MSA lint and the claims guard over every visible text, the UTM convention of every
 * ready URL, the keywords against the negatives, the budget under the owner's ceiling, and docs/campaigns/*.csv +
 * the generated blocks of docs/CAMPAIGNS.md equal to what scripts/campaign/docs.ts generates. (The rendered kit's
 * specs are checked by `check.ts --kit` in scripts/campaign/run.sh: the binaries are not in git.)
 */
import { describe, expect, it } from 'vitest';
import { AD_GROUPS, CAMPAIGN_RE, CONTENT_RE, RSA_LIMITS, campaignName, nextMonth } from '../campaign/copy';
import { budgetProblems, claimsFile, csvProblems, keywordProblems, languageProblems, lengthProblems, textProblems, utmProblems } from '../campaign/check';
import { COMMON, LEARN_PRICE } from '../campaign/kit';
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
});
