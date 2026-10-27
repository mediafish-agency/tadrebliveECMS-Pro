/**
 * The drop guard (platform/wipe/db-guard.ts; center-wipe.ts): only a center's OWN database name passes — the platform
 * database, `postgres`, a template, another prefix, a name the slug does not make, quoting games are all refused.
 */
import { describe, expect, it } from 'vitest';
import { assertTenantDbName, TenantDbGuardError } from '../../../src/platform/wipe/db-guard.js';

const E = { TENANT_DB_PREFIX: 'ecms_t_', PLATFORM_DB: 'ecms_platform' };
const refused = (t: { slug: string; dbName: string }, e = E) => {
  expect(() => assertTenantDbName(t, e)).toThrow(TenantDbGuardError);
};

describe('assertTenantDbName', () => {
  it('passes a center’s own database (a dash in the slug becomes _)', () => {
    expect(() => assertTenantDbName({ slug: 'alnour-center', dbName: 'ecms_t_alnour_center' }, E)).not.toThrow();
    expect(() => assertTenantDbName({ slug: 'demo', dbName: 'ecms_t_demo' }, E)).not.toThrow();
  });

  it('refuses the platform database, postgres and the templates', () => {
    refused({ slug: 'demo', dbName: 'ecms_platform' });
    // a prefix that lets a slug make the platform database's own name
    refused({ slug: 'main-db', dbName: 'ecms_main_db' }, { TENANT_DB_PREFIX: 'ecms_', PLATFORM_DB: 'ecms_main_db' });
    refused({ slug: 'demo', dbName: 'postgres' });
    refused({ slug: 'demo', dbName: 'template1' });
  });

  it('refuses a name the slug does not make, another prefix, or odd characters', () => {
    refused({ slug: 'demo', dbName: 'ecms_t_demo2' });
    refused({ slug: 'demo2', dbName: 'ecms_t_demo' });
    refused({ slug: 'demo', dbName: 'ecms_x_demo' });
    refused({ slug: 'demo', dbName: 'ecms_t_Demo' });
    refused({ slug: 'demo', dbName: 'ecms_t_demo"; drop database x; --' });
  });

  it('refuses a prefix outside ecms_', () => {
    refused({ slug: 'demo', dbName: 'ecms_t_demo' }, { TENANT_DB_PREFIX: 't_', PLATFORM_DB: 'ecms_platform' });
  });
});
