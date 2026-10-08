import { sql, type SQL } from 'drizzle-orm';
import type { ActiveFilter, Domain } from '@ecms/shared';
import type { AuthUser } from '../../core/tenancy/tenant-context.js';
import type { ModelBinding } from '../model-registry.js';
import { compileDomain, domainMentions, sqlAnd } from './domain-compiler.js';
import { hiddenFields } from './field-access.js';
import { baseColumn, hasColumn } from './fields.js';
import { compileSearch } from './search.js';
import type { QueryEnv } from './tokens.js';

export interface WhereInput {
  domain?: unknown;
  search?: string | null;
  active?: ActiveFilter;
}

/** Domains every query on this model must satisfy for this user: baseDomain + matching record rules. */
export function securityDomains(b: ModelBinding, user: AuthUser | undefined): Domain[] {
  const out: Domain[] = [];
  if (b.meta.baseDomain) out.push(b.meta.baseDomain);
  if (user && user.kind === 'tenant' && !user.isOwner) {
    for (const rule of b.meta.recordRules ?? []) if (user.roles.includes(rule.role)) out.push(rule.domain);
  }
  return out;
}

export function securityWhere(b: ModelBinding, env: QueryEnv, user: AuthUser | undefined): SQL {
  return sqlAnd(securityDomains(b, user).map((d) => compileDomain(b, d, env)));
}

/**
 * Archive filter for archivable models. Default: only active records — unless the client domain
 * itself talks about `active` (e.g. the "Archived" filter) or asks for 'archived'/'all'.
 */
export function archiveWhere(b: ModelBinding, input: WhereInput): SQL | undefined {
  if (!b.meta.archivable || !hasColumn(b, 'active')) return undefined;
  const mode = input.active ?? (domainMentions(input.domain, 'active') ? 'all' : 'active');
  if (mode === 'all') return undefined;
  return sql`${baseColumn(b, 'active')} = ${mode === 'active'}`;
}

/**
 * Full WHERE: security ∧ client domain ∧ free-text search ∧ archive filter. The client domain may not use a field
 * hidden from the user (field-access.ts: 403 field_forbidden).
 */
export function buildWhere(b: ModelBinding, env: QueryEnv, user: AuthUser | undefined, input: WhereInput): SQL {
  return sqlAnd([
    securityWhere(b, env, user),
    compileDomain(b, input.domain, env, hiddenFields(b, user)),
    compileSearch(b, input.search),
    archiveWhere(b, input),
  ]);
}
