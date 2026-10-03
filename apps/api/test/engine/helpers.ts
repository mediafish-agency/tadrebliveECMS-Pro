import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { getBinding, type ModelBinding } from '../../src/registry/model-registry.js';
import type { QueryEnv } from '../../src/registry/query/tokens.js';

const dialect = new PgDialect({ casing: 'snake_case' });

/** Render a Drizzle SQL fragment the way the engine sends it to Postgres. */
export function render(q: SQL): { sql: string; params: unknown[] } {
  const r = dialect.sqlToQuery(q);
  return { sql: r.sql, params: r.params };
}

export function binding(model: string, scope: 'tenant' | 'platform' = 'tenant'): ModelBinding {
  const b = getBinding(model, scope);
  if (!b) throw new Error(`no binding ${model}`);
  return b;
}

/** Sunday 2026-10-04 01:30 in Cairo (UTC+3, summer time) — the Egyptian week started Saturday 2026-10-03. */
export const OCT_ENV: QueryEnv = { now: new Date('2026-10-03T22:30:00Z'), uid: 7, teacherId: null };
/** Friday 2026-01-02 23:30 in Cairo (UTC+2) — week started Saturday 2025-12-27. */
export const JAN_ENV: QueryEnv = { now: new Date('2026-01-02T21:30:00Z'), uid: 7, teacherId: 3 };

/** Expect a thrown Nest HttpException with the given API error code. */
export function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    const body = (e as { getResponse?: () => unknown }).getResponse?.();
    return (body as { code?: string } | undefined)?.code;
  }
  return undefined;
}
