/** Arabic-Indic (٠–٩, U+0660) and Persian (۰–۹, U+06F0) digits → ASCII 0–9; everything else as it came (the wallet number). Pure. */
export function toAsciiDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}
