/**
 * node --env-file=.env dist/cli/migrate.js --platform | --all | --tenant <slug>
 * --all: platform DB, then every active/suspended center (2 at a time); exit 1 if any center failed.
 * --platform and --all then write the CMS seed when `cms_pages` is empty (cms/seed/seed.ts; a no-op afterwards).
 */
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { describeSeed, migratePlatformAndSeed, seedCms } from '../cms/seed/seed.js';
import { migrateAll, migratePlatform, migrateTenant } from '../db/migrator.js';
import { platformDb } from '../db/platform-db.js';
import { tenants } from '../db/platform.schema.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'migrate.js --platform | --all | --tenant <slug>';

runCli(USAGE, async () => {
  const { values } = parseArgs({ options: { platform: { type: 'boolean' }, all: { type: 'boolean' }, tenant: { type: 'string' } } });
  if (values.all) {
    const r = await migrateAll({ concurrency: 2, log: (l) => console.log(l) });
    console.log(`done: ${r.migrated.length} center(s) migrated, ${r.failed.length} failed`);
    console.log(describeSeed(await seedCms()));
    return r.failed.length ? 1 : 0;
  }
  if (values.platform) {
    const { version, seed } = await migratePlatformAndSeed();
    console.log(`platform migrated (version ${version})`);
    console.log(describeSeed(seed));
    return 0;
  }
  if (values.tenant) {
    await migratePlatform();
    const [t] = await platformDb().select().from(tenants).where(eq(tenants.slug, values.tenant)).limit(1);
    if (!t) throw new UsageError(`center '${values.tenant}' not found`);
    console.log(`tenant ${t.slug} migrated (version ${await migrateTenant(t)})`);
    return 0;
  }
  throw new UsageError('choose one of --platform, --all, --tenant <slug>');
});
