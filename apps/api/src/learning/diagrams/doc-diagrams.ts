/**
 * L-D — the diagrams a document shows, for its renderers and its content check (@ecms/shared content.ts
 * `lrnDocDiagrams`, LrnDocMedia). A diagram node stores `{diagramId, version}` only, and its files are content-addressed,
 * so every DTO that carries documents carries them in its `docMedia` (ONE more query per DTO, only when a document holds
 * a diagram) under the key `lrnDiagramMediaKey(diagramId, version)` = `d<id>v<version>` beside the images' numeric ids:
 *   [{w: <the spec's width>, path: '/files/t<id>/lrn/<aa>/<sha>.svg'}, …the background image's WebP variants]
 * — the SVG (the shapes, transparent where a background shows) and the background's own variants, which the renderers
 * stack in one box (an SVG shown as `<img>` loads no picture of its own). Live rows of THIS center only (the tenant
 * database is the center's): a version whose SVG is not a ready image is left out (the renderers then show the alt text);
 * a background that is not a live image is left out (the shapes show on white).
 */
import { sql } from 'drizzle-orm';
import { lrnDocDiagrams, type LrnDoc, type LrnDocMedia } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { pgArray } from '../../modules/billing/sql.js';
import { referenceFilter, type AuthorScope } from '../authoring/scope.js';
import { LRN_DIAGRAM_SVG_PATH_RE, lrnDiagramMediaKey } from '../../site-kit/learning-render.js';

export { lrnDiagramMediaKey };

type Ref = { diagramId: number; version: number };
type Variants = { w: number; path: string }[] | null;

/** Every diagram of several documents, without duplicates. */
export function docsDiagrams(docs: readonly (LrnDoc | null | undefined)[]): Ref[] {
  const out: Ref[] = [];
  for (const d of docs) if (d) for (const r of lrnDocDiagrams(d)) if (!out.some((x) => x.diagramId === r.diagramId && x.version === r.version)) out.push(r);
  return out;
}

const validRef = (r: Ref): boolean => [r.diagramId, r.version].every((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31);

/**
 * The versions among `refs` that exist in this center (the content check; one query) — of the diagrams `scope` may
 * reference (security review #10: a teacher-limited author only their own teacher's and the center's; null = any).
 */
export async function liveDiagramVersions(conn: TenantConn, refs: readonly Ref[], scope: AuthorScope | null = null): Promise<Set<string>> {
  const list = refs.filter(validRef);
  if (!list.length) return new Set();
  const r = await conn.execute(sql`
    select v.diagram_id, v.version_no from lrn_diagram_versions v
    join lrn_diagrams d on d.id = v.diagram_id and ${referenceFilter(scope, sql`d.owner_teacher_id`)}
    join lrn_media m on m.id = v.svg_media_id and m.kind = 'image' and m.status = 'ready' and m.deleted_at is null
    where (v.diagram_id, v.version_no) in (select * from unnest(${pgArray(list.map((x) => x.diagramId))}::int[], ${pgArray(list.map((x) => x.version))}::int[]))`);
  return new Set((r.rows as { diagram_id: number; version_no: number }[]).map((x) => lrnDiagramMediaKey(Number(x.diagram_id), Number(x.version_no))));
}

/** The docMedia entries of the diagrams of a DTO's documents (merged into docMediaFor's map). */
export async function diagramMediaFor(conn: TenantConn, docs: readonly (LrnDoc | null | undefined)[]): Promise<LrnDocMedia> {
  const refs = docsDiagrams(docs).filter(validRef);
  if (!refs.length) return {};
  const r = await conn.execute(sql`
    select v.diagram_id, v.version_no, (v.spec->>'width')::int as width, m.variants as svg,
      case when jsonb_typeof(v.spec->'background') = 'object' and (v.spec->'background'->>'mediaId') ~ '^[0-9]{1,9}$'
        then (v.spec->'background'->>'mediaId')::int end as bg
    from lrn_diagram_versions v
    join lrn_media m on m.id = v.svg_media_id and m.kind = 'image' and m.status = 'ready' and m.deleted_at is null
    where (v.diagram_id, v.version_no) in (select * from unnest(${pgArray(refs.map((x) => x.diagramId))}::int[], ${pgArray(refs.map((x) => x.version))}::int[]))`);
  const rows = r.rows as { diagram_id: number; version_no: number; width: number; svg: Variants; bg: number | null }[];
  const bgIds = [...new Set(rows.map((x) => x.bg).filter((x): x is number => !!x))];
  const bgs = new Map<number, { w: number; path: string }[]>();
  if (bgIds.length) {
    const b = await conn.execute(sql`
      select id, variants from lrn_media where id = any(${pgArray(bgIds)}::int[]) and kind = 'image' and status = 'ready' and deleted_at is null
        and coalesce(mime, '') <> 'image/svg+xml'`);
    for (const row of b.rows as { id: number; variants: Variants }[]) bgs.set(Number(row.id), (row.variants ?? []).map((v) => ({ w: v.w, path: v.path })).sort((a, z) => a.w - z.w));
  }
  const out: Record<string, { w: number; path: string }[]> = {};
  for (const row of rows) {
    const svg = (row.svg ?? []).find((v) => LRN_DIAGRAM_SVG_PATH_RE.test(v.path));
    if (!svg) continue;
    out[lrnDiagramMediaKey(Number(row.diagram_id), Number(row.version_no))] = [{ w: Number(row.width) || svg.w, path: svg.path }, ...(row.bg ? bgs.get(row.bg) ?? [] : [])];
  }
  return out as unknown as LrnDocMedia;
}
