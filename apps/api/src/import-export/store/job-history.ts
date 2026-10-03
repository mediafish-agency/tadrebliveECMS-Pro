import { auditLog, importJobs } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';

export interface JobSummary {
  model: string;
  fileName: string;
  rows: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  userId: number | null;
  stagingId: string;
  mode: 'abort' | 'skip';
  ip?: string;
}

export function jobStatus(s: Pick<JobSummary, 'created' | 'updated' | 'failed'>): 'done' | 'partial' | 'failed' {
  if (s.failed === 0) return 'done';
  return s.created + s.updated > 0 ? 'partial' : 'failed';
}

/** One import_jobs history row + ONE audit_log row for the whole job (not one per record). */
export async function recordImportJob(db: TenantConn, s: JobSummary): Promise<number> {
  const [job] = await db
    .insert(importJobs)
    .values({ model: s.model, fileName: s.fileName, rows: s.rows, created: s.created, updated: s.updated, failed: s.failed, status: jobStatus(s), userId: s.userId })
    .returning({ id: importJobs.id });
  await db.insert(auditLog).values({
    userId: s.userId,
    model: s.model,
    action: 'import',
    importJobId: job!.id,
    ip: s.ip ?? null,
    changes: { fileName: s.fileName, rows: s.rows, created: s.created, updated: s.updated, skipped: s.skipped, failed: s.failed, mode: s.mode, stagingId: s.stagingId },
  });
  return job!.id;
}
