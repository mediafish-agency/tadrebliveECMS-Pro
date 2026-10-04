import type { MaskitoOptions, MaskitoPostprocessor, MaskitoPreprocessor } from '@maskito/core';
import { maskitoTime } from '@maskito/kit';
import { toLatinDigits } from '@ecms/shared';
import { hours24To12, parseTimeText, periodOf, type DayPeriod } from './time12';

/**
 * Maskito options of the 12h time input: the field shows 'hh:mm' and the period lives in a separate ص/م toggle.
 *  - The time mask itself accepts 00–23 hours, so a 24h time can be typed or pasted («16», «16:00»): the last
 *    postprocessor turns it into 12h (04:00) and reports the period (م) through `setPeriod`.
 *  - Period words in pasted text («4:00 pm», «4 م», «٤:٣٠ ص») set the period and the time is re-typed as 'hh:mm'.
 *  - A period letter typed on its own (soft keyboards report no key on keydown: «p», «م», «ص») only sets the period.
 * Arabic-Indic digits are read as Latin digits.
 */
export function time12MaskOptions(setPeriod: (p: DayPeriod) => void): MaskitoOptions {
  const base = maskitoTime({ mode: 'HH:MM' });

  const periodWords: MaskitoPreprocessor = ({ elementState, data }, actionType) => {
    if (actionType !== 'insert') return { elementState, data };
    const clean = toLatinDigits(data);
    if (!/[^\d:.\s]/.test(clean)) return { elementState, data: clean };
    const alone = periodOf(clean);
    if (alone) {
      setPeriod(alone);
      return { elementState, data: '' };
    }
    const parsed = parseTimeText(clean);
    if (!parsed) return { elementState, data: clean }; // the mask keeps the digits it can use
    if (parsed.period) setPeriod(parsed.period);
    return { elementState: { value: '', selection: [0, 0] }, data: parsed.text };
  };

  const to12h: MaskitoPostprocessor = (state) => {
    const converted = hours24To12(state.value);
    if (!converted) return state;
    setPeriod(converted.period);
    return { value: converted.text, selection: state.selection };
  };

  return {
    ...base,
    preprocessors: [periodWords, ...base.preprocessors],
    postprocessors: [...base.postprocessors, to12h],
  };
}
