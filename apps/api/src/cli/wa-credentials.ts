/**
 * Load a center's WhatsApp Business credentials from stdin (M1; never from argv: argv shows in `ps` and the shell
 * history) — the same test-then-seal as «واتساب للأعمال» → «حفظ» (whatsapp/core/wa-settings.service.ts):
 *
 *   node --env-file=.env dist/cli/wa-credentials.js --tenant <slug> --stdin < creds.txt
 *
 * stdin: `key: value` lines (or one JSON object) with phoneNumberId, wabaId, appId, token, appSecret — any subset over
 * what is saved. They are tested with Meta first (debug_token, the phone, the WABA); nothing is stored when the test
 * fails. The token is sealed in the center's database, the App Secret in the platform's route, audited without a value.
 * Prints the connection's public fields only (the hint of the token, never a secret) and the webhook URL / verify token.
 */
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { WaTestSchema } from '@ecms/shared';
import { runWithContext, type ReqCtx } from '../core/tenancy/tenant-context.js';
import { baseConn, pg } from '../db/pg.js';
import { platformDb } from '../db/platform-db.js';
import { tenants } from '../db/platform.schema.js';
import { guardPoolClients } from '../db/tenant-pools.js';
import * as tenantSchema from '../db/tenant.schema.js';
import type { TenantDb } from '../db/types.js';
import { saveWaSettings } from '../whatsapp/core/wa-settings.service.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'wa-credentials.js --tenant <slug> --stdin  (credentials on stdin)';
const KEYS = ['phoneNumberId', 'wabaId', 'appId', 'token', 'appSecret'] as const;

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new UsageError('pipe the credentials to stdin (--stdin); they are never accepted as arguments');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += (c as Buffer).length;
    if (size > 64 * 1024) throw new UsageError('stdin is too large for a credentials file');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** `key: value` lines or a JSON object → the known keys only. */
function parseWaCredentials(text: string): Record<string, string> {
  const t = text.trim();
  let raw: Record<string, unknown> = {};
  if (t.startsWith('{')) {
    raw = JSON.parse(t) as Record<string, unknown>;
  } else {
    for (const line of t.split(/\r?\n/)) {
      const m = /^\s*([A-Za-z]+)\s*[:=]\s*(.+?)\s*$/.exec(line);
      if (m) raw[m[1]!] = m[2]!;
    }
  }
  const out: Record<string, string> = {};
  for (const k of KEYS) if (typeof raw[k] === 'string' && raw[k]) out[k] = raw[k] as string;
  return out;
}

runCli(USAGE, async () => {
  const { values } = parseArgs({ options: { tenant: { type: 'string' }, stdin: { type: 'boolean' } } });
  if (!values.stdin) throw new UsageError('--stdin is required: the credentials are read from stdin only');
  if (!values.tenant) throw new UsageError('--tenant <slug> is required');
  const [tenant] = await platformDb().select().from(tenants).where(eq(tenants.slug, values.tenant));
  if (!tenant) throw new UsageError(`center '${values.tenant}' not found`);
  const body = WaTestSchema.parse(parseWaCredentials(await readStdin()));
  if (!Object.keys(body).length) throw new UsageError('no credentials found on stdin (phoneNumberId, wabaId, appId, token, appSecret)');
  const pool = new pg.Pool({ ...baseConn(), database: tenant.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-wa-credentials' });
  guardPoolClients(pool, 'wa-credentials', { dbName: tenant.dbName });
  try {
    const db: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
    const c: ReqCtx = { kind: 'tenant', tenant, db, platformDb: platformDb(), lang: 'en', host: '' };
    const dto = await runWithContext(c, () => saveWaSettings(tenant, body, { userId: null, ip: null, isOwner: false, readOnly: false }));
    console.log(`saved for ${tenant.slug}: phone ${dto.phoneNumberId} (${dto.displayPhone ?? '-'}, ${dto.verifiedName ?? '-'}), WABA ${dto.wabaId}, app ${dto.appId}, `
      + `token …${dto.tokenHint ?? ''}${dto.tokenExpiresAt ? ` (expires ${dto.tokenExpiresAt})` : ''}, app secret ${dto.appSecretSet ? 'set' : 'missing'}, registered ${dto.registered}`);
    console.log(`webhook: ${dto.webhook.url ?? '-'} (verify token ${dto.webhook.verifyToken ?? '-'})`);
    return 0;
  } catch (e) {
    const r = (e as { getResponse?: () => { code?: string; details?: unknown } }).getResponse?.();
    if (r?.code) {
      console.error(`refused: ${r.code}${r.details ? ` ${JSON.stringify(r.details)}` : ''}`);
      return 1;
    }
    throw e;
  } finally {
    await pool.end().catch(() => undefined);
  }
});
