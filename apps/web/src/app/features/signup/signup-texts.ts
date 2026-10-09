/**
 * The wizard's editable texts (`cms_globals.signup_texts`, docs/SAAS-DESIGN.md §5.4; pure, signup-texts.spec.ts):
 * the PUBLISHED value in the current language when there is one, else null (the i18n text applies). A CMS text may
 * carry the same `{{name}}` placeholders as its i18n twin (the seed's «سيتصل بك فريقنا على {{phone}}…»): the known
 * ones are filled; any other stays as typed (the consent labels' `{{terms}}` / `{{privacy}}` mark their links).
 */
import type { L, SignupTextsGlobal } from '@ecms/shared';

/** `{{name}}` → params[name] for the names given; the rest untouched. */
export function fillPlaceholders(text: string, params: Readonly<Record<string, unknown>> = {}): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, name: string) => (Object.hasOwn(params, name) ? String(params[name] ?? '') : m));
}

/** A published `signup_texts` value, trimmed and filled, or null when it is missing or blank in this language. */
export function signupText(
  texts: SignupTextsGlobal | null | undefined,
  key: keyof SignupTextsGlobal,
  pick: (v: L) => string,
  params?: Readonly<Record<string, unknown>>,
): string | null {
  const v = texts?.[key];
  const s = v ? (pick(v) ?? '').trim() : '';
  return s ? fillPlaceholders(s, params) : null;
}

/** A short value that must not break across lines (the mobile «010 1234 5678» inside a sentence): no-break spaces. */
export const nowrap = (s: string): string => s.replace(/ /g, '\u00a0');

/**
 * A consent label split around its legal page link (the text before and after `marker`; no marker = the text, then the
 * link). A CMS label may name the other page too («أوافق على {{terms}} و{{privacy}}.»): any placeholder left in the
 * parts reads as that page's name in plain text (`names`), never as `{{privacy}}`.
 */
export function consentParts(text: string, marker: string, names: Readonly<Record<string, string>>): [string, string] {
  const i = text.indexOf(marker);
  const [before, after] = i < 0 ? [`${text} `, ''] : [text.slice(0, i), text.slice(i + marker.length)];
  return [fillPlaceholders(before, names), fillPlaceholders(after, names)];
}
