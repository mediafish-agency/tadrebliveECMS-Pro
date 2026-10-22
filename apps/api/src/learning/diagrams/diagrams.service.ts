/**
 * L-D — «الرسوم التوضيحية» and «الصيغ البنائية» (docs/PHASE9-LMS-PLAN.md §7.7; @ecms/shared learning/diagram.ts,
 * LrnDiagramDto / LrnDiagramWrite / LrnMoleculeRequest / LrnMoleculeDto; tenant 0019 lrn_diagrams + the IMMUTABLE
 * lrn_diagram_versions):
 *   - a diagram is DATA (the strict spec), never markup. Every write is a NEW version (POST = version 1, PUT = the next;
 *     an unchanged spec answers the current version without a new one): the spec checked (checkLrnDiagram → 422
 *     learn_diagram_invalid {issues}), its background a live picture of THIS center (WebP; never an SVG), the browser's
 *     raster copy (`pngMediaId`, uploaded first through POST LEARNING_PATHS.images for print and WhatsApp) a live picture
 *     too, then the SVG rendered HERE through an escaping template (diagram-svg.ts) and stored content-addressed
 *     (svg-media.ts). A document points at `{diagramId, version}`: a version never changes, so an old lesson keeps the
 *     drawing it was written with;
 *   - a molecule: a SMILES or a molfile → OpenChemLib in Node (molecule-svg.ts: the canonical SMILES, the drawing made
 *     again from it, the SVG written again from a whitelist) → stored the same way → `{smiles, mediaId, svgPath}`, what the
 *     `molecule` node stores (422 learn_molecule_invalid {reason} when it cannot be read);
 *   - the record rule (scope.ts): a teacher-limited user lists, reads and changes only the diagrams of their own teacher
 *     (another's answers 404 learn_item_not_found, as a missing one); a diagram in a document is shown to whoever reads
 *     that document (docMedia), whoever drew it.
 */
import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  LRN_DIAGRAM_LIMITS, LRN_MOLECULE_DAILY, cairoToday, checkLrnDiagram, type LrnDiagramDto, type LrnDiagramSpec, type LrnMoleculeDto,
} from '@ecms/shared';
import { currentTenant, tdb } from '../../core/tenancy/tenant-context.js';
import { lrnDiagramVersions, lrnDiagrams } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { LIMITS_RESOLVER, type LimitsResolver } from '../contracts.js';
import { learnError } from '../learning-http.js';
import { authorScope, canRead, referenceFilter, type AuthorScope } from '../authoring/scope.js';
import { LearningStorageQuota } from '../media/storage-quota.js';
import { renderLrnDiagramSvg } from './diagram-svg.js';
import { LRN_MOLECULE_LIMITS, precheckMolecule, runMolecule } from './molecule-svg.js';
import { LRN_SVG_MIME, prepareLrnSvg, storeLrnSvg, withLrnSvg } from './svg-media.js';
import { pgError } from '../../registry/write/pg-errors.js';

/* ------------------------------------------------------------------ request schemas */

export const DiagramListQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  before: z.coerce.number().int().positive().optional(),
});
export const DiagramGetQuerySchema = z.object({ version: z.coerce.number().int().positive().max(2 ** 31 - 1).optional() });
export const DiagramWriteSchema = z.strictObject({
  title: z.string().trim().max(LRN_DIAGRAM_LIMITS.titleMax).optional(),
  spec: z.unknown(),
  pngMediaId: z.number().int().positive().max(2 ** 31 - 1).nullable().optional(),
});
export const MoleculeRequestSchema = z.union([
  z.strictObject({ smiles: z.string().max(4000) }),
  z.strictObject({ molfile: z.string().max(LRN_MOLECULE_LIMITS.molfileMax + 1000) }),
]);
export type DiagramListQuery = z.infer<typeof DiagramListQuerySchema>;
export type DiagramGetQuery = z.infer<typeof DiagramGetQuerySchema>;
export type DiagramWriteBody = z.infer<typeof DiagramWriteSchema>;
export type MoleculeRequestBody = z.infer<typeof MoleculeRequestSchema>;

/* ------------------------------------------------------------------ helpers */

/**
 * The centers' structures today (LRN_MOLECULE_DAILY; security review #1): the drawings sent to the molecule worker and,
 * of them, the ones that ran out of time — per center and Cairo day, in this process's memory.
 */
export class MoleculeDaily {
  private readonly days = new Map<string, { drawings: number; timeouts: number }>();

  private entry(tenantId: number, now: Date): { drawings: number; timeouts: number } {
    const day = cairoToday(now);
    const k = `${tenantId}:${day}`;
    let e = this.days.get(k);
    if (!e) {
      // yesterday's counts go when a new day starts (the map holds one day per active center)
      for (const key of this.days.keys()) if (!key.endsWith(`:${day}`)) this.days.delete(key);
      e = { drawings: 0, timeouts: 0 };
      this.days.set(k, e);
    }
    return e;
  }

  /** One more drawing for the center (429 learn_molecule_limit past either daily count). */
  take(tenantId: number, now = new Date()): void {
    const e = this.entry(tenantId, now);
    if (e.drawings >= LRN_MOLECULE_DAILY.drawings || e.timeouts >= LRN_MOLECULE_DAILY.timeouts) {
      throw learnError('learn_molecule_limit', { limit: LRN_MOLECULE_DAILY.drawings });
    }
    e.drawings++;
  }

  /** The drawing ran out of time. */
  timedOut(tenantId: number, now = new Date()): void {
    this.entry(tenantId, now).timeouts++;
  }

  /** The drawing never ran (the worker's queue was full): not counted. */
  giveBack(tenantId: number, now = new Date()): void {
    const e = this.entry(tenantId, now);
    e.drawings = Math.max(0, e.drawings - 1);
  }

  /** Specs only. */
  clear(): void {
    this.days.clear();
  }
}
export const moleculeDaily = new MoleculeDaily();

const PAGE = 20;

/** The spec as stable JSON (sorted keys): the version's hash, and «unchanged» = the same hash. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
export const specHash = (spec: LrnDiagramSpec): string => createHash('sha256').update(stable(spec)).digest('hex');

interface DiagramRow {
  id: number;
  title: string;
  owner_teacher_id: number | null;
  owner_name: string | null;
  current_version: number;
  updated_at: Date | string;
}
interface VersionRow {
  diagram_id: number;
  version_no: number;
  spec: unknown;
  created_at: Date | string;
  svg: { w: number; path: string }[] | null;
  png: { w: number; path: string }[] | null;
}

const iso = (d: Date | string): string => (d instanceof Date ? d : new Date(d)).toISOString();

/**
 * Is `id` a live picture of this center (a WebP image: never an SVG, never a PDF or a video) that the author may use
 * (security review #10: a teacher-limited author's own teacher's or the center's — another teacher's answers like a
 * missing one)?
 */
async function livePicture(conn: TenantConn, id: number, s: AuthorScope): Promise<boolean> {
  return !!(await one(conn, sql`
    select 1 from lrn_media where id = ${id} and kind = 'image' and status = 'ready' and deleted_at is null and coalesce(mime, '') <> ${LRN_SVG_MIME}
      and ${referenceFilter(s, sql`owner_teacher_id`)}`));
}

/** Documents referencing each diagram (any version): lessons, course descriptions, question versions, quiz instructions. */
async function diagramUsage(conn: TenantConn, ids: readonly number[]): Promise<Map<number, number>> {
  if (!ids.length) return new Map();
  const r = await conn.execute(sql`
    with docs as (
      select body as doc from lrn_lessons where body is not null
      union all select description from lrn_courses where description is not null
      union all select jsonb_build_array(stem, choices, explanation) from lrn_question_versions
      union all select instructions from lrn_quizzes where instructions is not null
    ), refs as (
      select (x #>> '{}') as did from docs d cross join lateral jsonb_path_query(d.doc, 'lax $.**.diagramId') x
    )
    select did::int as id, count(*)::int as n from refs where did ~ '^[0-9]{1,9}$' and did::int = any(${pgArray(ids)}::int[]) group by 1`);
  return new Map((r.rows as { id: number; n: number }[]).map((x) => [Number(x.id), Number(x.n)]));
}

/**
 * A write whose spec the database still refuses (its checks: a size the shared check missed would be a bug — #14d made
 * them count alike) answers 422 learn_diagram_invalid, never a 500; the transaction rolled back with the SVG's row.
 */
async function specRefused<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e) {
    const pg = pgError(e);
    if (pg?.code === '23514' || pg?.code === '22P02' || pg?.code === '22P05') {
      throw learnError('learn_diagram_invalid', { issues: [{ path: 'spec', message: 'the drawing is larger than allowed or not valid' }] });
    }
    throw e;
  }
}

@Injectable()
export class LearningDiagramsService {
  /** learningStorageBytes through L-A1's resolver (the same rule as LearningStorageQuota's; no second provider of it) */
  private readonly quota: LearningStorageQuota;

  constructor(@Optional() @Inject(LIMITS_RESOLVER) limits?: LimitsResolver) {
    this.quota = new LearningStorageQuota(limits);
  }

  /* ---------------------------------------------------------------- reads */

  /** GET LEARNING_PATHS.diagrams ?q&before — newest first, 20 a page, the current version of each. */
  async list(q: DiagramListQuery): Promise<LrnDiagramDto[]> {
    const s = authorScope();
    const conn = tdb();
    const like = q.q ? `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const list = await rows<DiagramRow>(conn, sql`
      select d.id, d.title, d.owner_teacher_id, t.name_ar as owner_name, d.current_version, d.updated_at
      from lrn_diagrams d left join teachers t on t.id = d.owner_teacher_id
      where d.archived_at is null
        ${s.limited ? sql`and d.owner_teacher_id = ${s.teacherId}` : sql``}
        ${like ? sql`and d.title ilike ${like}` : sql``}
        ${q.before ? sql`and d.id < ${q.before}` : sql``}
      order by d.id desc limit ${PAGE}`);
    return this.dtos(conn, list, null);
  }

  /** GET LEARNING_PATHS.diagram(id) ?version — the diagram with that version's spec and files (default: the current). */
  async get(id: number, q: DiagramGetQuery): Promise<LrnDiagramDto> {
    const s = authorScope();
    const conn = tdb();
    const row = await this.load(conn, s, id);
    const [dto] = await this.dtos(conn, [row], q.version ?? null);
    if (!dto) throw learnError('learn_item_not_found');
    return dto;
  }

  private async load(conn: TenantConn, s: AuthorScope, id: number, lock = false): Promise<DiagramRow> {
    const row = await one<DiagramRow>(conn, sql`
      select d.id, d.title, d.owner_teacher_id, t.name_ar as owner_name, d.current_version, d.updated_at
      from lrn_diagrams d left join teachers t on t.id = d.owner_teacher_id where d.id = ${id} ${lock ? sql`for update of d` : sql``}`);
    if (!row || !canRead(s, row.owner_teacher_id === null ? null : Number(row.owner_teacher_id))) throw learnError('learn_item_not_found');
    return row;
  }

  /** The DTOs of `list` with the version `version` of each (null = its current one). */
  private async dtos(conn: TenantConn, list: readonly DiagramRow[], version: number | null): Promise<LrnDiagramDto[]> {
    if (!list.length) return [];
    const ids = list.map((d) => Number(d.id));
    const vers = await rows<VersionRow>(conn, sql`
      select v.diagram_id, v.version_no, v.spec, v.created_at, s.variants as svg, p.variants as png
      from lrn_diagram_versions v
      join lrn_media s on s.id = v.svg_media_id
      left join lrn_media p on p.id = v.png_media_id and p.deleted_at is null
      where v.diagram_id = any(${pgArray(ids)}::int[]) order by v.diagram_id, v.version_no`);
    const used = await diagramUsage(conn, ids);
    const out: LrnDiagramDto[] = [];
    for (const d of list) {
      const own = vers.filter((v) => Number(v.diagram_id) === Number(d.id));
      const want = version ?? Number(d.current_version);
      const v = own.find((x) => Number(x.version_no) === want);
      if (!v) continue;
      const png = [...(v.png ?? [])].sort((a, b) => b.w - a.w)[0];
      out.push({
        id: Number(d.id),
        title: d.title,
        ownerTeacher: d.owner_teacher_id === null ? null : { id: Number(d.owner_teacher_id), name: d.owner_name ?? '' },
        currentVersion: Number(d.current_version),
        versions: own.map((x) => ({ versionNo: Number(x.version_no), createdAt: iso(x.created_at) })),
        spec: v.spec,
        svgPath: v.svg?.[0]?.path ?? '',
        pngPath: png?.path ?? null,
        usedBy: used.get(Number(d.id)) ?? 0,
        updatedAt: iso(d.updated_at),
      });
    }
    return out;
  }

  /* ---------------------------------------------------------------- writes */

  /** The spec of a write (422 learn_diagram_invalid {issues}) with its pictures checked. */
  private async checked(conn: TenantConn, s: AuthorScope, body: DiagramWriteBody): Promise<LrnDiagramSpec> {
    const c = checkLrnDiagram(body.spec);
    if (!c.ok) throw learnError('learn_diagram_invalid', { issues: c.issues });
    const issues: { path: string; message: string }[] = [];
    if (c.spec.background && !(await livePicture(conn, c.spec.background.mediaId, s))) {
      issues.push({ path: 'spec.background.mediaId', message: `image ${c.spec.background.mediaId} is not a live picture of this center` });
    }
    if (body.pngMediaId && !(await livePicture(conn, body.pngMediaId, s))) issues.push({ path: 'pngMediaId', message: `image ${body.pngMediaId} is not a live picture of this center` });
    if (issues.length) throw learnError('learn_diagram_invalid', { issues });
    return c.spec;
  }

  /** POST LEARNING_PATHS.diagrams — a new diagram at version 1. */
  async create(body: DiagramWriteBody): Promise<LrnDiagramDto> {
    const s = authorScope();
    const spec = await this.checked(tdb(), s, body);
    const title = body.title ?? '';
    const svg = await prepareLrnSvg(this.quota, renderLrnDiagramSvg(spec), { title: title || 'diagram', width: spec.width, height: spec.height });
    // the SVG's row and the diagram's commit together (security review #14d: never an SVG row counted without its diagram)
    const id = await specRefused(() => withLrnSvg(svg, s, async (tx, svgId) => {
      const [d] = await tx.insert(lrnDiagrams).values({
        title, ownerTeacherId: s.limited && s.teacherId! > 0 ? s.teacherId : null, currentVersion: 1, createdBy: s.userId, updatedBy: s.userId,
      }).returning({ id: lrnDiagrams.id });
      await tx.insert(lrnDiagramVersions).values({
        diagramId: d!.id, versionNo: 1, spec, svgMediaId: svgId, pngMediaId: body.pngMediaId ?? null, hash: specHash(spec), createdBy: s.userId,
      });
      return d!.id;
    }));
    return this.get(id, {});
  }

  /** PUT LEARNING_PATHS.diagram(id) — the next version (the same spec again: the current one, unchanged). */
  async update(id: number, body: DiagramWriteBody): Promise<LrnDiagramDto> {
    const s = authorScope();
    await this.load(tdb(), s, id);
    const spec = await this.checked(tdb(), s, body);
    const hash = specHash(spec);
    const current = await one<{ hash: string; png_media_id: number | null }>(tdb(), sql`
      select v.hash, v.png_media_id from lrn_diagram_versions v join lrn_diagrams d on d.id = v.diagram_id and v.version_no = d.current_version where d.id = ${id}`);
    if (current?.hash === hash && (body.pngMediaId === undefined || (body.pngMediaId ?? null) === (current.png_media_id === null ? null : Number(current.png_media_id)))) {
      if (body.title !== undefined) await tdb().execute(sql`update lrn_diagrams set title = ${body.title}, updated_at = now(), updated_by = ${s.userId} where id = ${id}`);
      return this.get(id, {});
    }
    const svg = await prepareLrnSvg(this.quota, renderLrnDiagramSvg(spec), { title: body.title || 'diagram', width: spec.width, height: spec.height });
    await specRefused(() => withLrnSvg(svg, s, async (tx, svgId) => {
      const d = await this.load(tx, s, id, true);
      const next = Number(d.current_version) + 1;
      await tx.insert(lrnDiagramVersions).values({
        diagramId: id, versionNo: next, spec, svgMediaId: svgId, pngMediaId: body.pngMediaId ?? null, hash, createdBy: s.userId,
      });
      await tx.execute(sql`
        update lrn_diagrams set current_version = ${next}, ${body.title !== undefined ? sql`title = ${body.title},` : sql``} updated_at = now(), updated_by = ${s.userId}
        where id = ${id}`);
    }));
    return this.get(id, {});
  }

  /**
   * POST LEARNING_PATHS.molecules — a structure's canonical SMILES and its stored SVG. The text is checked first (an
   * answer at once, nothing counted); a drawing then counts toward the center's day (429 learn_molecule_limit) and runs
   * in the molecule worker (503 learn_molecule_busy when its queue is full; 422 {reason: too_complex} past its time).
   */
  async molecule(body: MoleculeRequestBody): Promise<LrnMoleculeDto> {
    const s = authorScope();
    const pre = precheckMolecule(body);
    if (!pre.ok) throw learnError('learn_molecule_invalid', { reason: pre.reason });
    const tenantId = currentTenant().id;
    moleculeDaily.take(tenantId);
    const r = await runMolecule(pre.job);
    if (!r.ok && r.reason === 'too_complex') moleculeDaily.timedOut(tenantId);
    if (!r.ok && (r.reason === 'busy' || r.reason === 'unavailable')) {
      moleculeDaily.giveBack(tenantId);
      throw learnError('learn_molecule_busy');
    }
    if (!r.ok) throw learnError('learn_molecule_invalid', { reason: r.reason });
    const svg = await storeLrnSvg(this.quota, s, r.svg, { title: r.smiles.slice(0, 200), width: r.width, height: r.height });
    return { smiles: r.smiles, mediaId: svg.id, svgPath: svg.path };
  }
}
