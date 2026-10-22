/**
 * Item 6 (video-core): the platform setting `learning` is read through a 60-s cache like Phase 8's `apps`
 * (learning/learning-state.ts learningSetting / learningAvailability): a write elsewhere is seen within the cache's life,
 * the console's save (PlatformSettingsService.put) drops it at once, and a failed read is fail-closed and NOT cached.
 * (Under the test runner the cache starts off — every other spec writes the row directly; this one turns it on.)
 */
import { createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS } from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { invalidateLearningSetting, LEARNING_SETTING_CACHE_MS, learningAvailability, setLearningSettingCacheMsForTests } from '../../src/learning/learning-state.js';
import { PlatformSettingsService } from '../../src/platform/settings/platform-settings.service.js';

const up = await createTestPlatformDb();
afterAll(async () => {
  setLearningSettingCacheMsForTests(0);
  if (up) await dropTestPlatformDb();
}, 60_000);
beforeAll(() => setLearningSettingCacheMsForTests(LEARNING_SETTING_CACHE_MS));
afterEach(() => invalidateLearningSetting());

const list = (ids: number[], video: number[] = []) =>
  putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: ids, video: { allCenters: false, tenantIds: video } }, platformDb());

describe.skipIf(!up)('the platform `learning` read, cached 60 s (item 6)', () => {
  it('a direct write waits for the cache; invalidate reads it at once; 60 s later it is read again', async () => {
    await list([7], [7]);
    invalidateLearningSetting();
    expect(await learningAvailability(7)).toEqual({ available: true, video: true });
    await list([]);
    expect(await learningAvailability(7)).toEqual({ available: true, video: true }); // cached
    invalidateLearningSetting();
    expect(await learningAvailability(7)).toEqual({ available: false, video: false });
    await list([7]);
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + LEARNING_SETTING_CACHE_MS + 1;
      expect(await learningAvailability(7)).toEqual({ available: true, video: false });
    } finally {
      Date.now = realNow;
    }
  });

  it('the console\'s save of `learning` drops the cache in this process', async () => {
    await list([]);
    invalidateLearningSetting();
    expect((await learningAvailability(9)).available).toBe(false);
    const svc = new PlatformSettingsService();
    const c: ReqCtx = {
      kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'ecms.localhost',
      user: { id: 1, name: 'owner', kind: 'platform', isOwner: true, roles: ['owner'], perms: new Set(['*']), teacherId: null, tokenVersion: 0 },
    };
    const cur = await runWithContext(c, () => svc.get('learning'));
    await runWithContext(c, () => svc.put('learning', { value: { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [9] }, version: cur.version }));
    expect((await learningAvailability(9)).available).toBe(true);
  });

  it('a failed read is fail-closed and not cached', async () => {
    await list([11]);
    invalidateLearningSetting();
    await platformDb().execute(`alter table platform_settings rename to platform_settings_x` as never);
    try {
      expect(await learningAvailability(11)).toEqual({ available: false, video: false });
    } finally {
      await platformDb().execute(`alter table platform_settings_x rename to platform_settings` as never);
    }
    expect((await learningAvailability(11)).available).toBe(true);
  });
});
