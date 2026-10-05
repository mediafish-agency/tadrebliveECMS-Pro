/**
 * The after-commit bus against the domain test DB:
 *  - a transaction that throws after notify() stores nothing and publishes nothing;
 *  - a committed one publishes only after the commit (the row is visible from another connection by then);
 *  - a failing delivery (SQL error) never rolls the business write back, and the badge hint still goes out;
 *  - nested runInTx flush once, at the outermost commit; outside a transaction notify() delivers at once;
 *  - withNotificationsSuppressed sends nothing; more than 3 events of a kind for one audience become one summary.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { pg } from '../../src/db/pg.js';
import { afterCommit, notify, notifyBadges, withNotificationsSuppressed } from '../../src/modules/notifications/bus.js';
import type { NotifEvent } from '../../src/modules/notifications/deliver.js';
import { notificationHub } from '../../src/modules/notifications/hub.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { DB_NAME, RUN, countNotifications, mkUser, openNotifDb, keepActive, type TestUser } from './fixtures.js';

const { db, end, up } = await openNotifDb();
const other = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${DB_NAME}`, max: 1 });
let seq = 0;

describe.skipIf(!up)('after-commit notification bus', () => {
  let actor: TestUser;
  let target: TestUser;

  beforeAll(async () => {
    actor = await mkUser(db, ['admin']);
    target = await mkUser(db, ['secretary']);
  });
  afterEach(() => vi.restoreAllMocks());
  keepActive(db, () => [actor, target]);
  afterAll(async () => {
    await other.end();
    await end();
  });

  const key = () => `ac:${RUN}:${++seq}`;
  const ev = (dedupeKey: string, extra: Partial<NotifEvent> = {}): NotifEvent => ({
    kind: 'import.done', params: { n: seq }, audience: { userIds: [target.id] }, dedupeKey, ...extra,
  });
  const run = <T>(fn: () => Promise<T>) => withTenant(db, fn, actor.actor);
  const visibleElsewhere = async (dedupeKey: string) =>
    (await other.query('select count(*)::int as n from notifications where dedupe_key = $1', [dedupeKey])).rows[0].n as number;
  const subjectExists = async (code: string) => (await other.query('select 1 from subjects where code = $1', [code])).rowCount === 1;

  it('a rollback after notify(): no rows, no publish, no badge hint', async () => {
    const publish = vi.spyOn(notificationHub(), 'publish');
    const badges = vi.spyOn(notificationHub(), 'badges');
    const k = key();
    await expect(run(() => runInTx(async () => {
      await notify(ev(k));
      notifyBadges({ money: true });
      throw new Error('boom');
    }))).rejects.toThrow('boom');
    expect(await countNotifications(db, sql`n.dedupe_key = ${k}`)).toBe(0);
    expect(publish).not.toHaveBeenCalled();
    expect(badges).not.toHaveBeenCalled();
  });

  it('a commit: rows written in the transaction, published only after the commit', async () => {
    const k = key();
    const seenAtPublish: number[] = [];
    const publish = vi.spyOn(notificationHub(), 'publish').mockImplementation(() => {
      // runs synchronously after the commit: record what another connection sees right now
      void visibleElsewhere(k).then((n) => seenAtPublish.push(n));
    });
    await run(() => runInTx(async () => {
      await notify(ev(k));
      expect(publish).not.toHaveBeenCalled();
      expect(await visibleElsewhere(k)).toBe(0); // still inside the transaction
    }));
    expect(publish).toHaveBeenCalledTimes(1);
    const [tenantId, deliveries] = publish.mock.calls[0]!;
    expect(tenantId).toBe(1);
    expect(deliveries).toEqual([expect.objectContaining({ userId: target.id, item: expect.objectContaining({ kind: 'import.done', readAt: null }) })]);
    await vi.waitFor(() => expect(seenAtPublish).toEqual([1]));
  });

  it('a delivery that fails (SQL error) keeps the business write and still sends the badge hint', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const badges = vi.spyOn(notificationHub(), 'badges').mockImplementation(() => undefined);
    const code = `AC${RUN}${++seq}`;
    const good = key();
    const bad = key();
    await run(() => runInTx(async (tx) => {
      await tx.execute(sql`insert into subjects (name_ar, code) values (${`مادة ${code}`}, ${code})`);
      await notify(ev(good));
      await notify(ev(bad, { params: { broken: 'a\u0000b' } })); // jsonb refuses \u0000
      notifyBadges({ money: true });
    }));
    expect(await subjectExists(code)).toBe(true);
    expect(await countNotifications(db, sql`n.dedupe_key in (${good}, ${bad})`)).toBe(0); // one savepoint for the batch
    expect(badges).toHaveBeenCalledWith(1, { money: true });
    warn.mockRestore();
  });

  it('nested runInTx flush once, at the outermost commit; afterCommit callbacks run after it', async () => {
    const k1 = key();
    const k2 = key();
    const order: string[] = [];
    vi.spyOn(notificationHub(), 'publish').mockImplementation(() => order.push('publish'));
    await run(() => runInTx(async () => {
      await notify(ev(k1));
      await runInTx(async () => {
        await notify(ev(k2));
        afterCommit(() => order.push('after'));
      });
      expect(await visibleElsewhere(k1) + await visibleElsewhere(k2)).toBe(0);
      order.push('inner done');
    }));
    expect(order).toEqual(['inner done', 'publish', 'after']);
    expect(await countNotifications(db, sql`n.dedupe_key in (${k1}, ${k2})`)).toBe(2);
  });

  it('outside a transaction notify() delivers at once (jobs); suppressed sends nothing', async () => {
    const k = key();
    await run(() => notify(ev(k)));
    expect(await visibleElsewhere(k)).toBe(1);
    const s = key();
    await run(() => withNotificationsSuppressed(() => runInTx(async () => notify(ev(s)))));
    await run(() => withNotificationsSuppressed(async () => notify(ev(key()))));
    expect(await countNotifications(db, sql`n.dedupe_key = ${s}`)).toBe(0);
  });

  it('more than 3 events of one kind for one audience in a transaction → one summary with params.count', async () => {
    const tag = `co${RUN}${++seq}`;
    await run(() => runInTx(async () => {
      for (let i = 0; i < 5; i++) await notify({ kind: 'session.cancelled', params: { i }, audience: { userIds: [target.id] }, ref: { tag } });
      for (let i = 0; i < 2; i++) await notify({ kind: 'session.moved', params: { i }, audience: { userIds: [target.id] }, ref: { tag } });
    }));
    const r = await db.execute(sql`
      select n.kind, n.params, n.link from notifications n join notification_receipts x on x.notification_id = n.id
      where x.user_id = ${target.id} and n.kind in ('session.cancelled', 'session.moved') and (n.ref ->> 'tag' = ${tag} or n.ref ->> 'summary' = 'true')
        and n.created_at > now() - interval '1 minute'
      order by n.id`);
    const rows = r.rows as { kind: string; params: Record<string, unknown>; link: string }[];
    expect(rows.filter((x) => x.kind === 'session.cancelled')).toEqual([{ kind: 'session.cancelled', params: { count: 5 }, link: '/notifications' }]);
    expect(rows.filter((x) => x.kind === 'session.moved')).toHaveLength(2);
  });
});
