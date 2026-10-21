/**
 * The words of the engine's display formats (display-formats.ts): what a format answers — a DisplayText, the labelled
 * rows of a json value — and how a text becomes its words. Pure (no Angular): the formats' own specs use it with the
 * translation files.
 */
import type { L } from '@ecms/shared';

/**
 * How a value reads: words — an i18n key with its params (a param may itself be a DisplayText: «من {{from}} إلى {{to}}»),
 * or bilingual words — and, after them, a reference shown as it is, left to right (a document number, a code).
 */
export interface DisplayText {
  key?: string;
  params?: Readonly<Record<string, unknown>>;
  label?: L;
  ref?: string;
}

/**
 * One labelled row of a json value: its label's words (null = none: the key itself shows, left to right), the value as
 * text (shown left to right) and, when the value has words, those instead.
 */
export interface DisplayRow {
  key: string;
  label: DisplayText | null;
  value: string;
  words?: DisplayText | null;
}

export type TextFormat = (value: unknown, record: Readonly<Record<string, unknown>>) => DisplayText | null;
export type RowsFormat = (value: unknown, record: Readonly<Record<string, unknown>>) => DisplayRow[];

export interface DisplayFormat {
  model: string;
  /** the transloco scope its keys live in (`platform` → /i18n/platform/<lang>.json), loaded with the list / the record */
  scope?: string;
  /** per field: its words (null = the engine's own rendering of that value) */
  text?: Readonly<Record<string, TextFormat>>;
  /** per json field: its labelled rows */
  rows?: Readonly<Record<string, RowsFormat>>;
}

const isText = (v: unknown): v is DisplayText =>
  !!v && typeof v === 'object' && (typeof (v as DisplayText).key === 'string' || typeof (v as DisplayText).label === 'object');

/**
 * The words of a text (pure; the service passes its translate and label functions): null when a key has no translation
 * (its scope's file not there yet — the key itself would show — or no such key), so the caller shows the raw value.
 */
export function displayWords(t: DisplayText, tr: (key: string, params?: Record<string, unknown>) => string, l: (label: L) => string): string | null {
  if (t.label) return l(t.label) || null;
  if (!t.key) return null;
  const params: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(t.params ?? {})) {
    if (!isText(v)) {
      params[k] = v;
      continue;
    }
    const w = displayWords(v, tr, l);
    if (w === null) return null;
    params[k] = v.ref ? `${w} ${v.ref}` : w;
  }
  const s = tr(t.key, params);
  return s && s !== t.key ? s : null;
}
