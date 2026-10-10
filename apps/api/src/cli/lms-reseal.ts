/**
 * Re-seal the centers' LMS secrets with the current ECMS_SECRET_KEY after a key rotation (docs/LMS.md):
 *
 *   node --env-file=.env dist/cli/lms-reseal.js --all | --tenant <slug> [--check]
 *   node --env-file=.env dist/cli/lms-reseal.js --platform [--check]
 *
 * --check only counts the secrets still sealed with an old key (exit 1 when any, or when one does not open).
 * One short pool per center (max 1 connection, closed right after), centers one at a time. Prints counts and center
 * slugs only — never a secret or a sealed value.
 * --platform does the same for `platform_secrets` (the Odoo client keys and callback secret, the analytics tokens;
 * AAD `ecms:platform-secret:<key>`), each row only if nobody changed it meanwhile; prints the keys' names only — and
 * for the staff's two-step verification states (`platform_admins.totp_sealed`, auth/totp.service.ts
 * resealTotpStates; counts only).
 */
import { parseArgs } from 'node:util';
import { and, eq, inArray } from 'drizzle-orm';
import { resealTotpStates } from '../auth/totp.service.js';
import { lmsSecretAad, platformSecretAad, secretBox, SecretBoxError } from '../core/crypto/secret-box.js';
import { errorText } from '../db/migrator.js';
import { baseConn, pg } from '../db/pg.js';
import { platformDb } from '../db/platform-db.js';
import { platformSecrets, tenants } from '../db/platform.schema.js';
import { guardPoolClients } from '../db/tenant-pools.js';
import type { TenantRecord } from '../db/types.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'lms-reseal.js --all | --tenant <slug> | --platform [--check]';

interface Counts {
  centers: number;
  noLmsSchema: number;
  withoutSecret: number;
  current: number;
  old: number;
  resealed: number;
  failed: number;
}

/** --platform: the platform_secrets rows (never printed: key names and counts only). */
async function resealPlatform(check: boolean): Promise<number> {
  const box = secretBox();
  const rows = await platformDb().select({ key: platformSecrets.key, sealed: platformSecrets.sealed }).from(platformSecrets);
  let current = 0;
  let old = 0;
  let resealed = 0;
  let failed = 0;
  for (const r of rows) {
    try {
      if (!box.needsReseal(r.sealed)) {
        current++;
        continue;
      }
      if (check) {
        old++;
        console.log(`still on an old key: ${r.key}`);
        continue;
      }
      const aad = platformSecretAad(r.key);
      const next = box.seal(box.open(r.sealed, aad).plain, aad);
      const u = await platformDb().update(platformSecrets).set({ sealed: next, kid: box.currentKid, updatedAt: new Date() })
        .where(and(eq(platformSecrets.key, r.key), eq(platformSecrets.sealed, r.sealed))).returning({ key: platformSecrets.key });
      if (u.length) resealed++;
      else current++;
    } catch (e) {
      failed++;
      console.log(`failed: ${r.key} (${e instanceof SecretBoxError ? e.code : errorText(e).split('\n')[0]})`);
    }
  }
  console.log(`platform secrets: ${rows.length}, on the current key: ${current}, ${check ? `still on an old key: ${old}` : `resealed: ${resealed}`}, failed: ${failed}`);
  // the staff's two-step verification states (a state that does not open stays as it is: its member uses a recovery code)
  const totp = await resealTotpStates(platformDb(), box, check);
  console.log(`two-step verification states: ${totp.total}, ${check ? `still on an old key: ${totp.resealed}` : `resealed: ${totp.resealed}`}, failed: ${totp.failed}`);
  return failed || totp.failed || (check && (old || totp.resealed)) ? 1 : 0;
}

runCli(USAGE, async () => {
  const { values } = parseArgs({ options: { all: { type: 'boolean' }, tenant: { type: 'string' }, platform: { type: 'boolean' }, check: { type: 'boolean' } } });
  if (!values.all && !values.tenant && !values.platform) throw new UsageError('choose --all, --tenant <slug> or --platform');
  if (values.platform && (values.all || values.tenant)) throw new UsageError('--platform runs alone');
  const box = secretBox();
  if (!box.ready) throw new Error('ECMS_SECRET_KEY is not set');
  if (values.platform) return resealPlatform(!!values.check);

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
