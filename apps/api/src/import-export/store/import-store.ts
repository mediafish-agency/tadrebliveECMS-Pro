import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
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

/**
 * On-disk staging of import jobs: IMPORT_DIR/<tenantSlug>/<jobId>/{meta.json, source.<ext>,
 * rows.ndjson, errors.json}. Nothing but headers and samples stays in memory.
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
    const body = sheet.rows.map((r) => encodeRow(r.rowNo, r.cells)).join('\n');
    await writeFile(join(this.dir(slug, jobId), 'rows.ndjson'), body ? body + '\n' : '');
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
  async *chunks(meta: ImportJobMeta, size: number): AsyncGenerator<DataRow[]> {
    const rl = createInterface({ input: createReadStream(join(this.dir(meta.tenantSlug, meta.jobId), 'rows.ndjson'), 'utf8'), crlfDelay: Infinity });
    let batch: DataRow[] = [];
    for await (const line of rl) {
      if (!line) continue;
      batch.push(decodeRow(line));
      if (batch.length >= size) {
        yield batch;
        batch = [];
      }
    }
    if (batch.length) yield batch;
  }

  async saveErrors(meta: ImportJobMeta, errors: ImportRowError[]): Promise<void> {
    await writeFile(join(this.dir(meta.tenantSlug, meta.jobId), 'errors.json'), JSON.stringify(errors));
  }

  async errors(meta: ImportJobMeta): Promise<ImportRowError[]> {
    try {
      return JSON.parse(await readFile(join(this.dir(meta.tenantSlug, meta.jobId), 'errors.json'), 'utf8')) as ImportRowError[];
    } catch {
      return [];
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
