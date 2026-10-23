import { Pipe, type PipeTransform, inject } from '@angular/core';
import { countForm, type Lang } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

/**
 * Learning storage as the plans name it (GiB, as SAAS_STORAGE_PACK_BYTES: «5 جيجابايت» / "5 GB"; one decimal at most, MB
 * below 1 GB, «0 جيجابايت» for nothing). Western digits unless the user picked Arabic-Indic ones.
 */
export function storageText(bytes: number | null | undefined, lang: Lang, numerals: 'latn' | 'arab' = 'latn'): string {
  const b = Math.max(0, Number(bytes) || 0);
  const locale = lang === 'ar' && numerals === 'arab' ? 'ar-EG-u-nu-arab' : 'en-US';
  const fmt = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n);
  if (b > 0 && b < GiB) return lang === 'ar' ? `${fmt(Math.max(0.1, b / MiB))} ميجابايت` : `${fmt(Math.max(0.1, b / MiB))} MB`;
  return lang === 'ar' ? `${fmt(b / GiB)} جيجابايت` : `${fmt(b / GiB)} GB`;
}

/** {{ bytes | storageSize }} */
@Pipe({ name: 'storageSize', pure: false })
export class StorageSizePipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: number | null | undefined): string {
    return storageText(v, this.i18n.lang(), this.i18n.numerals());
  }
}

/** The i18n key of a counted noun under `subscription.plans.<noun>.` (docs/ARABIC-STYLE.md rule 10: «حزمتان»، «3 حزم»، «11 حزمة»). */
export const countedKey = (noun: 'packs' | 'days', n: number, lang: Lang): string =>
  noun === 'packs' && n === 0 ? 'subscription.plans.packs.none' : `subscription.plans.${noun}.${countForm(n, lang)}`;

/** {{ n | counted: 'packs' }} → «حزمتان» / «بدون مساحة إضافية»; {{ n | counted: 'days' }} → «12 يومًا». */
@Pipe({ name: 'counted', pure: false })
export class CountedPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(n: number | null | undefined, noun: 'packs' | 'days'): string {
    const v = Math.max(0, Math.trunc(Number(n) || 0));
    const lang = this.i18n.lang();
    const digits = lang === 'ar' && this.i18n.numerals() === 'arab' ? new Intl.NumberFormat('ar-EG-u-nu-arab').format(v) : String(v);
    return this.i18n.t(countedKey(noun, v, lang), { n: digits });
  }
}

export const PLAN_PIPES = [StorageSizePipe, CountedPipe] as const;
