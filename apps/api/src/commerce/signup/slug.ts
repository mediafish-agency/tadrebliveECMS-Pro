/**
 * The center address «رابط المركز» of the signup wizard (docs/SAAS-DESIGN.md §5.4 step 3):
 *  - suggestSlug() / slugCandidates(): a slug from the English name, else a transliteration of the Arabic one
 *    (Egyptian conventions: ج → g, ق → k, ة → a; «مركز» / «سنتر» / «center» dropped), within SLUG_RE;
 *  - the shape and reserved-word rules are platform/validation.ts slugProblem() (the console's own);
 *  - availability (slug-availability in signup.service.ts): not a center's slug or primary domain, and not held by
 *    another open signup whose 30-minute reservation is still running (assisted signups awaiting approval hold theirs).
 */
import { SLUG_RE } from '@ecms/shared';
import { slugProblem } from '../../platform/validation.js';

const AR_LATIN: Record<string, string> = {
  'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ٱ': 'a', 'ء': '', 'ؤ': 'o', 'ئ': 'e', 'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'g', 'ح': 'h', 'خ': 'kh',
  'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f',
  'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'ة': 'a', 'ى': 'a', 'پ': 'p', 'چ': 'ch', 'ڤ': 'v', 'گ': 'g',
};
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
/** Words every center name carries: dropped from the suggestion (when something else is left). */
const FILLER = new Set(['مركز', 'سنتر', 'المركز', 'center', 'centre', 'centers', 'the']);
const MAX_LEN = 31;

/** One Arabic word in Latin letters: و / ي are consonants at the start of a word, vowels inside it. */
function transliterateWord(word: string): string {
  let out = '';
  [...word].forEach((ch, i) => {
    if (ch === 'و') out += i === 0 ? 'w' : 'o';
    else if (ch === 'ي') out += i === 0 ? 'y' : 'i';
    else if (AR_DIGITS.includes(ch)) out += String(AR_DIGITS.indexOf(ch));
    else if (ch in AR_LATIN) out += AR_LATIN[ch]!;
    else if (/[a-z0-9]/i.test(ch)) out += ch.toLowerCase();
    // harakat, tatweel and anything else: dropped
  });
  return out;
}

/** Latin words of a name (Arabic transliterated), lower case, filler words dropped when others remain. */
function words(name: string): string[] {
  const raw = name.normalize('NFKC').split(/[\s\-_.,،/\\|()«»"']+/).filter(Boolean);
  const kept = raw.filter((w) => !FILLER.has(w.toLowerCase()));
  return (kept.length ? kept : raw).map(transliterateWord).map((w) => w.replace(/[^a-z0-9]/g, '')).filter(Boolean);
}

/** A slug-shaped string from words: joined with '-', starts with a letter, at most 31 characters. */
function fromWords(ws: string[]): string {
  let s = ws.join('-').replace(/-+/g, '-').replace(/^[^a-z]+/, '');
  if (s.length > MAX_LEN) s = s.slice(0, MAX_LEN);
  return s.replace(/-+$/, '');
}

/** Candidate slugs for a center name, best first, all valid and not reserved (never empty). */
export function slugCandidates(nameAr: string, nameEn?: string | null): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    if (s.length >= 3 && SLUG_RE.test(s) && slugProblem(s) === null && !out.includes(s)) out.push(s);
  };
  for (const name of [nameEn, nameAr]) {
    if (!name?.trim()) continue;
    const ws = words(name);
    add(fromWords(ws));
    if (ws.length > 1) add(fromWords(ws.slice(0, 2)));
    add(ws.join('').slice(0, MAX_LEN));
  }
  const base = out[0] ?? 'center';
  for (let n = 2; out.length < 6 && n < 100; n++) add(`${base.slice(0, MAX_LEN - String(n).length - 1)}-${n}`);
  if (!out.length) add('my-center');
  return out;
}

export const suggestSlug = (nameAr: string, nameEn?: string | null): string => slugCandidates(nameAr, nameEn)[0]!;
