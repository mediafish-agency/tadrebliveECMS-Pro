/**
 * What a wipe reads from the center's OWN database before anything is dropped (center-wipe.ts; the `collect` step), in
 * one read-only transaction on a short dedicated connection (never the shared pool: the database is about to go):
 *  - the owner to keep (a reset): the given user (the owner's own reset), else the owner whose login mobile is the
 *    center's registered `owner_phone` (ownerByMobile's rules: active, users.is_owner AND the seeded `owner` role, one
 *    account), else the oldest active user with both marks — name, mobile (E.164), the scrypt hash, the language;
 *  - max(users.token_version): the rebuilt owner's token_version is above it;
 *  - every sequence's last_value (`public.<sequence>`; the migrator's own are left out): the rebuilt database's
 *    sequences start ABOVE them, so no id of the old center — a staff or owner access token's `sub`, a portal
 *    identity's — names a row of the new one;
 *  - the prefixes of the center's videos in the learning bucket (`lrn/v/<32 hex>/`): their keys carry no center id, so
 *    lrn_media.cdn_prefix is the only record of them;
 *  - the counts the console and the owner were shown (nothing personal).
 * applySeqFloors() writes the floors into a freshly migrated database (only ever raising a sequence: a rerun after the
 * seed never moves one back).
 */
import type { CenterWipeCounts, Lang } from '@ecms/shared';
import { normalizeEgMobile } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ownerByMobile } from '../../auth/password-reset/password-reset.service.js';
import { withClient } from '../../db/platform-db.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { VIDEO_PREFIX_RE } from '../../learning/video/video-store.js';
import type { OwnerSeed } from '../tenant-seed.js';

export interface WipeOwner extends OwnerSeed {
  id: number;
}

export interface WipeFacts {
  /** null when the center has no active owner (a reset then refuses to start the destruction) */
  owner: WipeOwner | null;
  tokenVersionMax: number;
  seqFloors: Record<string, number>;
  videoPrefixes: string[];
  counts: CenterWipeCounts;
}

const SEQ_NAME_RE = /^public\.[a-z_][a-z0-9_]{0,62}$/;

type Row = Record<string, unknown>;
const rows = async <T extends Row>(db: TenantConn, q: ReturnType<typeof sql>): Promise<T[]> => (await db.execute(q)).rows as T[];

/** The counts a wipe shows (and keeps on its job). */
export async function wipeCounts(db: TenantConn): Promise<CenterWipeCounts> {
  const [r] = await rows<Record<keyof CenterWipeCounts, number>>(db, sql`
    select (select count(*) from students)::int as students,
           (select count(*) from groups)::int as groups,
           (select count(*) from users where not is_owner)::int as staff,
           (select count(*) from payments)::int as payments,
           (select count(*) from lrn_lessons)::int as lessons,
           (select count(*) from lrn_media where kind = 'video' and deleted_at is null)::int as videos`);
  return {
    students: Number(r!.students), groups: Number(r!.groups), staff: Number(r!.staff), payments: Number(r!.payments), lessons: Number(r!.lessons), videos: Number(r!.videos),
  };
}

/** The counts of `dbName` (the console's preview), read-only on a short connection. */
export async function readWipeCounts(dbName: string): Promise<CenterWipeCounts> {
  return withClient(dbName, 'ecms-wipe', async (client) => {
    await client.query("BEGIN READ ONLY; SET LOCAL statement_timeout = '10s'");
    try {
      return await wipeCounts(drizzle({ client, schema: tenantSchema, casing: 'snake_case' }) as unknown as TenantConn);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
  });
}

/** The owner to keep (see the file comment), or null. */
async function ownerOf(db: TenantConn, o: { ownerUserId?: number | null; ownerPhone?: string | null }): Promise<WipeOwner | null> {
  let id: number | null = null;
  if (o.ownerUserId) {
    const [u] = await rows<{ id: number; phone: string | null; login: string }>(db, sql`select id, phone, login from users where id = ${o.ownerUserId}`);
    const phone = u ? (u.phone ?? normalizeEgMobile(u.login)) : null;
    // the signed-in owner's own reset: they must still be the owner by every mark
    id = phone && (await ownerByMobile(db, phone))?.id === o.ownerUserId ? o.ownerUserId : null;
  } else {
    const phone = o.ownerPhone ? normalizeEgMobile(o.ownerPhone) : null;
    id = phone ? ((await ownerByMobile(db, phone))?.id ?? null) : null;
    if (id === null) {
      const [first] = await rows<{ id: number }>(db, sql`select u.id from users u where u.active and u.is_owner
        and exists (select 1 from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = u.id and r.key = 'owner') order by u.id limit 1`);
      id = first ? Number(first.id) : null;
    }
  }
  if (id === null) return null;
  const [u] = await rows<{ name: string; phone: string | null; login: string; password_hash: string; lang: string | null }>(db, sql`
    select u.name, u.phone, u.login, u.password_hash, s.lang from users u left join user_settings s on s.user_id = u.id where u.id = ${id}`);
  const phone = u ? (u.phone ?? normalizeEgMobile(u.login)) : null;
  if (!u || !phone) return null;
  const lang: Lang | undefined = u.lang === 'en' || u.lang === 'ar' ? u.lang : undefined;
  return { id, name: u.name, phone, passwordHash: u.password_hash, ...(lang ? { lang } : {}) };
}

/** Read the facts of `dbName` (see the file comment). */
export async function readWipeFacts(dbName: string, o: { ownerUserId?: number | null; ownerPhone?: string | null } = {}): Promise<WipeFacts> {
  return withClient(dbName, 'ecms-wipe', async (client) => {
    await client.query("BEGIN READ ONLY; SET LOCAL statement_timeout = '60s'");
    try {
      const db = drizzle({ client, schema: tenantSchema, casing: 'snake_case' }) as unknown as TenantConn;
      const owner = await ownerOf(db, o);
      const [tv] = await rows<{ max: number | null }>(db, sql`select max(token_version)::int as max from users`);
      const seqs = await rows<{ name: string; last: string | number | null }>(db, sql`
        select schemaname || '.' || sequencename as name, last_value as last from pg_sequences where schemaname = 'public'`);
      const seqFloors: Record<string, number> = {};
      for (const s of seqs) if (s.last !== null && SEQ_NAME_RE.test(s.name) && Number(s.last) > 0) seqFloors[s.name] = Number(s.last);
      const media = await rows<{ p: string }>(db, sql`select distinct cdn_prefix as p from lrn_media where cdn_prefix is not null`);
      const videoPrefixes = [...new Set(media.map((m) => VIDEO_PREFIX_RE.exec(m.p)?.[1]).filter((h): h is string => !!h).map((h) => `lrn/v/${h}/`))].sort();
      const counts = await wipeCounts(db);
      return { owner, tokenVersionMax: Number(tv?.max ?? 0), seqFloors, videoPrefixes, counts };
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
  });
}

/**
 * Raise every sequence of `floors` that exists in `db` to at least its floor (setval(…, greatest(floor, current), true):
 * the next id is above it). Never lowers one. Unknown or malformed names are skipped.
 */
export async function applySeqFloors(db: TenantConn, floors: Record<string, number>): Promise<number> {
  const names = Object.keys(floors).filter((n) => SEQ_NAME_RE.test(n) && Number.isSafeInteger(floors[n]) && floors[n]! > 0);
  if (!names.length) return 0;
  const existing = new Set((await rows<{ name: string }>(db, sql`
    select schemaname || '.' || sequencename as name from pg_sequences where schemaname = 'public'`)).map((r) => r.name));
  let n = 0;
  for (const name of names) {
    if (!existing.has(name)) continue;
    const [schema, seq] = name.split('.') as [string, string];
    await db.execute(sql`select setval(${`"${schema}"."${seq}"`}::regclass,
      greatest(${floors[name]!}::bigint, coalesce((select last_value from pg_sequences where schemaname = ${schema} and sequencename = ${seq}), 1)), true)`);
    n++;
  }
  return n;
}
