/**
 * The «ECMS Pro» app's push credentials (P8-A3; docs/PHASE8-APPS-PLAN.md §2.9 «Credentials and switches», §9 R3): the
 * Firebase service account (Google Cloud → the «ecms-pro» project → a service account with only «Firebase Cloud
 * Messaging API Admin» → Keys → JSON), sealed into `platform_secrets` as `fcm.service_account` — read from STDIN only,
 * never from argv (argv shows in `ps` and shell history), never printed, never in a file of the repository:
 *
 *   node --env-file=.env dist/cli/push-credentials.js set [--no-test] < service-account.json
 *   node --env-file=.env dist/cli/push-credentials.js status
 *   node --env-file=.env dist/cli/push-credentials.js test
 *   node --env-file=.env dist/cli/push-credentials.js clear
 *
 *   set     validates the JSON (type service_account, project_id, client_email, a PEM private_key that parses, an https
 *           token_uri), then — unless --no-test — exchanges it once for an OAuth access token (GOOGLE_TOKEN_URL, else
 *           its token_uri: nothing is sent to any device); refused → nothing saved. Saved: sealed + audited (the
 *           console's labelled `secret.set`, with the key and the project id only). The API reads it within 5 minutes
 *           (fcm-credentials.ts).
 *   status  whether one is stored, its project id and the service account's domain — never the key.
 *   test    the stored one's OAuth exchange (no message is sent).
 *   clear   removes it (the drain then keeps rows queued until their TTL); audited (`secret.set`, cleared).
 * Needs ECMS_SECRET_KEY. Prints only the project id, the account's domain and the outcome — never a value.
 */
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { env } from '../config/env.js';
import { secretBox } from '../core/crypto/secret-box.js';
import { platformDb } from '../db/platform-db.js';
import { platformAudit, platformSecrets } from '../db/platform.schema.js';
import { readPlatformSecret, writePlatformSecret } from '../commerce/settings/secrets.js';
import { FcmClient, FcmServiceAccountError, parseServiceAccount, type FcmServiceAccount } from '../modules/push/fcm-client.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'push-credentials.js set [--no-test] < service-account.json | status | test | clear';

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new UsageError('pipe the service account\'s JSON file to stdin; it is never accepted as an argument');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += (c as Buffer).length;
    if (size > 64 * 1024) throw new UsageError('stdin is too large for a service account\'s JSON');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** `fcm-sender@…iam.gserviceaccount.com` → `…@ecms-pro.iam.gserviceaccount.com` (the domain only). */
const accountHint = (sa: FcmServiceAccount): string => `…@${sa.clientEmail.split('@')[1] ?? ''}`;

async function oauthTest(sa: FcmServiceAccount): Promise<boolean> {
  const e = env();
  const client = new FcmClient(sa, { apiBase: e.FCM_API_BASE, tokenUrl: e.GOOGLE_TOKEN_URL ?? null });
  try {
    await client.accessToken(true);
    console.log('oauth test: ok (an access token was issued; nothing was sent)');
    return true;
  } catch (err) {
    console.log(`oauth test: failed (${err instanceof Error ? err.message.replace(/\s+/g, ' ').slice(0, 120) : 'error'})`);
    return false;
  }
}

runCli(USAGE, async () => {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'no-test': { type: 'boolean' } } });
  const cmd = positionals[0];
  if (!cmd || positionals.length > 1 || !['set', 'status', 'test', 'clear'].includes(cmd)) throw new UsageError('one command: set, status, test or clear');
  if (!secretBox().ready) throw new Error('ECMS_SECRET_KEY is not set: the credentials cannot be sealed or opened');

  if (cmd === 'set') {
    const input = await readStdin();
    let sa: FcmServiceAccount;
    try {
      sa = parseServiceAccount(input.trim());
    } catch (err) {
      if (err instanceof FcmServiceAccountError) throw new UsageError(`not saved: ${err.message}`);
      throw err;
    }
    console.log(`project: ${sa.projectId}`);
    console.log(`service account: ${accountHint(sa)}`);
    if (!values['no-test'] && !(await oauthTest(sa))) {
      console.log('nothing saved');
      return 1;
    }
    await writePlatformSecret('fcm.service_account', input.trim(), platformDb());
    await platformDb().insert(platformAudit).values({ action: 'secret.set', details: { key: 'fcm.service_account', kid: secretBox().currentKid, via: 'cli', projectId: sa.projectId } });
    console.log('saved: platform_secrets fcm.service_account (the API uses it within 5 minutes)');
    return 0;
  }

  if (cmd === 'clear') {
    const r = await platformDb().delete(platformSecrets).where(eq(platformSecrets.key, 'fcm.service_account')).returning({ key: platformSecrets.key });
    if (r.length) await platformDb().insert(platformAudit).values({ action: 'secret.set', details: { key: 'fcm.service_account', via: 'cli', cleared: true } });
    console.log(r.length ? 'cleared: platform_secrets fcm.service_account' : 'nothing stored');
    return 0;
  }

  const stored = await readPlatformSecret('fcm.service_account', platformDb());
  if (!stored) {
    console.log('push credentials: none stored');
    return cmd === 'test' ? 1 : 0;
  }
  let sa: FcmServiceAccount;
  try {
    sa = parseServiceAccount(stored);
  } catch (err) {
    console.log(`push credentials: stored but not usable (${err instanceof FcmServiceAccountError ? err.message : 'invalid'})`);
    return 1;
  }
  console.log(`push credentials: stored · project ${sa.projectId} · service account ${accountHint(sa)}`);
  if (cmd === 'test') return (await oauthTest(sa)) ? 0 : 1;
  return 0;
});
