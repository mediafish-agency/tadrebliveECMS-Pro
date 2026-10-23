/**
 * Center limits (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §2.4, D11, F10). One whitelist of keys stored in the platform
 * DB's jsonb columns `tenants.limits` (a center's override) and `plans.limits` (the plan's value) — no migration.
 *   resolveLimit(tenant, key) = tenants.limits[key] ?? activePlan(tenant).limits[key] ?? LIMIT_DEFAULTS[key]
 * (the active plan = `subscriptions.plan_id`; the API's resolver is L-A1's core/limits/**). Values are positive
 * integers; unknown keys are REFUSED on write (learn_limit_invalid) and IGNORED on read. A write bumps the tenant record
 * cache. The console edits both (L-C1; audited). Site media keep their behaviour (300 MiB / 300 by default), now through
 * the resolver.
 *
 * Phase 10 (saas-plans.ts): a center's add-ons in force ADD to the base value (the center's override, else the plan's,
 * else the default) — `+ Σ quantity × unit_value` of its `subscription_addons` whose add-on raises that key (the
 * storage pack: learningStorageBytes + 5 GiB each; addonLimitValues()). The source is then `addon` with the base and the
 * packs' part beside it. A center override does not cancel what the center paid for.
 */
import { z } from 'zod';
import type { L } from './i18n.js';

export const LIMIT_KEYS = [
  'siteMediaBytes', 'siteMediaCount',
  'learningStorageBytes', 'learningBandwidthBytes', 'learningMaxSourceBytes', 'learningMaxVideoMinutes', 'learningTranscodeMinutes',
] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

/**
 * Where an effective value comes from (the console and «التعلّم» show it: «حسب الباقة» / «حد خاص بالمركز»; Phase 10:
 * `addon` = the base plus the center's add-ons — «حسب الباقة + مساحة إضافية»).
 */
export type LimitSource = 'center' | 'plan' | 'default' | 'addon';
/** The base sources (without add-ons). */
export type LimitBaseSource = Exclude<LimitSource, 'addon'>;

/** An effective value; with add-ons in force also its base and the add-ons' part (Phase 10). */
export interface ResolvedLimit {
  value: number;
  source: LimitSource;
  /** present when `source` is `addon`: the value without the add-ons and where it comes from */
  base?: { value: number; source: LimitBaseSource };
  /** present when `source` is `addon`: what the add-ons add (e.g. bytes) */
  addon?: number;
}

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

/** The defaults when neither the center nor its plan sets a value. */
export const LIMIT_DEFAULTS: Readonly<Record<LimitKey, number>> = {
  siteMediaBytes: 300 * MiB,
  siteMediaCount: 300,
  learningStorageBytes: 5 * GiB,
  /** per Cairo month (P2: the playback start's bandwidth policy) */
  learningBandwidthBytes: 100 * GiB,
  learningMaxSourceBytes: 4 * GiB,
  learningMaxVideoMinutes: 180,
  /** source minutes per Cairo month (P2: job creation) */
  learningTranscodeMinutes: 1200,
};

/** The unit the console edits each key in (bytes are typed as GB / MB). */
export const LIMIT_UNITS: Readonly<Record<LimitKey, 'bytes' | 'items' | 'minutes'>> = {
  siteMediaBytes: 'bytes', siteMediaCount: 'items', learningStorageBytes: 'bytes', learningBandwidthBytes: 'bytes',
  learningMaxSourceBytes: 'bytes', learningMaxVideoMinutes: 'minutes', learningTranscodeMinutes: 'minutes',
};

export const LIMIT_LABELS: Readonly<Record<LimitKey, L>> = {
  siteMediaBytes: { ar: 'مساحة صور الموقع', en: 'Website media storage' },
  siteMediaCount: { ar: 'عدد صور الموقع', en: 'Website media items' },
  learningStorageBytes: { ar: 'مساحة تخزين التعلّم', en: 'Learning storage' },
  learningBandwidthBytes: { ar: 'حجم المشاهدة الشهري', en: 'Monthly viewing bandwidth' },
  learningMaxSourceBytes: { ar: 'أقصى حجم لملف الفيديو', en: 'Maximum video file size' },
  learningMaxVideoMinutes: { ar: 'أقصى مدة للفيديو بالدقائق', en: 'Maximum video length (minutes)' },
  learningTranscodeMinutes: { ar: 'دقائق معالجة الفيديو شهريًا', en: 'Monthly video processing minutes' },
};

/** A stored value: a positive safe integer. */
const limitValue = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** A write of `tenants.limits` / `plans.limits`: only whitelisted keys; null = remove the override (inherit). */
export const LimitsWriteSchema = z.partialRecord(z.enum(LIMIT_KEYS), limitValue.nullable()).refine(
  (v) => Object.keys(v).every((k) => (LIMIT_KEYS as readonly string[]).includes(k)), { message: 'unknown_limit_key' },
);

/** Read a stored jsonb (any shape): whitelisted keys with valid values only — anything else is ignored. */
export function readLimits(stored: unknown): Partial<Record<LimitKey, number>> {
  const out: Partial<Record<LimitKey, number>> = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out;
  for (const k of LIMIT_KEYS) {
    const v = (stored as Record<string, unknown>)[k];
    if (limitValue.safeParse(v).success) out[k] = v as number;
  }
  return out;
}

/**
 * The effective value of one key and its source (pure; the API passes the two stored jsonb values, and from Phase 10
 * the add-ons' part per key — addonLimitValues() of saas-plans.ts). Without add-ons the answer is Phase 9's exactly.
 */
export function resolveLimitValue(key: LimitKey, tenantLimits: unknown, planLimits: unknown, addons?: Partial<Record<LimitKey, number>> | null): ResolvedLimit {
  const base = baseLimitValue(key, tenantLimits, planLimits);
  const extra = addons?.[key];
  if (!extra || !(extra > 0) || !Number.isFinite(extra)) return base;
  return { value: Math.min(Number.MAX_SAFE_INTEGER, base.value + Math.floor(extra)), source: 'addon', base: { value: base.value, source: base.source as LimitBaseSource }, addon: Math.floor(extra) };
}

function baseLimitValue(key: LimitKey, tenantLimits: unknown, planLimits: unknown): { value: number; source: LimitSource } {
  const t = readLimits(tenantLimits)[key];
  if (t !== undefined) return { value: t, source: 'center' };
  const p = readLimits(planLimits)[key];
  if (p !== undefined) return { value: p, source: 'plan' };
  return { value: LIMIT_DEFAULTS[key], source: 'default' };
}

/** Every key's effective value (the console's «الحدود», «التعلّم»'s meters). */
export function resolveAllLimits(tenantLimits: unknown, planLimits: unknown, addons?: Partial<Record<LimitKey, number>> | null): Record<LimitKey, ResolvedLimit> {
  return Object.fromEntries(LIMIT_KEYS.map((k) => [k, resolveLimitValue(k, tenantLimits, planLimits, addons)])) as Record<LimitKey, ResolvedLimit>;
}
