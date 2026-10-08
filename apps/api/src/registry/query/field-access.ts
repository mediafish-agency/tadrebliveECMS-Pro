/**
 * Fields a user may not see (FieldDef.balances: what a student owes or has paid in) — the registry side of
 * canSeeBalances: never for a teacher-limited user, and only with one of the money-reading permissions. For the others
 * these fields are left out of every record: the default list fields, the form, and a requested `fields` list of a
 * search or an export (dropped silently: a list opened before the change keeps loading, and nothing leaks). Using one
 * where its value would show — a filter (an existing favorite with «لديه مستحقات» included), a sort, a group-by or a
 * sum — is 403 `field_forbidden`.
 */
import type { HttpException } from '@nestjs/common';
import { canSeeBalances } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import type { AuthUser } from '../../core/tenancy/tenant-context.js';
import type { ModelBinding } from '../model-registry.js';

const NONE: ReadonlySet<string> = new Set();
const balanceKeys = new Map<string, ReadonlySet<string>>();

/** The model's `balances` fields (cached per model). */
function balancesOf(b: ModelBinding): ReadonlySet<string> {
  const key = `${b.meta.scope}:${b.meta.name}`;
  let hit = balanceKeys.get(key);
  if (!hit) {
    hit = new Set(Object.entries(b.meta.fields).filter(([, f]) => f.balances).map(([k]) => k));
    balanceKeys.set(key, hit);
  }
  return hit;
}

/** The fields of `b` this user may not see (empty for a center user who may see balances, and on the platform host). */
export function hiddenFields(b: ModelBinding, user: AuthUser | undefined): ReadonlySet<string> {
  const keys = balancesOf(b);
  if (!keys.size || !user || user.kind !== 'tenant' || canSeeBalances(user)) return NONE;
  return keys;
}

export function fieldForbidden(field: string): HttpException {
  return apiError(403, 'field_forbidden', { ar: 'ليست لديك صلاحية على هذا الحقل', en: 'You do not have access to this field' }, { field });
}

/** 403 field_forbidden when `key` is hidden from the user. */
export function assertFieldVisible(hidden: ReadonlySet<string>, key: string): void {
  if (hidden.has(key)) throw fieldForbidden(key);
}
