/**
 * The campaign kit's copy gates (docs/CAMPAIGNS.md §12, scripts/campaign/check.ts) in the suite: the Google RSA counts
 * and every platform limit, the MSA lint and the claims guard over every visible text, the UTM convention of every
 * ready URL, the keywords against the negatives, the budget under the owner's ceiling, and docs/campaigns/*.csv +
 * the generated blocks of docs/CAMPAIGNS.md equal to what scripts/campaign/docs.ts generates. (The rendered kit's
 * specs are checked by `check.ts --kit` in scripts/campaign/run.sh: the binaries are not in git.)
 */
import { describe, expect, it } from 'vitest';
import { AD_GROUPS, CAMPAIGN_RE, CONTENT_RE, RSA_LIMITS, campaignName, nextMonth } from '../campaign/copy';
import { budgetProblems, csvProblems, keywordProblems, languageProblems, lengthProblems, textProblems, utmProblems } from '../campaign/check';
import { parseCsv, toCsv } from '../campaign/docs';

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
