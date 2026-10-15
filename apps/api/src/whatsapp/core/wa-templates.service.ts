/**
 * OWNER: M1. The center's templates (wa-templates.controller.ts is the HTTP contract; the set is @ecms/shared
 * whatsapp-templates.ts WA_TEMPLATE_SET):
 *   list    one wa_templates row per (kind, language) of the current set (created `draft`), plus any older set's rows;
 *   submit  POST /{waba}/message_templates with the shared builders (templateSubmissions) for every row of the current set
 *           still `draft` or `rejected` → `pending` (or Meta's answer), Meta's id kept; Meta refusing the submission
 *           records `rejected` with its message; a name Meta already has is read back instead (2388024); Meta
 *           unreachable → 503 after keeping what went through; a refused token pauses (422 wa_token_invalid);
 *   sync    GET /{waba}/message_templates (paged, our names only) → status / reason / category; a NEW rejection and a
 *           category change (MARKETING flagged in category_changed_to) notify once.
 * Any change drops the OTP route readiness (waConfigChanged → OTP_CENTER_ROUTE.invalidate).
 */
import { sql } from 'drizzle-orm';
import {
  WA_TEMPLATE_KINDS, WA_TEMPLATE_SET, WA_TEMPLATE_SET_VERSION, isUtilityTemplate, templateSubmissions, waTemplateLanguages,
  type WaTemplateCategory, type WaTemplateDto, type WaTemplateKind, type WaTemplatesResponse, type WaTemplateStatus,
} from '@ecms/shared';
import { runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { audit } from '../../modules/billing/ledger.js';
import { toIso } from '../../modules/billing/sql.js';
import { waError } from '../wa-http.js';
import { scrubGraphText, waGraph } from './graph.js';
import { centerCredentials } from './wa-creds.js';
import { waConfigChanged } from './wa-listeners.js';
import { waNotify } from './wa-notify.js';
import { pauseWa } from './wa-pause.js';
import { TEMPLATE_STATUS, templateKindOf } from './wa-processor.js';
import { all, first } from './wa-sql.js';

interface TemplateRow {
  id: number;
  kind: WaTemplateKind;
  language: 'ar' | 'en';
  name: string;
  set_version: number;
  category: WaTemplateCategory;
  meta_id: string | null;
  status: WaTemplateStatus;
  reason: string | null;
  category_changed_to: WaTemplateCategory | null;
  updated_at: Date;
}

const CATEGORIES: readonly WaTemplateCategory[] = ['UTILITY', 'AUTHENTICATION', 'MARKETING'];
const asCategory = (v: unknown): WaTemplateCategory | null => {
  const s = typeof v === 'string' ? v.toUpperCase() : '';
  return (CATEGORIES as readonly string[]).includes(s) ? (s as WaTemplateCategory) : null;
};
const paramsOf = (kind: WaTemplateKind): string[] => {
  const d = WA_TEMPLATE_SET[kind];
  return isUtilityTemplate(d) ? d.params.map((p) => p.name) : ['code'];
};

const dto = (r: TemplateRow): WaTemplateDto => ({
  kind: r.kind, language: r.language, name: r.name, setVersion: r.set_version, category: r.category, status: r.status, reason: r.reason ?? null,
  categoryChangedTo: r.category_changed_to ?? null, metaId: r.meta_id ?? null, updatedAt: toIso(r.updated_at)!,
});

/** The current set's rows (created `draft` when missing). */
export async function ensureTemplateRows(conn: TenantConn): Promise<void> {
  for (const kind of WA_TEMPLATE_KINDS) {
    const def = WA_TEMPLATE_SET[kind];
    for (const language of waTemplateLanguages(kind)) {
      await conn.execute(sql`insert into wa_templates (kind, language, name, set_version, category, status, params)
        values (${kind}, ${language}, ${def.name}, ${WA_TEMPLATE_SET_VERSION}, ${def.category}, 'draft', ${JSON.stringify(paramsOf(kind))}::jsonb)
        on conflict (name, language) do nothing`);
    }
  }
}

/** GET WA_PATHS.templates. */
export async function listWaTemplates(conn: TenantConn): Promise<WaTemplatesResponse> {
  await ensureTemplateRows(conn);
  const rows = await all<TemplateRow>(conn, sql`select id, kind, language, name, set_version, category, meta_id, status, reason, category_changed_to, updated_at
    from wa_templates order by set_version desc, kind, language`);
  const order = new Map<string, number>(WA_TEMPLATE_KINDS.map((k, i) => [k, i]));
  rows.sort((a, b) => b.set_version - a.set_version || (order.get(a.kind) ?? 99) - (order.get(b.kind) ?? 99) || a.language.localeCompare(b.language));
  return { setVersion: WA_TEMPLATE_SET_VERSION, templates: rows.map(dto) };
}

async function creds(tenant: TenantRecord) {
  const c = await centerCredentials(tdb(), tenant);
  if (!c.ok) throw waError(c.why === 'key_missing' ? 'wa_server_key_missing' : 'wa_not_configured');
  return c.creds;
}

/** POST WA_PATHS.templatesSubmit (see the file comment). */
export async function submitWaTemplates(tenant: TenantRecord, actor: { userId: number | null; ip: string | null }): Promise<WaTemplatesResponse> {
  const db = tdb();
  const c = await creds(tenant);
  await ensureTemplateRows(db);
  const todo = await all<TemplateRow>(db, sql`select id, kind, language, name, set_version, category, meta_id, status, reason, category_changed_to, updated_at
    from wa_templates where set_version = ${WA_TEMPLATE_SET_VERSION} and status in ('draft', 'rejected') order by id`);
  const g = waGraph();
  let submitted = 0;
  let unavailable = false;
  try {
    for (const row of todo) {
      const def = WA_TEMPLATE_SET[row.kind];
      if (!def || def.name !== row.name) continue;
      const body = templateSubmissions(def).find((s) => s['language'] === row.language);
      if (!body) continue;
      const r = await g.call<{ id?: string; status?: string; category?: string }>('POST', `${c.wabaId}/message_templates`, { auth: { token: c.token }, json: body });
      if (r.ok) {
        const status = TEMPLATE_STATUS[String(r.data.status ?? 'PENDING').toUpperCase()] ?? 'pending';
        const cat = asCategory(r.data.category);
        await db.execute(sql`update wa_templates set status = ${status}, meta_id = ${r.data.id ?? null}, reason = null, submitted_at = now(), updated_at = now(),
          category_changed_to = ${cat && cat !== row.category ? cat : null}, params = ${JSON.stringify(paramsOf(row.kind))}::jsonb where id = ${row.id}`);
        submitted++;
        continue;
      }
      const e = r.error;
      if (e.pause) {
        await pauseWa(db, tenant.id, e.pause);
        throw waError('wa_token_invalid');
      }
      if (e.kind === 'transport' || (e.httpStatus ?? 0) >= 500) {
        unavailable = true;
        break;
      }
      if (e.subcode === 2388024) {
        // Meta already has this name + language: read its state back
        await syncWaTemplates(tenant, null, row.name);
        continue;
      }
      await db.execute(sql`update wa_templates set status = 'rejected', reason = ${scrubGraphText(e.userMessage ?? e.message, [c.token]) || `graph_${e.code}`},
        submitted_at = now(), updated_at = now() where id = ${row.id}`);
    }
  } finally {
    if (submitted) {
      await runInTx((tx) => audit(tx, { userId: actor.userId, model: 'wa-templates', recordId: 0, action: 'update', changes: { submitted }, ip: actor.ip }));
      waConfigChanged(tenant.id);
    }
  }
  if (unavailable) throw waError('wa_graph_unavailable', { submitted });
  return listWaTemplates(db);
}

interface MetaTemplate {
  id?: string;
  name?: string;
  language?: string;
  status?: string;
  category?: string;
  rejected_reason?: string;
}

/**
 * POST WA_PATHS.templatesSync (see the file comment); `only` = one name (submit's duplicate case). `actor` null: no
 * audit row (an internal read-back).
 */
export async function syncWaTemplates(tenant: TenantRecord, actor: { userId: number | null; ip: string | null } | null, only?: string): Promise<WaTemplatesResponse> {
  const db = tdb();
  const c = await creds(tenant);
  await ensureTemplateRows(db);
  const g = waGraph();
  const found: MetaTemplate[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await g.call<{ data?: MetaTemplate[]; paging?: { next?: string; cursors?: { after?: string } } }>('GET', `${c.wabaId}/message_templates`, {
      auth: { token: c.token }, query: { fields: 'id,name,language,status,category,rejected_reason', limit: 100, ...(only ? { name: only } : {}), ...(after ? { after } : {}) },
    });
    if (!r.ok) {
      if (r.error.pause) {
        await pauseWa(db, tenant.id, r.error.pause);
        throw waError('wa_token_invalid');
      }
      throw waError('wa_graph_unavailable');
    }
    found.push(...(r.data.data ?? []));
    after = r.data.paging?.cursors?.after;
    if (!r.data.paging?.next || !after) break;
  }
  let changed = 0;
  for (const t of found) {
    const name = typeof t.name === 'string' ? t.name : '';
    const language = t.language === 'ar' || t.language === 'en' ? t.language : null;
    const kind = templateKindOf(name);
    const status = TEMPLATE_STATUS[String(t.status ?? '').toUpperCase()];
    if (!kind || !language || !status) continue;
    const version = Number(/_v(\d+)$/.exec(name)?.[1] ?? WA_TEMPLATE_SET_VERSION);
    const metaCat = asCategory(t.category);
    const ownCat = version === WA_TEMPLATE_SET_VERSION ? WA_TEMPLATE_SET[kind].category : (metaCat ?? 'UTILITY');
    const reason = status === 'rejected' && t.rejected_reason && t.rejected_reason !== 'NONE' ? scrubGraphText(t.rejected_reason) : null;
    const r = await first<{ kind: WaTemplateKind; before: WaTemplateStatus | null; beforeCat: WaTemplateCategory | null; category: WaTemplateCategory; changed_to: WaTemplateCategory | null; submitted: number | null }>(db, sql`
      with old as (select status, category_changed_to from wa_templates where name = ${name} and language = ${language})
      insert into wa_templates (kind, language, name, set_version, category, meta_id, status, reason, category_changed_to, params, submitted_at)
      values (${kind}, ${language}, ${name}, ${version}, ${ownCat}, ${t.id ?? null}, ${status}, ${reason},
        ${metaCat && metaCat !== ownCat ? metaCat : null}, ${JSON.stringify(paramsOf(kind))}::jsonb, now())
      on conflict (name, language) do update set meta_id = coalesce(excluded.meta_id, wa_templates.meta_id), status = excluded.status, reason = excluded.reason,
        category_changed_to = case when ${metaCat}::text is null then wa_templates.category_changed_to
          when ${metaCat}::text = wa_templates.category then null else ${metaCat}::text end,
        updated_at = case when wa_templates.status is distinct from excluded.status or wa_templates.meta_id is distinct from excluded.meta_id
          or wa_templates.category_changed_to is distinct from excluded.category_changed_to then now() else wa_templates.updated_at end
      returning kind, (select status from old) as before, (select category_changed_to from old) as "beforeCat", category, category_changed_to as changed_to,
        (extract(epoch from submitted_at))::bigint as submitted`);
    if (!r) continue;
    if (r.before !== status || r.beforeCat !== r.changed_to) changed++;
    if (status === 'rejected' && r.before !== 'rejected') {
      await waNotify(db, tenant.id, 'whatsapp.template_rejected', { kind, name, reason, category: null }, `wa-tpl-rejected:${name}:${language}:${r.submitted ?? 0}`);
    }
    if (r.changed_to && r.changed_to !== r.beforeCat) {
      await waNotify(db, tenant.id, 'whatsapp.template_rejected', { kind, name, reason: null, category: r.changed_to }, `wa-tpl-category:${name}:${language}:${r.changed_to}`);
    }
  }
  if (changed) waConfigChanged(tenant.id);
  if (actor) await runInTx((tx) => audit(tx, { userId: actor.userId, model: 'wa-templates', recordId: 0, action: 'update', changes: { synced: found.length, changed }, ip: actor.ip }));
  return listWaTemplates(db);
}
