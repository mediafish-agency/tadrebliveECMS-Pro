/**
 * `docMedia` (@ecms/shared learning/content.ts LrnDocMedia; p9-0 b6cb0d8): a document stores only an image's
 * `mediaId`, and the public file is content-addressed (`/files/t<id>/lrn/<aa>/<sha>-<w>.webp`), so every DTO that
 * carries documents carries the variants of the images its documents reference — ONE query per DTO:
 * `lrnDocsMediaIds(docs)` → `lrn_media where id = any(…)` and live (an image, ready, not deleted: THIS center's only, the
 * tenant database is the center's). An id that is not live is left out (the renderers show its alt text).
 * Callers pass only the documents the DTO actually shows: an attempt's view never passes the explanations, a review
 * passes them only when its mode shows them (L-Q1).
 */
import { sql } from 'drizzle-orm';
import { lrnDocsMediaIds, type LrnDoc, type LrnDocMedia } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { pgArray } from '../../modules/billing/sql.js';
import { referenceFilter, type AuthorScope } from '../authoring/scope.js';
import { diagramMediaFor } from '../diagrams/doc-diagrams.js';

type Variants = { w: number; path: string; bytes?: number; h?: number; sha256?: string }[] | null;

/**
 * The live image ids among `ids` (one query; an empty list costs nothing) — those `scope` may reference (security
 * review #10: a teacher-limited author only their own teacher's images and the center's; an id they may not use is
 * left out exactly like an unknown one, so the answer never tells which ids exist). No scope: every live image.
 */
export async function liveImageIds(conn: TenantConn, ids: readonly number[], scope: AuthorScope | null = null): Promise<Set<number>> {
  const list = [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31);
  if (!list.length) return new Set();
  const r = await conn.execute(sql`
    select id from lrn_media where id = any(${pgArray(list)}::int[]) and kind = 'image' and status = 'ready' and deleted_at is null
      and ${referenceFilter(scope, sql`owner_teacher_id`)}`);
  return new Set((r.rows as { id: number }[]).map((x) => Number(x.id)));
}

/**
 * Content-addressed images and SVGs are ONE row per content (whoever stored it first owns it). When a teacher-limited
 * author stores bytes another teacher already holds, they hold those bytes too: the row becomes the center's (no
 * owner), so both may reference it (security review #10's rule) — it then leaves the first teacher's own list.
 */
export async function shareContentWith(conn: TenantConn, id: number, s: AuthorScope): Promise<void> {
  if (!s.limited) return;
  await conn.execute(sql`
    update lrn_media set owner_teacher_id = null, updated_at = now(), updated_by = ${s.userId}
    where id = ${id} and owner_teacher_id is not null and owner_teacher_id is distinct from ${s.teacherId}`);
}

/**
 * The docMedia of a DTO's documents (null / undefined skipped). Phase 9b (depth, L-D): the documents' diagrams too, under
 * their `d<id>v<version>` keys (learning/diagrams/doc-diagrams.ts; one more query only when a document holds a diagram).
 */
export async function docMediaFor(conn: TenantConn, docs: readonly (LrnDoc | null | undefined)[]): Promise<LrnDocMedia> {
  const diagrams = await diagramMediaFor(conn, docs);
  const ids = lrnDocsMediaIds(docs);
  if (!ids.length) return diagrams;
  const r = await conn.execute(sql`
    select id, variants from lrn_media where id = any(${pgArray(ids)}::int[]) and kind = 'image' and status = 'ready' and deleted_at is null`);
  const out: LrnDocMedia = {};
  for (const row of r.rows as { id: number; variants: Variants }[]) {
    out[Number(row.id)] = (row.variants ?? []).map((v) => ({ w: v.w, path: v.path })).sort((a, b) => a.w - b.w);
  }
  return Object.assign(out, diagrams);
}
