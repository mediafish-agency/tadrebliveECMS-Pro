/**
 * media-migrate --bump-epoch (the flip runbook's «bump the site epoch», docs/OPS.md §12.4) on a throw-away platform
 * database: the platform scope's epoch goes up by one (created when missing); ecms-site's 15 s poll then drops its
 * cached pages. Nothing else is read or written.
 */
import { createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mediaMigrate } from '../../src/cli/media-migrate.js';
import { platformDb } from '../../src/db/platform-db.js';

let up = false;
beforeAll(async () => {
  up = await createTestPlatformDb();
});
afterAll(async () => {
  if (up) await dropTestPlatformDb();
});

const epochs = async () => Object.fromEntries(((await platformDb().execute(sql`select scope_key as k, epoch from site_state order by 1`)).rows as { k: string; epoch: number | string }[]).map((r) => [r.k, Number(r.epoch)]));

describe('media-migrate --bump-epoch', () => {
  it('bumps the platform scope only (creating it), and says so', async (t) => {
    if (!up) t.skip();
    await platformDb().execute(sql`delete from site_state`);
    await platformDb().execute(sql`insert into site_state (scope_key, epoch) values ('t:7', 5)`);
    const lines: string[] = [];
    expect(await mediaMigrate(['--bump-epoch'], { log: (l) => lines.push(l) })).toBe(0);
    expect(await epochs()).toEqual({ platform: 1, 't:7': 5 });
    expect(await mediaMigrate(['--bump-epoch'], { log: (l) => lines.push(l) })).toBe(0);
    expect(await epochs()).toEqual({ platform: 2, 't:7': 5 });
    expect(lines).toEqual([
      'site epoch (platform): 1 — ecms-site renders every page again within 15 s',
      'site epoch (platform): 2 — ecms-site renders every page again within 15 s',
    ]);
  });
});
