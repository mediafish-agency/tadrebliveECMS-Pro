/**
 * P8-A3 — cli/push-credentials (the ops lead on the VPS at R3, no session) on a throw-away platform database with the
 * fake FCM's OAuth endpoint: `set` reads stdin only, checks the JSON, tests the OAuth exchange (nothing saved when it is
 * refused), seals it and audits it as the console's labelled `secret.set` with the project id only; `status`, `test`,
 * `clear`; the usage rules. NO printed line — any command — holds the private key, the client's mailbox or the stored
 * JSON; the audit row holds no part of the key.
 */
import { TEST_PLATFORM_DB as _db, createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

void _db;
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
const { pushCredentials, setPushCredentialsEndpointsForTests } = await import('../../src/cli/push-credentials.js');
const { UsageError } = await import('../../src/cli/run.js');
const { readPlatformSecret } = await import('../../src/commerce/settings/secrets.js');
const { platformDb } = await import('../../src/db/platform-db.js');
const { platformAudit, platformSecrets } = await import('../../src/db/platform.schema.js');
const { startFakeFcm } = await import('../fakes/fake-fcm.js');

const up = await createTestPlatformDb();
const fake = await startFakeFcm(0);
const json = JSON.stringify(fake.serviceAccount, null, 2);
let printed: string[] = [];

async function cli(args: string[], stdin = ''): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const code = await pushCredentials(args, { stdin: async () => stdin, out: (l) => out.push(l) });
  printed.push(...out);
  return { code, out };
}
/** No printed line holds the key, the account's mailbox or the JSON. */
function nothingSecretPrinted(): void {
  const key = fake.serviceAccount.private_key.split('\n')[1]!;
  const mailbox = fake.serviceAccount.client_email.split('@')[0]!;
  expect(printed.filter((l) => l.includes(key) || l.includes(mailbox) || l.includes('BEGIN PRIVATE') || l.includes('{'))).toEqual([]);
}

beforeAll(() => setPushCredentialsEndpointsForTests({ apiBase: fake.url, tokenUrl: null }));
beforeEach(() => {
  printed = [];
});
afterAll(async () => {
  setPushCredentialsEndpointsForTests(undefined);
  await fake.close();
  if (up) await dropTestPlatformDb();
}, 60_000);

describe.skipIf(!up)('cli/push-credentials', () => {
  it('usage: one command; set reads stdin only (a JSON on argv is not a command)', async () => {
    await expect(cli([])).rejects.toBeInstanceOf(UsageError);
    await expect(cli(['set', 'status'])).rejects.toBeInstanceOf(UsageError);
    await expect(cli([json])).rejects.toBeInstanceOf(UsageError);
    await expect(cli(['push'])).rejects.toBeInstanceOf(UsageError);
  });

  it('set: an unusable JSON is refused by field, nothing saved', async () => {
    await expect(cli(['set'], '{"type":"service_account"}')).rejects.toThrow(/not saved: `project_id` is missing/);
    await expect(cli(['set'], 'not json')).rejects.toThrow(/not saved: not JSON/);
    expect(await readPlatformSecret('fcm.service_account', platformDb())).toBeNull();
    nothingSecretPrinted();
  });

  it('set: the OAuth test refused → nothing saved, exit 1', async () => {
    const wrongAud = JSON.stringify({ ...fake.serviceAccount, client_email: 'other@ecms-pro-fake.iam.gserviceaccount.com' });
    const r = await cli(['set'], wrongAud);
    expect(r.code).toBe(1);
    expect(r.out).toContain('nothing saved');
    expect(r.out.some((l) => l.startsWith('oauth test: failed'))).toBe(true);
    expect(await readPlatformSecret('fcm.service_account', platformDb())).toBeNull();
    nothingSecretPrinted();
  });

  it('set → sealed (the JSON opens back), audited as secret.set with the project only; status; test; clear', async () => {
    const r = await cli(['set'], `\n${json}\n`);
    expect(r).toEqual({ code: 0, out: [
      'project: ecms-pro-fake', 'service account: …@ecms-pro-fake.iam.gserviceaccount.com', 'oauth test: ok (an access token was issued; nothing was sent)',
      'saved: platform_secrets fcm.service_account (the API uses it within 5 minutes)',
    ] });
    expect(await readPlatformSecret('fcm.service_account', platformDb())).toBe(json);
    const [row] = await platformDb().select().from(platformSecrets).where(eq(platformSecrets.key, 'fcm.service_account'));
    expect(row!.sealed).toMatch(/^v1\./);
    expect(row!.sealed).not.toContain('PRIVATE');
    const audit = await platformDb().select().from(platformAudit).where(sql`${platformAudit.details} ->> 'key' = 'fcm.service_account'`);
    expect(audit.map((a) => a.action)).toEqual(['secret.set']);
    expect(audit[0]!.details).toMatchObject({ key: 'fcm.service_account', via: 'cli', projectId: 'ecms-pro-fake' });
    expect(JSON.stringify(audit)).not.toContain('PRIVATE');
    expect((await cli(['status'])).out).toEqual(['push credentials: stored · project ecms-pro-fake · service account …@ecms-pro-fake.iam.gserviceaccount.com']);
    expect((await cli(['test'])).code).toBe(0);
    // --no-test skips the exchange (e.g. before the Firebase project exists)
    expect((await cli(['set', '--no-test'], json)).out.some((l) => l.startsWith('oauth test'))).toBe(false);
    expect(await cli(['clear'])).toEqual({ code: 0, out: ['cleared: platform_secrets fcm.service_account'] });
    expect(await cli(['status'])).toEqual({ code: 0, out: ['push credentials: none stored'] });
    expect((await cli(['test'])).code).toBe(1);
    expect((await cli(['clear'])).out).toEqual(['nothing stored']);
    nothingSecretPrinted();
  });
});
