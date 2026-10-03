/** CLI harness: runs `main`, prints failures, closes every pool and exits with a proper code. */
import '../db/pg.js';
import { closePlatformDb } from '../db/platform-db.js';
import { tenantPools } from '../db/tenant-pools.js';
import { errorText } from '../db/migrator.js';

export class UsageError extends Error {}

export function runCli(usage: string, main: () => Promise<number | void>): void {
  let code = 0;
  main()
    .then((c) => {
      code = c ?? 0;
    })
    .catch((e: unknown) => {
      code = e instanceof UsageError ? 2 : 1;
      console.error(e instanceof UsageError ? `${e.message}\n\nusage: ${usage}` : `error: ${errorText(e)}`);
      const issues = (e as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
      if (Array.isArray(issues)) for (const i of issues) console.error(`  - ${i.path.join('.')}: ${i.message}`);
    })
    .finally(async () => {
      await tenantPools().closeAll().catch(() => undefined);
      await closePlatformDb();
      process.exit(code);
    });
}
