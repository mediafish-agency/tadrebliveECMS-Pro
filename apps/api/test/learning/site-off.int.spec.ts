/**
 * «التعلّم» OFF: a center's site payload is byte for byte unchanged (Phase 9 step 0, p9-0; docs/CONTRACTS.md «Phase 9 —
 * step 0»). The snapshot builder (cms/center/snapshot.ts buildSitePayload) answers the same JSON whether the platform
 * setting `learning` is missing, at its default, lists another center, or lists this center while it has no public
 * course — and it never carries `learn` then. L-S1 adds the `learn` catalog behind this spec: it must keep it green
 * (the catalog appears only once learning is open for the center AND a public course is published). Throw-away `a5`
 * databases (../center-site/fixtures.ts).
 */
import '../cms/cms-test-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { DEFAULT_PLATFORM_SETTINGS, forbiddenPublicKeys } from '@ecms/shared';
import { openSiteTestEnv, type Center } from '../center-site/fixtures.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { buildSitePayload } from '../../src/cms/center/snapshot.js';
import { siteSettings } from '../../src/db/tenant.schema.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const NOW = new Date('2026-10-21T10:00:00Z');

afterAll(async () => {
  await env.end();
});

const payload = async (): Promise<string> => {
  const [settings] = await c.db.select().from(siteSettings).where(eq(siteSettings.id, 1)).limit(1);
  return JSON.stringify(await buildSitePayload(c.db, env.platform, c.tenant, settings!, NOW));
};

describe.skipIf(!env.up)('«التعلّم» OFF: the center site payload', () => {
  it('is the same bytes whatever the learning setting says while learning is closed, and carries no `learn`', async () => {
    await env.platform.execute(sql`delete from platform_settings where key = 'learning'`);
    const missing = await payload();
    await putSetting('learning', DEFAULT_PLATFORM_SETTINGS.learning, env.platform);
    const empty = await payload();
    await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [c.tenant.id + 1000] }, env.platform);
    const other = await payload();
    await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [c.tenant.id] }, env.platform);
    const listedNoCourse = await payload();
    expect(empty).toBe(missing);
    expect(other).toBe(missing);
    expect(listedNoCourse).toBe(missing);
    const p = JSON.parse(missing) as Record<string, unknown>;
    expect('learn' in p).toBe(false);
    expect(Object.keys(p).sort()).toEqual(['canonicalDomain', 'catalog', 'center', 'dataRefreshedAt', 'langs', 'media', 'pages', 'publishedAt', 'settings', 'slug', 'tenantId', 'theme', 'v', 'version']);
    expect(forbiddenPublicKeys(p)).toEqual([]);
  });
});
