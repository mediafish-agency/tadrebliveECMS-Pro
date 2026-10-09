/**
 * Shared set-up of the CMS / media integration specs: a throw-away platform database (platform-test-db.ts), a request
 * context of a signed-in platform admin, and a fake ecms-site that records the purges it receives — together with the
 * site_state epoch a separate connection sees at that moment, which proves a purge was sent after the commit.
 * Import `./cms-test-env.js` first in the spec (it sets ECMS_SECRET_KEY and FILES_DIR before env() is read).
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { platformPermsFor } from '@ecms/shared';
import { createTestPlatformDb, dropTestPlatformDb, TEST_PLATFORM_DB } from '../platform/platform-test-db.js';
import { runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb } from '../../src/db/types.js';
import { setPurgeTargetForTests } from '../../src/cms/site-purge.js';
import { siteKeyFrom } from '../../src/cms/site-key.js';
import { TEST_SECRET_KEY } from './cms-test-env.js';

const conn = () => ({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: TEST_PLATFORM_DB });

export interface CmsDb {
  up: boolean;
  db: PlatformDb;
  pool: pg.Pool;
  /** separate sessions: what ecms-site would see */
  observer: pg.Pool;
  end(): Promise<void>;
}

export async function openCmsDb(): Promise<CmsDb> {
  const up = await createTestPlatformDb();
  const pool = new pg.Pool({ ...conn(), max: 4 });
  const observer = new pg.Pool({ ...conn(), max: 2 });
  const db = drizzle({ client: pool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb;
  return {
    up, db, pool, observer,
    async end() {
      await observer.end().catch(() => undefined);
      await pool.end().catch(() => undefined);
      if (up) await dropTestPlatformDb();
    },
  };
}

/** A platform admin row (audit and `published_by` name it). */
export async function mkAdmin(db: PlatformDb, name = 'محرر المحتوى'): Promise<AuthUser> {
  const email = `cms-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}@ecms.test`;
  const [row] = await db.insert(platformSchema.platformAdmins).values({ name, email, passwordHash: 'x', role: 'content' }).returning({ id: platformSchema.platformAdmins.id });
  // the `content` role's real permissions (the engine checks <model>:<action> for platform staff too)
  return { id: row!.id, name, kind: 'platform', isOwner: false, roles: ['content'], perms: new Set(platformPermsFor('content')), teacherId: null, tokenVersion: 0 };
}

export const platformCtx = (db: PlatformDb, user?: AuthUser): ReqCtx => ({ kind: 'platform', tenant: null, db: null, platformDb: db, lang: 'ar', host: 'ecms.localhost', user });

/** Run `fn` as `user` in a platform request context. */
export const asAdmin = <T>(db: PlatformDb, user: AuthUser, fn: () => Promise<T>): Promise<T> => runWithContext(platformCtx(db, user), fn);

export interface PurgeSeen {
  scope: string;
  epoch: number;
  key: string | undefined;
  /** the committed epoch of the scope when the purge arrived (another session) */
  committedEpoch: number;
}

export interface FakeSite {
  seen: PurgeSeen[];
  /** answer the next purges with this status */
  status: number;
  close(): Promise<void>;
}

/** A loopback server standing in for ecms-site's POST /__site/purge (purges go there for the rest of the spec). */
export async function fakeSite(observer: pg.Pool): Promise<FakeSite> {
  const site: FakeSite = { seen: [], status: 204, close: async () => undefined };
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      void (async () => {
        const { scope, epoch } = JSON.parse(body) as { scope: string; epoch: number };
        const r = await observer.query('select epoch from site_state where scope_key = $1', [scope]);
        site.seen.push({ scope, epoch, key: req.headers['x-ecms-site-key'] as string | undefined, committedEpoch: Number(r.rows[0]?.epoch ?? 0) });
        res.statusCode = site.status;
        res.end();
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  setPurgeTargetForTests({ url: `http://127.0.0.1:${port}/__site/purge`, key: siteKeyFrom(TEST_SECRET_KEY) });
  site.close = () => new Promise<void>((resolve) => {
    setPurgeTargetForTests(undefined);
    server.close(() => resolve());
  });
  return site;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
