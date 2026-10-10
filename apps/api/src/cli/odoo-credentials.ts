/**
 * Store this deployment's Odoo API client keys (docs/ODOO-ECMS-API.md §2, docs/SAAS-DESIGN.md §3.6), read from stdin —
 * never from argv (argv shows in `ps` and shell history):
 *
 *   node --env-file=.env dist/cli/odoo-credentials.js --stdin [--no-test] < odoo-keys.txt
 *
 * stdin is a free-text note: the `pk_ecms_<32 hex>` public key, the secret after «Secret:» (same line or the next one)
 * and, optionally, the Phase 2 callback secret after «Callback secret:» (commerce/odoo/credentials.ts parseOdooKeys).
 * Needs ODOO_API_URL (+ ECMS_INSTANCE_ID) and ECMS_SECRET_KEY; the environment is ODOO_ENV. The keys are tested with
 * `ping` first (nothing is saved when Odoo refuses them; --no-test skips that, e.g. before the addon is installed),
 * then sealed into platform_secrets (`odoo.secret` = {publicKey, secret}; `odoo.callback_secret`) and the change is
 * audited without them. Prints only the public-key hint, the environment and the ping checklist — never a secret.
 */
import { parseArgs } from 'node:util';
import { odooBillingReady } from '@ecms/shared';
import { env } from '../config/env.js';
import { secretBox } from '../core/crypto/secret-box.js';
import { platformDb } from '../db/platform-db.js';
import { platformAudit } from '../db/platform.schema.js';
import { parseOdooKeys, saveOdooCredentials } from '../commerce/odoo/credentials.js';
import { OdooClient, OdooTransportError, odooPublicKeyHint } from '../commerce/odoo/odoo-client.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'odoo-credentials.js --stdin [--no-test]  (keys on stdin)';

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
  const { values } = parseArgs({ options: { stdin: { type: 'boolean' }, 'no-test': { type: 'boolean' } } });
  if (!values.stdin) throw new UsageError('--stdin is required: the keys are read from stdin only');
  const e = env();
  if (!e.ODOO_API_URL) throw new Error('ODOO_API_URL is not set: there is no Odoo to talk to');
  if (!secretBox().ready) throw new Error('ECMS_SECRET_KEY is not set: the secret cannot be stored');
  const keys = parseOdooKeys(await readStdin());
  console.log(`public key: ${odooPublicKeyHint(keys.publicKey)}`);
  console.log(`environment: ${e.ODOO_ENV}`);
  console.log(`callback secret: ${keys.callbackSecret ? 'given' : 'not given (unchanged)'}`);

  if (!values['no-test']) {
    const client = new OdooClient({ publicKey: keys.publicKey, secret: keys.secret, environment: e.ODOO_ENV });
    try {
      const r = await client.ping();
      if (r.outcome.kind !== 'ok' || !r.data) {
        console.log(`connection test: failed (${r.outcome.kind === 'error' ? `${r.outcome.code} ${r.outcome.error}` : 'bad answer'}): nothing saved`);
        return 1;
      }
      const d = r.data;
      console.log(`connection test: ok${r.dryRun ? ' (dry run: test environment without a sandbox company)' : ''}`);
      console.log(`  company: ${d.company?.name ?? '-'} · journal ${d.journal_ok ? 'ok' : 'MISSING'} · tax ${d.tax_ok ? 'ok' : 'MISSING'}`);
      console.log(`  outstanding accounts ${d.outstanding_account_ok ? 'ok' : 'MISSING'} · portal payment ${d.portal_payment_enabled ? 'enabled' : 'DISABLED'}`);
      console.log(`  otp: installed ${d.otp.installed ? 'yes' : 'no'} · sms ${d.otp.sms ? 'yes' : 'no'} · whatsapp ar ${d.otp.whatsapp_ar ? 'yes' : 'no'} / en ${d.otp.whatsapp_en ? 'yes' : 'no'}`);
      const ready = odooBillingReady({
        ok: true, journalOk: d.journal_ok, taxOk: d.tax_ok, outstandingAccountOk: d.outstanding_account_ok, portalPaymentEnabled: d.portal_payment_enabled,
        environment: e.ODOO_ENV, providers: d.providers,
      });
      console.log(`  providers: ${d.providers.map((x) => `${x.code} ${x.state}`).join(', ') || 'NONE'}`);
      console.log(`  billing ready: ${ready ? 'yes' : 'no'}`);
    } catch (err) {
      if (!(err instanceof OdooTransportError)) throw err;
      console.log(`connection test: failed (unreachable: ${err.kind}): nothing saved`);
      return 1;
    }
  }

  await saveOdooCredentials(keys, platformDb());
  await platformDb().insert(platformAudit).values({
    action: 'odoo.credentials', details: { via: 'cli', publicKeyHint: odooPublicKeyHint(keys.publicKey), environment: e.ODOO_ENV, callbackSecret: !!keys.callbackSecret },
  });
  console.log('saved: platform_secrets odoo.secret' + (keys.callbackSecret ? ' and odoo.callback_secret' : ''));
  return 0;
});
