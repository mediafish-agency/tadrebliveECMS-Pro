import { sql, type SQL } from 'drizzle-orm';
import type { RecordData } from '@ecms/shared';
import { apiError } from '../core/http/errors.js';
import { sqlAnd } from './query/domain-compiler.js';
import { hiddenFields } from './query/field-access.js';
import { baseColumn, baseTable } from './query/fields.js';
import { allReadFields, mapRecord, readSelection, type Selection } from './query/read.js';
import { securityWhere } from './query/where.js';
import type { EngineScope } from './scope.js';

export const NOT_FOUND = { ar: 'هذا السجل غير موجود، أو ليست لديك صلاحية عليه', en: 'Record not found' };

type Row = Record<string, unknown>;

/** Run a SELECT on the base alias `t` with a dynamic selection (one round trip). */
export async function selectRows(s: EngineScope, sel: Selection, where: SQL, order: SQL[] = [], limit?: number, offset?: number): Promise<Row[]> {
  let q = s.conn.select(sel).from(baseTable(s.binding)).where(where).$dynamic();
  if (order.length) q = q.orderBy(...order);
  if (limit !== undefined) q = q.limit(limit);
  if (offset) q = q.offset(offset);
  return (await q) as Row[];
}

export async function countWhere(s: EngineScope, where: SQL): Promise<number> {
  const rows = await selectRows(s, { n: sql<number>`count(*)::int` }, where);
  return Number(rows[0]?.['n'] ?? 0);
}

/** Records with `count(*) over()` total in the same query (fallback count when paging past the end). */
export async function searchRecords(
  s: EngineScope, where: SQL, order: SQL[], keys: string[], limit: number, offset: number,
): Promise<{ records: RecordData[]; total: number }> {
  const sel = { ...readSelection(s.binding, keys), __total: sql<number>`count(*) over ()` };
  const rows = await selectRows(s, sel, where, order, limit, offset);
  const total = rows.length ? Number(rows[0]!['__total']) : offset > 0 ? await countWhere(s, where) : 0;
  return { records: rows.map((r) => mapRecord(s.binding, keys, r)), total };
}

/** One record with every readable field the user may see (field-access.ts), honoring baseDomain/record rules. */
export async function readOne(s: EngineScope, id: number): Promise<RecordData | undefined> {
  const keys = allReadFields(s.binding, hiddenFields(s.binding, s.user));
  const where = sqlAnd([sql`${baseColumn(s.binding, 'id')} = ${id}`, securityWhere(s.binding, s.env, s.user)]);
  const rows = await selectRows(s, readSelection(s.binding, keys), where, [], 1);
  return rows[0] ? mapRecord(s.binding, keys, rows[0]) : undefined;
}

export async function readOneOr404(s: EngineScope, id: number): Promise<RecordData> {
  const rec = await readOne(s, id);
  if (!rec) throw apiError(404, 'not_found', NOT_FOUND, { model: s.binding.meta.name, id });
  return rec;
}

/** Ids matching `where` in the given order, capped (bulk / export). */
export async function matchingIds(s: EngineScope, where: SQL, order: SQL[], cap: number): Promise<number[]> {
  const rows = await selectRows(s, { id: baseColumn(s.binding, 'id') }, where, order, cap);
  return rows.map((r) => Number(r['id']));
}
