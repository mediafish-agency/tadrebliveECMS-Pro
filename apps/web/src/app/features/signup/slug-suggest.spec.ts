import '@angular/compiler'; // JIT for the partially compiled Angular packages (eg-validators imports @angular/forms types only)
import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, SLUG_RE } from '@ecms/shared';
import { localSlugProblem, slugAlternatives, suggestSlug, transliterateAr, transliterateWord } from './slug-suggest';

describe('transliterateWord: Arabic → Latin the way Egyptian centers spell themselves', () => {
  it.each([
    ['النور', 'alnour'],
    ['الشروق', 'alsharouq'],
    ['التفوق', 'altafouq'],
    ['الصفوة', 'alsafwa'],
    ['الأوائل', 'alawael'],
    ['محمود', 'mahmoud'],
    ['أحمد', 'ahmad'],
    ['سمير', 'samir'],
    ['إبراهيم', 'ebrahim'],
    ['جمال', 'gamal'], // ج = g in Egypt
    ['عبدالله', 'abdallah'],
    ['للتفوق', 'liltafouq'],
  ])('%s → %s', (ar, latin) => {
    expect(transliterateWord(ar)).toBe(latin);
  });

  it('ignores tashkeel and tatweel', () => {
    expect(transliterateWord('النُّور')).toBe('alnour');
    expect(transliterateWord('النـــور')).toBe('alnour');
  });
});

describe('transliterateAr: whole names', () => {
  it('splits words, drops titles and punctuation, keeps Latin words and digits', () => {
    expect(transliterateAr('مركز د. أحمد سمير')).toEqual(['markaz', 'ahmad', 'samir']);
    expect(transliterateAr('أكاديمية 2000')).toEqual(['akadimya', '2000']);
    expect(transliterateAr('Smart مركز')).toEqual(['smart', 'markaz']);
    expect(transliterateAr('٢٠٢٦')).toEqual(['2026']);
  });
});

describe('suggestSlug', () => {
  it('drops the words every center has («مركز», «التعليمي»…) and keeps what is distinctive', () => {
    expect(suggestSlug('مركز النور التعليمي')).toBe('alnour');
    expect(suggestSlug('مركز د. أحمد سمير')).toBe('ahmad-samir');
    expect(suggestSlug('أكاديمية الشروق')).toBe('alsharouq');
    expect(suggestSlug('سنتر التفوق للدروس الخصوصية')).toBe('altafouq');
  });

  it('keeps the generic words when nothing else is left', () => {
    expect(suggestSlug('المركز التعليمي')).toBe('almarkaz-altalimi');
  });

  it('prefers the English name, without the generic words', () => {
    expect(suggestSlug('مركز النور التعليمي', 'Al Nour Education Center')).toBe('al-nour');
    expect(suggestSlug('مركز النور', 'Smart Academy')).toBe('smart');
    expect(suggestSlug('مركز النور', '  ')).toBe('alnour'); // blank English → the Arabic name
  });

  it('always returns a slug the API accepts (SLUG_RE), or nothing', () => {
    for (const name of ['مركز النور التعليمي', 'مركز 2000', 'م', 'مركز الأوائل والمتفوقين للثانوية العامة والأزهرية', 'أ', '٢٠٢٦', '']) {
      const s = suggestSlug(name);
      expect(s === '' || SLUG_RE.test(s), `${name} → ${s}`).toBe(true);
    }
    expect(suggestSlug('مركز 2000')).toBe('');
    expect(suggestSlug('')).toBe('');
  });

  it('stays within 31 characters, cut at a word boundary', () => {
    const s = suggestSlug('مركز الأوائل والمتفوقين للثانوية العامة والأزهرية');
    expect(s.length).toBeLessThanOrEqual(31);
    expect(s).not.toMatch(/-$/);
    expect(s.startsWith('alawael-')).toBe(true);
  });

  it('pads a too-short result', () => {
    expect(suggestSlug('', 'Go')).toBe('go-center');
  });
});

describe('localSlugProblem / slugAlternatives', () => {
  it('shape and reserved words are decided without the server', () => {
    expect(localSlugProblem('alnour')).toBe('slug_reserved'); // the public site's example center
    expect(localSlugProblem('signup')).toBe('slug_reserved');
    expect(localSlugProblem('ab')).toBe('slug_invalid');
    expect(localSlugProblem('1abc')).toBe('slug_invalid');
    expect(localSlugProblem('Abc')).toBe('slug_invalid');
    expect(localSlugProblem('al-nour')).toBeNull();
  });

  it('offers the governorate first, then numbers; never reserved or malformed ones', () => {
    expect(slugAlternatives('alnour', 'giza')).toEqual(['alnour-giza', 'alnour2', 'alnour3']);
    expect(slugAlternatives('alnour', 'port_said', 2)).toEqual(['alnour-port-said', 'alnour2']);
    expect(slugAlternatives('alnour2', null)).toEqual(['alnour3', 'alnour4', 'alnour5']); // no «alnour22»
    for (const alt of slugAlternatives('a'.repeat(31), 'kafr_el_sheikh')) {
      expect(SLUG_RE.test(alt), alt).toBe(true);
      expect((RESERVED_SLUGS as readonly string[]).includes(alt)).toBe(false);
    }
  });
});
