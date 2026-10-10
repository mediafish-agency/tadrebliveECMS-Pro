/**
 * Environment isolation of billing (docs/SAAS-DESIGN.md §3.6, §4.2 rule 2; docs/ODOO-ECMS-API.md §6):
 *  - every Odoo call uses ODOO_ENV; a pulled state is applied only to an invoice of the CURRENT environment;
 *  - in a PRODUCTION deployment (NODE_ENV=production) running ODOO_ENV=test (rollout step 2b), only the centers of
 *    `platform_settings.billing.testTenantIds` may be invoiced, and a test-environment payment never touches any other
 *    center. Outside production every center may use the test environment (local development, CI).
 */
import type { OdooEnvironment } from '@ecms/shared';
import { env } from '../../config/env.js';
import type { PlatformConn } from '../../db/types.js';
import { getSetting, platformConn } from '../settings/platform-settings.js';

let deploymentOverride: 'production' | 'development' | null = null;
/** Tests only: pretend to be a production deployment (the test-tenant guard) without NODE_ENV=production. */
export function setBillingDeploymentForTests(d: 'production' | 'development' | null): void {
  deploymentOverride = d;
}

/** NODE_ENV=production (or the test override). */
export const isProductionDeployment = (): boolean => (deploymentOverride ?? (env().NODE_ENV === 'production' ? 'production' : 'development')) === 'production';

/** The environment of every billing call and of every state ECMS applies. */
export const currentBillingEnv = (): OdooEnvironment => env().ODOO_ENV;

/** Whether the test-tenant allowlist applies (production deployment + the test environment). */
export const testAllowlistApplies = (environment: OdooEnvironment): boolean => environment === 'test' && isProductionDeployment();

/** May `tenantId` be invoiced in / receive a payment from `environment`? */
export async function tenantAllowedIn(environment: OdooEnvironment, tenantId: number, conn: PlatformConn = platformConn()): Promise<boolean> {
  if (!testAllowlistApplies(environment)) return true;
  const billing = await getSetting('billing', conn);
  return billing.testTenantIds.includes(tenantId);
}
