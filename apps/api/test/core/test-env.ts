/** Env defaults for API tests (must be imported before anything that reads config/env). */
import pg from 'pg';

process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-0123456789';
process.env.PLATFORM_HOST ??= 'ecms.localhost';
process.env.TENANT_BASE_DOMAIN ??= 'ecms.localhost';
process.env.DB_HOST ??= 'localhost';
process.env.DB_PORT ??= '5433';
process.env.DB_USER ??= 'ecms_app';
process.env.DB_PASSWORD ??= 'ecms_dev_pw';
process.env.PLATFORM_DB ??= 'ecms_platform';

/** true when the local docker Postgres answers (integration tests skip otherwise). */
export async function dbReachable(): Promise<boolean> {
  const client = new pg.Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.PLATFORM_DB, connectionTimeoutMillis: 2000,
  });
  client.on('error', () => undefined);
  try {
    await client.connect();
    await client.query('select 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}
