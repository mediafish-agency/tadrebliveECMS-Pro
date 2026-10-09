/**
 * «رابط مركزك»: a slug suggested from the center's name (pure; unit-tested in slug-suggest.spec.ts). The English name
 * wins when there is one; otherwise the Arabic name is transliterated the way Egyptian centers spell themselves in
 * Latin letters (ج = g, «ال» = al, «النور» → alnour, «الشروق» → alsharouq). Arabic script has no short vowels, so the
 * result is a suggestion the owner can edit; the live check (GET API.saas.signup.slug) has the last word.
 */
import { RESERVED_SLUGS, SLUG_RE, normalizeArabic, toLatinDigits } from '@ecms/shared';
import { slugify } from '../../core/forms/eg-validators';

/** SLUG_RE: 3–31 characters. */
const SLUG_MAX = 31;
const SLUG_MIN = 3;

/** Words every center name has: dropped from the suggestion unless nothing else is left (normalized spelling). */
const AR_GENERIC = new Set(
  ['مركز', 'المركز', 'مراكز', 'سنتر', 'السنتر', 'اكاديميه', 'الاكاديميه', 'التعليمي', 'التعليميه', 'تعليمي', 'تعليميه', 'للتعليم',
    'دروس', 'للدروس', 'الدروس', 'الخصوصيه', 'خصوصيه', 'لتعليم', 'و'].map(normalizeArabic),
);
const EN_GENERIC = new Set(['center', 'centre', 'centers', 'education', 'educational', 'academy', 'tutoring', 'lessons', 'for', 'the', 'of', 'and']);

/** One Arabic letter → Latin. `ي` and `و` are decided by their neighbours (below); hamza on its own is silent. */
const LETTERS: Record<string, string> = {
  'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ٱ': 'a', 'ء': '', 'ؤ': 'o', 'ئ': 'e',
  'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'g', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z',
  'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'q',
  'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'ة': 'a', 'ى': 'a',
};
const VOWEL_LETTERS = new Set(['ا', 'أ', 'إ', 'آ', 'ٱ', 'ى', 'ة', 'ع']);
const TASHKEEL = /[ً-ٰٟـ]/g;

interface Sound { s: string; vowel: boolean }

/** The sounds of one Arabic word (no article). */
function sounds(word: string): Sound[] {
  const chars = [...word];
  const out: Sound[] = [];
  chars.forEach((c, i) => {
    const prevVowel = out.length === 0 ? null : out[out.length - 1]!.vowel;
    const next = chars[i + 1];
    const nextVowel = next !== undefined && (VOWEL_LETTERS.has(next) || next === 'و' || next === 'ي');
    if (c === 'و') {
      // a consonant at the start, between vowels or before a vowel (الصفوة → safwa, الأوائل → awael); a long «ou» after a consonant (نور → nour)
      if (out.length === 0 || prevVowel || nextVowel) out.push({ s: 'w', vowel: false });
      else out.push({ s: 'ou', vowel: true });
    } else if (c === 'ي') {
      // «y» at the start, after a vowel or before one (أكاديمية → akadimiya); a long «i» after a consonant (سمير → samir)
      if (out.length === 0 || prevVowel || nextVowel) out.push({ s: 'y', vowel: false });
      else out.push({ s: 'i', vowel: true });
    } else if (/[0-9]/.test(c)) {
      out.push({ s: c, vowel: true });
    } else {
      const s = LETTERS[c];
      if (s === undefined) return; // anything else (Latin is handled by the caller, punctuation) is dropped
      if (s) out.push({ s, vowel: s === 'a' || s === 'e' || s === 'o' });
    }
  });
  return out;
}

/**
 * Arabic has no written short vowels: put an «a» between two consonants at the start of a word and at its end, the
 * two places a reader most expects one (محمود → mahmoud, أحمد → ahmad, الشروق → alsharouq).
 */
function voweled(ss: Sound[]): string {
  const out = ss.map((x) => x.s);
  const n = ss.length;
  if (n >= 3 && !ss[n - 1]!.vowel && !ss[n - 2]!.vowel) out.splice(n - 1, 0, 'a');
  if (n >= 2 && !ss[0]!.vowel && !ss[1]!.vowel) out.splice(1, 0, 'a');
  return out.join('');
}

/** One Arabic word → Latin letters (the article «ال» / «لل» becomes «al» / «lil»). */
export function transliterateWord(word: string): string {
  let w = word.replace(TASHKEEL, '');
  let prefix = '';
  if (/^لل./.test(w) && w.length > 3) { prefix = 'lil'; w = w.slice(2); }
  else if (/^ال./.test(w) && w.length > 2) { prefix = 'al'; w = w.slice(2); }
  return prefix + voweled(sounds(w));
}

/** A whole Arabic name → Latin words (dots, titles like «د.» and punctuation dropped). */
export function transliterateAr(text: string): string[] {
  return toLatinDigits(text)
    .replace(TASHKEEL, '')
    .split(/[\s\-_.,،/\\()«»"']+/)
    .filter((w) => w && !/^[دأم]$/.test(w)) // «د.» «أ.» «م.» (titles)
    .map((w) => (/[؀-ۿ]/.test(w) ? transliterateWord(w) : w.toLowerCase().replace(/[^a-z0-9]/g, '')))
    .filter(Boolean);
}

/** Join words into a slug of at most 31 characters, cut at a word boundary; '' when nothing usable is left. */
function joinSlug(words: string[]): string {
  let slug = '';
  for (const w of words) {
    const next = slug ? `${slug}-${w}` : w;
    if (next.length > SLUG_MAX) break;
    slug = next;
  }
  if (!slug && words[0]) slug = words[0].slice(0, SLUG_MAX);
  slug = slug.replace(/^[^a-z]+/, '').replace(/-+$/, '');
  if (slug && slug.length < SLUG_MIN) slug = `${slug}-center`;
  return SLUG_RE.test(slug) ? slug : '';
}

/** Drop the generic words, unless the name is nothing but generic words. */
function distinctive(words: string[], isGeneric: (w: string) => boolean): string[] {
  const kept = words.filter((w) => !isGeneric(w));
  return kept.length ? kept : words;
}

/**
 * The suggested slug: from the English name when given («Al Nour Education Center» → al-nour), else from the Arabic
 * name («مركز النور التعليمي» → alnour, «مركز د. أحمد سمير» → ahmad-samir). '' when the name gives nothing usable.
 */
export function suggestSlug(nameAr: string | null | undefined, nameEn?: string | null): string {
  const en = (nameEn ?? '').trim();
  if (en) {
    const words = slugify(en).split('-').filter(Boolean);
    const slug = joinSlug(distinctive(words, (w) => EN_GENERIC.has(w)));
    if (slug) return slug;
  }
  const arWords = (nameAr ?? '').trim().split(/\s+/).filter(Boolean);
  const kept = distinctive(arWords, (w) => AR_GENERIC.has(normalizeArabic(w).replace(/[.،,]/g, '')));
  return joinSlug(transliterateAr(kept.join(' ')));
}

/** Why a slug cannot be used, decided without asking the server (shape and the reserved list). */
export function localSlugProblem(slug: string): 'slug_invalid' | 'slug_reserved' | null {
  if (!SLUG_RE.test(slug)) return 'slug_invalid';
  return (RESERVED_SLUGS as readonly string[]).includes(slug) ? 'slug_reserved' : null;
}

/**
 * Other slugs to offer when the chosen one is taken or reserved («اقتراح: …»): with the governorate, then with a
 * number. Only well-formed, unreserved candidates, at most `max`.
 */
export function slugAlternatives(base: string, governorate?: string | null, max = 3): string[] {
  const root = base.replace(/-?\d+$/, '').slice(0, SLUG_MAX - 3).replace(/-+$/, '') || base;
  const gov = (governorate ?? '').replace(/_/g, '-');
  const out: string[] = [];
  const add = (s: string) => {
    if (s !== base && !out.includes(s) && localSlugProblem(s) === null) out.push(s);
  };
  if (gov) add(`${root}-${gov}`.slice(0, SLUG_MAX).replace(/-+$/, ''));
  for (let i = 2; out.length < max && i < 10; i++) add(`${root}${i}`);
  return out.slice(0, max);
}
