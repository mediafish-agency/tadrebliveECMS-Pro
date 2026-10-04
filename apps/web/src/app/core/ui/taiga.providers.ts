import { computed, inject, signal, type EnvironmentProviders, type Provider } from '@angular/core';
import { TuiDay, TuiDayOfWeek, TuiTime, TuiValueTransformer } from '@taiga-ui/cdk';
import {
  provideTaiga, tuiButtonOptionsProvider, tuiCalendarOptionsProvider, tuiDateFormatProvider, tuiNumberFormatProvider,
  tuiTextfieldOptionsProvider, tuiValidationErrorsProvider,
} from '@taiga-ui/core';
import { tuiInputDateOptionsProvider, tuiInputTimeOptionsProvider } from '@taiga-ui/kit';
import { TUI_LANGUAGE, type TuiLanguage } from '@taiga-ui/i18n';
import { TUI_ARABIC_LANGUAGE } from '@taiga-ui/i18n/languages/arabic';
import { TUI_ENGLISH_LANGUAGE } from '@taiga-ui/i18n/languages/english';
import { translateSignal } from '@jsverse/transloco';
import { toLatinDigits } from '@ecms/shared';
import { I18nService } from '../i18n/i18n.service';

/** Taiga's Arabic pack with Egyptian wording where it matters. */
const TUI_ARABIC_EG: TuiLanguage = {
  ...TUI_ARABIC_LANGUAGE,
  nothingFoundMessage: 'مفيش نتايج',
};

/** 'YYYY-MM-DD' ⇄ TuiDay (form values stay ISO date strings; Arabic-Indic digits accepted). */
export function isoToDay(v: string | null | false | undefined): TuiDay | null {
  if (!v) return null;
  const s = toLatinDigits(String(v)).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? TuiDay.jsonParse(s) : null;
}
export const dayToIso = (d: TuiDay | null | undefined): string | null => (d ? d.toJSON() : null);
/** 'HH:mm[:ss]' ⇄ TuiTime */
export function hhmmToTime(v: string | null | undefined): TuiTime | null {
  if (!v) return null;
  const s = toLatinDigits(String(v));
  return /^\d{1,2}:\d{2}/.test(s) ? TuiTime.fromString(s.slice(0, 5)) : null;
}
export const timeToHhmm = (t: TuiTime | null | undefined): string | null => (t ? t.toString('HH:MM') : null);

/** Form control value 'YYYY-MM-DD' | null ⇄ component value TuiDay | null. */
export class IsoDateTransformer extends TuiValueTransformer<TuiDay | null, string | null> {
  fromControlValue(v: string | null): TuiDay | null { return isoToDay(v); }
  toControlValue(d: TuiDay | null): string | null { return dayToIso(d); }
}
/** Form control value 'HH:mm' | null ⇄ component value TuiTime | null. */
export class HhmmTimeTransformer extends TuiValueTransformer<TuiTime | null, string | null> {
  fromControlValue(v: string | null): TuiTime | null { return hhmmToTime(v); }
  toControlValue(t: TuiTime | null): string | null { return timeToHhmm(t); }
}

/**
 * All Taiga UI root configuration for the app: RTL comes from <html dir> (set by I18nService),
 * language follows I18nService.lang(), week starts Saturday, dates dd/mm/yyyy, values stay ISO strings.
 */
export function provideEcmsTaiga(): Array<Provider | EnvironmentProviders> {
  return [
    ...provideTaiga({ scrollbars: 'native', fontScaling: false }),
    {
      provide: TUI_LANGUAGE,
      useFactory: () => {
        const i18n = inject(I18nService);
        return computed<TuiLanguage>(() => (i18n.lang() === 'ar' ? TUI_ARABIC_EG : TUI_ENGLISH_LANGUAGE));
      },
    },
    tuiDateFormatProvider({ mode: 'dd/mm/yyyy', separator: '/' }),
    tuiCalendarOptionsProvider({
      weekStart: signal(TuiDayOfWeek.Saturday),
      dayType: (d: TuiDay) => (d.dayOfWeek(false) === 5 ? 'weekend' : 'weekday'), // Friday off
    }),
    tuiNumberFormatProvider({ thousandSeparator: ',', decimalSeparator: '.' }),
    tuiInputDateOptionsProvider({ icon: '@font.calendar_month', valueTransformer: new IsoDateTransformer() }),
    tuiInputTimeOptionsProvider({ mode: 'HH:MM', icon: '@font.schedule', valueTransformer: new HhmmTimeTransformer() }),
    tuiTextfieldOptionsProvider({ cleaner: signal(false), size: signal<'s' | 'm' | 'l'>('m') }),
    tuiButtonOptionsProvider({ size: 'm' }),
    // Messages are Transloco signals: they update when translations load and when the language changes.
    // Keys are validator error keys: Angular's built-ins + core/forms/eg-validators (phone_eg, slug, domain).
    tuiValidationErrorsProvider(() => ({
      required: translateSignal('errors.required'),
      email: translateSignal('errors.email'),
      egPhone: translateSignal('errors.phone_eg'),
      phone_eg: translateSignal('errors.phone_eg'),
      egNid: translateSignal('errors.nid_eg'),
      min: translateSignal('errors.min'),
      max: translateSignal('errors.max'),
      minlength: translateSignal('errors.minLength'),
      maxlength: translateSignal('errors.maxlength'),
      pattern: translateSignal('errors.validation'),
      slug: translateSignal('errors.slug'),
      reserved: translateSignal('errors.slug_reserved'),
      domain: translateSignal('errors.domain'),
      mismatch: translateSignal('errors.passwordMismatch'),
    })),
  ];
}
