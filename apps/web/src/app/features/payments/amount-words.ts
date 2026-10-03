/**
 * Arabic (Egyptian receipt style) amount in words.
 *   amountToArabicWords(1500)   → «فقط ألف وخمسمائة جنيه مصري لا غير»
 *   amountToArabicWords(350.5)  → «فقط ثلاثمائة وخمسون جنيهاً مصرياً وخمسون قرشاً لا غير»
 * Pure function — no Angular / DOM dependencies.
 */

const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة'];
const TEENS_PREFIX = ['', 'أحد', 'اثنا', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TENS = ['', 'عشرة', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];

/** Scale nouns: [singular, dual, plural (3–10), accusative (11–99, and 100+ uses singular)] */
interface Scale { value: number; one: string; two: string; few: string; many: string }
const SCALES: Scale[] = [
  { value: 1_000_000_000, one: 'مليار', two: 'ملياران', few: 'مليارات', many: 'مليار' },
  { value: 1_000_000, one: 'مليون', two: 'مليونان', few: 'ملايين', many: 'مليون' },
  { value: 1_000, one: 'ألف', two: 'ألفان', few: 'آلاف', many: 'ألف' },
];

/** 1..999 → words */
function underThousand(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(HUNDREDS[h]!);
  if (rest) {
    if (rest <= 10) parts.push(ONES[rest]!);
    else if (rest < 20) parts.push(`${TEENS_PREFIX[rest - 10]} عشر`);
    else {
      const u = rest % 10;
      const t = Math.floor(rest / 10);
      parts.push(u ? `${ONES[u]} و${TENS[t]}` : TENS[t]!);
    }
  }
  return parts.join(' و');
}

/** count of a scale (1..999) + scale noun, e.g. 3 → «ثلاثة آلاف», 200 → «مائتا ألف». */
function scaled(count: number, s: Scale): string {
  if (count === 1) return s.one;
  if (count === 2) return s.two;
  const rem = count % 100;
  const noun = rem >= 3 && rem <= 10 ? s.few : s.many;
  // «مائتان» loses its nun when it is followed by a noun: مائتا ألف
  const words = count === 200 ? 'مائتا' : underThousand(count);
  return `${words} ${noun}`;
}

/** Non-negative integer → Arabic words (no currency). 0 → «صفر». */
export function integerToArabicWords(value: number): string {
  let n = Math.floor(Math.abs(value));
  if (n === 0) return 'صفر';
  const parts: string[] = [];
  for (const s of SCALES) {
    const count = Math.floor(n / s.value);
    if (count) {
      parts.push(scaled(count, s));
      n %= s.value;
    }
  }
  if (n) parts.push(underThousand(n));
  return parts.join(' و');
}

interface Unit { one: string; two: string; few: string; many: string; single: string }
const POUND: Unit = { one: 'جنيه مصري واحد', two: 'جنيهان مصريان', few: 'جنيهات مصرية', many: 'جنيهاً مصرياً', single: 'جنيه مصري' };
const PIASTRE: Unit = { one: 'قرش واحد', two: 'قرشان', few: 'قروش', many: 'قرشاً', single: 'قرش' };

/** number + correctly inflected counted noun. */
function counted(n: number, unit: Unit): string {
  if (n === 1) return unit.one;
  if (n === 2) return unit.two;
  const rem = n % 100;
  const noun = rem >= 3 && rem <= 10 ? unit.few : rem >= 11 && rem <= 99 ? unit.many : unit.single;
  // a dual directly followed by the counted noun drops its nun: «مائتا جنيه»، «ألفا جنيه»
  const words = integerToArabicWords(n).replace(/(مائتان|ألفان|مليونان|ملياران)$/, (w) => w.slice(0, -1));
  return `${words} ${noun}`;
}

/** Amount in EGP → «فقط … جنيه مصري [و… قرشاً] لا غير». Negative amounts use their absolute value. */
export function amountToArabicWords(amount: number | null | undefined): string {
  const total = Math.round(Math.abs(Number(amount) || 0) * 100);
  const pounds = Math.floor(total / 100);
  const piastres = total % 100;
  const parts: string[] = [];
  if (pounds || !piastres) parts.push(pounds ? counted(pounds, POUND) : `صفر ${POUND.single}`);
  if (piastres) parts.push(counted(piastres, PIASTRE));
  return `فقط ${parts.join(' و')} لا غير`;
}
