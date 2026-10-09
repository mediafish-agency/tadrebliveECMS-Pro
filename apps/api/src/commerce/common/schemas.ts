/** zod pieces shared by the public commerce endpoints (signup, leads, find-center, beacons). */
import { GOVERNORATES, normalizeEgMobile, type SaasUtm } from '@ecms/shared';
import { z } from 'zod';

/** An Egyptian mobile in any accepted spelling → E.164 (422 `phone_eg` otherwise). */
export const EgMobileSchema = z.string().trim().max(40).transform((v, ctx) => {
  const e164 = normalizeEgMobile(v);
  if (!e164) ctx.addIssue({ code: 'custom', message: 'phone_eg' });
  return e164 ?? '';
});

const text = (max: number) => z.string().trim().max(max);

/** UTM parameters and click ids (each capped; empty ones dropped; null when none is left). */
export const UtmSchema = z.object({
  source: text(200), medium: text(200), campaign: text(200), term: text(200), content: text(200), gclid: text(300), fbclid: text(300),
}).partial().nullish().transform((v): SaasUtm | null => {
  if (!v) return null;
  const out = Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string' && x)) as SaasUtm;
  return Object.keys(out).length ? out : null;
});

/** An opaque client id (`_ecms_cid`, fbc, fbp): URL-safe characters only; empty → null. */
export const idText = (max: number) => z.string().trim().max(max).regex(/^[A-Za-z0-9._~-]+$/).nullish().transform((v) => v || null);

/** A same-site page path (a form's page; also the no-JS 303 target). */
export const SourcePathSchema = z.string().trim().max(300).regex(/^\/(?!\/)[^\s\\]*$/, { error: 'path' }).nullish().transform((v) => v || null);

export const GOVERNORATE_VALUES = GOVERNORATES.map((g) => g.value) as [string, ...string[]];

export const LangSchema = z.enum(['ar', 'en']).default('ar');
