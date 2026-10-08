import { toLatinDigits } from './digits.js';

/**
 * Arabic search normalization. MUST stay identical to the SQL function `ecms_norm(text)`
 * (apps/api/drizzle/tenant/0000_*.sql):
 *  - strip tashkeel (U+064B..U+065F, U+0670) and tatweel (U+0640)
 *  - fold أ إ آ ٱ → ا ; ى → ي ; ة → ه ; ؤ → و ; ئ → ي
 *  - Arabic-Indic / Persian digits → ASCII
 *  - lower-case (Latin)
 */
export function normalizeArabic(input: string | null | undefined): string {
  if (input == null) return '';
  let s = String(input).replace(/[ً-ٰٟـ]/g, '');
  s = s
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
  return toLatinDigits(s).toLowerCase();
}

/** Clean a person name for storage: trim, collapse spaces, remove tatweel. Hamza is preserved. */
export function cleanName(input: string): string {
  return input.replace(/ـ/g, '').replace(/\s+/g, ' ').trim();
}

/** First words that never stand alone as a given name: «عبد الرحمن», «أبو بكر», «أم كلثوم». */
const NAME_PREFIXES = new Set(['عبد', 'ابو', 'أبو', 'أبي', 'ابي', 'أم', 'ام']);
/** Second words that complete a compound given name: «نور الدين», «زين العابدين», «فتح الله». */
const NAME_SUFFIXES = new Set(['الدين', 'العابدين', 'الله', 'الإسلام', 'الاسلام']);

/**
 * The given name of a full Arabic name (the kiosk greeting «أهلًا يوسف»): the first word, or the first two when they
 * form one name — a prefix («عبد الرحمن», «أبو بكر») or a completing word («نور الدين», «فتح الله»). As written
 * (hamza kept), tatweel and extra spaces removed. '' for an empty name.
 */
export function firstNameAr(fullName: string | null | undefined): string {
  const words = cleanName(fullName ?? '').split(' ').filter(Boolean);
  const [first, second] = words;
  if (!first) return '';
  if (second && (NAME_PREFIXES.has(first) || NAME_SUFFIXES.has(second))) return `${first} ${second}`;
  return first;
}

/** Normalize an import header / label for fuzzy matching. */
export function normalizeHeader(input: string): string {
  return normalizeArabic(input)
    .replace(/[\s_\-.:/\\()[\]{}*#،,]+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => (w.startsWith('ال') && w.length > 3 ? w.slice(2) : w))
    .join(' ');
}

/** Escape LIKE wildcards. */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}
