import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Injectable } from '@nestjs/common';
import type { ImportRowError } from '@ecms/shared';
import { env } from '../../config/env.js';
import { decodeRow, encodeRow } from '../parse/cell.js';
import type { DataRow, ParsedSheet, SourceKind } from '../parse/parsed-sheet.js';

/** Staged jobs expire after 2 hours. */
export const IMPORT_JOB_TTL_MS = 2 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG_SAFE = /^[a-z0-9-]+$/;

export interface ImportJobMeta {
  jobId: string;
  tenantId: number;
  tenantSlug: string;
  userId: number;
  model: string;
  fileName: string;
  kind: SourceKind;
  sheets: string[];
  sheet: string;
  headerRow: number;
  headers: string[];
  rowCount: number;
  createdAt: string;
  committedAt: string | null;
}

/** Appends row errors to a job's error file (NDJSON, in row order). */
export interface ErrorFileWriter {
  append(errors: ImportRowError[]): Promise<void>;
  close(): Promise<void>;
}

/** Lines written per filesystem call. */
const WRITE_BATCH = 500;

/**
 * On-disk staging of import jobs: IMPORT_DIR/<tenantSlug>/<jobId>/{meta.json, source.<ext>,
 * rows.ndjson, errors.ndjson}. Rows and errors are written and read line by line: nothing but headers,
 * samples and the chunk at hand stays in memory.
 */
@Injectable()
export class ImportStore {
  root(): string {
    return resolve(env().IMPORT_DIR);
  }

  private tenantDir(slug: string): string {
    if (!SLUG_SAFE.test(slug)) throw new Error('unsafe tenant slug');
    return join(this.root(), slug);
  }

  dir(slug: string, jobId: string): string {
    if (!UUID_RE.test(jobId)) throw new Error('invalid job id');
    return join(this.tenantDir(slug), jobId);
  }

  isJobId(id: string): boolean {
    return UUID_RE.test(id);
  }

  async create(slug: string, source: Buffer, kind: SourceKind): Promise<string> {
    const jobId = randomUUID();
    const dir = this.dir(slug, jobId);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `source.${kind}`), source);
    return jobId;
  }

  async source(meta: ImportJobMeta): Promise<Buffer> {
    return readFile(join(this.dir(meta.tenantSlug, meta.jobId), `source.${meta.kind}`));
  }

  async writeRows(slug: string, jobId: string, sheet: ParsedSheet): Promise<void> {
    const fh = await open(join(this.dir(slug, jobId), 'rows.ndjson'), 'w');
    try {
      for (let i = 0; i < sheet.rows.length; i += WRITE_BATCH) {
        await fh.write(sheet.rows.slice(i, i + WRITE_BATCH).map((r) => encodeRow(r.rowNo, r.cells) + '\n').join(''));
      }
    } finally {
      await fh.close();
    }
  }

  async saveMeta(meta: ImportJobMeta): Promise<void> {
    await writeFile(join(this.dir(meta.tenantSlug, meta.jobId), 'meta.json'), JSON.stringify(meta));
  }

  /** Meta of a live job, or null when missing/expired. */
  async meta(slug: string, jobId: string): Promise<ImportJobMeta | null> {
    if (!this.isJobId(jobId)) return null;
    try {
      const meta = JSON.parse(await readFile(join(this.dir(slug, jobId), 'meta.json'), 'utf8')) as ImportJobMeta;
      return Date.now() - Date.parse(meta.createdAt) > IMPORT_JOB_TTL_MS ? null : meta;
    } catch {
      return null;
    }
  }

  /** Stream the staged rows in chunks of `size`. */
  chunks(meta: ImportJobMeta, size: number): AsyncGenerator<DataRow[]> {
    return ndjsonChunks(join(this.dir(meta.tenantSlug, meta.jobId), 'rows.ndjson'), size, decodeRow);
  }

  /**
   * Start a new error file for the job. It replaces the previous run's when closed (written aside, then renamed),
   * so a download running meanwhile reads one complete file or the other.
   */
  async openErrors(meta: ImportJobMeta): Promise<ErrorFileWriter> {
    const path = join(this.dir(meta.tenantSlug, meta.jobId), 'errors.ndjson');
    const fh = await open(`${path}.tmp`, 'w');
    return {
      async append(errors) {
        for (let i = 0; i < errors.length; i += WRITE_BATCH) {
          await fh.write(errors.slice(i, i + WRITE_BATCH).map((e) => JSON.stringify(e) + '\n').join(''));
        }
      },
      async close() {
        await fh.close();
        await rename(`${path}.tmp`, path);
      },
    };
  }

  /** Replace the job's error file with `errors` (sorted by row). */
  async saveErrors(meta: ImportJobMeta, errors: ImportRowError[]): Promise<void> {
    const out = await this.openErrors(meta);
    try {
      await out.append(errors);
    } finally {
      await out.close();
    }
  }

  /** Stream the job's row errors (row order) in chunks of `size`; nothing when the job has none. */
  async *errorChunks(meta: ImportJobMeta, size: number): AsyncGenerator<ImportRowError[]> {
    try {
      yield* ndjsonChunks(join(this.dir(meta.tenantSlug, meta.jobId), 'errors.ndjson'), size, (line) => JSON.parse(line) as ImportRowError);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }

  async hasErrors(meta: ImportJobMeta): Promise<boolean> {
    try {
      return (await stat(join(this.dir(meta.tenantSlug, meta.jobId), 'errors.ndjson'))).size > 0;
    } catch {
      return false;
    }
  }

  async remove(slug: string, jobId: string): Promise<void> {
    await rm(this.dir(slug, jobId), { recursive: true, force: true });
  }

  /** Delete every job directory older than the TTL (all tenants). Returns the number removed. */
  async sweep(now = Date.now()): Promise<number> {
    let removed = 0;
    let tenants: string[];
    try {
      tenants = await readdir(this.root());
    } catch {
      return 0;
    }
    for (const t of tenants) {
      if (!SLUG_SAFE.test(t)) continue;
      let jobs: string[];
      try {
        jobs = await readdir(join(this.root(), t));
      } catch {
        continue;
      }
      for (const j of jobs) {
        const dir = join(this.root(), t, j);
        try {
          const s = await stat(dir);
          if (now - s.mtimeMs > IMPORT_JOB_TTL_MS) {
            await rm(dir, { recursive: true, force: true });
            removed++;
          }
        } catch {
          /* raced with another sweep */
        }
      }
    }
    return removed;
  }
}

/** Read an NDJSON file line by line, `size` decoded lines at a time. */
async function* ndjsonChunks<T>(path: string, size: number, decode: (line: string) => T): AsyncGenerator<T[]> {
  const input = createReadStream(path, 'utf8');
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    let batch: T[] = [];
    for await (const line of rl) {
      if (!line) continue;
      batch.push(decode(line));
      if (batch.length >= size) {
        yield batch;
        batch = [];
      }
    }
    if (batch.length) yield batch;
  } finally {
    rl.close();
    input.destroy();
  }
}
