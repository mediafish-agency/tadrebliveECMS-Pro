/**
 * OPTIONAL live smoke test against the REAL LMS developer API, environment `test` (fixtures: nothing is created or
 * billed). Skipped unless LMS_SMOKE_CREDS_FILE names the owner's credentials note; the spec reads the file itself
 * (lms-credentials-text.ts) and never prints it or the keys. LMS_SMOKE_URL overrides the endpoint (default
 * https://api.tadreb.live/lms/api/developer).
 *
 *   LMS_SMOKE_CREDS_FILE=/path/to/keys.txt npx vitest run apps/api/test/lms/real-test-env.smoke.spec.ts
 *
 * Cases (the addon's documented fixtures): instances include 1001; one catalog page; +201000000001 is ambiguous (the
 * national ID picks 10000000001); create 10000000001 / 9001 / 9501 → 8001; 10000000003 / 9003 / 9503 → 409 not ours;
 * suspend 8001 → ok, unsuspend 8001 → 409 not suspended; remove 8003 → billed; remove 8004 → window expired.
 */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import '../core/test-env.js';
import { pickAccount } from '../../src/modules/lms/lms-accounts.js';
import { LmsClient } from '../../src/modules/lms/lms-client.js';
import { parseLmsKeys } from '../../src/modules/lms/lms-credentials-text.js';
import { conflictOf } from '../../src/modules/lms/lms-errors.js';

const FILE = process.env['LMS_SMOKE_CREDS_FILE'];
const URL = process.env['LMS_SMOKE_URL'] ?? 'https://api.tadreb.live/lms/api/developer';

function client(): LmsClient {
  const keys = parseLmsKeys(readFileSync(FILE!, 'utf8'));
  return new LmsClient({ ...keys, environment: 'test' }, { url: URL });
}
const key = () => `ecms-smoke-${randomUUID()}`;

describe.skipIf(!FILE)('LMS developer API (real test environment)', () => {
  it('get_instances: the fixtures include 1001', async () => {
    const r = await client().getInstances();
    expect(r.outcome.kind).toBe('ok');
    expect(r.data!.instances.map((i) => i.id)).toContain(1001);
  });

  it('get_catalog: one page of 1001 with courses and their groups', async () => {
    const r = await client().getCatalogPage(1001, 2, 0);
    expect(r.outcome.kind).toBe('ok');
    expect(r.data!.courses.length).toBeGreaterThan(0);
    expect(r.data!.courses[0]!.id).toBe(9001);
    expect(r.data!.courses[0]!.groups.map((g) => g.id)).toContain(9501);
  });

  it('get_accounts_by_user(+201000000001): two accounts → ambiguous; the national ID picks 10000000001', async () => {
    const r = await client().getAccountsByUser(1001, '+201000000001');
    expect(r.outcome.kind).toBe('ok');
    expect(r.data!.accounts.length).toBe(2);
    expect(pickAccount(r.data!.accounts, null).kind).toBe('many');
    const byNid = pickAccount(r.data!.accounts, '30004181200123');
    expect(byNid.kind === 'one' ? byNid.account.account_number : null).toBe('10000000001');
  });

  it('create_subscription 10000000001 / 9001 / 9501 → 8001', async () => {
    const r = await client().createSubscription({ instanceId: 1001, accountNumber: '10000000001', courseId: 9001, groupId: 9501, idempotencyKey: key() });
    expect(r.outcome.kind).toBe('ok');
    expect(r.data).toMatchObject({ subscription_id: 8001, status: 'active', course_id: 9001, group_id: 9501 });
  });

  it('create_subscription 10000000003 / 9003 / 9503 → 409 already subscribed, not ours', async () => {
    const r = await client().createSubscription({ instanceId: 1001, accountNumber: '10000000003', courseId: 9003, groupId: 9503, idempotencyKey: key() });
    expect(r.outcome).toMatchObject({ kind: 'conflict', key: 'already_subscribed', code: 409 });
    expect(conflictOf(r.raw)?.subscriptionId).toBeNull();
  });

  it('suspend 8001 → ok; unsuspend 8001 → 409 not suspended', async () => {
    const c = client();
    const s = await c.suspend({ subscriptionId: 8001, idempotencyKey: key() });
    expect(s.outcome.kind).toBe('ok');
    expect(s.data!.status).toBe('suspended');
    const u = await c.unsuspend({ subscriptionId: 8001, idempotencyKey: key() });
    expect(u.outcome).toMatchObject({ kind: 'not_suspended', code: 409 });
  });

  it('remove 8003 → billed; remove 8004 → window expired', async () => {
    const c = client();
    expect((await c.remove({ subscriptionId: 8003, idempotencyKey: key() })).outcome).toMatchObject({ kind: 'billed', code: 409 });
    expect((await c.remove({ subscriptionId: 8004, idempotencyKey: key() })).outcome).toMatchObject({ kind: 'window_expired', code: 409 });
  });
});
