/** The signup wizard's slug suggestion (docs/SAAS-DESIGN.md §5.4 step 3): valid, not reserved, readable. */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, SLUG_RE } from '@ecms/shared';
import { slugCandidates, suggestSlug } from '../../src/commerce/signup/slug.js';
import { slugProblem } from '../../src/platform/validation.js';

describe('slug suggestion', () => {
  it('prefers the English name, else transliterates the Arabic one (Egyptian conventions)', () => {
    expect(suggestSlug('مركز النور', 'Al Nour Center')).toBe('al-nour');
    expect(suggestSlug('مركز النور')).toBe('alnor');
    expect(suggestSlug('أكاديمية جمال للغات')).toBe('akadimia-gmal-llghat');
    expect(suggestSlug('سنتر القمة التعليمي')).toBe('alkma-altalimi');
  });

  it('every candidate is a valid, unreserved slug of at most 31 characters', () => {
    const names: [string, string | null][] = [
      ['مركز النور', null], ['Center', 'Center'], ['ب', null], ['١٢٣ مركز', null], ['مركز الأمل للدروس الخصوصية والمراجعات النهائية', null],
      ['x', 'Pricing'], ['مركز', 'Admin'], ['مركز «المستقبل»', '  The Future -- Academy!! '],
    ];
    for (const [ar, en] of names) {
      const list = slugCandidates(ar, en);
      expect(list.length, ar).toBeGreaterThan(0);
      for (const s of list) {
        expect(SLUG_RE.test(s), s).toBe(true);
        expect(s.length).toBeLessThanOrEqual(31);
        expect(slugProblem(s), s).toBeNull();
        expect(RESERVED_SLUGS).not.toContain(s);
      }
    }
  });

  it('offers numbered alternatives and never returns a reserved word', () => {
    const list = slugCandidates('مركز النور');
    expect(list[0]).toBe('alnor');
    expect(list).toContain('alnor-2');
    expect(slugCandidates('x', 'Pricing')[0]).not.toBe('pricing');
    expect(suggestSlug('ب')).toMatch(/^[a-z][a-z0-9-]{2,30}$/);
  });
});
