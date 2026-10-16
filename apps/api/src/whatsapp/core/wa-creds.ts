/**
 * OWNER: M1. A center's WhatsApp credentials at rest and in use (docs/PHASE5-PLAN.md §A «Where it's stored»):
 *   - the System User token: sealed in the CENTER's wa_settings.token_enc (secret-box, AAD waTokenAad(dbName));
 *   - the App Secret: sealed in the PLATFORM's wa_routes.app_secret_enc (AAD waAppSecretAad(tenantId)), so a webhook is
 *     authenticated before any center database is touched;
 *   - the route (hook key, verify token, app / WABA / phone ids) in wa_routes, one per center.
 * Opened values live for one call; they are never logged, returned to a client or put in an error. The `byo` source
 * (WA_CREDENTIALS_SOURCE) reads them for the senders; an Embedded Signup source can replace it later.
 */
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { secretBox, SecretBoxError } from '../../core/crypto/secret-box.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { waRoutes } from '../../db/platform.schema.js';
import type { PlatformConn, TenantConn } from '../../db/types.js';
import { waAppSecretAad, waTokenAad, type WaCredentials, type WaCredentialsSource } from '../contracts.js';
import { loadWaSettings, type WaSettingsRow } from '../wa-state.js';

export type WaRouteRow = typeof waRoutes.$inferSelect;

export type Opened = { ok: true; value: string; needsReseal: boolean } | { ok: false; why: 'missing' | 'key_missing' | 'unreadable' };

function open(sealed: string | null | undefined, aad: string): Opened {
  if (!sealed) return { ok: false, why: 'missing' };
  const box = secretBox();
  if (!box.ready) return { ok: false, why: 'key_missing' };
  try {
    const r = box.open(sealed, aad);
    return { ok: true, value: r.plain, needsReseal: r.needsReseal };
  } catch (e) {
    if (e instanceof SecretBoxError && e.code === 'key_missing') return { ok: false, why: 'key_missing' };
    return { ok: false, why: 'unreadable' };
  }
}

/** The center's token in clear (one call only). */
export const openToken = (s: Pick<WaSettingsRow, 'tokenEnc'> | null, dbName: string): Opened => open(s?.tokenEnc, waTokenAad(dbName));
/** The center's App Secret in clear (one call only). */
export const openAppSecret = (r: Pick<WaRouteRow, 'appSecretEnc'> | null, tenantId: number): Opened => open(r?.appSecretEnc, waAppSecretAad(tenantId));

/** A new opaque hook key (WA_HOOK_KEY_RE: 32 random bytes, base64url = 43 characters) and verify token. */
export const newHookKey = (): string => randomBytes(32).toString('base64url');
export const newVerifyToken = (): string => randomBytes(24).toString('base64url');

/** The center's route (platform), or null. */
export async function loadRoute(conn: PlatformConn, tenantId: number): Promise<WaRouteRow | null> {
  const [r] = await conn.select().from(waRoutes).where(eq(waRoutes.tenantId, tenantId)).limit(1);
  return r ?? null;
}

/** The database a connection is on (the token's AAD), from the request context when it is this center, else asked. */
export async function dbNameOf(conn: TenantConn, tenantId?: number): Promise<string> {
  const t = maybeCtx()?.tenant;
  if (t && (tenantId === undefined || t.id === tenantId) && maybeCtx()?.db) return t.dbName;
  const r = await conn.execute(sql`select current_database() as db`);
  return String((r.rows[0] as { db: string } | undefined)?.db ?? '');
}

export type CredsCheck = { ok: true; creds: WaCredentials; settings: WaSettingsRow } | { ok: false; why: 'missing' | 'key_missing' | 'unreadable'; settings: WaSettingsRow | null };

/** The usable credentials of a center (its wa_settings + the opened token), or why not. */
export async function centerCredentials(conn: TenantConn, t: { id: number; dbName: string }): Promise<CredsCheck> {
  const s = await loadWaSettings(conn);
  if (!s || !s.phoneNumberId || !s.wabaId || !s.tokenEnc) return { ok: false, why: 'missing', settings: s };
  const tok = openToken(s, t.dbName);
  if (!tok.ok) return { ok: false, why: tok.why, settings: s };
  return { ok: true, settings: s, creds: { mode: 'byo', phoneNumberId: s.phoneNumberId, wabaId: s.wabaId, appId: s.appId ?? null, token: tok.value } };
}

/** WA_CREDENTIALS_SOURCE `byo`: the pasted credentials of the current center. */
export const byoCredentialsSource: WaCredentialsSource = {
  async credentials(conn: TenantConn, tenantId: number): Promise<WaCredentials | null> {
    const r = await centerCredentials(conn, { id: tenantId, dbName: await dbNameOf(conn, tenantId) });
    return r.ok ? r.creds : null;
  },
};
