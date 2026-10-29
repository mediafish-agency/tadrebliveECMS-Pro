/**
 * acc-backfill («الحسابات», docs/ACCOUNTING.md §10): post a center's history to its ledger — charges recognised on their
 * due dates and their payments applied, receipts, refunds and their voids, walk-in sales, paid goods receipts and every
 * stock move — dated on their real dates; then make the center `live` (new operations post at once), drain the queue and
 * verify (the trial balance balanced, 1105 = Σ accrued residuals, 2103 = Σ unallocated + prepaid, 1106 = Σ stock value).
 *
 *   node --env-file=.env dist/cli/acc-backfill.js --tenant <slug> | --all | --db <database>  [--dry-run (default) | --apply] [--chunk 100]
 *
 * --dry-run: every chunk in a short transaction of its own, rolled back once counted (no row lock on the students or the
 *   stock): prints the entries and lines it would write, any chunk that fails, and the subledger identities that do not
 *   hold (each would be a reconciliation mismatch); a center backfilled already walks no chunk (the identities only).
 *   Exit 1 when a chunk fails or an identity is broken.
 * Any hour (the night job, jobs.ts AccountingBackfillJob, runs only between 22:00 and 08:00 Cairo).
 * --apply: resumable steps, each chunk one transaction with its cursor (acc_settings.backfill_cursor): a crash or a
 *   Ctrl-C resumes where it stopped; a second run posts nothing new. Prints the progress, the counts and the
 *   reconciliation per center; a mismatch is reported (per check: ledger, subledger, the students / items behind it),
 *   never guessed away (the queue check is left out of the verdict: a center not live keeps queueing). The center is then
 *   `backfilled` and waits for the go-live step. Exit 1 when a center fails or does not reconcile.
 * One short pool per center (max 2 connections), centers one at a time; only centers on this code's schema.
 * --db: a database by name (local / test runs, no platform lookup).
 */
import { parseArgs } from 'node:util';
import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { AccReconciliation } from '@ecms/shared';
import { runBackfill } from '../accounting/backfill.js';
import { errorText, latestSchemaVersion } from '../db/migrator.js';
import { baseConn, pg } from '../db/pg.js';
import { platformDb } from '../db/platform-db.js';
import { tenants } from '../db/platform.schema.js';
import { guardPoolClients } from '../db/tenant-pools.js';
import * as tenantSchema from '../db/tenant.schema.js';
import type { TenantDb } from '../db/types.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'acc-backfill.js --tenant <slug> | --all | --db <database> [--dry-run | --apply] [--chunk 100]';

function printReconciliation(r: AccReconciliation): void {
  for (const c of r.checks) {
    console.log(`    ${c.ok ? 'ok ' : 'BAD'} ${c.key.padEnd(15)} ledger ${c.ledger.toFixed(2).padStart(14)}  subledger ${c.subledger.toFixed(2).padStart(14)}  diff ${c.diff.toFixed(2)}`);
    for (const d of c.details.slice(0, 10)) console.log(`        #${d.id} ${d.name ?? ''}: ledger ${d.ledger} / subledger ${d.subledger}`);
  }
}

async function oneCenter(label: string, dbName: string, apply: boolean, chunk: number): Promise<boolean> {
  const pool = new pg.Pool({ ...baseConn(), database: dbName, max: 2, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-acc-backfill' });
  guardPoolClients(pool, 'acc-backfill', { dbName });
  try {
    const has = await pool.query<{ ok: boolean }>("select to_regclass('acc_settings') is not null as ok");
    if (!has.rows[0]!.ok) {
      console.log(`${label}: not migrated to 0025 yet, skipped`);
      return true;
    }
    const db: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
    let last = '';
    const r = await runBackfill(db, {
      dryRun: !apply, chunk,
      onProgress: (s) => {
        const line = `${s.step} ${s.done}/${s.total}`;
        if (line !== last && apply) console.log(`  ${label}: ${line}`);
        last = line;
      },
    });
    if (r.alreadyBackfilled) console.log(`${label}: backfilled already — no chunk walked, the subledger identities only; ${r.ok ? 'OK' : 'NOT OK'}`);
    else console.log(`${label}: ${apply ? 'posted' : 'would post'} ${r.entries} entries (${r.lines} lines); ${r.ok ? 'OK' : 'NOT OK'}`);
    if (r.reconciliation) printReconciliation(r.reconciliation);
    for (const e of r.errors) console.log(`    chunk failed: ${e.step} after #${e.after}: ${e.error}`);
    for (const b of r.invariants) console.log(`    subledger identity broken: ${b.kind} ${b.no} (#${b.id}) amount ${b.amount} ≠ its parts ${b.parts}`);
    if (apply && r.status.state === 'done') console.log(`    history posted: the center waits for the go-live step («إعدادات الحسابات» → «بدء الحسابات»)`);
    return r.ok;
  } catch (e) {
    console.log(`${label}: failed — ${errorText(e).split('\n')[0]}`);
    return false;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

runCli(USAGE, async () => {
  const { values } = parseArgs({
    options: {
      all: { type: 'boolean' }, tenant: { type: 'string' }, db: { type: 'string' }, 'dry-run': { type: 'boolean' }, apply: { type: 'boolean' },
      chunk: { type: 'string' },
    },
  });
  const targets = [values.all, values.tenant, values.db].filter(Boolean).length;
  if (targets !== 1) throw new UsageError('choose one of --all, --tenant <slug>, --db <database>');
  if (values.apply && values['dry-run']) throw new UsageError('--dry-run or --apply, not both');
  const apply = !!values.apply;
  const chunk = values.chunk ? Number(values.chunk) : 100;
  if (!Number.isInteger(chunk) || chunk < 1 || chunk > 5000) throw new UsageError('--chunk is 1–5000');
  console.log(apply ? 'APPLY: posting the history' : 'DRY RUN: nothing is written (use --apply to post)');

  if (values.db) return (await oneCenter(values.db, values.db, apply, chunk)) ? 0 : 1;

  const list = values.tenant
    ? await platformDb().select().from(tenants).where(eq(tenants.slug, values.tenant))
    : await platformDb().select().from(tenants).where(inArray(tenants.status, ['active', 'suspended']));
  if (values.tenant && !list.length) throw new UsageError(`center '${values.tenant}' not found`);
  const latest = latestSchemaVersion('tenant');
  let bad = 0;
  for (const t of list) {
    if (t.schemaVersion !== latest) {
      console.log(`${t.slug}: on another schema version, skipped`);
      continue;
    }
    if (!(await oneCenter(t.slug, t.dbName, apply, chunk))) bad++;
  }
  console.log(`centers: ${list.length}, not reconciled or failed: ${bad}`);
  return bad ? 1 : 0;
});
