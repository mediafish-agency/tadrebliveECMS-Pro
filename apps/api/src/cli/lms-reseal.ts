/**
 * Re-seal the centers' LMS secrets with the current ECMS_SECRET_KEY after a key rotation (docs/LMS.md):
 *
 *   node --env-file=.env dist/cli/lms-reseal.js --all | --tenant <slug> [--check]
 *
 * --check only counts the secrets still sealed with an old key (exit 1 when any, or when one does not open).
 * One short pool per center (max 1 connection, closed right after), centers one at a time. Prints counts and center
 * slugs only — never a secret or a sealed value.
 */
import { parseArgs } from 'node:util';
import { eq, inArray } from 'drizzle-orm';
import { lmsSecretAad, secretBox, SecretBoxError } from '../core/crypto/secret-box.js';
import { errorText } from '../db/migrator.js';
import { baseConn, pg } from '../db/pg.js';
import { platformDb } from '../db/platform-db.js';
import { tenants } from '../db/platform.schema.js';
import { guardPoolClients } from '../db/tenant-pools.js';
import type { TenantRecord } from '../db/types.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'lms-reseal.js --all | --tenant <slug> [--check]';

interface Counts {
  centers: number;
  noLmsSchema: number;
  withoutSecret: number;
  current: number;
  old: number;
  resealed: number;
  failed: number;
}

runCli(USAGE, async () => {
  const { values } = parseArgs({ options: { all: { type: 'boolean' }, tenant: { type: 'string' }, check: { type: 'boolean' } } });
  if (!values.all && !values.tenant) throw new UsageError('choose --all or --tenant <slug>');
  const box = secretBox();
  if (!box.ready) throw new Error('ECMS_SECRET_KEY is not set');

  const list: TenantRecord[] = values.tenant
    ? await platformDb().select().from(tenants).where(eq(tenants.slug, values.tenant))
    : await platformDb().select().from(tenants).where(inArray(tenants.status, ['active', 'suspended']));
  if (values.tenant && !list.length) throw new UsageError(`center '${values.tenant}' not found`);

  const c: Counts = { centers: 0, noLmsSchema: 0, withoutSecret: 0, current: 0, old: 0, resealed: 0, failed: 0 };
  for (const t of list) {
    c.centers++;
    const pool = new pg.Pool({ ...baseConn(), database: t.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-lms-reseal' });
    guardPoolClients(pool, 'lms-reseal', { dbName: t.dbName });
    try {
      const has = await pool.query<{ ok: boolean }>("select to_regclass('lms_settings') is not null as ok");
      if (!has.rows[0]!.ok) {
        c.noLmsSchema++;
        continue;
      }
      const r = await pool.query<{ secret_enc: string | null }>('select secret_enc from lms_settings where id = 1');
      const sealed = r.rows[0]?.secret_enc ?? null;
      if (!sealed) {
        c.withoutSecret++;
        continue;
      }
      if (!box.needsReseal(sealed)) {
        c.current++;
        continue;
      }
      if (values.check) {
        c.old++;
        console.log(`still on an old key: ${t.slug}`);
        continue;
      }
      const aad = lmsSecretAad(t.dbName);
      const plain = box.open(sealed, aad).plain;
      const next = box.seal(plain, aad);
      // only if nobody changed it meanwhile
      const u = await pool.query('update lms_settings set secret_enc = $1 where id = 1 and secret_enc = $2', [next, sealed]);
      if (u.rowCount) c.resealed++;
      else c.current++;
    } catch (e) {
      c.failed++;
      console.log(`failed: ${t.slug} (${e instanceof SecretBoxError ? e.code : errorText(e).split('\n')[0]})`);
    } finally {
      await pool.end().catch(() => undefined);
    }
  }
  console.log(`centers: ${c.centers}, without the LMS schema: ${c.noLmsSchema}, without a secret: ${c.withoutSecret}, on the current key: ${c.current}, `
    + `${values.check ? `still on an old key: ${c.old}` : `resealed: ${c.resealed}`}, failed: ${c.failed}`);
  return c.failed || (values.check && c.old) ? 1 : 0;
});
