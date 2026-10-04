import { HttpException } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { ImportRowError, L } from '@ecms/shared';
import { isWritable } from '@ecms/shared';
import type { ModelBinding } from '../../registry/model-registry.js';
import { getHooks, type ModelHooks, type Row, type Values } from '../../registry/hooks.js';
import type { TenantConn } from '../../db/types.js';
import { rowError, rowMsg } from '../import-messages.js';
import { CODE_SEQUENCES, type CodeSource, codesInTransaction } from './codes.js';
import type { PreparedRow } from './row-pipeline.js';

export interface WriteOutcome {
  created: number;
  updated: number;
  errors: ImportRowError[];
}

/** Loosely typed drizzle handles: the table is only known at runtime (registry binding). */
type Returning = PromiseLike<unknown> & { returning(): Promise<Row[]> };
type AnyInsert = { values(v: Values[]): Returning };
type AnyUpdate = { set(v: Record<string, unknown>): { from(s: SQL): { where(w: SQL): Returning }; where(w: SQL): Returning } };

const hasCreateHooks = (h: ModelHooks) => !!(h.beforeCreate || h.afterCreate || h.afterImportRow);

/**
 * Writes validated rows of one chunk. The fast path writes the whole chunk inside one savepoint: the codes of
 * the new rows are drawn with ONE nextSequence(…, n), then one multi-row INSERT (beforeCreate hooks that need the
 * database only for the code run in memory first) and one UPDATE … FROM (VALUES …); per-row hooks
 * (afterCreate / afterImportRow) run after. Only models whose hooks depend on the rows written before them
 * (an enrollment checks the group's free seats) are written one row at a time. If anything fails, the
 * savepoint is rolled back and rows are retried one by one, each in its own savepoint, so a bad row is
 * reported precisely and never leaves partial writes behind.
 */
export class ChunkWriter {
  private readonly hooks: ModelHooks;
  /** counter of the model's `code`, when the import must fill it in */
  private readonly seq: string | null;

  constructor(private readonly binding: ModelBinding, private readonly userId: number | null, private readonly codes: CodeSource = codesInTransaction) {
    this.hooks = getHooks(binding.meta.name);
    const seq = CODE_SEQUENCES[binding.meta.name];
    this.seq = seq && binding.allColumns['code'] ? seq : null;
  }

  async write(rows: PreparedRow[], tx: TenantConn): Promise<WriteOutcome> {
    if (rows.length === 0) return { created: 0, updated: 0, errors: [] };
    try {
      return await tx.transaction(async (sp) => this.writeAll(rows, sp as unknown as TenantConn));
    } catch {
      const out: WriteOutcome = { created: 0, updated: 0, errors: [] };
      for (const row of rows) {
        try {
          const r = await tx.transaction(async (sp) => this.writeAll([row], sp as unknown as TenantConn));
          out.created += r.created;
          out.updated += r.updated;
        } catch (e) {
          out.errors.push(toRowError(row.rowNo, e));
        }
      }
      return out;
    }
  }

  private async writeAll(rows: PreparedRow[], tx: TenantConn): Promise<WriteOutcome> {
    const creates = rows.filter((r) => r.action === 'create');
    const updates = rows.filter((r) => r.action === 'update');
    if (creates.length) await this.createAll(creates, tx);
    if (updates.length) await this.updateAll(updates, tx);
    return { created: creates.length, updated: updates.length, errors: [] };
  }

  private async createAll(rows: PreparedRow[], tx: TenantConn): Promise<void> {
    const values = rows.map((r) => this.stamp(this.writable(r.values), true));
    await this.assignCodes(values, tx);
    const h = this.hooks;
    if (!hasCreateHooks(h)) {
      await this.insertBuilder(tx).values(values).returning();
      return;
    }
    if (h.beforeCreate && !this.seq) {
      // a hook that depends on the rows written before it: one row at a time
      for (let i = 0; i < rows.length; i++) await this.createOne(values[i]!, rows[i]!, tx);
      return;
    }
    const ready: Values[] = [];
    for (const v of values) ready.push(h.beforeCreate ? await h.beforeCreate(v, tx) : v);
    const inserted = await this.insertBuilder(tx).values(ready).returning();
    if (inserted.length !== ready.length) throw new Error('insert returned a different number of rows');
    // RETURNING follows the VALUES order; match by the (unique) code when there is one, to be safe
    const byCode = this.seq ? new Map(inserted.map((row) => [row['code'], row])) : null;
    for (let i = 0; i < rows.length; i++) {
      const row = byCode?.get(ready[i]!['code']) ?? inserted[i]!;
      await h.afterCreate?.(row, tx);
      await h.afterImportRow?.(row, rows[i]!.virtuals, tx);
    }
  }

  private async updateAll(rows: PreparedRow[], tx: TenantConn): Promise<void> {
    const h = this.hooks;
    if (h.beforeUpdate || h.afterUpdate) {
      for (const r of rows) await this.updateOne(r, tx);
      return;
    }
    const updated = await this.updateMany(rows, tx, !!h.afterImportRow);
    if (!h.afterImportRow) return;
    const byId = new Map(updated.map((row) => [Number(row.id), row]));
    for (const r of rows) await h.afterImportRow(byId.get(r.existingId!) ?? { id: r.existingId! }, r.virtuals, tx);
  }

  /** Fill in the empty codes of a chunk's new rows with one reservation of the whole block. */
  private async assignCodes(values: Values[], tx: TenantConn): Promise<void> {
    if (!this.seq) return;
    const missing = values.filter((v) => v['code'] == null || v['code'] === '');
    if (missing.length === 0) return;
    const codes = await this.codes.take(tx, this.seq, missing.length);
    missing.forEach((v, i) => (v['code'] = codes[i]));
  }

  /** Stored, writable values only (readonly key fields such as `code` are used for matching only). */
  private writable(values: Values): Values {
    const out: Values = {};
    for (const [k, v] of Object.entries(values)) {
      const f = this.binding.meta.fields[k];
      if (f && this.binding.columns[k] && isWritable(f)) out[k] = v;
    }
    return out;
  }

  private stamp(values: Values, create: boolean): Values {
    const cols = this.binding.allColumns;
    const out = { ...values };
    if (create && cols['createdBy'] && this.userId != null) out['createdBy'] = this.userId;
    if (cols['updatedBy'] && this.userId != null) out['updatedBy'] = this.userId;
    if (!create && cols['updatedAt']) out['updatedAt'] = sql`now()`;
    return out;
  }

  private insertBuilder(tx: TenantConn): AnyInsert {
    return tx.insert(this.binding.table) as unknown as AnyInsert;
  }

  private updateBuilder(tx: TenantConn): AnyUpdate {
    return tx.update(this.binding.table) as unknown as AnyUpdate;
  }

  private async createOne(stamped: Values, r: PreparedRow, tx: TenantConn): Promise<void> {
    let values = stamped;
    if (this.hooks.beforeCreate) values = await this.hooks.beforeCreate(values, tx);
    const [row] = await this.insertBuilder(tx).values([values]).returning();
    if (!row) throw new Error('insert returned no row');
    await this.hooks.afterCreate?.(row, tx);
    await this.hooks.afterImportRow?.(row, r.virtuals, tx);
  }

  private async updateOne(r: PreparedRow, tx: TenantConn): Promise<void> {
    const id = r.existingId!;
    let values = this.writable(r.values);
    if (this.hooks.beforeUpdate) values = await this.hooks.beforeUpdate(id, values, tx);
    const idCol = this.binding.allColumns['id']!;
    const [row] = await this.updateBuilder(tx).set(this.stamp(values, false)).where(eq(idCol, id)).returning();
    if (!row) throw new Error('update matched no row');
    await this.hooks.afterUpdate?.(row, values, tx);
    await this.hooks.afterImportRow?.(row, r.virtuals, tx);
  }

  /**
   * One statement for the chunk: UPDATE t SET c = coalesce(v.c, t.c) FROM (VALUES …) v WHERE t.id = v.id.
   * Blank cells are NULL in VALUES, so they keep the stored value.
   */
  private async updateMany(rows: PreparedRow[], tx: TenantConn, wantRows: boolean): Promise<Row[]> {
    const prepared = rows.map((r) => ({ id: r.existingId!, values: this.writable(r.values) }));
    const keys = [...new Set(prepared.flatMap((p) => Object.keys(p.values)))];
    const idCol = this.binding.allColumns['id']!;
    if (keys.length === 0) return [];
    const cols = keys.map((k, i) => ({ key: k, col: this.binding.columns[k] as PgColumn, alias: `c${i}` }));
    const tuples = prepared.map(
      (p) => sql`(${p.id}::int, ${sql.join(cols.map((c) => sql`${p.values[c.key] ?? null}::${sql.raw(c.col.getSQLType())}`), sql`, `)})`,
    );
    const set: Record<string, unknown> = {};
    for (const c of cols) set[c.key] = sql`coalesce(${sql.raw(`v.${c.alias}`)}, ${c.col})`;
    const aliases = ['id', ...cols.map((c) => c.alias)].join(', ');
    const q = this.updateBuilder(tx)
      .set(this.stamp(set, false))
      .from(sql`(values ${sql.join(tuples, sql`, `)}) as v(${sql.raw(aliases)})`)
      .where(sql`${idCol} = v.id`);
    if (wantRows) return q.returning();
    await q;
    return [];
  }
}

interface PgErrorLike {
  code?: string;
  detail?: string;
  constraint?: string;
  column?: string;
  message?: string;
}

/** Map a hook/DB failure to a row error with a readable message. */
export function toRowError(row: number, e: unknown): ImportRowError {
  if (e instanceof HttpException) {
    const body = e.getResponse() as { code?: string; message?: L | string } | string;
    const code = typeof body === 'object' && body.code ? body.code : 'rejected';
    const msg = typeof body === 'object' ? body.message : body;
    const message: L = msg && typeof msg === 'object' ? msg : rowMsg.dbError(String(msg ?? e.message));
    return rowError(row, code, message);
  }
  const pg = (e && typeof e === 'object' && 'cause' in e && (e as { cause?: unknown }).cause ? (e as { cause: unknown }).cause : e) as PgErrorLike;
  switch (pg.code) {
    case '23505':
      return rowError(row, 'unique_violation', rowMsg.uniqueViolation(), { value: pg.detail });
    case '23502':
      return rowError(row, 'required', rowMsg.required({ ar: pg.column ?? '', en: pg.column ?? '' }), { field: pg.column });
    case '23503':
      return rowError(row, 'relation_not_found', rowMsg.dbError(pg.constraint ?? 'foreign key'));
    case '23514':
      return rowError(row, 'check_violation', rowMsg.dbError(pg.constraint ?? 'check'));
    default:
      return rowError(row, 'db_error', rowMsg.dbError(pg.message ?? 'unknown'));
  }
}
