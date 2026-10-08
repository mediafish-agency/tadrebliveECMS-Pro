/** Helpers of the POS / kiosk specs. */

/** The US-layout letter keys as the Arabic (101) layout types them (unshifted), and Arabic-Indic digits. */
const ARABIC_KEYS: Record<string, string> = {
  Q: 'ض', W: 'ص', E: 'ث', R: 'ق', T: 'ف', Y: 'غ', U: 'ع', I: 'ه', O: 'خ', P: 'ح', A: 'ش', S: 'س', D: 'ي', F: 'ب', G: 'ل', H: 'ا',
  J: 'ت', K: 'ن', L: 'م', Z: 'ئ', X: 'ء', C: 'ؤ', V: 'ر', B: 'لا', N: 'ى', M: 'ة',
};

/** A code as a scanner types it on a PC left on the Arabic layout («ST00012» → «سف٠٠٠١٢»). */
export const arabicLayout = (code: string): string =>
  [...code.toUpperCase()].map((c) => ARABIC_KEYS[c] ?? (/\d/.test(c) ? String.fromCharCode(0x0660 + Number(c)) : c)).join('');
