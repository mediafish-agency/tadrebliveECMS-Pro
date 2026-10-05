/**
 * MonthlyBillingJob (no database): one run per Cairo date, two centers at a time, a failing center isolated and
 * retried at the next check, centers on another schema version skipped, never two runs at once, off under tests.
 */
import { describe, expect, it } from 'vitest';
import { latestSchemaVersion } from '../../src/db/migrator.js';
import type { TenantRecord } from '../../src/db/types.js';
import type { TenantConn } from '../../src/db/types.js';
import { MonthlyBillingJob, billCenters, monthlyBillingJobEnabled, type CenterResult } from '../../src/modules/billing/monthly-billing.job.js';
import { refreshMonthlyChargesQuietly } from '../../src/modules/billing/plans.js';

const LATEST = latestSchemaVersion('tenant');
const center = (id: number, schemaVersion = LATEST) => ({ id, slug: `c${id}`, dbName: `ecms_t_c${id}`, status: 'active', schemaVersion }) as TenantRecord;
/** a moment on that Cairo date (hours away from midnight: Egypt is UTC+2 or +3) */
const at = (date: string, hour = 10) => new Date(`${date}T${String(hour).padStart(2, '0')}:00:00+02:00`);

class FakeJob extends MonthlyBillingJob {
  calls: string[] = [];
  failing = new Set<number>();
  constructor(public list: TenantRecord[]) {
    super();
  }
  protected override centers(): Promise<TenantRecord[]> {
    return Promise.resolve(this.list);
  }
  protected override async billCenter(t: TenantRecord, date: string): Promise<CenterResult> {
    this.calls.push(`${t.slug}@${date}`);
    await new Promise((r) => setTimeout(r, 5));
    if (this.failing.has(t.id)) throw new Error(`boom ${t.slug}`);
    return { billed: t.id, cancelled: 0 };
  }
}

describe('billCenters', () => {
  it('runs every center, at most `concurrency` at once, and a failure never stops the others', async () => {
    let inFlight = 0;
    let peak = 0;
    const r = await billCenters([center(1), center(2), center(3), center(4), center(5)], async (t) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((res) => setTimeout(res, 5));
      inFlight--;
      if (t.id === 2) throw new Error('db down');
      return { billed: 10, cancelled: t.id === 5 ? 1 : 0 };
    }, 2);
    expect(peak).toBe(2);
    expect(r).toEqual({ billed: 40, cancelled: 1, credited: 0, failed: [{ id: 2, slug: 'c2', error: 'db down' }] });
  });

  it('stops taking new centers once stopped (shutdown)', async () => {
    let n = 0;
    const r = await billCenters([center(1), center(2), center(3)], async () => ({ billed: ++n, cancelled: 0 }), 1, () => n >= 1);
    expect(r.billed).toBe(1);
  });
});

describe('MonthlyBillingJob', () => {
  it('is off under tests: no timers are started', () => {
    expect(monthlyBillingJobEnabled()).toBe(false);
    const job = new MonthlyBillingJob();
    job.onModuleInit();
    expect((job as unknown as { timer: unknown; startTimer: unknown }).timer).toBeNull();
    expect((job as unknown as { startTimer: unknown }).startTimer).toBeNull();
    job.onModuleDestroy();
  });

  it('runs once per Cairo date; a failed center is retried at the next check, alone', async () => {
    const job = new FakeJob([center(1), center(2), center(3)]);
    job.failing.add(2);
    const first = await job.tick(at('2026-11-01', 6));
    expect(first).toMatchObject({ date: '2026-11-01', centers: 3, billed: 4, failed: [{ id: 2, slug: 'c2' }] });
    expect(job.calls.sort()).toEqual(['c1@2026-11-01', 'c2@2026-11-01', 'c3@2026-11-01']);

    job.calls = [];
    job.failing.clear();
    expect(await job.tick(at('2026-11-01', 7))).toMatchObject({ centers: 1, billed: 2, failed: [] });
    expect(job.calls).toEqual(['c2@2026-11-01']);
    expect(await job.tick(at('2026-11-01', 20))).toBeNull(); // same date, nothing to retry
    expect(job.calls).toHaveLength(1);

    // 23:30 UTC on Nov 1 is already Nov 2 in Cairo
    expect(await job.tick(new Date('2026-11-01T23:30:00Z'))).toMatchObject({ date: '2026-11-02', centers: 3 });
  });

  it('skips a center on another schema version (the run after its migration takes it)', async () => {
    const job = new FakeJob([center(1), center(2, LATEST - 1), center(3, LATEST + 1)]);
    expect(await job.tick(at('2026-12-01'))).toMatchObject({ centers: 1, notReady: 2 });
    expect(job.calls).toEqual(['c1@2026-12-01']);
    job.list = [center(1), center(2), center(3)];
    expect(await job.tick(at('2026-12-01', 12))).toBeNull(); // not retried within the day
    expect(await job.tick(at('2026-12-02'))).toMatchObject({ centers: 3, notReady: 0 });
  });

  it('never runs twice at once, and a failed listing of the centers is retried', async () => {
    const job = new FakeJob([center(1)]);
    const [a, b] = [job.tick(at('2027-01-01')), job.tick(at('2027-01-01'))];
    expect(a).toBe(b);
    await a;
    expect(job.calls).toEqual(['c1@2027-01-01']);

    const down = new FakeJob([center(1)]);
    let up = false;
    (down as unknown as { centers: () => Promise<TenantRecord[]> }).centers = () =>
      up ? Promise.resolve([center(1)]) : Promise.reject(new Error('platform db down'));
    expect(await down.tick(at('2027-01-02'))).toBeNull();
    up = true;
    expect(await down.tick(at('2027-01-02'))).toMatchObject({ centers: 1 });
  });
});

describe('refreshMonthlyChargesQuietly', () => {
  it('a read screen still loads when billing the month fails (logged; the job bills it later)', async () => {
    const broken = { execute: () => Promise.reject(new Error('deadlock detected')) } as unknown as TenantConn;
    expect(await refreshMonthlyChargesQuietly(broken, { asOf: '2026-11-01' })).toBe(0);
  });
});
