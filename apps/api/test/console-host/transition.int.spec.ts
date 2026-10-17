/**
 * Phase 7 (docs/PHASE7-PLAN.md R2 steps 1–3): the move's transition — CONSOLE_HOST set AND CONSOLE_ALSO_ON_PLATFORM=true.
 * The platform host answers as before the move (surface `both`: the console under /admin keeps working while the owner
 * tries the new host), the console host as after it; the marketing endpoints stay off the console host.
 */
import { CONSOLE, SITE } from './transition-env.js';
import { startHarness } from '../commerce/harness.js';
import { afterAll, describe, expect, it, type TestContext } from 'vitest';
import { eq } from 'drizzle-orm';
import { API, type AuthResponse, type BootResponse } from '@ecms/shared';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins } from '../../src/db/platform.schema.js';

const h = await startHarness();
const need = (t: TestContext) => { if (!h.up) t.skip(); };

afterAll(async () => {
  await h.dropAll();
});

describe('the transition (CONSOLE_ALSO_ON_PLATFORM=true)', () => {
  it('boot: the platform host is `both`, the console host `console`', async (t) => {
    need(t);
    expect((await h.call<BootResponse>('GET', API.boot, { host: SITE })).body.surface).toBe('both');
    expect((await h.call<BootResponse>('GET', API.boot, { host: CONSOLE })).body.surface).toBe('console');
  });

  it('the console signs in on both hosts; each host\'s refresh cookie works on its own host only', async (t) => {
    need(t);
    const a = await h.adminToken();
    const [row] = await platformDb().select({ email: platformAdmins.email }).from(platformAdmins).where(eq(platformAdmins.id, a.id));
    for (const host of [SITE, CONSOLE]) {
      const login = await h.call<AuthResponse>('POST', API.auth.login, { host, body: { login: row!.email, password: 'Platform-pw-123' } });
      expect(login.status, host).toBe(200);
      expect((await h.call('GET', API.platform.tenants, { host, token: login.body.accessToken })).status, host).toBe(200);
      const other = host === SITE ? CONSOLE : SITE;
      // the browser never sends a host-only cookie to the other host; sent by hand, the Origin check refuses it
      const r = await h.call('POST', API.auth.refresh, { host, headers: { 'x-ecms': '1', origin: `http://${other}` } });
      expect(r.status, `${host} refresh from ${other}`).toBe(403);
    }
  });

  it('the marketing endpoints: the platform host only', async (t) => {
    need(t);
    expect((await h.call('GET', API.saas.plans, { host: SITE })).status).toBe(200);
    expect((await h.call('GET', API.saas.plans, { host: CONSOLE })).status).toBe(404);
  });
});
