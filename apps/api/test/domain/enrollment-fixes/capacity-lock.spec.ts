/**
 * Review #19: the capacity check must count enrollments AFTER the group lock is held. Two concurrent
 * transactions enrolling different students into the last seat: the second one waits for the first one's
 * lock and must then see its committed enrollment (group_full), not a snapshot taken before the wait.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { EnrollResponse } from '@ecms/shared';
import { enrollStudents, lockGroup } from '../../../src/modules/groups/enrollment.js';
import { one } from '../../../src/modules/billing/sql.js';
import { dbUp, inTenant, inTx, makeStudent, makeWorld, pool } from '../billing-fixes/world.js';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';

afterAll(() => pool.end());

/** Resolves once backend `pid` is blocked on a lock (or after ~5 s, which fails the race precondition). */
async function waitUntilBlocked(pid: number): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    const r = await pool.query<{ w: string | null }>('select wait_event_type as w from pg_stat_activity where pid = $1', [pid]);
    if (r.rows[0]?.w === 'Lock') return true;
    await new Promise((res) => setTimeout(res, 50));
  }
  return false;
}

function deferred<T = void>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe.skipIf(!dbUp)('capacity check under a real lock (#19)', () => {
  it('two concurrent enrollments cannot both take the last seat', async () => {
    const w = await makeWorld({ capacity: 1 });
    const [s1, s2] = [await makeStudent(w.gradeId), await makeStudent(w.gradeId)];
    const firstEnrolled = deferred();
    const releaseFirst = deferred();
    const secondPid = deferred<number>();

    const t1 = inTx(async (tx) => {
      const r = await enrollStudents(tx, w.groupId, { studentIds: [s1] }, 1);
      firstEnrolled.resolve();
      await releaseFirst.promise; // keep the group lock until the second transaction is waiting for it
      return r;
    });
    await firstEnrolled.promise;
    const t2 = inTx(async (tx): Promise<EnrollResponse> => {
      const p = await one<{ pid: number }>(tx, sql`select pg_backend_pid() as pid`);
      secondPid.resolve(p!.pid);
      return enrollStudents(tx, w.groupId, { studentIds: [s2] }, 1);
    });
    const blocked = await waitUntilBlocked(await secondPid.promise);
    releaseFirst.resolve();
    const [r1, r2] = await Promise.all([t1, t2]);

    expect(blocked).toBe(true);
    expect(r1.enrolled).toEqual([s1]);
    expect(r2.enrolled).toEqual([]);
    expect(r2.errors.map((e) => e.code)).toEqual(['group_full']);
    const active = await inTenant(() => one<{ n: number }>(tdb(), sql`
      select count(*)::int as n from enrollments where group_id = ${w.groupId} and state = 'active'`));
    expect(active!.n).toBe(1);
  });

  it('lockGroup counts the enrollment committed by the transaction it waited for', async () => {
    const w = await makeWorld({ capacity: 5 });
    const s1 = await makeStudent(w.gradeId);
    const locked = deferred();
    const release = deferred();
    const pid = deferred<number>();
    const t1 = inTx(async (tx) => {
      await lockGroup(tx, w.groupId);
      await tx.execute(sql`insert into enrollments (student_id, group_id, state, start_date) values (${s1}, ${w.groupId}, 'active', current_date)`);
      locked.resolve();
      await release.promise;
    });
    await locked.promise;
    const t2 = inTx(async (tx) => {
      pid.resolve((await one<{ pid: number }>(tx, sql`select pg_backend_pid() as pid`))!.pid);
      return lockGroup(tx, w.groupId);
    });
    expect(await waitUntilBlocked(await pid.promise)).toBe(true);
    release.resolve();
    await t1;
    expect((await t2).activeCount).toBe(1);
  });
});
