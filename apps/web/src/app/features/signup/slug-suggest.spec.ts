import '@angular/compiler'; // JIT for the partially compiled Angular packages (eg-validators imports @angular/forms types only)
import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, SLUG_RE } from '@ecms/shared';
import { localSlugProblem, slugAlternatives, suggestSlug, transliterateAr, transliterateWord } from './slug-suggest';

describe('transliterateWord: Arabic → Latin the way Egyptian centers spell themselves', () => {
  it.each([
    ['النور', 'alnour'],
    ['الشروق', 'alshorouk'], // listed (also a city): as Egyptians write it
    ['التفوق', 'altafouq'],
    ['الصفوة', 'alsafwa'],
    ['الأوائل', 'alawael'],
    ['محمود', 'mahmoud'],
    ['أحمد', 'ahmed'],
    ['سمير', 'samir'],
    ['إبراهيم', 'ibrahim'],
    ['الرحاب', 'alrahab'], // not listed: the letter rules
    ['الفاروق', 'alfarouk'], // listed without the article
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
    expect(transliterateAr('مركز د. أحمد سمير')).toEqual(['markaz', 'ahmed', 'samir']);
    expect(transliterateAr('أكاديمية 2000')).toEqual(['akadimya', '2000']);
    expect(transliterateAr('Smart مركز')).toEqual(['smart', 'markaz']);
    expect(transliterateAr('٢٠٢٦')).toEqual(['2026']);
  });
});

describe('suggestSlug', () => {
  it('drops the words every center has («مركز», «التعليمي»…) and keeps what is distinctive', () => {
    expect(suggestSlug('مركز الصفوة التعليمي')).toBe('alsafwa');
    expect(suggestSlug('مركز د. أحمد سمير')).toBe('ahmed-samir');
    expect(suggestSlug('أكاديمية الشروق')).toBe('alshorouk');
    expect(suggestSlug('سنتر التفوق للدروس الخصوصية')).toBe('altafouq');
  });

  it('keeps the generic words when nothing else is left', () => {
    expect(suggestSlug('المركز التعليمي')).toBe('almarkaz-altalimi');
  });

  it('prefers the English name, without the generic words', () => {
    expect(suggestSlug('مركز النور التعليمي', 'Al Nour Education Center')).toBe('al-nour');
    expect(suggestSlug('مركز النور', 'Smart Academy')).toBe('smart');
    expect(suggestSlug('مركز الأوائل', '  ')).toBe('alawael'); // blank English → the Arabic name
  });

  it('always returns a slug the API accepts (SLUG_RE), or nothing', () => {
    for (const name of ['مركز النور التعليمي', 'مركز 2000', 'م', 'مركز الأوائل والمتفوقين للثانوية العامة والأزهرية', 'أ', '٢٠٢٦', '']) {
      const s = suggestSlug(name);
      expect(s === '' || SLUG_RE.test(s), `${name} → ${s}`).toBe(true);
    }
    expect(suggestSlug('مركز 2000')).toBe('center-2000'); // a slug starts with a letter
    expect(suggestSlug('')).toBe('');
  });

  it('stays within 31 characters, cut at a word boundary', () => {
    const s = suggestSlug('مركز الأوائل والمتفوقين للثانوية العامة والأزهرية');
    expect(s.length).toBeLessThanOrEqual(31);
    expect(s).not.toMatch(/-$/);
    expect(s.startsWith('alawael-')).toBe(true);
  });

  it('the names, titles and places Egyptian center names are made of, spelled the way Egyptians write them', () => {
    expect(suggestSlug('سنتر مستر محمد عبد الحليم')).toBe('mohamed-abdelhalim');
    expect(suggestSlug('مركز الأستاذ عمرو خالد')).toBe('amr-khaled');
    expect(suggestSlug('مركز مصطفى كامل')).toBe('mostafa-kamel');
    expect(suggestSlug('مركز ابن سينا')).toBe('ibn-sina');
    expect(suggestSlug('مركز عين شمس التعليمي')).toBe('ain-shams');
    expect(suggestSlug('سنتر جيل المستقبل')).toBe('geel-almostaqbal');
    expect(suggestSlug('مركز علي بن أبي طالب')).toBe('ali-bin-abi-talab');
    expect(suggestSlug('مركز يوسف')).toBe('youssef');
    expect(suggestSlug('مركز عبد الله')).toBe('abdallah');
    expect(suggestSlug('مركز عبد الرحمن')).toBe('abdelrahman');
    expect(suggestSlug('مركز الإسكندرية للغات')).toBe('alex-lillughat');
    expect(suggestSlug('سنتر مسيو')).toBe('center-mesio'); // only generic words and a title: all kept
  });

  it('a reserved suggestion gets «-center» (the copy deck\'s own example «مركز النور التعليمي» is the reserved alnour)', () => {
    expect(suggestSlug('مركز النور التعليمي')).toBe('alnour-center');
    expect(suggestSlug('مركز النور', 'Alnour')).toBe('alnour-center');
    expect(localSlugProblem(suggestSlug('مركز النور التعليمي'))).toBeNull();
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
