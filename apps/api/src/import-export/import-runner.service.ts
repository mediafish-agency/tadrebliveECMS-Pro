import { Injectable } from '@nestjs/common';
import type { ImportCommitResponse, ImportOptions, ImportRowError, ImportRunRequest, ImportValidateResponse } from '@ecms/shared';
import { API, IMPORT_LIMITS } from '@ecms/shared';
import { ctx, maybeUser, runInTx, tdb } from '../core/tenancy/tenant-context.js';
import type { TenantConn } from '../db/types.js';
import { loadJob } from './import-access.js';
import { importHttpError } from './import-messages.js';
import { buildFieldPlan, type FieldPlan } from './pipeline/field-plan.js';
import { type ChunkOutcome, RowPipeline } from './pipeline/row-pipeline.js';
import { ChunkWriter } from './pipeline/writer.js';
import { type ImportJobMeta, ImportStore } from './store/import-store.js';
import { recordImportJob } from './store/job-history.js';
import { saveTemplate } from './store/template-repo.js';

/** Errors returned inline (the full list goes to the error file). */
const MAX_INLINE_ERRORS = 200;
/** Concurrent validate/commit runs per API process. */
const MAX_CONCURRENT_RUNS = 2;

interface DryRun {
  total: number;
  failed: number;
  skipped: number;
  toCreate: number;
  toUpdate: number;
  errors: ImportRowError[];
}

/** Thrown inside the abort-mode transaction to roll everything back. */
class RollbackImport extends Error {
  constructor(readonly errors: ImportRowError[]) {
    super('import rolled back');
  }
}

const byRow = (a: ImportRowError, b: ImportRowError) => a.row - b.row || (a.column ?? -1) - (b.column ?? -1);
const failedRows = (errors: ImportRowError[]) => new Set(errors.map((e) => e.row)).size;

/** Dry run (validate) and commit share the same chunked row pipeline. */
@Injectable()
export class ImportRunnerService {
  private readonly running = new Set<string>();

  constructor(private readonly store: ImportStore) {}

  async validate(jobId: string, req: ImportRunRequest): Promise<ImportValidateResponse> {
    const { meta, model } = await loadJob(this.store, jobId);
    return this.exclusive(meta, async () => {
      const plan = buildFieldPlan(model, meta.headers, req.mapping, req.options);
      await this.maybeSaveTemplate(meta, req);
      const dry = await this.dryRun(meta, plan, req.options, tdb());
      await this.store.saveErrors(meta, dry.errors);
      return {
        total: dry.total,
        valid: dry.total - dry.failed,
        invalid: dry.failed,
        toCreate: dry.toCreate,
        toUpdate: dry.toUpdate,
        errors: dry.errors.slice(0, MAX_INLINE_ERRORS),
        errorFileUrl: dry.errors.length ? API.importErrors(meta.jobId) : null,
      };
    });
  }

  async commit(jobId: string, req: ImportRunRequest): Promise<ImportCommitResponse> {
    const { meta, model } = await loadJob(this.store, jobId);
    if (meta.committedAt) throw importHttpError.alreadyCommitted();
    return this.exclusive(meta, async () => {
      const plan = buildFieldPlan(model, meta.headers, req.mapping, req.options);
      await this.maybeSaveTemplate(meta, req);
      const result = req.options.onError === 'skip' ? await this.commitSkipping(meta, plan, req.options) : await this.commitAllOrNothing(meta, plan, req.options);
      const errors = result.errors.sort(byRow);
      const failed = failedRows(errors);
      await this.store.saveErrors(meta, errors);
      const importJobId = await recordImportJob(tdb(), {
        model: model.name,
        fileName: meta.fileName,
        rows: meta.rowCount,
        created: result.created,
        updated: result.updated,
        skipped: result.skipped,
        failed,
        userId: maybeUser()?.id ?? null,
        stagingId: meta.jobId,
        mode: req.options.onError,
        ip: ctx().ip,
      });
      if (result.created + result.updated + result.skipped > 0) await this.store.saveMeta({ ...meta, committedAt: new Date().toISOString() });
      return {
        jobId: meta.jobId,
        created: result.created,
        updated: result.updated,
        skipped: result.skipped,
        failed,
        errors: errors.slice(0, MAX_INLINE_ERRORS),
        errorFileUrl: errors.length ? API.importErrors(meta.jobId) : null,
        importJobId,
      };
    });
  }

  /**
   * One validate/commit at a time per job (double clicks, retries) and at most
   * MAX_CONCURRENT_RUNS runs per process — the production VPS has 1 GB of RAM.
   */
  private async exclusive<T>(meta: ImportJobMeta, fn: () => Promise<T>): Promise<T> {
    const key = `${meta.tenantId}:${meta.jobId}`;
    if (this.running.has(key)) throw importHttpError.jobBusy();
    if (this.running.size >= MAX_CONCURRENT_RUNS) throw importHttpError.serverBusy();
    this.running.add(key);
    try {
      return await fn();
    } finally {
      this.running.delete(key);
    }
  }

  private async maybeSaveTemplate(meta: ImportJobMeta, req: ImportRunRequest): Promise<void> {
    if (!req.saveTemplate?.name) return;
    await saveTemplate(tdb(), { model: meta.model, name: req.saveTemplate.name, userId: maybeUser()?.id ?? null, headers: meta.headers, mapping: req.mapping, options: req.options });
  }

  private async dryRun(meta: ImportJobMeta, plan: FieldPlan, options: ImportOptions, db: TenantConn): Promise<DryRun> {
    const pipeline = new RowPipeline(plan, options);
    const out: DryRun = { total: 0, failed: 0, skipped: 0, toCreate: 0, toUpdate: 0, errors: [] };
    for await (const chunk of this.store.chunks(meta, IMPORT_LIMITS.batch)) {
      const r = await pipeline.process(chunk, db);
      out.total += chunk.length;
      out.failed += r.failed;
      out.skipped += r.skipped;
      out.toCreate += r.ready.filter((p) => p.action === 'create').length;
      out.toUpdate += r.ready.filter((p) => p.action === 'update').length;
      out.errors.push(...r.errors);
    }
    out.errors.sort(byRow);
    return out;
  }

  /** onError 'abort': validate everything, then write everything in ONE transaction (or nothing). */
  private async commitAllOrNothing(meta: ImportJobMeta, plan: FieldPlan, options: ImportOptions) {
    const empty = { created: 0, updated: 0, skipped: 0 };
    const dry = await this.dryRun(meta, plan, options, tdb());
    if (dry.errors.length) return { ...empty, errors: dry.errors };
    // fresh pipeline: the write pass re-checks everything inside the transaction
    const pipeline = new RowPipeline(plan, options);
    const writer = new ChunkWriter(pipeline.binding, maybeUser()?.id ?? null);
    try {
      return await runInTx(async (tx) => {
        const totals = { created: 0, updated: 0, skipped: 0, errors: [] as ImportRowError[] };
        for await (const chunk of this.store.chunks(meta, IMPORT_LIMITS.batch)) {
          const r: ChunkOutcome = await pipeline.process(chunk, tx);
          const w = await writer.write(r.ready, tx);
          totals.errors.push(...r.errors, ...w.errors);
          totals.created += w.created;
          totals.updated += w.updated;
          totals.skipped += r.skipped;
        }
        if (totals.errors.length) throw new RollbackImport(totals.errors);
        return totals;
      });
    } catch (e) {
      if (e instanceof RollbackImport) return { ...empty, errors: e.errors };
      throw e;
    }
  }

  /** onError 'skip': each chunk validated then written in its own transaction; bad rows are reported. */
  private async commitSkipping(meta: ImportJobMeta, plan: FieldPlan, options: ImportOptions) {
    const pipeline = new RowPipeline(plan, options);
    const writer = new ChunkWriter(pipeline.binding, maybeUser()?.id ?? null);
    const totals = { created: 0, updated: 0, skipped: 0, errors: [] as ImportRowError[] };
    for await (const chunk of this.store.chunks(meta, IMPORT_LIMITS.batch)) {
      const r = await pipeline.process(chunk, tdb());
      const w = await runInTx((tx) => writer.write(r.ready, tx));
      totals.errors.push(...r.errors, ...w.errors);
      totals.created += w.created;
      totals.updated += w.updated;
      totals.skipped += r.skipped;
    }
    return totals;
  }
}

