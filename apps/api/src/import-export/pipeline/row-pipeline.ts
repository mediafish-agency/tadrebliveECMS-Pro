import type { ImportOptions, ImportRowError, ModelDef } from '@ecms/shared';
import { parseNationalId } from '@ecms/shared';
import { getBinding, type ModelBinding } from '../../registry/model-registry.js';
import type { Values } from '../../registry/hooks.js';
import type { TenantConn } from '../../db/types.js';
import { type Cell, cellToText } from '../parse/cell.js';
import type { DataRow } from '../parse/parsed-sheet.js';
import { rowError, rowMsg } from '../import-messages.js';
import { coerceCell } from './coerce.js';
import type { FieldPlan, MappedColumn } from './field-plan.js';
import { findExisting, resolveRelation, tupleKey } from './lookups.js';

export type RowAction = 'create' | 'update' | 'skip';

/** A validated row ready to be written. */
export interface PreparedRow {
  rowNo: number;
  cells: Cell[];
  /** coerced stored-field values (includes readonly key fields used for matching) */
  values: Values;
  /** import-only pseudo fields (FieldDef.virtual === 'import'), for afterImportRow */
  virtuals: Values;
  existingId: number | null;
  action: RowAction;
}

export interface ChunkOutcome {
  /** rows to create/update */
  ready: PreparedRow[];
  /** rows matched to an existing record with onExisting = 'skip' */
  skipped: number;
  /** rows with at least one error */
  failed: number;
  errors: ImportRowError[];
}

interface Draft {
  row: DataRow;
  values: Values;
  virtuals: Values;
  errors: ImportRowError[];
}

/** Fields auto-filled from a national ID when not mapped / empty. */
const NID_FILLS = ['birthdate', 'gender', 'governorate'] as const;

/**
 * The shared dry-run / commit row pipeline. One instance per run: it remembers upsert keys across
 * chunks to flag duplicates inside the file. Per chunk it costs one query per relation column plus
 * one upsert lookup.
 */
export class RowPipeline {
  private readonly seen = new Map<string, number>();
  readonly binding: ModelBinding;

  constructor(readonly plan: FieldPlan, readonly options: ImportOptions) {
    const b = getBinding(plan.model.name, 'tenant');
    if (!b) throw new Error(`no binding for ${plan.model.name}`);
    this.binding = b;
  }

  get model(): ModelDef {
    return this.plan.model;
  }

  async process(chunk: DataRow[], db: TenantConn): Promise<ChunkOutcome> {
    const drafts = chunk.map((row) => this.coerceRow(row));
    for (const col of this.plan.columns) if (col.def.type === 'many2one') await this.resolveColumn(col, drafts, db);
    const existing = await this.lookupExisting(drafts, db);

    const out: ChunkOutcome = { ready: [], skipped: 0, failed: 0, errors: [] };
    for (const d of drafts) {
      const prepared = d.errors.length ? null : this.finalize(d, existing);
      if (prepared === null || d.errors.length) {
        out.failed++;
        out.errors.push(...d.errors);
      } else if (prepared.action === 'skip') {
        out.skipped++;
      } else {
        out.ready.push(prepared);
      }
    }
    return out;
  }

  private coerceRow(row: DataRow): Draft {
    const d: Draft = { row, values: {}, virtuals: {}, errors: [] };
    for (const col of this.plan.columns) {
      const raw = row.cells[col.index];
      const res = coerceCell(col.def, raw, this.options.dateOrder);
      if (!res.ok) {
        d.errors.push(rowError(row.rowNo, res.code, res.message, { column: col.index, field: col.key, value: cellToText(raw ?? null) }));
      } else if (res.value !== undefined) {
        (col.def.virtual ? d.virtuals : d.values)[col.key] = res.value;
      }
    }
    this.fillFromNationalId(d.values);
    return d;
  }

  /** National ID carries birth date, gender and governorate: fill them when the file did not. */
  private fillFromNationalId(values: Values): void {
    const nidField = Object.entries(this.model.fields).find(([, f]) => f.type === 'nid')?.[0];
    if (!nidField || typeof values[nidField] !== 'string') return;
    const info = parseNationalId(values[nidField]);
    if (!info) return;
    for (const k of NID_FILLS) {
      if (this.model.fields[k] && values[k] == null && info[k] != null) values[k] = info[k];
    }
  }

  private async resolveColumn(col: MappedColumn, drafts: Draft[], db: TenantConn): Promise<void> {
    const target = getBinding(col.def.relation!.model, 'tenant');
    if (!target) return;
    const bucket = col.def.virtual ? 'virtuals' : 'values';
    const pending = drafts.filter((d) => typeof d[bucket][col.key] === 'string');
    if (pending.length === 0) return;
    const hits = await resolveRelation(db, target, col.lookupKeys, pending.map((d) => d[bucket][col.key] as string));
    for (const d of pending) {
      const text = d[bucket][col.key] as string;
      const hit = hits.get(text);
      if (hit && 'id' in hit) {
        d[bucket][col.key] = hit.id;
        continue;
      }
      delete d[bucket][col.key];
      const ambiguous = hit?.error === 'ambiguous';
      d.errors.push(
        rowError(
          d.row.rowNo,
          ambiguous ? 'ambiguous_relation' : 'relation_not_found',
          ambiguous ? rowMsg.ambiguousRelation(col.def.label, text) : rowMsg.relationNotFound(col.def.label, text),
          { column: col.index, field: col.key, value: text },
        ),
      );
    }
  }

  private async lookupExisting(drafts: Draft[], db: TenantConn): Promise<Map<string, number[]>> {
    const key = this.plan.upsertKey;
    if (key.length === 0) return new Map();
    const tuples = drafts.filter((d) => !d.errors.length && tupleKey(this.binding, key, d.values) !== null).map((d) => d.values);
    return findExisting(db, this.binding, key, tuples);
  }

  private finalize(d: Draft, existing: Map<string, number[]>): PreparedRow | null {
    const { rowNo } = d.row;
    const keyFields = this.plan.upsertKey;
    const firstKeyCol = keyFields.length ? this.plan.byField.get(keyFields[0]!) : undefined;
    let existingId: number | null = null;

    const tk = keyFields.length ? tupleKey(this.binding, keyFields, d.values) : null;
    if (tk !== null) {
      const first = this.seen.get(tk);
      if (first !== undefined) {
        d.errors.push(rowError(rowNo, 'duplicate_in_file', rowMsg.duplicateInFile(first), { column: firstKeyCol?.index, field: keyFields[0] }));
        return null;
      }
      this.seen.set(tk, rowNo);
      const ids = existing.get(tk) ?? [];
      if (ids.length > 1) {
        const label = this.model.fields[keyFields[0]!]!.label;
        d.errors.push(rowError(rowNo, 'ambiguous_match', rowMsg.ambiguousRelation(label, String(d.values[keyFields[0]!])), { column: firstKeyCol?.index, field: keyFields[0] }));
        return null;
      }
      existingId = ids[0] ?? null;
    }

    if (existingId !== null) {
      if (this.options.onExisting === 'error') {
        d.errors.push(rowError(rowNo, 'already_exists', rowMsg.alreadyExists(), { column: firstKeyCol?.index, field: keyFields[0] }));
        return null;
      }
      const action: RowAction = this.options.onExisting === 'skip' ? 'skip' : 'update';
      return { rowNo, cells: d.row.cells, values: d.values, virtuals: d.virtuals, existingId, action };
    }

    for (const [key, f] of Object.entries(this.model.fields)) {
      if (!f.required || f.sql || f.virtual || f.readonly || f.default !== undefined) continue;
      if (d.values[key] == null || d.values[key] === '') {
        const col = this.plan.byField.get(key);
        d.errors.push(rowError(rowNo, 'required', rowMsg.required(f.label), { column: col?.index, field: key }));
      }
    }
    if (d.errors.length) return null;
    return { rowNo, cells: d.row.cells, values: d.values, virtuals: d.virtuals, existingId: null, action: 'create' };
  }
}
