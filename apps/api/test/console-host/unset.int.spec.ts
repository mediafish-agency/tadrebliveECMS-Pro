/**
 * Phase 7 (docs/PHASE7-PLAN.md R1): with CONSOLE_HOST unset the platform host answers exactly as before — its boot carries
 * no surface and no origins (byte for byte the answer before Phase 7), the console and the marketing endpoints answer on
 * it together, and `admin.<base>` is just an unknown center.
 */
import { PLATFORM, startHarness } from '../commerce/harness.js';
import { afterAll, describe, expect, it, type TestContext } from 'vitest';
import { API } from '@ecms/shared';

const h = await startHarness();
const need = (t: TestContext) => { if (!h.up) t.skip(); };

afterAll(async () => {
  await h.dropAll();
});

describe('CONSOLE_HOST unset (R1: the code ships inert)', () => {
  it('the platform\'s boot is the answer before Phase 7, key for key', async (t) => {
    need(t);
    expect(process.env['CONSOLE_HOST']).toBeUndefined();
    const boot = await h.call<Record<string, unknown>>('GET', API.boot, { host: PLATFORM });
    expect(boot.status).toBe(200);
    expect(Object.keys(boot.body).sort()).toEqual(['kind', 'platformHost', 'tenant', 'version']);
  });

  it('the console API and the marketing endpoints answer on the platform host; admin.<base> is an unknown center', async (t) => {
    need(t);
    const { token } = await h.adminToken();
    expect((await h.call('GET', API.platform.tenants, { host: PLATFORM, token })).status).toBe(200);
    expect((await h.call('GET', API.saas.plans, { host: PLATFORM })).status).toBe(200);
    const admin = await h.call<{ code?: string }>('GET', API.boot, { host: 'admin.ecms.localhost' });
    expect(admin.status).toBe(404);
    expect(admin.body.code).toBe('tenant_not_found');
  });
});
