import { HttpException } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { ImportRowError, L } from '@ecms/shared';
import { isWritable } from '@ecms/shared';
import type { ModelBinding } from '../../registry/model-registry.js';
import { getHooks, type ModelHooks, type Row, type Values } from '../../registry/hooks.js';
import type { TenantConn } from '../../db/types.js';
import { rowError, rowMsg } from '../import-messages.js';
import type { PreparedRow } from './row-pipeline.js';

export interface WriteOutcome {
  created: number;
  updated: number;
  errors: ImportRowError[];
}

/** Loosely typed drizzle handles: the table is only known at runtime (registry binding). */
type AnyInsert = { values(v: Values[]): { returning(): Promise<Row[]> } };
type AnyUpdate = { set(v: Record<string, unknown>): { from(s: SQL): { where(w: SQL): Promise<unknown> }; where(w: SQL): { returning(): Promise<Row[]> } } };

const hasCreateHooks = (h: ModelHooks) => !!(h.beforeCreate || h.afterCreate || h.afterImportRow);
const hasUpdateHooks = (h: ModelHooks) => !!(h.beforeUpdate || h.afterUpdate || h.afterImportRow);

/**
 * Writes validated rows of one chunk. The fast path writes the whole chunk inside one savepoint
 * (multi-row INSERT / UPDATE … FROM (VALUES …) when the model has no hooks). If anything fails,
 * the savepoint is rolled back and rows are retried one by one, each in its own savepoint, so a
 * bad row is reported precisely and never leaves partial writes behind.
 */
export class ChunkWriter {
  private readonly hooks: ModelHooks;

  constructor(private readonly binding: ModelBinding, private readonly userId: number | null) {
    this.hooks = getHooks(binding.meta.name);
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
    if (creates.length) {
      if (hasCreateHooks(this.hooks)) for (const r of creates) await this.createOne(r, tx);
      else await this.insertMany(creates, tx);
    }
    if (updates.length) {
      if (hasUpdateHooks(this.hooks)) for (const r of updates) await this.updateOne(r, tx);
      else await this.updateMany(updates, tx);
    }
    return { created: creates.length, updated: updates.length, errors: [] };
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

  private async insertMany(rows: PreparedRow[], tx: TenantConn): Promise<void> {
    await this.insertBuilder(tx).values(rows.map((r) => this.stamp(this.writable(r.values), true))).returning();
  }

  private async createOne(r: PreparedRow, tx: TenantConn): Promise<void> {
    let values = this.stamp(this.writable(r.values), true);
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
  private async updateMany(rows: PreparedRow[], tx: TenantConn): Promise<void> {
    const prepared = rows.map((r) => ({ id: r.existingId!, values: this.writable(r.values) }));
    const keys = [...new Set(prepared.flatMap((p) => Object.keys(p.values)))];
    const idCol = this.binding.allColumns['id']!;
    if (keys.length === 0) return;
    const cols = keys.map((k, i) => ({ key: k, col: this.binding.columns[k] as PgColumn, alias: `c${i}` }));
    const tuples = prepared.map(
      (p) => sql`(${p.id}::int, ${sql.join(cols.map((c) => sql`${p.values[c.key] ?? null}::${sql.raw(c.col.getSQLType())}`), sql`, `)})`,
    );
    const set: Record<string, unknown> = {};
    for (const c of cols) set[c.key] = sql`coalesce(${sql.raw(`v.${c.alias}`)}, ${c.col})`;
    const aliases = ['id', ...cols.map((c) => c.alias)].join(', ');
    await this.updateBuilder(tx)
      .set(this.stamp(set, false))
      .from(sql`(values ${sql.join(tuples, sql`, `)}) as v(${sql.raw(aliases)})`)
      .where(sql`${idCol} = v.id`);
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
