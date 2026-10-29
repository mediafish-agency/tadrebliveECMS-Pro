/**
 * «الجولة الإرشادية» (docs/TOURS.md) — the API side, against a throw-away center database on the local docker Postgres
 * (:5433; `ecms_t_tour_int_<run>`, dropped at the end; skipped when the database is not reachable):
 *  - tenant migration 0023_user_tours: on a center at 0022 (inventory), accounts created more than 30 days before it
 *    (users with and without a user_settings row, portal identities) get {auto:false, invite:'pending'}, newer ones
 *    '{}'; run again it changes nothing (a state written since stays; an account that only now turned 30 days old
 *    stays unmarked);
 *  - PATCH /api/settings/me `tours`: the strict schema (unknown keys, bad entries, more than 300 ids refused), the merge
 *    (per id, null forgets, ids that are not tours dropped), the other settings untouched;
 *  - PATCH /api/portal/me/tours: only the signed-in identity's own row changes; GET /api/portal/me carries it;
 *  - the onboarding checklist detects a teacher, and a payment that is not voided.
 */
import '../core/test-env.js';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOUR_IDS, TOUR_LIMITS, type TourState } from '@ecms/shared';
import { runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';
import { onboardingFacts } from '../../src/modules/onboarding/onboarding.service.js';
import { TourStatePatchSchema, UserSettingsPatchSchema } from '../../src/modules/settings/settings.schemas.js';
import { SettingsService } from '../../src/modules/settings/settings.service.js';
import { PortalMeController } from '../../src/portal/auth/portal-me.controller.js';
import type { PortalPrincipal } from '../../src/portal/contracts.js';

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const DB = `ecms_t_tour_int_${RUN}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const journal = () => JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/tenant/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: { tag: string }[] };
const TAG = journal().entries.find((e) => e.tag.endsWith('_user_tours'))!.tag;
const MIGRATION = readFileSync(fileURLToPath(new URL(`../../drizzle/tenant/${TAG}.sql`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

/** CREATE / DROP DATABASE go through the server's maintenance database (never a center's or the platform's). */
async function maintenance<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...conn, database: 'postgres', connectionTimeoutMillis: 2000 });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

const up = await maintenance(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
  return true;
}).catch(() => false);

/** The tenant migrations before user_tours (production before this release). */
async function migrateBefore(db: pg.Client): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-tours-'));
  try {
    const src = migrationsFolder('tenant');
    cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
    const j = journal();
    j.entries = j.entries.filter((e) => e.tag < TAG);
    for (const e of j.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
    writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(j));
    await migrate(drizzle({ client: db }), { migrationsFolder: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const OLD = "now() - interval '40 days'";
const NEW = "now() - interval '5 days'";

describe.skipIf(!up)('«الجولة الإرشادية»: the API (integration)', () => {
  let cl: pg.Client;
  let pool: pg.Pool;
  let db: TenantDb;
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await cl.query(text, params)).rows as T[];
  const ids: Record<string, number> = {};
  const tours = async (userId: number) => (await q<{ tours: unknown }>('select tours from user_settings where user_id = $1', [userId]))[0]?.tours;
  const identityTours = async (id: number) => (await q<{ tours: unknown }>('select tours from portal_identities where id = $1', [id]))[0]!.tours;

  const user = (id: number, isOwner = false): AuthUser =>
    ({ id, name: 'U', kind: 'tenant', isOwner, roles: [isOwner ? 'owner' : 'secretary'], perms: new Set(isOwner ? ['*'] : []), teacherId: null, tokenVersion: 0 });
  const base = (): Omit<ReqCtx, 'user'> => ({
    kind: 'tenant', tenant: { id: 1, slug: 'tour', nameAr: 'مركز', dbName: DB } as TenantRecord, db, lang: 'ar', host: 'tour.ecms.localhost',
  } as Omit<ReqCtx, 'user'>);
  const asUser = <T>(id: number, fn: () => Promise<T>) => runWithContext({ ...base(), user: user(id) } as ReqCtx, fn);
  const asPortal = <T>(identityId: number, fn: () => Promise<T>) => runWithContext({
    ...base(), portal: { identityId, phoneE164: '+201012345678', identityKind: 'phone', tokenVersion: 0, familyId: 'f', acceptedNoticeVersion: 1, learningNoticeVersion: null, studentIds: [] } as unknown as PortalPrincipal,
  } as ReqCtx, fn);

  beforeAll(async () => {
    cl = new pg.Client({ ...conn, database: DB });
    cl.on('error', () => undefined);
    await cl.connect();
    await migrateBefore(cl);
    const mk = async (login: string, created: string, row: boolean) => {
      const [u] = await q<{ id: number }>(`insert into users (name, login, password_hash, created_at) values ($1, $1, 'x', ${created}) returning id`, [login]);
      if (row) await q('insert into user_settings (user_id, lang) values ($1, $2)', [u!.id, 'en']);
      return u!.id;
    };
    ids['oldRow'] = await mk('old-row', OLD, true);
    ids['oldNoRow'] = await mk('old-norow', OLD, false);
    ids['recent'] = await mk('recent', NEW, true);
    ids['recentNoRow'] = await mk('recent-norow', NEW, false);
    const idn = async (phone: string, created: string) =>
      (await q<{ id: number }>(`insert into portal_identities (phone_e164, created_at) values ($1, ${created}) returning id`, [phone]))[0]!.id;
    ids['oldIdentity'] = await idn('+201012345601', OLD);
    ids['recentIdentity'] = await idn('+201012345602', NEW);
    // the release: every tenant migration, this one included
    await migrateDb(DB, 'tenant');
    pool = new pg.Pool({ ...conn, database: DB, max: 3 });
    db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  }, 120_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    await cl?.end().catch(() => undefined);
    await maintenance((c) => c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(DB)} WITH (FORCE)`));
  });

  describe(`tenant migration ${TAG}`, () => {
    it('older accounts get the invitation (a row inserted where missing), newer ones the defaults', async () => {
      const invite = { auto: false, invite: 'pending' };
      expect(await tours(ids['oldRow']!)).toEqual(invite);
      expect(await tours(ids['oldNoRow']!)).toEqual(invite);
      expect(await tours(ids['recent']!)).toEqual({});
      expect(await tours(ids['recentNoRow']!)).toBeUndefined(); // no row: the defaults (automatic tours)
      // the inserted row keeps every other setting at its default; an existing row keeps its own
      expect((await q('select lang, theme from user_settings where user_id = $1', [ids['oldNoRow']]))[0]).toEqual({ lang: 'ar', theme: 'light' });
      expect((await q('select lang from user_settings where user_id = $1', [ids['oldRow']]))[0]).toEqual({ lang: 'en' });
      expect(await identityTours(ids['oldIdentity']!)).toEqual(invite);
      expect(await identityTours(ids['recentIdentity']!)).toEqual({});
      const cols = await q(`select table_name, data_type, column_default, is_nullable from information_schema.columns where column_name = 'tours' order by 1`);
      expect(cols).toEqual([
        { table_name: 'portal_identities', data_type: 'jsonb', column_default: "'{}'::jsonb", is_nullable: 'NO' },
        { table_name: 'user_settings', data_type: 'jsonb', column_default: "'{}'::jsonb", is_nullable: 'NO' },
      ]);
    });

    it('run again, it changes nothing: a state written since stays, an account that turned 30 days old is not marked', async () => {
      await q(`update user_settings set tours = '{"auto": true, "seen": {"welcome": {"v": 1, "s": "done"}}}' where user_id = $1`, [ids['oldRow']]);
      await q(`update users set created_at = ${OLD} where id = $1`, [ids['recent']]);
      for (const s of MIGRATION) await cl.query(s);
      expect(await tours(ids['oldRow']!)).toEqual({ auto: true, seen: { welcome: { v: 1, s: 'done' } } });
      expect(await tours(ids['recent']!)).toEqual({});
      expect(await tours(ids['oldNoRow']!)).toEqual({ auto: false, invite: 'pending' });
    });
  });

  describe('PATCH /api/settings/me: tours', () => {
    it('the schema is strict and bounded', () => {
      const ok = (tours: unknown) => UserSettingsPatchSchema.safeParse({ tours }).success;
      expect(ok({ auto: false })).toBe(true);
      expect(ok({ invite: 'done' })).toBe(true);
      expect(ok({ seen: { welcome: { v: 1, s: 'done' }, list: null } })).toBe(true);
      expect(ok({ seen: { 'made-up-tour': { v: 1, s: 'done' } } })).toBe(true); // shape ok: dropped by the merge
      expect(ok({ auto: 'yes' })).toBe(false);
      expect(ok({ invite: 'later' })).toBe(false);
      expect(ok({ extra: 1 })).toBe(false);
      expect(ok({ seen: { welcome: { v: 0, s: 'done' } } })).toBe(false);
      expect(ok({ seen: { welcome: { v: TOUR_LIMITS.versionMax + 1, s: 'done' } } })).toBe(false);
      expect(ok({ seen: { welcome: { v: 1.5, s: 'done' } } })).toBe(false);
      expect(ok({ seen: { welcome: { v: 1, s: 'seen' } } })).toBe(false);
      expect(ok({ seen: { welcome: { v: 1, s: 'done', at: 1 } } })).toBe(false);
      expect(ok({ seen: { 'Not An Id': { v: 1, s: 'done' } } })).toBe(false);
      expect(ok({ seen: { ['a'.repeat(65)]: { v: 1, s: 'done' } } })).toBe(false);
      const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t-${i}`, { v: 1, s: 'done' }]));
      expect(ok({ seen: many(TOUR_LIMITS.seenMax) })).toBe(true);
      expect(ok({ seen: many(TOUR_LIMITS.seenMax + 1) })).toBe(false);
      expect(TourStatePatchSchema.safeParse({ auto: true, seen: {} }).success).toBe(true);
    });

    it('merges per tour id, forgets with null, drops ids that are not tours, keeps the other settings', async () => {
      const svc = new SettingsService();
      const id = ids['recent']!;
      const a = await asUser(id, () => svc.patchMine({ tours: { seen: { welcome: { v: 1, s: 'done' }, 'made-up-tour': { v: 1, s: 'done' } } } }));
      expect(a.tours).toEqual({ auto: true, seen: { welcome: { v: 1, s: 'done' } } });
      const b = await asUser(id, () => svc.patchMine({ tours: { auto: false, seen: { list: { v: 2, s: 'skipped' }, welcome: null } } }));
      expect(b.tours).toEqual({ auto: false, seen: { list: { v: 2, s: 'skipped' } } });
      expect(b.lang).toBe('en');
      expect(await tours(id)).toEqual({ auto: false, seen: { list: { v: 2, s: 'skipped' } } });
      // a stored state with junk (an older release, a hand edit) reads back clean
      await q(`update user_settings set tours = '{"auto": "no", "seen": {"welcome": {"v": 1, "s": "done"}, "x y": 3}}' where user_id = $1`, [id]);
      expect((await asUser(id, () => svc.getMine())).tours).toEqual({ auto: true, seen: { welcome: { v: 1, s: 'done' } } });
      // every real tour id fits under the cap
      const all = Object.fromEntries(TOUR_IDS.map((t) => [t, { v: 1, s: 'done' as const }]));
      const c = await asUser(id, () => svc.patchMine({ tours: { seen: all } }));
      expect(Object.keys(c.tours.seen).length).toBe(TOUR_IDS.length);
      // the invitation answered
      const old = await asUser(ids['oldRow']!, () => svc.patchMine({ tours: { invite: 'done' } }));
      expect(old.tours.invite).toBe('done');
    });
  });

  describe('PATCH /api/portal/me/tours', () => {
    it('changes the signed-in identity only; GET me carries it', async () => {
      const ctl = new PortalMeController();
      const mine = ids['recentIdentity']!;
      const other = ids['oldIdentity']!;
      const before = await identityTours(other);
      const next: TourState = await asPortal(mine, () => ctl.tours({ seen: { 'portal-welcome': { v: 1, s: 'done' }, bogus: { v: 1, s: 'done' } } }));
      expect(next).toEqual({ auto: true, seen: { 'portal-welcome': { v: 1, s: 'done' } } });
      expect(await identityTours(mine)).toEqual(next);
      expect(await identityTours(other)).toEqual(before);
      const off = await asPortal(mine, () => ctl.tours({ auto: false }));
      expect(off).toEqual({ auto: false, seen: { 'portal-welcome': { v: 1, s: 'done' } } });
      const me = await asPortal(mine, () => ctl.me());
      expect(me.tours).toEqual(off);
      expect((await asPortal(other, () => ctl.me())).tours).toEqual({ auto: false, invite: 'pending', seen: {} });
    });
  });

  describe('onboarding: «أضف أول مدرس» and «حصّل أول دفعة»', () => {
    it('a teacher; a payment that is not voided', async () => {
      const facts = () => onboardingFacts(db);
      expect((await facts()).done).toMatchObject({ teacher: false, payment: false });
      await q(`insert into teachers (name_ar) values ('أ. سامح فؤاد')`);
      expect((await facts()).done.teacher).toBe(true);
      const [s] = await q<{ id: number }>(`insert into students (name_ar, code) values ('يوسف', 'ST1') returning id`);
      await q(`insert into payments (receipt_no, student_id, amount, state) values ('R-1', $1, 100, 'void')`, [s!.id]);
      expect((await facts()).done.payment).toBe(false);
      await q(`insert into payments (receipt_no, student_id, amount) values ('R-2', $1, 50)`, [s!.id]);
      expect((await facts()).done.payment).toBe(true);
    });
  });
});
