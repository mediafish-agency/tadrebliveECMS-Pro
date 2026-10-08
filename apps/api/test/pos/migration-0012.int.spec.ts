/**
 * Tenant migration 0012_admin_kiosk, run on a scratch copy of `roles` inside a transaction that is rolled back (the
 * shared test database is left as it was, ECMS_DOMAIN_TEST_DB):
 * - the system role `admin` gets kiosk:checkin, appended after its permissions;
 * - other system roles and a center's own role named like a system one (is_system false) are left as they are;
 * - a second run changes nothing; SEEDED_ROLES (new centers) gives the admin the same permission.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { KIOSK_PERM, SEEDED_ROLES } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';

const NAME = process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, max: 2 });
const dbUp = await pool.query('select 1 from roles limit 1').then(() => true, () => false);
afterAll(() => pool.end());

const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0012_admin_kiosk.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

describe.skipIf(!dbUp)('migration 0012_admin_kiosk', () => {
  it('appends kiosk:checkin to the system admin role only, once', async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('create schema m12');
      await c.query('create table m12.roles (like public.roles including all)');
      await c.query(`insert into m12.roles (key, name_ar, permissions, is_system) values
        ('owner', 'المالك', '{*}', true),
        ('admin', 'مدير المركز', '{student:read,users:manage}', true),
        ('secretary', 'السكرتير', '{student:read}', true),
        ('reception', 'استقبال', '{attendance:mark}', false)`);
      await c.query('set local search_path = m12');
      const perms = async () => Object.fromEntries((await c.query<{ key: string; permissions: string[] }>(
        'select key, permissions from m12.roles order by key')).rows.map((r) => [r.key, r.permissions]));
      for (const sql of MIGRATION) await c.query(sql);
      const once = await perms();
      expect(once['admin']).toEqual(['student:read', 'users:manage', KIOSK_PERM]);
      expect(once['owner']).toEqual(['*']);
      expect(once['secretary']).toEqual(['student:read']);
      expect(once['reception']).toEqual(['attendance:mark']);
      for (const sql of MIGRATION) await c.query(sql);
      expect(await perms()).toEqual(once);
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  it('new centers: the seeded admin role has it too', () => {
    expect(SEEDED_ROLES.find((r) => r.key === 'admin')!.permissions).toContain(KIOSK_PERM);
  });
});
