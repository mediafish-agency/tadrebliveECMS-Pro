/** Convert Arabic-Indic (٠-٩) and Persian (۰-۹) digits, Arabic separators to ASCII. */
export function toLatinDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.') // Arabic decimal separator ٫
    .replace(/٬/g, ','); // Arabic thousands separator ٬
}

/** Convert ASCII digits to Arabic-Indic digits (for display when the user prefers them). */
export function toArabicDigits(input: string): string {
  return input.replace(/[0-9]/g, (d) => String.fromCharCode(0x0660 + Number(d)));
}
