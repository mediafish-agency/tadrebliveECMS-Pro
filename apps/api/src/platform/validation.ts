/** Pure validators for center slugs, database names and custom domains (unit-tested). */
import { RESERVED_SLUGS, SAAS_PLAN_CODE_RE, SLUG_RE, normalizeEgMobile } from '@ecms/shared';
import { z } from 'zod';
import { normalizeHost } from '../core/tenancy/host.js';

export type SlugProblem = 'slug_invalid' | 'slug_reserved';

export function slugProblem(slug: string): SlugProblem | null {
  if (!SLUG_RE.test(slug) || slug.endsWith('-') || slug.includes('--')) return 'slug_invalid';
  if (RESERVED_SLUGS.includes(slug)) return 'slug_reserved';
  return null;
}

/** `ecms_t_` + slug with '-' → '_' (PostgreSQL identifiers stay unquoted-safe). */
export function tenantDbName(slug: string, prefix: string): string {
  const name = prefix + slug.replaceAll('-', '_');
  if (!/^[a-z][a-z0-9_]{2,62}$/.test(name)) throw new Error(`invalid tenant database name '${name}'`);
  return name;
}

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type DomainProblem = 'domain_invalid' | 'domain_reserved';

/** A center's own domain: a real DNS name that is not ours (platform host / *.TENANT_BASE_DOMAIN). */
export function customDomainProblem(raw: string, opts: { baseDomain: string; platformHost: string; allowLocalhost: boolean }): DomainProblem | null {
  const d = normalizeHost(raw);
  if (!d || d !== raw.trim().toLowerCase().replace(/\.+$/, '')) return 'domain_invalid';
  const labels = d.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL_RE.test(l))) return 'domain_invalid';
  const tld = labels[labels.length - 1]!;
  if (!/^[a-z]{2,63}$/.test(tld) && !(opts.allowLocalhost && tld === 'localhost')) return 'domain_invalid';
  if (tld === 'localhost' && !opts.allowLocalhost) return 'domain_invalid';
  const base = opts.baseDomain.toLowerCase();
  if (d === opts.platformHost.toLowerCase() || d === base || d.endsWith(`.${base}`)) return 'domain_reserved';
  return null;
}

export const CreateTenantSchema = z.object({
  slug: z.string().trim().toLowerCase().refine((s) => slugProblem(s) === null, { error: (iss) => slugProblem(String(iss.input)) ?? 'slug_invalid' }),
  nameAr: z.string().trim().min(2, { error: 'required' }).max(120),
  nameEn: z.string().trim().max(120).nullish().transform((v) => v || null),
  /**
   * Legacy: still accepted (an older console sends it) and ignored — the legacy `tenants.plan` column is written
   * 'trial' for every new row and nothing reads it. The SaaS plan is `subscription.planCode`.
   */
  plan: z.unknown().optional().transform(() => undefined),
  /** «اشتراك المركز»: `founding` (free) or a billable plan's trial (`standard`); A1 creates it with the center */
  subscription: z.object({ planCode: z.string().trim().regex(SAAS_PLAN_CODE_RE, { error: 'plan_code' }) }).optional(),
  /** the lead this center converts (CreateTenantRequest.leadId): linked and marked won in the same transaction */
  leadId: z.number().int().positive().nullish(),
  ownerName: z.string().trim().min(2, { error: 'required' }).max(120),
  ownerPhone: z.string().trim().refine((v) => normalizeEgMobile(v) !== null, { error: 'phone_eg' }),
  ownerPassword: z.string().min(8, { error: 'password_too_short' }).max(200).nullish(),
});
export type CreateTenantInput = z.infer<typeof CreateTenantSchema>;

export const AddDomainSchema = z.object({ domain: z.string().trim().toLowerCase().min(3).max(253) });
