import { sql, type SQL } from 'drizzle-orm';
import { escapeLike, normalizeArabic, searchFields, toLocalEgPhone } from '@ecms/shared';
import type { ModelBinding } from '../model-registry.js';
import { likeContains, sqlAnd, sqlOr } from './domain-compiler.js';
import { baseColumn, fieldDef, fieldExpr, hasColumn, m2oMatch } from './fields.js';

export const MAX_SEARCH_TOKENS = 6;
const PHONE_LIKE = /^\+?\d{4,}$/;

/** Arabic-normalized, de-duplicated search tokens (at most 6). */
export function searchTokens(text: string | undefined | null): string[] {
  if (!text) return [];
  const tokens = normalizeArabic(text).split(/\s+/).map((t) => t.trim()).filter(Boolean);
  return [...new Set(tokens)].slice(0, MAX_SEARCH_TOKENS);
}

/**
 * Spellings a token may appear as. Phone-like tokens also match their local Egyptian form, so
 * `+20 10…`, `0020…`, `10…` (Excel dropped the zero) all find the stored E.164 `+2010…` by substring.
 */
export function tokenVariants(token: string): string[] {
  if (!PHONE_LIKE.test(token)) return [token];
  const local = toLocalEgPhone(token);
  return local && local !== token ? [token, local] : [token];
}

/**
 * Free-text search predicate: every token must match (AND).
 * - default: models with `searchText` use the generated, trigram-indexed `t.search_text` column;
 * - otherwise (or when `fields` is given): OR over the fields' normalized text (many2one by display name).
 */
export function compileSearch(b: ModelBinding, text: string | undefined | null, fields?: string[]): SQL | undefined {
  const tokens = searchTokens(text);
  if (!tokens.length) return undefined;
  const useSearchText = !fields && b.meta.searchText && hasColumn(b, 'searchText');
  const keys = fields ?? searchKeys(b);
  return sqlAnd(tokens.map((token) => {
    const variants = tokenVariants(token);
    if (useSearchText) {
      const col = baseColumn(b, 'searchText');
      return sqlOr(variants.map((v) => sql`${col} like ${'%' + escapeLike(v) + '%'}`));
    }
    return sqlOr(keys.flatMap((key) => variants.map((v) => fieldContains(b, key, v))));
  }));
}

/** Fields searched when the model has no search_text column: `search: true` fields, else the rec field. */
export function searchKeys(b: ModelBinding): string[] {
  const keys = searchFields(b.meta).filter((k) => fieldDef(b, k));
  return keys.length ? keys : [b.meta.rec];
}

function fieldContains(b: ModelBinding, key: string, normalized: string): SQL {
  const pattern = likeContains(normalized);
  if (fieldDef(b, key)?.type === 'many2one') return m2oMatch(b, key, (display) => sql`ecms_norm(${display}) like ${pattern}`);
  return sql`ecms_norm(${fieldExpr(b, key)}::text) like ${pattern}`;
}
