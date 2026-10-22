/**
 * P8-Q — «بيانات الدخول إلى التعلّم» and the «ECMS Pro» app (Phase 8's revocation matrix, docs/PHASE8-APPS-PLAN.md §2.4):
 * a reset or a «إيقاف» of a student's code + PIN ends the code identity's app devices too (`identity`, their push token
 * cleared), not only its sessions — the same as every other path that ends an identity's sessions.
 */
import { addStudent, openLearningWorld, setLearningEnabled, listLearning, type World } from './access-world.js';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

const w: World = await openLearningWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

/** An app device of the identity, bound to a live family of its own (what the app's code sign-in leaves). */
async function appDevice(identityId: number): Promise<string> {
  const fam = randomUUID();
  await w.c1.db.execute(sql`insert into portal_sessions (identity_id, token_hash, family_id, expires_at, device_label, last_used_at, created_at)
    values (${identityId}, ${randomUUID()}, ${fam}, now() + interval '60 days', 'تطبيق ECMS Pro على Android', now(), now())`);
  const r = await w.c1.db.execute(sql`insert into portal_devices (identity_id, family_id, device_hash, platform, app_version, build, os_version, push_token, push_token_at, hard_expires_at)
    values (${identityId}, ${fam}, ${'a'.repeat(64)}, 'android', '1.0.0', 1, '15', ${`fcm-${fam}`}, now(), now() + interval '180 days') returning public_id::text as id`);
  return (r.rows[0] as { id: string }).id;
}
const deviceRow = async (publicId: string) =>
  (await w.c1.db.execute(sql`select revoked_at, revoke_reason, push_token from portal_devices where public_id = ${publicId}::uuid`)).rows[0] as Record<string, unknown>;

describe.skipIf(!w.up)('P8-Q: a code + PIN reset or «إيقاف» ends the code identity\'s app devices', () => {
  it('reset → `identity`, the push token cleared; then «إيقاف» → the next device ends the same way', async () => {
    await listLearning([w.c1.tenant.id]);
    await setLearningEnabled(w.c1, true);
    const admin = await w.staff('admin');
    const studentId = await addStudent(w.c1);
    expect((await w.call('POST', `/api/learning/students/${studentId}/credential`, { token: admin })).status).toBe(200);
    const identityId = ((await w.c1.db.execute(sql`select id from portal_identities where kind = 'code' and student_id = ${studentId}`)).rows[0] as { id: number }).id;

    const first = await appDevice(identityId);
    expect((await w.call('POST', `/api/learning/students/${studentId}/credential`, { token: admin })).status).toBe(200);
    expect(await deviceRow(first)).toMatchObject({ revoke_reason: 'identity', push_token: null });
    expect((await deviceRow(first))['revoked_at']).not.toBeNull();

    const second = await appDevice(identityId);
    expect((await w.call('DELETE', `/api/learning/students/${studentId}/credential`, { token: admin })).status).toBe(204);
    expect(await deviceRow(second)).toMatchObject({ revoke_reason: 'identity', push_token: null });
  });
});
