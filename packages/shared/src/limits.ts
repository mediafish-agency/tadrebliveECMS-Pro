/**
 * Center limits (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §2.4, D11, F10). One whitelist of keys stored in the platform
 * DB's jsonb columns `tenants.limits` (a center's override) and `plans.limits` (the plan's value) — no migration.
 *   resolveLimit(tenant, key) = tenants.limits[key] ?? activePlan(tenant).limits[key] ?? LIMIT_DEFAULTS[key]
 * (the active plan = `subscriptions.plan_id`; the API's resolver is L-A1's core/limits/**). Values are positive
 * integers; unknown keys are REFUSED on write (learn_limit_invalid) and IGNORED on read. A write bumps the tenant record
 * cache. The console edits both (L-C1; audited). Site media keep their behaviour (300 MiB / 300 by default), now through
 * the resolver.
 */
import { z } from 'zod';
import type { L } from './i18n.js';

export const LIMIT_KEYS = [
  'siteMediaBytes', 'siteMediaCount',
  'learningStorageBytes', 'learningBandwidthBytes', 'learningMaxSourceBytes', 'learningMaxVideoMinutes', 'learningTranscodeMinutes',
] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

/** Where an effective value comes from (the console and «التعلّم» show it: «حسب الباقة» / «حد خاص بالمركز»). */
export type LimitSource = 'center' | 'plan' | 'default';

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

/** The effective value of one key and its source (pure; the API passes the two stored jsonb values). */
export function resolveLimitValue(key: LimitKey, tenantLimits: unknown, planLimits: unknown): { value: number; source: LimitSource } {
  const t = readLimits(tenantLimits)[key];
  if (t !== undefined) return { value: t, source: 'center' };
  const p = readLimits(planLimits)[key];
  if (p !== undefined) return { value: p, source: 'plan' };
  return { value: LIMIT_DEFAULTS[key], source: 'default' };
}

/** Every key's effective value (the console's «الحدود», «التعلّم»'s meters). */
export function resolveAllLimits(tenantLimits: unknown, planLimits: unknown): Record<LimitKey, { value: number; source: LimitSource }> {
  return Object.fromEntries(LIMIT_KEYS.map((k) => [k, resolveLimitValue(k, tenantLimits, planLimits)])) as Record<LimitKey, { value: number; source: LimitSource }>;
}
