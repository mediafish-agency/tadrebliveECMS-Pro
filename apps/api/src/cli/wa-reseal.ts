/**
 * Re-seal the centers' WhatsApp Business secrets with the current ECMS_SECRET_KEY after a key rotation (M1; the
 * lms-reseal pattern) — both seals: the token (center wa_settings) and the App Secret (platform wa_routes):
 *
 *   node --env-file=.env dist/cli/wa-reseal.js --all | --tenant <slug> [--check]
 *
 * --check only counts the secrets still sealed with an old key (exit 1 when any, or when one does not open). Prints
 * counts and center slugs only — never a secret or a sealed value (whatsapp/core/wa-reseal.ts).
 */
import { parseArgs } from 'node:util';
import { eq, inArray } from 'drizzle-orm';
import { platformDb } from '../db/platform-db.js';
import { tenants } from '../db/platform.schema.js';
import type { TenantRecord } from '../db/types.js';
import { resealWhatsapp } from '../whatsapp/core/wa-reseal.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'wa-reseal.js --all | --tenant <slug> [--check]';

runCli(USAGE, async () => {
  const { values } = parseArgs({ options: { all: { type: 'boolean' }, tenant: { type: 'string' }, check: { type: 'boolean' } } });
  if (!values.all && !values.tenant) throw new UsageError('choose --all or --tenant <slug>');
  const list: TenantRecord[] = values.tenant
    ? await platformDb().select().from(tenants).where(eq(tenants.slug, values.tenant))
    : await platformDb().select().from(tenants).where(inArray(tenants.status, ['active', 'suspended']));
  if (values.tenant && !list.length) throw new UsageError(`center '${values.tenant}' not found`);
  const c = await resealWhatsapp(list, !!values.check);
  for (const s of c.oldOnes) console.log(`still on an old key: ${s}`);
  for (const s of c.failures) console.log(`failed: ${s}`);
  console.log(`centers: ${c.centers}, without the WhatsApp schema: ${c.noSchema}, secrets: ${c.values}, on the current key: ${c.current}, `
    + `${values.check ? `still on an old key: ${c.old}` : `resealed: ${c.resealed}`}, failed: ${c.failed}`);
  return c.failed || (values.check && c.old) ? 1 : 0;
});
