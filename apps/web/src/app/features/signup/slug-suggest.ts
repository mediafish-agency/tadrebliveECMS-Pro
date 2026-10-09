/**
 * «رابط مركزك»: a slug suggested from the center's name (pure; unit-tested in slug-suggest.spec.ts). The English name
 * wins when there is one; otherwise the Arabic name is transliterated the way Egyptian centers spell themselves in
 * Latin letters (ج = g, «ال» = al, «النور» → alnour). Arabic script has no short vowels, so the letter rules guess
 * them; the names, titles and places a center name is most often made of are spelled from a list instead, the way
 * Egyptians write them («محمد» → mohamed, «عبد الحليم» → abdelhalim, «عين شمس» → ain-shams; «مستر» / «الأستاذ» are
 * titles, dropped like «مركز»). The result is a suggestion the owner can edit; the live check (GET
 * API.saas.signup.slug) has the last word.
 */
import { RESERVED_SLUGS, SLUG_RE, normalizeArabic, toLatinDigits } from '@ecms/shared';
import { slugify } from '../../core/forms/eg-validators';

/** SLUG_RE: 3–31 characters. */
const SLUG_MAX = 31;
const SLUG_MIN = 3;

/** Words every center name has: dropped from the suggestion unless nothing else is left (normalized spelling). */
const AR_GENERIC = new Set(
  ['مركز', 'المركز', 'مراكز', 'سنتر', 'السنتر', 'اكاديميه', 'الاكاديميه', 'التعليمي', 'التعليميه', 'تعليمي', 'تعليميه', 'للتعليم',
    'دروس', 'للدروس', 'الدروس', 'الخصوصيه', 'خصوصيه', 'لتعليم', 'و',
    // the teacher's title in front of a name («سنتر مستر محمد», «مركز الأستاذ عمرو خالد», «مركز د. أحمد»)
    'مستر', 'مس', 'ميس', 'مسيو', 'استاذ', 'الاستاذ', 'استاذه', 'الاستاذه', 'دكتور', 'الدكتور', 'دكتوره', 'الدكتوره', 'مهندس', 'المهندس',
    'الشيخ', 'شيخ', 'كابتن', 'الكابتن'].map(normalizeArabic),
);

/**
 * Words whose Latin spelling Egyptians agree on and the letter rules would get wrong (no short vowels): first names,
 * the commonest center words and places. Keys are normalizeArabic() spellings (ة → ه, أ/إ/آ → ا, ى → ي); a key without
 * the article also serves the word with it («الفاروق» → alfarouk).
 */
const AR_WORDS: Record<string, string> = Object.fromEntries(Object.entries({
  // first names
  'محمد': 'mohamed', 'محمود': 'mahmoud', 'أحمد': 'ahmed', 'مصطفى': 'mostafa', 'علي': 'ali', 'عمر': 'omar', 'عمرو': 'amr', 'خالد': 'khaled',
  'يوسف': 'youssef', 'إبراهيم': 'ibrahim', 'إسماعيل': 'ismail', 'حسن': 'hassan', 'حسين': 'hussein', 'حسام': 'hossam', 'حسني': 'hosny',
  'سمير': 'samir', 'كريم': 'karim', 'طارق': 'tarek', 'هشام': 'hesham', 'وليد': 'walid', 'ياسر': 'yasser', 'سامح': 'sameh', 'شريف': 'sherif',
  'عادل': 'adel', 'أشرف': 'ashraf', 'إسلام': 'eslam', 'السيد': 'elsayed', 'سيد': 'sayed', 'عصام': 'essam', 'عماد': 'emad', 'أيمن': 'ayman',
  'إيهاب': 'ehab', 'تامر': 'tamer', 'هاني': 'hany', 'رامي': 'ramy', 'مينا': 'mina', 'جرجس': 'gerges', 'ماجد': 'maged', 'مجدي': 'magdy',
  'فتحي': 'fathy', 'صلاح': 'salah', 'جمال': 'gamal', 'كمال': 'kamal', 'كامل': 'kamel', 'منصور': 'mansour', 'نبيل': 'nabil', 'عاطف': 'atef',
  'رضا': 'reda', 'سعيد': 'saeed', 'ناصر': 'nasser', 'نصر': 'nasr', 'فاروق': 'farouk', 'زكريا': 'zakaria', 'يحيى': 'yehia', 'زياد': 'ziad',
  'مروان': 'marwan', 'معاذ': 'moaz', 'أنس': 'anas', 'بلال': 'bilal', 'حمزة': 'hamza', 'عبدالله': 'abdallah', 'عبدالرحمن': 'abdelrahman',
  'مريم': 'mariam', 'فاطمة': 'fatma', 'منى': 'mona', 'هبة': 'heba', 'سارة': 'sara', 'نور': 'nour', 'نورا': 'noura', 'أسماء': 'asmaa',
  'آية': 'aya', 'دينا': 'dina', 'رانيا': 'rania', 'ياسمين': 'yasmin', 'شيماء': 'shaimaa', 'سلمى': 'salma', 'ندى': 'nada', 'أمل': 'amal',
  'هدى': 'hoda', 'ضياء': 'diaa', 'سينا': 'sina', 'ابن': 'ibn', 'بن': 'bin', 'أبو': 'abu', 'أبي': 'abi',
  // places
  'القاهرة': 'cairo', 'الجيزة': 'giza', 'الإسكندرية': 'alex', 'المنصورة': 'mansoura', 'طنطا': 'tanta', 'الزقازيق': 'zagazig',
  'أسيوط': 'assiut', 'سوهاج': 'sohag', 'المنيا': 'minya', 'شبرا': 'shubra', 'المعادي': 'maadi', 'حلوان': 'helwan', 'دمنهور': 'damanhour',
  'بنها': 'banha', 'الفيوم': 'fayoum', 'الأقصر': 'luxor', 'أسوان': 'aswan', 'دمياط': 'damietta', 'بورسعيد': 'portsaid', 'السويس': 'suez',
  'الإسماعيلية': 'ismailia', 'عين': 'ain', 'شمس': 'shams', 'مدينة': 'madinet',
  // center words the vowel rules spell badly («سنتر» / «مسيو» stay only when nothing else is left)
  'سنتر': 'center', 'مسيو': 'mesio', 'المستقبل': 'almostaqbal', 'المعرفة': 'almaarefa', 'الأندلس': 'alandalus', 'الشروق': 'alshorouk', 'جيل': 'geel', 'الجيل': 'algeel',
  'النجاح': 'alnagah', 'المتفوقين': 'almotafawkeen', 'العلم': 'alelm', 'العلوم': 'alolom', 'اللغات': 'allughat', 'للغات': 'lillughat',
}).map(([ar, latin]) => [normalizeArabic(ar), latin]));

/** The listed spelling of an Arabic word (normalized), also behind the article «ال» / «لل»; null when it is not listed. */
function listedWord(word: string): string | null {
  const n = normalizeArabic(word);
  if (AR_WORDS[n]) return AR_WORDS[n];
  if (/^ال../.test(n) && AR_WORDS[n.slice(2)]) return `al${AR_WORDS[n.slice(2)]}`;
  if (/^لل../.test(n) && AR_WORDS[n.slice(2)]) return `lil${AR_WORDS[n.slice(2)]}`;
  return null;
}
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

/** One Arabic word → Latin letters (the article «ال» / «لل» becomes «al» / «lil»); a listed word is spelled as listed. */
export function transliterateWord(word: string): string {
  let w = word.replace(TASHKEEL, '');
  const listed = listedWord(w);
  if (listed) return listed;
  let prefix = '';
  if (/^لل./.test(w) && w.length > 3) { prefix = 'lil'; w = w.slice(2); }
  else if (/^ال./.test(w) && w.length > 2) { prefix = 'al'; w = w.slice(2); }
  return prefix + voweled(sounds(w));
}

/**
 * A whole Arabic name → Latin words (dots, titles like «د.» and punctuation dropped). «عبد» joins the name after it,
 * the way it is written in Latin letters («عبد الحليم» → abdelhalim, «عبد الله» → abdallah).
 */
export function transliterateAr(text: string): string[] {
  const words = toLatinDigits(text)
    .replace(TASHKEEL, '')
    .split(/[\s\-_.,،/\\()«»"']+/)
    .filter((w) => w && !/^[دأم]$/.test(w)); // «د.» «أ.» «م.» (titles)
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const next = words[i + 1];
    if (normalizeArabic(w) === 'عبد' && next && /[؀-ۿ]/.test(next)) {
      out.push(abdName(next));
      i++;
      continue;
    }
    out.push(/[؀-ۿ]/.test(w) ? transliterateWord(w) : w.toLowerCase().replace(/[^a-z0-9]/g, ''));
  }
  return out.filter(Boolean);
}

/** «عبد» + the name after it, as one Latin word («الحليم» → abdelhalim, «الله» → abdallah). */
function abdName(next: string): string {
  const n = normalizeArabic(next);
  if (n === 'الله') return 'abdallah';
  const latin = transliterateWord(next).replace(/^al(?=[a-z]{2})/, '');
  return `abdel${latin}`;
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
  // a slug starts with a letter: a name that is only a number («سنتر 2000») becomes center-2000
  slug = /^[0-9]/.test(slug) ? `center-${slug}`.slice(0, SLUG_MAX) : slug.replace(/^[^a-z]+/, '');
  slug = slug.replace(/-+$/, '');
  if (slug && slug.length < SLUG_MIN) slug = `${slug}-center`;
  return SLUG_RE.test(slug) ? slug : '';
}

/** A reserved suggestion («alnour», the public site's example center) gets «-center» rather than a refusal. */
function unreserved(slug: string): string {
  if (!slug || localSlugProblem(slug) !== 'slug_reserved') return slug;
  const alt = `${slug}-center`;
  return alt.length <= SLUG_MAX && localSlugProblem(alt) === null ? alt : '';
}

/** Drop the generic words, unless the name is nothing but generic words. */
function distinctive(words: string[], isGeneric: (w: string) => boolean): string[] {
  const kept = words.filter((w) => !isGeneric(w));
  return kept.length ? kept : words;
}

/**
 * The suggested slug: from the English name when given («Al Nour Education Center» → al-nour), else from the Arabic
 * name («مركز الشروق التعليمي» → alshorouk, «مركز د. أحمد سمير» → ahmed-samir); a reserved one gets «-center»
 * («مركز النور» → alnour-center). '' when the name gives nothing usable.
 */
export function suggestSlug(nameAr: string | null | undefined, nameEn?: string | null): string {
  const en = (nameEn ?? '').trim();
  if (en) {
    const words = slugify(en).split('-').filter(Boolean);
    const slug = unreserved(joinSlug(distinctive(words, (w) => EN_GENERIC.has(w))));
    if (slug) return slug;
  }
  const arWords = (nameAr ?? '').trim().split(/\s+/).filter(Boolean);
  const kept = distinctive(arWords, (w) => AR_GENERIC.has(normalizeArabic(w).replace(/[.،,]/g, '')));
  return unreserved(joinSlug(transliterateAr(kept.join(' '))));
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
