/**
 * Review findings 2, 3 and 7 against a real tenant DB: `scripts/dev-tenant-db.sh authz`
 * (override with ECMS_AUTHZ_TEST_DB=<name>). Skipped automatically when that database is not reachable.
 * The suite owns the users/roles of that database: it deactivates earlier runs' users so owner counts are exact.
 *  - 2: an admin password reset / role change / archive ends every refresh session of the user;
 *       a refresh family issued before a token_version bump is refused.
 *  - 3/7: archive/unarchive through the generic engine runs the user hooks (owner-only, last-owner,
 *       cache invalidation); non-owners cannot change an owner's login/phone/email or archive/delete an owner.
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { JwtService } from '@nestjs/jwt';
import { SEEDED_ROLES } from '@ecms/shared';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { AuthService } from '../../src/auth/auth.service.js';
import { hashPassword } from '../../src/auth/password.js';
import { TokenService } from '../../src/auth/token.service.js';
import { getCachedUser, setCachedUser } from '../../src/auth/user-cache.js';
import { UsersHooks } from '../../src/modules/users/users.hooks.js';
import { UsersService } from '../../src/modules/users/users.service.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { devTenantDb, withTenant } from '../helpers/tenant-ctx.js';

const DB_NAME = process.env['ECMS_AUTHZ_TEST_DB'] ?? 'authz';
const TAG = `os${Date.now().toString(36)}`;
const PASSWORD = 'Secret#2026';
const TENANT_ID = 1; // withTenant's tenant

const { db, pool } = devTenantDb(DB_NAME);
const engine = new EngineService();
const usersService = new UsersService();
const auth = new AuthService(new TokenService(new JwtService({ secret: 'test-secret-for-owner-sessions' })));
let ready = false;
let passwordHash = '';
const roleIds: Record<string, number> = {};
let seq = 0;

/** A local mobile number no earlier run used (users.phone is unique). */
const uniqueMobile = (): string => `010${String(Date.now() % 1e5).padStart(5, '0')}${String(++seq % 1000).padStart(3, '0')}`;

const need = (t: TestContext) => { if (!ready) t.skip(); };
const run = <T>(actor: AuthUser, fn: () => Promise<T>) => withTenant(db, fn, actor);

async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code };
  }
  throw new Error('expected a failure');
}

interface TestUser { id: number; login: string; actor: AuthUser }

/** A user with one seeded role (owner → is_owner), created straight in SQL. */
async function mkUser(role: string): Promise<TestUser> {
  const login = `${TAG}-${role}-${++seq}`;
  const owner = role === 'owner';
  const r = await pool.query<{ id: number }>(
    `insert into users (name, login, phone, email, password_hash, is_owner) values ($1, $2, $3, $4, $5, $6) returning id`,
    [`User ${login}`, login, null, `${login}@example.com`, passwordHash, owner],
  );
  const id = r.rows[0]!.id;
  await pool.query(`insert into user_roles (user_id, role_id) values ($1, $2)`, [id, roleIds[role]]);
  const perms = new Set(SEEDED_ROLES.find((x) => x.key === role)!.permissions);
  return { id, login, actor: { id, name: login, kind: 'tenant', isOwner: owner, roles: [role], perms, teacherId: null, tokenVersion: 0 } };
}

/** Only these users count as active owners from now on. */
async function onlyOwners(...owners: TestUser[]): Promise<void> {
  await pool.query(`update users set active = false where is_owner and id <> all($1::int[])`, [owners.map((o) => o.id)]);
}

async function login(u: TestUser): Promise<string> {
  const r = await run(u.actor, () => auth.login(u.login, PASSWORD, { ip: '127.0.0.1', userAgent: 'vitest' }));
  return r.refresh.token;
}

const refresh = (u: TestUser, token: string) => run(u.actor, () => auth.refresh(token, { ip: '127.0.0.1', userAgent: 'vitest' }));

async function liveSessions(userId: number): Promise<number> {
  const r = await pool.query<{ n: number }>(`select count(*)::int as n from user_sessions where user_id = $1 and revoked_at is null`, [userId]);
  return r.rows[0]!.n;
}

async function userRow(id: number): Promise<{ login: string; phone: string | null; email: string | null; active: boolean; name: string }> {
  const r = await pool.query(`select login, phone, email, active, name from users where id = $1`, [id]);
  return r.rows[0];
}

beforeAll(async () => {
  try {
    await pool.query('select 1 from users limit 1');
    ready = true;
  } catch {
    ready = false;
    return;
  }
  new UsersHooks().onModuleInit();
  passwordHash = await hashPassword(PASSWORD);
  for (const r of SEEDED_ROLES) {
    await pool.query(
      `insert into roles (key, name_ar, name_en, permissions, is_system) values ($1, $2, $3, $4, true)
       on conflict (key) do update set permissions = excluded.permissions`,
      [r.key, r.nameAr, r.nameEn, r.permissions],
    );
  }
  const roles = await pool.query<{ id: number; key: string }>(`select id, key from roles`);
  for (const r of roles.rows) roleIds[r.key] = r.id;
  // earlier runs' accounts must not count as owners here (owners only: other specs on this DB use their own users)
  await pool.query(`update users set active = false where is_owner and login not like $1`, [`${TAG}-%`]);
});

afterAll(async () => {
  await pool.end();
});

describe(`finding 2: admin-side credential/privilege changes end sessions (ecms_t_${DB_NAME})`, () => {
  it('a password reset by an admin revokes every refresh session of the user', async (t) => {
    need(t);
    const owner = await mkUser('owner');
    const staff = await mkUser('secretary');
    const phone = await login(staff);
    const laptop = await login(staff);
    expect(await liveSessions(staff.id)).toBe(2);

    const res = await run(owner.actor, () => usersService.setPassword(staff.id, 'NewSecret#2026'));
    expect(res.ok).toBe(true);

    expect(await liveSessions(staff.id)).toBe(0);
    expect((await failure(refresh(staff, phone))).status).toBe(401);
    expect((await failure(refresh(staff, laptop))).status).toBe(401);
  });

  it('refresh refuses a family signed in before a token_version bump, even if its row was not revoked', async (t) => {
    need(t);
    const staff = await mkUser('secretary');
    const token = await login(staff);
    // e.g. the platform CLI reset, or a reset that raced with this refresh
    await pool.query(`update users set token_version = token_version + 1 where id = $1`, [staff.id]);
    expect(await failure(refresh(staff, token))).toEqual({ status: 401, code: 'refresh_invalid' });
    expect(await liveSessions(staff.id)).toBe(0);
    // a fresh sign-in gets a family for the current version and refreshes normally
    const fresh = await login(staff);
    const r = await refresh(staff, fresh);
    expect(r.refresh.token).not.toBe(fresh);
  });

  it('a role change revokes the sessions; saving the same roles does not', async (t) => {
    need(t);
    const owner = await mkUser('owner');
    const staff = await mkUser('secretary');
    const before = await login(staff);
    await run(owner.actor, () => usersService.setRoles(staff.id, [roleIds['accountant']!]));
    expect((await failure(refresh(staff, before))).status).toBe(401);

    const after = await login(staff);
    await run(owner.actor, () => usersService.setRoles(staff.id, [roleIds['accountant']!]));
    expect((await refresh(staff, after)).refresh.token).toBeTruthy();
  });

  it("a non-owner admin cannot change an owner's roles (it would sign the owner out)", async (t) => {
    need(t);
    const owner = await mkUser('owner');
    const admin = await mkUser('admin');
    const token = await login(owner);
    expect(await failure(run(admin.actor, () => usersService.setRoles(owner.id, [roleIds['owner']!, roleIds['teacher']!]))))
      .toEqual({ status: 403, code: 'owner_only' });
    expect((await refresh(owner, token)).refresh.token).toBeTruthy();
    // unchanged roles are not a change
    expect((await run(admin.actor, () => usersService.setRoles(owner.id, [roleIds['owner']!]))).roleIds).toEqual([roleIds['owner']]);
  });

  it('archiving through the generic engine revokes sessions and the cache; unarchiving does not revive them', async (t) => {
    need(t);
    const admin = await mkUser('admin');
    const staff = await mkUser('secretary');
    const token = await login(staff);
    setCachedUser(TENANT_ID, staff.actor);

    await run(admin.actor, () => engine.remove('user', staff.id));
    expect((await userRow(staff.id)).active).toBe(false);
    expect(getCachedUser(TENANT_ID, staff.id)).toBeUndefined();
    expect(await liveSessions(staff.id)).toBe(0);

    expect(await run(admin.actor, () => engine.bulk('user', { action: 'unarchive', ids: [staff.id] }))).toEqual({ affected: 1 });
    expect((await failure(refresh(staff, token))).status).toBe(401);
  });

  it('bulk archive revokes the sessions of every archived user', async (t) => {
    need(t);
    const admin = await mkUser('admin');
    const a = await mkUser('secretary');
    const b = await mkUser('teacher');
    await login(a);
    await login(b);
    expect(await run(admin.actor, () => engine.bulk('user', { action: 'archive', ids: [a.id, b.id] }))).toEqual({ affected: 2 });
    expect(await liveSessions(a.id)).toBe(0);
    expect(await liveSessions(b.id)).toBe(0);
    const audit = await pool.query(`select action, changes from audit_log where model = 'user' and record_id = $1 order by id`, [a.id]);
    expect(audit.rows.at(-1)).toEqual({ action: 'archive', changes: { active: [true, false] } });
  });
});

describe('findings 3/7: owner accounts through the generic engine', () => {
  it('a non-owner admin cannot archive the owner (DELETE or bulk archive)', async (t) => {
    need(t);
    const owner = await mkUser('owner');
    const admin = await mkUser('admin');
    await onlyOwners(owner);
    expect(await failure(run(admin.actor, () => engine.remove('user', owner.id)))).toEqual({ status: 403, code: 'owner_only' });
    expect(await failure(run(admin.actor, () => engine.bulk('user', { action: 'archive', ids: [owner.id] })))).toEqual({ status: 403, code: 'owner_only' });
    expect(await failure(run(admin.actor, () => engine.bulk('user', { action: 'delete', ids: [owner.id] })))).toEqual({ status: 403, code: 'owner_only' });
    expect((await userRow(owner.id)).active).toBe(true);
  });

  it('a non-owner admin cannot unarchive an owner either', async (t) => {
    need(t);
    const owner = await mkUser('owner');
    const other = await mkUser('owner');
    const admin = await mkUser('admin');
    await run(owner.actor, () => engine.remove('user', other.id));
    expect(await failure(run(admin.actor, () => engine.bulk('user', { action: 'unarchive', ids: [other.id] })))).toEqual({ status: 403, code: 'owner_only' });
    expect((await userRow(other.id)).active).toBe(false);
  });

  it("a non-owner admin cannot re-key an owner's login, phone or email (single or bulk); other edits pass", async (t) => {
    need(t);
    const owner = await mkUser('owner');
    const admin = await mkUser('admin');
    const staff = await mkUser('secretary');
    const original = await userRow(owner.id);
    for (const body of [{ login: `${TAG}-taken` }, { phone: uniqueMobile() }, { email: 'thief@example.com' }]) {
      expect(await failure(run(admin.actor, () => engine.update('user', owner.id, body)))).toEqual({ status: 403, code: 'owner_only' });
    }
    // a bulk update takes only `bulkEdit` fields: user.phone is not one
    expect(await failure(run(admin.actor, () => engine.bulk('user', { action: 'update', ids: [owner.id], values: { phone: uniqueMobile() } }))))
      .toEqual({ status: 422, code: 'bulk_field_not_allowed' });
    expect(await userRow(owner.id)).toEqual(original);

    // unchanged identity values and non-identity fields are fine
    const renamed = await run(admin.actor, () => engine.update('user', owner.id, { name: 'Owner Renamed', login: owner.login }));
    expect(renamed['name']).toBe('Owner Renamed');
    // non-owner accounts stay editable by the admin, and the owner may edit their own identity
    const mobile = uniqueMobile();
    expect((await run(admin.actor, () => engine.update('user', staff.id, { phone: mobile })))['phone']).toBe(`+2${mobile}`);
    expect((await run(owner.actor, () => engine.update('user', owner.id, { email: 'Boss@Example.com' })))['email']).toBe('boss@example.com');
  });

  it('the last owner cannot archive themself (DELETE or bulk)', async (t) => {
    need(t);
    const owner = await mkUser('owner');
    await onlyOwners(owner);
    expect(await failure(run(owner.actor, () => engine.remove('user', owner.id)))).toEqual({ status: 409, code: 'last_owner' });
    expect(await failure(run(owner.actor, () => engine.bulk('user', { action: 'archive', ids: [owner.id] })))).toEqual({ status: 409, code: 'last_owner' });
    expect((await userRow(owner.id)).active).toBe(true);
  });

  it('bulk-archiving every owner is refused as a whole; one of two owners can be archived', async (t) => {
    need(t);
    const a = await mkUser('owner');
    const b = await mkUser('owner');
    const staff = await mkUser('secretary');
    await onlyOwners(a, b);
    expect(await failure(run(a.actor, () => engine.bulk('user', { action: 'archive', ids: [a.id, b.id, staff.id] })))).toEqual({ status: 409, code: 'last_owner' });
    expect([(await userRow(a.id)).active, (await userRow(b.id)).active, (await userRow(staff.id)).active]).toEqual([true, true, true]);

    expect(await run(a.actor, () => engine.bulk('user', { action: 'archive', ids: [b.id] }))).toEqual({ affected: 1 });
    expect((await userRow(b.id)).active).toBe(false);
  });
});
