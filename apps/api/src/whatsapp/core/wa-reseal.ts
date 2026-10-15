/**
 * OWNER: M1. Re-sealing the WhatsApp secrets with the current ECMS_SECRET_KEY after a key rotation (cli/wa-reseal.ts;
 * the lms-reseal pattern) — BOTH seals of each center:
 *   - the token in the center's wa_settings.token_enc (AAD waTokenAad(<db name>));
 *   - the App Secret in the platform's wa_routes.app_secret_enc (AAD waAppSecretAad(<tenant id>)).
 * `check` only counts what is still on an old key. Each value is written only if nobody changed it meanwhile (compare
 * and swap on the sealed text). One short pool per center (max 1 connection, closed right after), one center at a time.
 * Reports counts and center slugs only — never a secret or a sealed value.
 */
import { eq, sql } from 'drizzle-orm';
import { secretBox, SecretBoxError, type SecretBox } from '../../core/crypto/secret-box.js';
import { errorText } from '../../db/migrator.js';
import { baseConn, pg } from '../../db/pg.js';
import { platformDb } from '../../db/platform-db.js';
import { waRoutes } from '../../db/platform.schema.js';
import { guardPoolClients } from '../../db/tenant-pools.js';
import type { TenantRecord } from '../../db/types.js';
import { waAppSecretAad, waTokenAad } from '../contracts.js';

export interface WaResealCounts {
  centers: number;
  /** centers without the WhatsApp tables (before migration 0015) */
  noSchema: number;
  /** sealed values seen (tokens + App Secrets) */
  values: number;
  current: number;
  /** still on an old key (check) */
  old: number;
  resealed: number;
  failed: number;
  /** "<slug> token|app_secret (<reason>)" — never a value */
  failures: string[];
  oldOnes: string[];
}

type Outcome = 'current' | 'old' | 'resealed' | 'changed';

function reseal(box: SecretBox, sealed: string, aad: string, check: boolean): { outcome: Exclude<Outcome, 'changed'>; next?: string } {
  if (!box.needsReseal(sealed)) return { outcome: 'current' };
  if (check) {
    box.open(sealed, aad); // still opens (an unreadable one is a failure)
    return { outcome: 'old' };
  }
  return { outcome: 'resealed', next: box.seal(box.open(sealed, aad).plain, aad) };
}

/** Re-seal (or check) the WhatsApp secrets of these centers. */
export async function resealWhatsapp(list: readonly Pick<TenantRecord, 'id' | 'slug' | 'dbName'>[], check: boolean, box: SecretBox = secretBox()): Promise<WaResealCounts> {
  if (!box.ready) throw new Error('ECMS_SECRET_KEY is not set');
  const c: WaResealCounts = { centers: 0, noSchema: 0, values: 0, current: 0, old: 0, resealed: 0, failed: 0, failures: [], oldOnes: [] };
  const count = (slug: string, what: string, o: Outcome) => {
    if (o === 'current' || o === 'changed') c.current++;
    else if (o === 'old') {
      c.old++;
      c.oldOnes.push(`${slug} ${what}`);
    } else c.resealed++;
  };
  const fail = (slug: string, what: string, e: unknown) => {
    c.failed++;
    c.failures.push(`${slug} ${what} (${e instanceof SecretBoxError ? e.code : errorText(e).split('\n')[0]})`);
  };
  for (const t of list) {
    c.centers++;
    // the platform's App Secret
    const [route] = await platformDb().select({ id: waRoutes.id, sealed: waRoutes.appSecretEnc }).from(waRoutes).where(eq(waRoutes.tenantId, t.id)).limit(1);
    if (route?.sealed) {
      c.values++;
      try {
        const r = reseal(box, route.sealed, waAppSecretAad(t.id), check);
        let o: Outcome = r.outcome;
        if (r.next) {
          const u = await platformDb().execute(sql`update wa_routes set app_secret_enc = ${r.next}, updated_at = now() where id = ${route.id} and app_secret_enc = ${route.sealed}`);
          if (!u.rowCount) o = 'changed';
        }
        count(t.slug, 'app_secret', o);
      } catch (e) {
        fail(t.slug, 'app_secret', e);
      }
    }
    // the center's token
    const pool = new pg.Pool({ ...baseConn(), database: t.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-wa-reseal' });
    guardPoolClients(pool, 'wa-reseal', { dbName: t.dbName });
    try {
      const has = await pool.query<{ ok: boolean }>("select to_regclass('wa_settings') is not null as ok");
      if (!has.rows[0]!.ok) {
        c.noSchema++;
        continue;
      }
      const r0 = await pool.query<{ token_enc: string | null }>('select token_enc from wa_settings where id = 1');
      const sealed = r0.rows[0]?.token_enc ?? null;
      if (!sealed) continue;
      c.values++;
      try {
        const r = reseal(box, sealed, waTokenAad(t.dbName), check);
        let o: Outcome = r.outcome;
        if (r.next) {
          const u = await pool.query('update wa_settings set token_enc = $1 where id = 1 and token_enc = $2', [r.next, sealed]);
          if (!u.rowCount) o = 'changed';
        }
        count(t.slug, 'token', o);
      } catch (e) {
        fail(t.slug, 'token', e);
      }
    } catch (e) {
      fail(t.slug, 'database', e);
    } finally {
      await pool.end().catch(() => undefined);
    }
  }
  return c;
}
