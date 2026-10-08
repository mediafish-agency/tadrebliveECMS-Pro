/**
 * Value checks of the registry's JSON field widgets (`FieldDef.widget` on a `json` field), shared by the API's generic
 * write path (registry/write/coerce.ts) and the web form widgets (engine/form). A model hook may still refine them
 * (e.g. the plan hooks of A1 before an epoch bump), but never accepts less.
 *  - `bilingual`      an L `{ar, en}` (site/blocks.ts lText): both strings, each ≤ maxLen; `required` = Arabic not blank
 *                     (English may stay empty until publish validation asks for it);
 *  - `plan-features`  SaasPlanFeature[]: a Lucide icon name + an L text (the /pricing cards and the JSON-LD offers);
 *  - `schedule`       weekly slots (checked by coerce.ts itself).
 * Plain code on purpose (no zod, no block catalog): the web form validators import it, and it must not pull those
 * into the SPA's initial bundle.
 */
import type { L } from '../i18n.js';

/** Per-language length of a `bilingual` field without its own maxLen. */
export const BILINGUAL_DEFAULT_MAX = 200;

export const PLAN_FEATURES_LIMITS = { maxItems: 12, textMax: 120 } as const;
/** A Lucide icon name without the `@tui.` prefix — the same rule as site/blocks.ts `siteIconSchema`. */
export const PLAN_FEATURE_ICON_RE = /^[a-z0-9-]{1,40}$/;

export type JsonWidgetIssue = 'invalid_type' | 'required' | 'too_long';
export type JsonWidgetResult<T> = { ok: true; value: T } | { ok: false; code: JsonWidgetIssue };

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));

/**
 * A `bilingual` value, trimmed: `{ar, en}` strings (a missing language counts as ''), nothing else. null / undefined
 * is `{ar: '', en: ''}`, so a required field reports `required` rather than a type error.
 */
export function checkBilingual(raw: unknown, opts: { required?: boolean; maxLen?: number } = {}): JsonWidgetResult<L> {
  const o = raw ?? {};
  if (!isPlainObject(o) || !onlyKeys(o, ['ar', 'en'])) return { ok: false, code: 'invalid_type' };
  const ar = o['ar'] ?? '';
  const en = o['en'] ?? '';
  if (typeof ar !== 'string' || typeof en !== 'string') return { ok: false, code: 'invalid_type' };
  const value = { ar: ar.trim(), en: en.trim() };
  const max = opts.maxLen ?? BILINGUAL_DEFAULT_MAX;
  if (value.ar.length > max || value.en.length > max) return { ok: false, code: 'too_long' };
  if (opts.required && !value.ar) return { ok: false, code: 'required' };
  return { ok: true, value };
}

/** A `plan-features` value: at most 12 `{icon, text: L}` (texts trimmed, ≤ 120 per language). null = []. */
export function checkPlanFeatures(raw: unknown): JsonWidgetResult<{ icon: string; text: L }[]> {
  const list = raw ?? [];
  if (!Array.isArray(list)) return { ok: false, code: 'invalid_type' };
  if (list.length > PLAN_FEATURES_LIMITS.maxItems) return { ok: false, code: 'too_long' };
  const out: { icon: string; text: L }[] = [];
  for (const item of list) {
    if (!isPlainObject(item) || !onlyKeys(item, ['icon', 'text'])) return { ok: false, code: 'invalid_type' };
    const icon = item['icon'];
    if (typeof icon !== 'string' || !PLAN_FEATURE_ICON_RE.test(icon)) return { ok: false, code: 'invalid_type' };
    if (!isPlainObject(item['text'])) return { ok: false, code: 'invalid_type' };
    const text = checkBilingual(item['text'], { maxLen: PLAN_FEATURES_LIMITS.textMax });
    if (!text.ok) return text;
    out.push({ icon, text: text.value });
  }
  return { ok: true, value: out };
}
