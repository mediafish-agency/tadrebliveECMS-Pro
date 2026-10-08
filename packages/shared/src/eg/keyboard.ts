/**
 * Barcode / QR scanners are USB keyboards: they send key presses, and the operating system turns them into characters
 * with the keyboard layout that is active. On a reception PC left on the Arabic layout, scanning «ST00001» types
 * «ٍلإ00001» (Shift+S, Shift+T) or «سف00001». Two helpers undo that:
 *  - `scanKeyChar(code, shift)` (the web, live): the character of a physical key (`KeyboardEvent.code`) on the US layout,
 *    whatever layout is active;
 *  - `normalizeScanText(raw)` (the server, a fallback for text that already went through the Arabic layout): maps the
 *    Windows «Arabic (101)» layout back to the US keys, then Arabic-Indic digits to Latin, drops bidi marks and trims.
 * Codes are matched case-insensitively, so an Arabic letter maps to its key's capital (the key cap).
 */
import { toLatinDigits } from './digits.js';

/** `KeyboardEvent.code` of the US punctuation keys → [unshifted, shifted]. */
const PUNCT_KEYS: Readonly<Record<string, readonly [string, string]>> = {
  Minus: ['-', '_'], Equal: ['=', '+'], BracketLeft: ['[', '{'], BracketRight: [']', '}'], Backslash: ['\\', '|'],
  IntlBackslash: ['\\', '|'], Semicolon: [';', ':'], Quote: ["'", '"'], Backquote: ['`', '~'], Comma: [',', '<'],
  Period: ['.', '>'], Slash: ['/', '?'], Space: [' ', ' '],
};
const NUMPAD_KEYS: Readonly<Record<string, string>> = {
  NumpadDecimal: '.', NumpadAdd: '+', NumpadSubtract: '-', NumpadMultiply: '*', NumpadDivide: '/',
};
const SHIFTED_DIGITS = ')!@#$%^&*(';

/**
 * The character a physical key types on the US layout (`code` = KeyboardEvent.code), or null for a key that types
 * nothing a code can hold (Enter, Tab, Shift, arrows, F-keys…: the caller handles Enter / Tab as the scan's end).
 * Letters follow Shift (no Caps Lock: a scanner sends Shift for capitals); numpad keys always type their digit.
 */
export function scanKeyChar(code: string, shift: boolean): string | null {
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return shift ? m[1]! : m[1]!.toLowerCase();
  m = /^Digit([0-9])$/.exec(code);
  if (m) return shift ? SHIFTED_DIGITS[Number(m[1])]! : m[1]!;
  m = /^Numpad([0-9])$/.exec(code);
  if (m) return m[1]!;
  const p = PUNCT_KEYS[code];
  if (p) return shift ? p[1] : p[0];
  return NUMPAD_KEYS[code] ?? null;
}

/**
 * Windows «Arabic (101)» (KBDA1): every character only the Arabic layout types → the US key's character (letters as
 * capitals). Tashkeel are keys here (Shift+S = ٍ kasratan), so they are mapped, never stripped first.
 */
const ARABIC_101: Readonly<Record<string, string>> = {
  // unshifted
  'ذ': '`', 'ض': 'Q', 'ص': 'W', 'ث': 'E', 'ق': 'R', 'ف': 'T', 'غ': 'Y', 'ع': 'U', 'ه': 'I', 'خ': 'O', 'ح': 'P', 'ج': '[', 'د': ']',
  'ش': 'A', 'س': 'S', 'ي': 'D', 'ب': 'F', 'ل': 'G', 'ا': 'H', 'ت': 'J', 'ن': 'K', 'م': 'L', 'ك': ';', 'ط': "'",
  'ئ': 'Z', 'ء': 'X', 'ؤ': 'C', 'ر': 'V', 'ى': 'N', 'ة': 'M', 'و': ',', 'ز': '.', 'ظ': '/',
  // shifted
  'ّ': '~', 'َ': 'Q', 'ً': 'W', 'ُ': 'E', 'ٌ': 'R', 'إ': 'Y', '‘': 'U', '÷': 'I', '×': 'O', '؛': 'P',
  'ِ': 'A', 'ٍ': 'S', 'أ': 'H', 'ـ': 'J', '،': 'K', 'ْ': 'X', 'آ': 'N', '’': 'M', '؟': '?',
};

/**
 * The lam-alef keys type two characters (lam + an alef), or a presentation-form ligature on some systems: B = لا,
 * Shift+B = لآ, Shift+T = لإ, Shift+G = لأ. Matched before the single characters (ل alone is G, ا alone is H).
 */
const LAM_ALEF: Readonly<Record<string, string>> = {
  'لا': 'B', 'لآ': 'B', 'لإ': 'T', 'لأ': 'G',
  'ﻻ': 'B', 'ﻼ': 'B', 'ﻵ': 'B', 'ﻶ': 'B', 'ﻹ': 'T', 'ﻺ': 'T', 'ﻷ': 'G', 'ﻸ': 'G',
};

/**
 * ASCII punctuation the Arabic layout puts on other keys (the parentheses and brackets are mirrored; «/» is Shift+L).
 * Applied only when the text has Arabic letters (it was typed on the Arabic layout): «2024/15» stays as it is.
 */
const ARABIC_101_ASCII: Readonly<Record<string, string>> = {
  ')': '(', '(': ')', '<': '{', '>': '}', ']': 'D', '[': 'F', '/': 'L', '~': 'Z', '}': 'C', '{': 'V', ',': '<', '.': '>',
};

/** Bidi controls and zero-width characters (copied from the screen or added by some scanners). */
const INVISIBLE_RE = /[​-‏؜‪-‮⁦-⁩﻿]/g;

/**
 * Scan text → what the keys typed on the US layout: lam-alef ligatures and the Arabic layout's characters mapped
 * (punctuation only when the text has Arabic letters), then Arabic-Indic digits → Latin, bidi marks dropped, trimmed.
 * «سف00001» and «ٍلإ00001» → «ST00001»; «ST٠٠٠٠١» → «ST00001»; «2024/15» → «2024/15». Latin letters keep their case.
 * Only for matching a code: a name typed in Arabic is not a code (search names with the raw text).
 */
export function normalizeScanText(raw: string | null | undefined): string {
  if (raw == null) return '';
  const s = String(raw).replace(INVISIBLE_RE, '');
  const chars = [...s];
  const arabic = chars.some((c) => c in ARABIC_101 || c in LAM_ALEF);
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    const pair = c + (chars[i + 1] ?? '');
    if (pair in LAM_ALEF) {
      out += LAM_ALEF[pair];
      i++;
    } else if (c in LAM_ALEF) out += LAM_ALEF[c];
    else if (c in ARABIC_101) out += ARABIC_101[c];
    else if (arabic && c in ARABIC_101_ASCII) out += ARABIC_101_ASCII[c];
    else out += c;
  }
  return toLatinDigits(out).trim();
}
