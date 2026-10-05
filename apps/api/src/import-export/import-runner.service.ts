import { Injectable } from '@nestjs/common';
import type { ImportCommitResponse, ImportOptions, ImportRowError, ImportRunRequest, ImportValidateResponse, ModelDef } from '@ecms/shared';
import { API, IMPORT_LIMITS } from '@ecms/shared';
import { ctx, maybeUser, runInTx, tdb } from '../core/tenancy/tenant-context.js';
import { retainTenantPool } from '../db/tenant-pools.js';
import type { TenantConn } from '../db/types.js';
import { notify, notifyBadges, withNotificationsSuppressed } from '../modules/notifications/bus.js';
import { importFinished } from '../modules/notifications/events.js';
import { loadJob } from './import-access.js';
import { importHttpError } from './import-messages.js';
import { SeparateCodeReservations } from './pipeline/codes.js';
import { buildFieldPlan, type FieldPlan } from './pipeline/field-plan.js';
import { RowPipeline } from './pipeline/row-pipeline.js';
import { ChunkWriter } from './pipeline/writer.js';
import { type ErrorFileWriter, type ImportJobMeta, ImportStore } from './store/import-store.js';
import { recordImportJob } from './store/job-history.js';
import { saveTemplate } from './store/template-repo.js';

/** Errors returned inline (the full list goes to the error file). */
const MAX_INLINE_ERRORS = 200;
/** Concurrent validate/commit runs per API process. */
const MAX_CONCURRENT_RUNS = 2;

interface RunTotals {
  created: number;
  updated: number;
  skipped: number;
}

interface DryRun {
  total: number;
  skipped: number;
  toCreate: number;
  toUpdate: number;
}

const NOTHING: RunTotals = { created: 0, updated: 0, skipped: 0 };

/** Thrown inside the abort-mode transaction to roll everything back. */
class RollbackImport extends Error {
  constructor() {
    super('import rolled back');
  }
}

const byRow = (a: ImportRowError, b: ImportRowError) => a.row - b.row || (a.column ?? -1) - (b.column ?? -1);

/**
 * The row errors of one run. Every error goes to the job's error file as soon as its chunk is done (chunks come
 * in row order and each chunk's errors are sorted, so the file is in row order), so a file where every cell is
 * wrong never sits in memory; only the first MAX_INLINE_ERRORS are kept for the response, plus the set of
 * failing row numbers (≤ IMPORT_LIMITS.maxRows).
 */
class RunErrors {
  readonly inline: ImportRowError[] = [];
  readonly rows = new Set<number>();
  count = 0;

  constructor(private readonly file: ErrorFileWriter) {}

  async add(errors: ImportRowError[]): Promise<void> {
    if (errors.length === 0) return;
    errors.sort(byRow);
    for (const e of errors) {
      this.rows.add(e.row);
      if (this.inline.length < MAX_INLINE_ERRORS) this.inline.push(e);
    }
    this.count += errors.length;
    await this.file.append(errors);
  }
}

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
      const { out: dry, errors } = await this.withErrorFile(meta, (log) => this.dryRun(meta, plan, req.options, tdb(), log));
      return {
        total: dry.total,
        valid: dry.total - errors.rows.size,
        invalid: errors.rows.size,
        toCreate: dry.toCreate,
        toUpdate: dry.toUpdate,
        errors: errors.inline,
        errorFileUrl: errors.count ? API.importErrors(meta.jobId) : null,
      };
    });
  }

  /**
   * Notifications are suppressed while the rows are written (hooks run per row, in savepoints: no seat / user / … spam);
   * the runner gets one `import.done` (or `import.failed`) once the job is recorded.
   */
  async commit(jobId: string, req: ImportRunRequest): Promise<ImportCommitResponse> {
    const { meta, model } = await loadJob(this.store, jobId);
    if (meta.committedAt) throw importHttpError.alreadyCommitted();
    return this.exclusive(meta, async () => {
      const runner = maybeUser()?.id ?? null;
      let out: ImportCommitResponse;
      try {
        out = await withNotificationsSuppressed(() => this.commitRun(meta, model, req));
      } catch (e) {
        await notify(importFinished(runner, {
          model: model.name, fileName: meta.fileName, created: 0, updated: 0, skipped: 0, failed: 0, error: e instanceof Error ? e.message : String(e),
        }));
        throw e;
      }
      await notify(importFinished(runner, { model: model.name, fileName: meta.fileName, ...out }));
      notifyBadges({ money: true, attendance: true }); // an import can change balances and sessions
      return out;
    });
  }

  private async commitRun(meta: ImportJobMeta, model: ModelDef, req: ImportRunRequest): Promise<ImportCommitResponse> {
    const plan = buildFieldPlan(model, meta.headers, req.mapping, req.options);
    await this.maybeSaveTemplate(meta, req);
    const { out: result, errors } = await this.withErrorFile(meta, (log) =>
      req.options.onError === 'skip' ? this.commitSkipping(meta, plan, req.options, log) : this.commitAllOrNothing(meta, plan, req.options, log),
    );
    const failed = errors.rows.size;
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
      errors: errors.inline,
      errorFileUrl: errors.count ? API.importErrors(meta.jobId) : null,
      importJobId,
    };
  }

  /**
   * One validate/commit at a time per job (double clicks, retries) and at most
   * MAX_CONCURRENT_RUNS runs per process — the production VPS has 1 GB of RAM.
   * The center's pool is retained for the run, so an LRU eviction never ends it under a long import.
   */
  private async exclusive<T>(meta: ImportJobMeta, fn: () => Promise<T>): Promise<T> {
    const key = `${meta.tenantId}:${meta.jobId}`;
    if (this.running.has(key)) throw importHttpError.jobBusy();
    if (this.running.size >= MAX_CONCURRENT_RUNS) throw importHttpError.serverBusy();
    this.running.add(key);
    const release = retainTenantPool(ctx().db);
    try {
      return await fn();
    } finally {
      release();
      this.running.delete(key);
    }
  }

  /** Run `fn` with a fresh error file for the job (the previous run's is replaced). */
  private async withErrorFile<T>(meta: ImportJobMeta, fn: (errors: RunErrors) => Promise<T>): Promise<{ out: T; errors: RunErrors }> {
    const file = await this.store.openErrors(meta);
    const errors = new RunErrors(file);
    try {
      return { out: await fn(errors), errors };
    } finally {
      await file.close();
    }
  }

  private async maybeSaveTemplate(meta: ImportJobMeta, req: ImportRunRequest): Promise<void> {
    if (!req.saveTemplate?.name) return;
    await saveTemplate(tdb(), { model: meta.model, name: req.saveTemplate.name, userId: maybeUser()?.id ?? null, headers: meta.headers, mapping: req.mapping, options: req.options });
  }

  private async dryRun(meta: ImportJobMeta, plan: FieldPlan, options: ImportOptions, db: TenantConn, errors: RunErrors): Promise<DryRun> {
    const pipeline = new RowPipeline(plan, options);
    const out: DryRun = { total: 0, skipped: 0, toCreate: 0, toUpdate: 0 };
    for await (const chunk of this.store.chunks(meta, IMPORT_LIMITS.batch)) {
      const r = await pipeline.process(chunk, db);
      out.total += chunk.length;
      out.skipped += r.skipped;
      out.toCreate += r.ready.filter((p) => p.action === 'create').length;
      out.toUpdate += r.ready.filter((p) => p.action === 'update').length;
      await errors.add(r.errors);
    }
    return out;
  }

  /**
   * onError 'abort': validate everything, then write everything in ONE transaction (or nothing). The codes of
   * new rows are reserved in short transactions of their own (the counter row is not locked for the whole
   * import) and given back if the import rolls back.
   */
  private async commitAllOrNothing(meta: ImportJobMeta, plan: FieldPlan, options: ImportOptions, errors: RunErrors): Promise<RunTotals> {
    await this.dryRun(meta, plan, options, tdb(), errors);
    if (errors.count) return NOTHING;
    const db = ctx().db;
    if (!db) throw new Error('tenant pool required');
    const codes = new SeparateCodeReservations(db);
    // fresh pipeline: the write pass re-checks everything inside the transaction
    const pipeline = new RowPipeline(plan, options);
    const writer = new ChunkWriter(pipeline.binding, maybeUser()?.id ?? null, codes);
    try {
      return await runInTx(async (tx) => {
        const totals = { ...NOTHING };
        for await (const chunk of this.store.chunks(meta, IMPORT_LIMITS.batch)) {
          const r = await pipeline.process(chunk, tx);
          const w = await writer.write(r.ready, tx);
          await errors.add([...r.errors, ...w.errors]);
          totals.created += w.created;
          totals.updated += w.updated;
          totals.skipped += r.skipped;
        }
        if (errors.count) throw new RollbackImport();
        return totals;
      });
    } catch (e) {
      await codes.giveBack();
      if (e instanceof RollbackImport) return NOTHING;
      throw e;
    }
  }

  /** onError 'skip': each chunk validated then written in its own transaction; bad rows are reported. */
  private async commitSkipping(meta: ImportJobMeta, plan: FieldPlan, options: ImportOptions, errors: RunErrors): Promise<RunTotals> {
    const pipeline = new RowPipeline(plan, options);
    const writer = new ChunkWriter(pipeline.binding, maybeUser()?.id ?? null);
    const totals = { ...NOTHING };
    for await (const chunk of this.store.chunks(meta, IMPORT_LIMITS.batch)) {
      const r = await pipeline.process(chunk, tdb());
      const w = await runInTx((tx) => writer.write(r.ready, tx));
      await errors.add([...r.errors, ...w.errors]);
      totals.created += w.created;
      totals.updated += w.updated;
      totals.skipped += r.skipped;
    }
    return totals;
  }
}
