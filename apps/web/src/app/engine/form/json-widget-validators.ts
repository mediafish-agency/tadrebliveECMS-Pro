import type { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { PLAN_FEATURES_LIMITS, PLAN_FEATURE_ICON_RE, checkPlanFeatures, type SaasPlanFeature } from '@ecms/shared';

/**
 * Form validators of the `plan-features` and `icon` field widgets (W1): the same checks as the API's generic write
 * (`registry/json-widgets.ts`, shared), plus one the form adds for the editor's sake: a feature row needs its Arabic
 * text (an empty row would print an empty line on /pricing). Pure functions, unit-tested in json-widget-validators.spec.ts.
 *
 * Error keys (the widgets turn them into `engine.planFeatures.*` / `engine.icon.*` messages):
 *  - `maxItems {max}`      more than PLAN_FEATURES_LIMITS.maxItems rows
 *  - `required {row}`      a row without its Arabic text (`row` 0-based)
 *  - `icon {row}`          a row whose icon is not a Lucide name
 *  - `maxlength {requiredLength}`  a text longer than PLAN_FEATURES_LIMITS.textMax
 *  - `invalid`             anything else checkPlanFeatures refuses (not a list, unknown keys)
 */
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function planFeaturesErrors(value: unknown): ValidationErrors | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value)) return { invalid: true };
  if (value.length > PLAN_FEATURES_LIMITS.maxItems) return { maxItems: { max: PLAN_FEATURES_LIMITS.maxItems } };
  for (let row = 0; row < value.length; row++) {
    const item = value[row] as unknown;
    if (!isObj(item)) return { invalid: true };
    if (typeof item['icon'] !== 'string' || !PLAN_FEATURE_ICON_RE.test(item['icon'])) return { icon: { row } };
    const text = item['text'];
    const ar = isObj(text) && typeof text['ar'] === 'string' ? text['ar'].trim() : '';
    if (!ar) return { required: { row } };
  }
  const r = checkPlanFeatures(value);
  if (r.ok) return null;
  return r.code === 'too_long' ? { maxlength: { requiredLength: PLAN_FEATURES_LIMITS.textMax } } : { invalid: true };
}

/** The `plan-features` json field (saas-plan.features): ≤ 12 `{icon, text: {ar, en}}`. */
export const planFeaturesValidator: ValidatorFn = (c: AbstractControl) => planFeaturesErrors(c.value);

/** A Lucide icon name without the `@tui.` prefix (cms-category.icon, a plan feature's icon); empty = no icon. */
export const iconNameValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null => {
  const v = c.value as unknown;
  if (v === null || v === undefined || v === '') return null;
  return typeof v === 'string' && PLAN_FEATURE_ICON_RE.test(v.trim()) ? null : { icon: true };
};

/**
 * The value a plan-features editor emits: texts trimmed, rows in order (the API trims too; this keeps the form's dirty
 * check from flagging a value that only differs by spaces).
 */
export function normalizePlanFeatures(rows: readonly { icon: string | null; text: { ar?: string | null; en?: string | null } | null }[]): SaasPlanFeature[] {
  return rows.map((r) => ({
    icon: (r.icon ?? '').trim(),
    text: { ar: (r.text?.ar ?? '').trim(), en: (r.text?.en ?? '').trim() },
  }));
}

/** A stored features value as editor rows (anything that is not a list = no rows). */
export function planFeatureRows(value: unknown): SaasPlanFeature[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isObj).map((item) => {
    const text = isObj(item['text']) ? item['text'] : {};
    return {
      icon: typeof item['icon'] === 'string' ? item['icon'] : '',
      text: { ar: typeof text['ar'] === 'string' ? text['ar'] : '', en: typeof text['en'] === 'string' ? text['en'] : '' },
    };
  });
}

/**
 * Lucide icons offered by the icon picker (the name stays free text: any Lucide name the site can render is valid).
 * Chosen for plan features, CMS categories and help topics; every one exists in @taiga-ui/icons (json-widget-validators.spec).
 */
export const ICON_SUGGESTIONS: readonly string[] = [
  'circle-check', 'check', 'sparkles', 'star', 'award', 'rocket', 'zap', 'shield-check', 'lock', 'cloud',
  'users', 'graduation-cap', 'user-check', 'id-card', 'clipboard-check', 'scan-line', 'scan-face', 'qr-code', 'calendar', 'calendar-check',
  'clock', 'banknote', 'wallet', 'receipt-text', 'hand-coins', 'credit-card', 'file-pen-line', 'chart-column', 'chart-line', 'book-open',
  'message-circle', 'bell', 'megaphone', 'smartphone', 'monitor', 'printer', 'globe', 'layers', 'database', 'file-spreadsheet',
  'refresh-cw', 'download', 'link-2', 'settings', 'headset', 'life-buoy', 'gift', 'heart-handshake', 'building-2', 'school',
];
