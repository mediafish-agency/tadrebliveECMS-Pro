import { Pipe, type PipeTransform, inject } from '@angular/core';
import { SAAS_VAT_RATE, saasNetOf, type Lang } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ltrNumber } from '@ecms/client/i18n/ltr-number';

/**
 * Money of «اشتراك المركز» (docs/ARABIC-STYLE.md «ج.م»; DESIGN.md §3 numbers read left to right): «1,140 ج.م» in the
 * Arabic UI — the amount and its currency one left-to-right isolate, so it never flips inside a sentence — and
 * «EGP 1,140» in English. Whole pounds unless there are piasters («1,140.50 ج.م»); Arabic-Indic digits only when the
 * user picked them («١٬١٤٠ ج.م»). Every price here is VAT included (the plan's `amount_gross`).
 */
export function formatSaasMoney(amount: number | string | null | undefined, lang: Lang, numerals: 'latn' | 'arab' = 'latn'): string {
  if (amount === null || amount === undefined || amount === '') return '';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  const frac = Math.round(Math.abs(n) * 100) % 100 !== 0;
  const locale = lang === 'ar' && numerals === 'arab' ? 'ar-EG-u-nu-arab' : 'en-US';
  const digits = new Intl.NumberFormat(locale, { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: 2 }).format(n);
  return lang === 'ar' ? ltrNumber(`${digits} ج.م`) : `EGP ${digits}`;
}

/** The VAT inside a VAT-included amount (gross − gross ÷ 1.14, 2 decimals): 1140 → 140. */
export const saasVatOf = (gross: number): number => Math.round((gross - saasNetOf(gross)) * 100) / 100;

/** «14%»: the VAT rate as a whole percentage. */
export const SAAS_VAT_PCT = Math.round(SAAS_VAT_RATE * 100);

/** {{ amount | saasMoney }} — formatSaasMoney in the user's language and numerals. */
@Pipe({ name: 'saasMoney', pure: false })
export class SaasMoneyPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: number | string | null | undefined): string {
    return formatSaasMoney(v, this.i18n.lang(), this.i18n.numerals());
  }
}
