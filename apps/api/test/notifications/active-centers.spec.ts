/**
 * What the attendance sweep relies on, without a database: TenantPools.leaseIfOpen never opens a pool, never revives a
 * retired one and never changes the LRU order; tenant-activity keeps the centers seen in the window.
 */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { forgetTenantActivity, noteTenantActivity, recentTenants } from '../../src/core/tenancy/tenant-activity.js';
import { TenantPools } from '../../src/db/tenant-pools.js';
import type { TenantRecord } from '../../src/db/types.js';

describe('TenantPools.leaseIfOpen', () => {
  it('only leases a pool that is open, and leaves the LRU order alone', async () => {
    const pools = new TenantPools(2, 1);
    try {
      expect(pools.leaseIfOpen('ecms_t_a')).toBeNull();
      expect(pools.size).toBe(0); // nothing was opened
      pools.get('ecms_t_a');
      pools.get('ecms_t_b'); // b is now the most recent
      const lease = pools.leaseIfOpen('ecms_t_a');
      expect(lease).not.toBeNull();
      lease!.release();
      pools.get('ecms_t_c'); // evicts the least recent: still a (the lease did not refresh it)
      expect(pools.retiredCount).toBe(1);
      expect(pools.leaseIfOpen('ecms_t_a')).toBeNull(); // retired: not revived
      expect(pools.leaseIfOpen('ecms_t_b')).not.toBeNull();
    } finally {
      await pools.closeAll();
    }
  });
});

describe('tenant activity', () => {
  const t = (id: number) => ({ id, slug: `c${id}`, dbName: `ecms_t_c${id}`, status: 'active', schemaVersion: 1 }) as TenantRecord;

  it('keeps the centers seen within the window; forget drops one', () => {
    const now = 10_000_000;
    noteTenantActivity(t(901), now - 31 * 60_000);
    noteTenantActivity(t(902), now - 5 * 60_000);
    noteTenantActivity(t(903), now);
    expect(recentTenants(30 * 60_000, now).map((x) => x.id).filter((id) => id > 900).sort()).toEqual([902, 903]);
    forgetTenantActivity(903);
    expect(recentTenants(30 * 60_000, now).map((x) => x.id).filter((id) => id > 900)).toEqual([902]);
  });
});
