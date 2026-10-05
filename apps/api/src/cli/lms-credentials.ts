/**
 * Load a center's LMS keys from stdin (never from argv: argv shows in `ps` and shell history):
 *
 *   node --env-file=.env dist/cli/lms-credentials.js --tenant <slug> --environment test|production --stdin \
 *        [--instance <id>] [--enable] < keys.txt
 *
 * stdin is a free-text note (the owner's credentials file): the `pk_lmsdev_…` token and the secret on the line after
 * «Secret:» (lms-credentials-text.ts). The CLI tests them with get_instances first (nothing is saved when the LMS
 * refuses them), then seals the secret (secret-box, AAD bound to the center's database) and saves both in one
 * transaction, audited without the secret. --instance picks the instance (must be one of get_instances); --enable
 * turns the integration on (needs an instance; the sync starts at the current month unless one is set) and queues the
 * settled months. Prints only the public-key hint, the environment and the instance list — never the secret.
 */
import { parseArgs } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { isLmsEnvironment, lmsPublicKeyHint } from '@ecms/shared';
import { lmsSecretAad, secretBox } from '../core/crypto/secret-box.js';
import { baseConn, pg } from '../db/pg.js';
import { platformDb } from '../db/platform-db.js';
import { tenants } from '../db/platform.schema.js';
import { guardPoolClients } from '../db/tenant-pools.js';
import * as tenantSchema from '../db/tenant.schema.js';
import type { TenantConn, TenantDb } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { LmsClient, LmsTransportError, type LmsCallLog } from '../modules/lms/lms-client.js';
import { parseLmsKeys } from '../modules/lms/lms-credentials-text.js';
import { lmsErrorCodeOf } from '../modules/lms/lms-errors.js';
import { recordEvents } from '../modules/lms/lms-runtime.js';
import { currentMonth, loadSettings, requeueScope } from '../modules/lms/lms-settings.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'lms-credentials.js --tenant <slug> --environment test|production --stdin [--instance <id>] [--enable]  (keys on stdin)';

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new UsageError('pipe the keys file to stdin (--stdin); keys are never accepted as arguments');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += (c as Buffer).length;
    if (size > 256 * 1024) throw new UsageError('stdin is too large for a keys file');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

runCli(USAGE, async () => {
  const { values } = parseArgs({
    options: {
      tenant: { type: 'string' }, environment: { type: 'string' }, stdin: { type: 'boolean' }, instance: { type: 'string' }, enable: { type: 'boolean' },
    },
  });
  if (!values.stdin) throw new UsageError('--stdin is required: the keys are read from stdin only');
  if (!values.tenant) throw new UsageError('--tenant <slug> is required');
  const environment = values.environment ?? '';
  if (!isLmsEnvironment(environment)) throw new UsageError('--environment must be test or production');
  const instanceId = values.instance !== undefined ? Number(values.instance) : null;
  if (instanceId !== null && (!Number.isInteger(instanceId) || instanceId <= 0)) throw new UsageError('--instance must be a positive integer');
  if (values.enable && instanceId === null) throw new UsageError('--enable needs --instance <id>');

  const box = secretBox();
  if (!box.ready) throw new Error('ECMS_SECRET_KEY is not set: the secret cannot be stored');
  const { publicKey, secret } = parseLmsKeys(await readStdin());

  const [t] = await platformDb().select().from(tenants).where(eq(tenants.slug, values.tenant)).limit(1);
  if (!t) throw new UsageError(`center '${values.tenant}' not found`);
  console.log(`center: ${t.slug}`);
  console.log(`public key: ${lmsPublicKeyHint(publicKey)}`);
  console.log(`environment: ${environment}`);

  // the keys must work before anything is saved
  const calls: (LmsCallLog & { rowId: number | null })[] = [];
  const client = new LmsClient({ publicKey, secret, environment }, { onCall: (l) => calls.push({ ...l, rowId: null }) });
  let instances: { id: number; name: string }[];
  try {
    const r = await client.getInstances();
    if (r.outcome.kind !== 'ok' || !r.data) {
      console.log(`connection test: failed (${lmsErrorCodeOf(r.outcome)}, LMS code ${r.outcome.code})`);
      return 1;
    }
    instances = r.data.instances;
  } catch (e) {
    if (!(e instanceof LmsTransportError)) throw e;
    console.log(`connection test: failed (lms_unreachable: ${e.kind})`);
    return 1;
  }
  console.log('connection test: ok');
  console.log('instances:');
  for (const i of instances) console.log(`  ${i.id}  ${i.name}`);
  const instance = instanceId === null ? null : instances.find((i) => i.id === instanceId);
  if (instanceId !== null && !instance) {
    console.log(`instance ${instanceId} is not one of the account's instances: nothing saved`);
    return 1;
  }

  const pool = new pg.Pool({ ...baseConn(), database: t.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-lms-cli' });
  guardPoolClients(pool, 'lms-cli', { dbName: t.dbName });
  try {
    const db: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
    const conn = db as unknown as TenantConn;
    const ok = await conn.execute(sql`select to_regclass('lms_settings') is not null as ok`);
    if (!(ok.rows[0] as { ok: boolean }).ok) throw new Error(`center '${t.slug}' is not migrated to the LMS schema (0006) yet`);
    const cur = await loadSettings(conn);
    const sealed = box.seal(secret, lmsSecretAad(t.dbName));
    const envChanged = cur.environment !== environment;
    const nextInstance = instance ? instance.id : envChanged ? null : (cur.instanceId ?? null);
    const nextName = instance ? instance.name : envChanged ? null : (cur.instanceName ?? null);
    const enabled = values.enable ? true : envChanged && !instance ? false : cur.enabled && nextInstance !== null;
    const syncFrom = enabled ? (cur.syncFromMonth ?? currentMonth()) : (cur.syncFromMonth ?? null);
    await db.transaction(async (txDb) => {
      const tx = txDb as unknown as TenantConn;
      await tx.execute(sql`
        update lms_settings set public_key = ${publicKey}, secret_enc = ${sealed}, secret_updated_at = now(), environment = ${environment},
          instance_id = ${nextInstance}::int, instance_name = ${nextName}, enabled = ${enabled}, sync_from_month = ${syncFrom}::date,
          paused_reason = null, paused_at = null, last_test_at = now(), last_test_ok = true, last_test_code = 'ok', updated_at = now(), updated_by = null
        where id = 1`);
      if (enabled && nextInstance !== null && syncFrom && (!cur.enabled || envChanged || nextInstance !== cur.instanceId)) {
        const n = await requeueScope(tx, { environment, instanceId: nextInstance }, syncFrom);
        console.log(`queued for sync: ${n} (student, month) pair(s)`);
      }
      await audit(tx, {
        userId: null, model: 'lms-settings', recordId: 1, action: 'update', ip: null,
        changes: { via: 'cli', secretChanged: true, publicKeyHint: lmsPublicKeyHint(publicKey), environment, instanceId: nextInstance, enabled },
      });
    });
    await recordEvents(conn, calls).catch(() => undefined);
    console.log(`saved: keys${nextInstance !== null ? `, instance ${nextInstance}` : ''}${enabled ? ', integration enabled' : ', integration not enabled'}`);
    return 0;
  } finally {
    await pool.end().catch(() => undefined);
  }
});
