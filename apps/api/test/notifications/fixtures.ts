/**
 * Shared setup of the notification integration specs: the domain test DB (ECMS_DOMAIN_TEST_DB, see
 * ../domain/sessions/fixtures.ts) with tenant migration 0005, users of the seeded roles created straight in SQL, and
 * small readers of notifications / receipts. Every spec skips itself when the database is not reachable or not
 * migrated to 0005.
 */
import '../core/test-env.js';
import { beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { SEEDED_ROLES } from '@ecms/shared';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { latestSchemaVersion } from '../../src/db/migrator.js';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { DB_NAME, RUN, openDomainDb } from '../domain/sessions/fixtures.js';

export { DB_NAME, RUN };

/** The tenant record withTenant() uses (id 1), as the jobs see it. */
export const TEST_TENANT = {
  id: 1, slug: 'test', nameAr: 'مركز تجريبي', dbName: `ecms_t_${DB_NAME}`, status: 'active', schemaVersion: latestSchemaVersion('tenant'),
} as TenantRecord;

export async function openNotifDb(): Promise<{ db: TenantDb; end: () => Promise<void>; up: boolean }> {
  const o = await openDomainDb();
  if (!o.up) return o;
  const migrated = await o.db.execute(sql`select to_regclass('notification_receipts') is not null as ok`).then((r) => (r.rows[0] as { ok: boolean }).ok, () => false);
  if (migrated) {
    // a fresh dev DB (scripts/dev-tenant-db.sh) has no roles: the seeded ones, as a provisioned center has them
    for (const r of SEEDED_ROLES) {
      await o.db.execute(sql`
        insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true)
        on conflict (key) do nothing`);
    }
  }
  return { ...o, up: migrated };
}

export interface TestUser {
  id: number;
  login: string;
  actor: AuthUser;
}

let seq = 0;

/**
 * A user with these roles (owner → is_owner), straight in SQL. `teacherId` links a teacher, `muted` fills
 * user_settings.notification_prefs, `session` adds a live refresh session row (as after a sign-in).
 */
export async function mkUser(
  db: TenantDb, roles: string[],
  o: { teacherId?: number | null; active?: boolean; muted?: string[]; session?: boolean; name?: string; passwordHash?: string } = {},
): Promise<TestUser> {
  const login = `nt-${RUN}-${++seq}`;
  const owner = roles.includes('owner');
  const r = await db.execute(sql`
    insert into users (name, login, password_hash, is_owner, teacher_id, active)
    values (${o.name ?? login}, ${login}, ${o.passwordHash ?? 'x'}, ${owner}, ${o.teacherId ?? null}::int, ${o.active ?? true}) returning id`);
  const id = (r.rows[0] as { id: number }).id;
  if (roles.length) {
    await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = any(${pgArray(roles)}::text[])`);
  }
  if (o.muted) {
    await db.execute(sql`insert into user_settings (user_id, notification_prefs) values (${id}, ${JSON.stringify({ muted: o.muted, desktop: false })}::jsonb)`);
  }
  if (o.session) {
    await db.execute(sql`
      insert into user_sessions (user_id, token_hash, family_id, expires_at)
      values (${id}, ${`h-${login}`}, ${`f-${login}`}, now() + interval '30 days')`);
  }
  const perms = new Set(roles.flatMap((k) => SEEDED_ROLES.find((x) => x.key === k)?.permissions ?? []));
  if (owner) perms.add('*');
  return { id, login, actor: { id, name: login, kind: 'tenant', isOwner: owner, roles, perms, teacherId: o.teacherId ?? null, tokenVersion: 0 } };
}

/** Users (among `among`) holding a receipt of the notifications matching `where` (alias n). */
export async function receivers(db: TenantDb, among: readonly number[], where: ReturnType<typeof sql>): Promise<number[]> {
  const r = await db.execute(sql`
    select distinct r.user_id as id from notification_receipts r join notifications n on n.id = r.notification_id
    where ${where} and r.user_id = any(${pgArray(among)}::int[]) order by 1`);
  return (r.rows as { id: number }[]).map((x) => x.id);
}

export async function countNotifications(db: TenantDb, where: ReturnType<typeof sql>): Promise<number> {
  const r = await db.execute(sql`select count(*)::int as n from notifications n where ${where}`);
  return (r.rows[0] as { n: number }).n;
}

/** A teacher row (no user). */
export async function mkTeacher(db: TenantDb, name = 'مدرس'): Promise<number> {
  const r = await db.execute(sql`insert into teachers (name_ar, title) values (${`${name} ${RUN} ${++seq}`}, 'mr') returning id`);
  return (r.rows[0] as { id: number }).id;
}

/** A student row (no enrollment). */
export async function mkStudent(db: TenantDb, gradeId: number | null = null): Promise<number> {
  const r = await db.execute(sql`insert into students (code, name_ar, name_en, grade_id) values (${`NT${RUN}${++seq}`}, ${`طالب إشعارات ${RUN} ${seq}`}, ${`Student ${seq}`}, ${gradeId}::int) returning id`);
  return (r.rows[0] as { id: number }).id;
}

/**
 * Other spec files share this database and deactivate every user they did not create (users/owner-sessions does, to
 * count owners exactly): re-activate this spec's users before each test (call inside the describe).
 */
export function keepActive(db: TenantDb, users: () => (TestUser | undefined)[]): void {
  beforeEach(async () => {
    const ids = users().filter((u): u is TestUser => !!u).map((u) => u.id);
    if (ids.length) await db.execute(sql`update users set active = true where id = any(${pgArray(ids)}::int[]) and not active`);
  });
}
