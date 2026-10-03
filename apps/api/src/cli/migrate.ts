/**
 * node --env-file=.env dist/cli/migrate.js --platform | --all | --tenant <slug>
 * --all: platform DB, then every active/suspended center (2 at a time); exit 1 if any center failed.
 */
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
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
    return r.failed.length ? 1 : 0;
  }
  if (values.platform) {
    console.log(`platform migrated (version ${await migratePlatform()})`);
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
