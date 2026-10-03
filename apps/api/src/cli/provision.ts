/**
 * node --env-file=.env dist/cli/provision.js --slug demo --name-ar "سنتر النور" [--name-en "Al Nour"]
 *      --owner-name "أحمد" --owner-phone 01012345678 [--owner-password …]
 * Creates the center synchronously and prints its URL and the owner's credentials (shown once).
 */
import { parseArgs } from 'node:util';
import { TenantResolver } from '../core/tenancy/tenant-resolver.service.js';
import { migratePlatform } from '../db/migrator.js';
import { ProvisioningService } from '../platform/provisioning.service.js';
import { TenantsService } from '../platform/tenants.service.js';
import { CreateTenantSchema } from '../platform/validation.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'provision.js --slug <slug> --name-ar <name> [--name-en <name>] --owner-name <name> --owner-phone <01…> [--owner-password <pw>]';

runCli(USAGE, async () => {
  const { values } = parseArgs({
    options: {
      slug: { type: 'string' }, 'name-ar': { type: 'string' }, 'name-en': { type: 'string' },
      'owner-name': { type: 'string' }, 'owner-phone': { type: 'string' }, 'owner-password': { type: 'string' }, plan: { type: 'string' },
    },
  });
  const parsed = CreateTenantSchema.safeParse({
    slug: values.slug, nameAr: values['name-ar'], nameEn: values['name-en'], plan: values.plan,
    ownerName: values['owner-name'], ownerPhone: values['owner-phone'], ownerPassword: values['owner-password'],
  });
  if (!parsed.success) throw new UsageError(parsed.error.issues.map((i) => `--${String(i.path[0] ?? '?')}: ${i.message}`).join('\n'));
  await migratePlatform();
  const resolver = new TenantResolver();
  const tenants = new TenantsService(new ProvisioningService(resolver), resolver);
  const r = await tenants.create(parsed.data, { wait: true });
  console.log(`center '${r.slug}' is ready (id ${r.tenantId})`);
  console.log(`  url:      ${r.url}`);
  console.log(`  login:    ${r.ownerLogin}`);
  console.log(`  password: ${r.ownerPassword}`);
  return 0;
});
