import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import {
  bulkEditFields, escapeLike, normalizeArabic,
  type BulkRequest, type BulkResponse, type M2O, type NameSearchRequest, type ReadGroupRequest, type ReadGroupResponse, type RecordData, type SearchRequest, type SearchResponse,
} from '@ecms/shared';
import { apiError } from '../core/http/errors.js';
import { BULK_MAX, BULK_PER_RECORD_MAX } from './dto.js';
import { domainMentions, sqlAnd } from './query/domain-compiler.js';
import { hiddenFields } from './query/field-access.js';
import { baseColumn, fieldExpr } from './query/fields.js';
import {
  DEFAULT_GROUP_LIMIT, MAX_GROUP_LIMIT, mapGroupRow, parseAggregates, parseGroupBy, readGroupQuery,
} from './query/group-by.js';
import { compileOrder } from './query/order.js';
import { defaultListFields, validateFields } from './query/read.js';
import { compileSearch, searchKeys } from './query/search.js';
import { buildWhere, securityWhere, type WhereInput } from './query/where.js';
import { NOT_FOUND, countWhere, matchingIds, readOne, readOneOr404, searchRecords, selectRows } from './records.js';
import { inWriteTx, openScope, type EngineAction, type EngineScope } from './scope.js';
import { mapWriteError } from './write/pg-errors.js';
import { validateWrite } from './write/validator.js';
import { deleteRecords, hasUpdateHooks, insertRecord, lockRows, setActive, updateRecord, updateRecords } from './write-ops.js';

export const SEARCH_DEFAULT_LIMIT = 80;
export const SEARCH_MAX_LIMIT = 200;
export const NAME_SEARCH_DEFAULT_LIMIT = 8;
const NAME_SEARCH_MAX_LIMIT = 50;

const clamp = (v: number | undefined, def: number, max: number): number => Math.min(Math.max(Math.trunc(v ?? def), 1), max);

const OUTSIDE_RULES = { ar: 'لا يمكنك حفظ سجل خارج نطاق صلاحياتك', en: 'You cannot save a record outside your access rules' };

/** After a write: the record must still satisfy baseDomain/record rules, else 403 (and the tx rolls back). */
async function visibleOr403(w: EngineScope, id: number): Promise<RecordData> {
  const rec = await readOne(w, id);
  if (!rec) throw apiError(403, 'record_rule', OUTSIDE_RULES, { model: w.binding.meta.name, id });
  return rec;
}

const BULK_ACTION_PERM: Record<BulkRequest['action'], EngineAction> = { archive: 'update', unarchive: 'update', update: 'update', delete: 'delete' };

/**
 * A bulk 'update' («تعديل جماعي») may set only the fields flagged `bulkEdit` in the registry (opt-in: their hooks make a
 * per-record change safe in bulk): any other key — unknown, read-only or simply not flagged — is 422
 * bulk_field_not_allowed, before anything is read or locked.
 */
function assertBulkEditable(b: EngineScope['binding'], values: Record<string, unknown> | undefined): void {
  const allowed = new Set(bulkEditFields(b.meta));
  const refused = Object.keys(values ?? {}).filter((k) => !allowed.has(k));
  if (!refused.length) return;
  throw apiError(422, 'bulk_field_not_allowed', {
    ar: 'لا يمكن تعديل هذا الحقل تعديلًا جماعيًا',
    en: 'This field cannot be changed for many records at once',
  }, { fields: refused, allowed: [...allowed] });
}

/**
 * Generic, registry-driven model engine (Odoo-like): search, read_group, name_search, CRUD and bulk on
 * any registered model, on tenant and platform hosts. Every public method resolves the model, the
 * database and the permission from the request context, so it can also be called by other modules.
 */
@Injectable()
export class EngineService {
  async search(model: string, req: SearchRequest): Promise<SearchResponse> {
    const s = openScope(model, 'read');
    const hidden = hiddenFields(s.binding, s.user);
    const order = compileOrder(s.binding, req.order, hidden);
    const keys = req.fields ? validateFields(s.binding, req.fields, hidden) : defaultListFields(s.binding, order.terms.map((t) => t.field), hidden);
    const where = buildWhere(s.binding, s.env, s.user, req);
    const limit = clamp(req.limit, SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT);
    return searchRecords(s, where, order.sql, keys, limit, Math.max(0, Math.trunc(req.offset ?? 0)));
  }

  async readGroup(model: string, req: ReadGroupRequest): Promise<ReadGroupResponse> {
    const s = openScope(model, 'read');
    const hidden = hiddenFields(s.binding, s.user);
    const levels = parseGroupBy(s.binding, req.groupBy, hidden);
    const aggs = parseAggregates(s.binding, req.sums, hidden);
    const where = buildWhere(s.binding, s.env, s.user, req);
    const limit = clamp(req.limit, DEFAULT_GROUP_LIMIT, MAX_GROUP_LIMIT);
    const res = await s.conn.execute(readGroupQuery(s.binding, levels, aggs, where, limit));
    const rows = res.rows as Record<string, unknown>[];
    return {
      groups: rows.map((r) => mapGroupRow(levels, aggs, r, s.lang)),
      total: rows.length ? Number(rows[0]!['total'] ?? 0) : 0,
    };
  }

  async nameSearch(model: string, req: NameSearchRequest): Promise<M2O[]> {
    const s = openScope(model, 'read');
    const b = s.binding;
    const rec = fieldExpr(b, b.meta.rec);
    const fields = [...new Set([b.meta.rec, ...searchKeys(b)])];
    const q = req.q?.trim();
    const where = sqlAnd([buildWhere(b, s.env, s.user, { domain: req.domain }), compileSearch(b, q, fields)]);
    const order: SQL[] = [];
    if (q) order.push(sql`(ecms_norm(${rec}::text) like ecms_norm(${escapeLike(normalizeArabic(q))}) || '%') desc`);
    order.push(sql`${rec} asc nulls last`, sql`${baseColumn(b, 'id')} desc`);
    const limit = clamp(req.limit, NAME_SEARCH_DEFAULT_LIMIT, NAME_SEARCH_MAX_LIMIT);
    const rows = await selectRows(s, { id: baseColumn(b, 'id'), display: sql<string>`${rec}::text` }, where, order, limit);
    return rows.map((r) => ({ id: Number(r['id']), display: String(r['display'] ?? `#${String(r['id'])}`) }));
  }

  async get(model: string, id: number): Promise<RecordData> {
    return readOneOr404(openScope(model, 'read'), id);
  }

  async create(model: string, body: unknown): Promise<RecordData> {
    const s = openScope(model, 'create');
    const values = validateWrite(s.binding, body, 'create');
    return this.guard(s, 'write', () => inWriteTx(s, async (w) => visibleOr403(w, await insertRecord(w, values))));
  }

  async update(model: string, id: number, body: unknown): Promise<RecordData> {
    const s = openScope(model, 'update');
    const values = validateWrite(s.binding, body, 'update');
    return this.guard(s, 'write', () => inWriteTx(s, async (w) => {
      const old = (await lockRows(w, [id], Object.keys(values))).get(id);
      if (!old) throw apiError(404, 'not_found', NOT_FOUND, { model, id });
      await updateRecord(w, old, values);
      return visibleOr403(w, id);
    }));
  }

  /** DELETE: archives archivable models (Odoo-style), hard-deletes the others (409 in_use on FK). */
  async remove(model: string, id: number): Promise<void> {
    const s = openScope(model, 'delete');
    await this.guard(s, 'delete', () => inWriteTx(s, async (w) => {
      const archivable = !!w.binding.meta.archivable && 'active' in w.binding.allColumns;
      const locked = await lockRows(w, [id], archivable ? ['active'] : []);
      if (!locked.has(id)) throw apiError(404, 'not_found', NOT_FOUND, { model, id });
      if (archivable) await setActive(w, [id], false, locked);
      else await deleteRecords(w, [id]);
    }));
  }

  async bulk(model: string, req: BulkRequest): Promise<BulkResponse> {
    const s = openScope(model, BULK_ACTION_PERM[req.action]);
    const b = s.binding;
    const archivable = !!b.meta.archivable && 'active' in b.allColumns;
    if ((req.action === 'archive' || req.action === 'unarchive') && !archivable) {
      throw apiError(400, 'not_archivable', { ar: 'الأرشفة غير متاحة في هذه الشاشة', en: 'This model cannot be archived' });
    }
    if (req.action === 'update') assertBulkEditable(b, req.values);
    const values = req.action === 'update' ? validateWrite(b, req.values ?? {}, 'update') : {};
    if (req.action === 'update' && !Object.keys(values).length) {
      throw apiError(422, 'validation', { ar: 'لا توجد تعديلات لحفظها', en: 'Nothing to update' }, { issues: [] });
    }
    const ids = await this.bulkIds(s, req);
    // a bounded transaction: per-record work (hooks) and every bulk 'update' hold row locks for the whole request
    const perRecord = req.action === 'update' || (req.action !== 'delete' && hasUpdateHooks(s));
    if (perRecord && ids.length > BULK_PER_RECORD_MAX) {
      throw apiError(422, 'bulk_too_large', {
        ar: `عدد السجلات كبير جدًا (${ids.length})، والحد الأقصى في المرة الواحدة ${BULK_PER_RECORD_MAX}`,
        en: `Too many records (${ids.length}); at most ${BULK_PER_RECORD_MAX} per request`,
      }, { total: ids.length, max: BULK_PER_RECORD_MAX });
    }
    const affected = await this.guard(s, req.action === 'delete' ? 'delete' : 'write', () => inWriteTx(s, async (w) => {
      switch (req.action) {
        case 'archive': return (await setActive(w, ids, false)).length;
        case 'unarchive': return (await setActive(w, ids, true)).length;
        case 'delete': return (await deleteRecords(w, ids)).length;
        case 'update': return updateRecords(w, await lockRows(w, ids, Object.keys(values)), ids, values);
      }
    }));
    return { affected };
  }

  /** Target ids of a bulk request: explicit ids (filtered by security) or all matches of domain+search. */
  private async bulkIds(s: EngineScope, req: BulkRequest): Promise<number[]> {
    const b = s.binding;
    const idCol = baseColumn(b, 'id');
    if (req.ids) {
      if (!req.ids.length) return [];
      const where = sqlAnd([sql`${idCol} = any(${sql.param(req.ids)}::int[])`, securityWhere(b, s.env, s.user)]);
      return matchingIds(s, where, [sql`${idCol} asc`], BULK_MAX);
    }
    const input: WhereInput = { domain: req.domain, search: req.search };
    if (req.action === 'unarchive' && !domainMentions(req.domain, 'active')) input.active = 'archived';
    const where = buildWhere(b, s.env, s.user, input);
    const total = await countWhere(s, where);
    if (total > BULK_MAX) {
      throw apiError(400, 'bulk_too_large', { ar: `عدد السجلات كبير جدًا (${total})، ضيّق نطاق البحث`, en: `Too many records (${total}); narrow the filter` }, { total, max: BULK_MAX });
    }
    return matchingIds(s, where, [sql`${idCol} asc`], BULK_MAX);
  }

  /** Translate constraint violations of a write into API errors (422 field issues / 409 in_use). */
  private async guard<T>(s: EngineScope, op: 'write' | 'delete', fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw mapWriteError(s.binding, e, op) ?? e;
    }
  }
}
