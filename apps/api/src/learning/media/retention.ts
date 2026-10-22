/**
 * R44 — the learning files' retention (L-A3's step; docs/PRIVACY.md R40–R45, docs/PHASE9-LMS-PLAN.md §10.3, §5.5):
 *   - a file deleted in «ملفات التعلّم» (status `deleted`) more than LRN_FILES_RETENTION.deletedDays (7) days ago: its
 *     object goes (a PDF / video source from the learning store; an image's variants from the public media store —
 *     UNLESS a live image row of this center holds the same sha256: the files are content-addressed and shared, the
 *     same picture uploaded again after a delete is the same files), then the row;
 *   - an upload still `uploading` more than LRN_FILES_RETENTION.abandonedDays (2) days after its start (its URLs died
 *     after 1 h, its reservation stopped counting at its 24 h expiry; the bucket's lifecycle aborts the multipart upload
 *     after 2 days too): the multipart upload aborted / the object and a single PUT's staged object (`up/<key>`, O1)
 *     deleted, then the row.
 *   p9b-int: the learning SVGs (depth's diagram versions and molecules: `lrn_media` images, mime image/svg+xml, ONE file
 *   `t<id>/lrn/<aa>/<sha>.svg`) under the same rules — the file goes with the row unless a live row holds the same sha256
 *   (svg-media.ts stores the same drawing once per live row), and never while a diagram version still names the row
 *   (its foreign key is RESTRICT: the row and its file stay for the next day).
 * Video sources of LIVE videos (keep_source_days) are L-V1's step (P2).
 * The shape is L-A1's LearningRetentionStep (learning/retention/retention.ts: `batch(conn, tenant, now, batchSize)` → how
 * many rows it handled, called until it answers fewer than batchSize, within the run's budget). Since the integration
 * (docs/CONTRACTS.md «Phase 9 — integration») it is registered with registerLearningRetentionStep(LRN_FILES_RETENTION_STEP)
 * by LearningAuthoringModule, so it runs ONCE a day per center inside L-A1's pass (its batches capped at
 * LRN_FILES_RETENTION.batchSize: one store call per row; at most L-A1's maxBatches of them, within its budget).
 * purgeLearningFiles() — the whole run on its own — is kept for the specs. Store calls are never made inside a
 * transaction; a store failure leaves the row for the next day.
 */
import { sql } from 'drizzle-orm';
import { learnStore, stagingKeyOf } from '../../core/storage/learn-store.js';
import { publicMedia } from '../../core/storage/object-store.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { pgError } from '../../registry/write/pg-errors.js';

export const LRN_FILES_RETENTION = { deletedDays: 7, abandonedDays: 2, batchSize: 200, maxBatches: 20 } as const;

const DAY_MS = 86_400_000;
const at = (d: Date) => sql`${d.toISOString()}::timestamptz`;

interface Row {
  id: number;
  kind: 'video' | 'pdf' | 'image';
  src_key: string | null;
  upload_id: string | null;
  sha256: string | null;
  variants: { path: string }[] | null;
}

/**
 * An image variant's key in the public store (`/files/t<id>/lrn/<aa>/<sha>-<w>.webp`, or — p9b-int — a learning SVG's
 * `/files/t<id>/lrn/<aa>/<sha>.svg`) of THIS center only.
 */
export function imageRel(tenantId: number, path: string): string | null {
  const rel = path.startsWith('/files/') ? path.slice('/files/'.length) : '';
  return new RegExp(`^t${tenantId}/lrn/[0-9a-f]{2}/[0-9a-f]{64}(?:-[1-9][0-9]{0,4}\\.webp|\\.svg)$`).test(rel) ? rel : null;
}

async function dropRow(conn: TenantConn, id: number, where: ReturnType<typeof sql>): Promise<boolean> {
  try {
    const r = await conn.execute(sql`delete from lrn_media where id = ${id} and ${where}`);
    return (r.rowCount ?? 0) > 0;
  } catch (e) {
    if (pgError(e)?.code === '23503') return false; // still referenced (never expected: a used file is not deleted)
    throw e;
  }
}

/** One batch of R44 (at most `batchSize` rows): abandoned uploads first, then deleted files. Returns the rows handled. */
export async function purgeLearningFilesBatch(conn: TenantConn, tenant: Pick<TenantRecord, 'id'>, now: Date, batchSize: number): Promise<number> {
  let handled = 0;
  const store = learnStore();
  const abandoned = (await conn.execute(sql`
    select id, kind, src_key, upload_id, sha256, variants from lrn_media
    where status = 'uploading' and created_at < ${at(new Date(now.getTime() - LRN_FILES_RETENTION.abandonedDays * DAY_MS))}
    order by id limit ${batchSize}`)).rows as unknown as Row[];
  for (const r of abandoned) {
    try {
      if (r.src_key && r.upload_id) await store.abortMultipart(r.src_key, r.upload_id);
      if (r.src_key) await store.delete(r.src_key);
      if (r.src_key) await store.delete(stagingKeyOf(r.src_key));
    } catch (e) {
      console.warn(JSON.stringify({ level: 'warn', msg: 'learning upload not aborted', tenantId: tenant.id, mediaId: r.id, err: e instanceof Error ? e.message : String(e) }));
      continue;
    }
    if (await dropRow(conn, r.id, sql`status = 'uploading'`)) handled++;
  }
  if (handled >= batchSize) return handled;

  const deleted = (await conn.execute(sql`
    select id, kind, src_key, upload_id, sha256, variants from lrn_media
    where deleted_at is not null and deleted_at < ${at(new Date(now.getTime() - LRN_FILES_RETENTION.deletedDays * DAY_MS))}
    order by id limit ${batchSize - handled}`)).rows as unknown as Row[];
  for (const r of deleted) {
    try {
      if (r.kind === 'image') {
        // p9b-int: a diagram version still naming this drawing keeps it (and its row: the foreign key is RESTRICT)
        const named = (await conn.execute(sql`
          select 1 from lrn_diagram_versions where svg_media_id = ${r.id} or png_media_id = ${r.id} limit 1`)).rows.length > 0;
        if (named) continue;
        const shared = r.sha256
          ? (await conn.execute(sql`select 1 from lrn_media where kind = 'image' and sha256 = ${r.sha256} and deleted_at is null limit 1`)).rows.length > 0
          : false;
        const rels = (r.variants ?? []).map((v) => imageRel(tenant.id, v.path)).filter((x): x is string => !!x);
        if (!shared && rels.length) await publicMedia().delete(rels);
      } else if (r.src_key) {
        await store.delete(r.src_key);
      }
    } catch (e) {
      console.warn(JSON.stringify({ level: 'warn', msg: 'learning file not purged', tenantId: tenant.id, mediaId: r.id, err: e instanceof Error ? e.message : String(e) }));
      continue;
    }
    if (await dropRow(conn, r.id, sql`deleted_at is not null`)) handled++;
  }
  return handled;
}

/** L-A1's LearningRetentionStep (registered by LearningAuthoringModule with registerLearningRetentionStep). */
export const LRN_FILES_RETENTION_STEP = { name: 'lrnFiles', batchSize: LRN_FILES_RETENTION.batchSize, batch: purgeLearningFilesBatch } as const;

/** The whole R44 run of one center on its own (the specs; the daily pass runs the step above): batches until one is short, bounded. */
export async function purgeLearningFiles(conn: TenantConn, tenant: Pick<TenantRecord, 'id'>, now = new Date()): Promise<number> {
  let total = 0;
  for (let i = 0; i < LRN_FILES_RETENTION.maxBatches; i++) {
    const n = await purgeLearningFilesBatch(conn, tenant, now, LRN_FILES_RETENTION.batchSize);
    total += n;
    if (n < LRN_FILES_RETENTION.batchSize) break;
  }
  return total;
}
