/**
 * Phase 5 seams between the existing modules and the WhatsApp work packages (wa-0, the lead's; docs/CONTRACTS.md
 * «Phase 5 — step 0 wa-0»). Every seam has a NO-OP default: until a work package registers its implementation the app
 * behaves exactly as before Phase 5 (no query, no write, no event).
 *
 *  - waAutoHooks (M2): the automatic sends. The calls are placed at wa-0 inside the write transactions —
 *      attendance.service.ts saveLocked (the SHEET save: `markTaken`) → onAttendanceSaved,
 *      attendance.service.ts saveLocked / saveStudentMarks when session marks changed → onMarksSaved,
 *      exams.service.ts setExamPublished (publish = true, it changed) → onExamPublished.
 *    runWaAutoHook() runs the registered hook in a SAVEPOINT of the caller's transaction and swallows (logs) its errors:
 *    a failing automatic send never fails a save. M2's hook must be cheap when the center's automatic sends are off (one
 *    indexed read of wa_settings) and only QUEUE rows (`wa_outbox` ON CONFLICT (idem_key) DO NOTHING with their delay);
 *    the worker re-checks each one when it falls due.
 *  - chatUnreadBadge (C1): NavBadges.chatUnread for a canReadChat user; null = no badge (the default: no query).
 *  - WaCredentialsSource (M1): where a center's credentials come from — `byo` (pasted, wa_settings + wa_routes) now,
 *    a later Embedded Signup without touching the senders.
 */
import { Logger } from '@nestjs/common';
import type { TenantConn } from '../db/types.js';

/* ------------------------------------------------------------------ automatic sends (M2) */

export interface WaAttendanceSavedEvent {
  sessionId: number;
  /** the students whose mark the save wrote (absent / excused / present / late) */
  studentIds: readonly number[];
  userId: number | null;
}
export interface WaMarksSavedEvent {
  sessionId: number;
  /** the students whose recitation / homework changed */
  studentIds: readonly number[];
  userId: number | null;
}
export interface WaExamPublishedEvent {
  examId: number;
  userId: number | null;
}

/** M2 implements it (whatsapp/send/**) and registers it with registerWaAutoHooks() at module init. */
export interface WaAutoHooks {
  onAttendanceSaved(tx: TenantConn, e: WaAttendanceSavedEvent): Promise<void>;
  onMarksSaved(tx: TenantConn, e: WaMarksSavedEvent): Promise<void>;
  onExamPublished(tx: TenantConn, e: WaExamPublishedEvent): Promise<void>;
}

let autoHooks: WaAutoHooks | null = null;
const log = new Logger('WaAutoHooks');

/** M2's registration (null = back to the no-op default; tests). */
export function registerWaAutoHooks(h: WaAutoHooks | null): void {
  autoHooks = h;
}
/** The registered hooks, or null (none: every call is a no-op). */
export const waAutoHooks = (): WaAutoHooks | null => autoHooks;

type HookName = keyof WaAutoHooks;
type HookEvent<K extends HookName> = Parameters<WaAutoHooks[K]>[1];

/**
 * The one-line call placed in the save paths: nothing at all without a registered hook; otherwise the hook in a
 * savepoint of `tx` (its writes commit with the save, its failure is rolled back alone and logged — never thrown).
 */
export async function runWaAutoHook<K extends HookName>(name: K, tx: TenantConn, e: HookEvent<K>): Promise<void> {
  const h = autoHooks;
  if (!h) return;
  try {
    await tx.transaction(async (sp) => {
      await (h[name] as (tx: TenantConn, e: HookEvent<K>) => Promise<void>).call(h, sp as unknown as TenantConn, e);
    });
  } catch (err) {
    log.warn({ msg: 'automatic WhatsApp send not queued', hook: name, err: err instanceof Error ? err.message : String(err) });
  }
}

/* ------------------------------------------------------------------ the inbox badge (C1) */

/** NavBadges.chatUnread: C1's count for the center (cached by C1), or null (no badge). */
export type ChatUnreadBadge = (conn: TenantConn, tenantId: number) => Promise<number | null>;
let chatBadge: ChatUnreadBadge | null = null;
/** C1's registration (null = none). */
export function registerChatUnreadBadge(f: ChatUnreadBadge | null): void {
  chatBadge = f;
}
/** The badge, or null without C1 (no query). Never throws: a failure is no badge. */
export async function chatUnreadBadge(conn: TenantConn, tenantId: number): Promise<number | null> {
  if (!chatBadge) return null;
  return chatBadge(conn, tenantId).catch(() => null);
}

/* ------------------------------------------------------------------ credentials (M1) */

/** A center's Graph credentials, unsealed for one call (never logged, never returned to a client). */
export interface WaCredentials {
  mode: 'byo' | 'embedded';
  phoneNumberId: string;
  wabaId: string;
  appId: string | null;
  token: string;
}

/** Where a center's credentials come from (M1's `byo` source now; an Embedded Signup source later). */
export interface WaCredentialsSource {
  /** The credentials of the current center (its wa_settings), or null when not configured. */
  credentials(conn: TenantConn, tenantId: number): Promise<WaCredentials | null>;
}
export const WA_CREDENTIALS_SOURCE = Symbol('WA_CREDENTIALS_SOURCE');

/** The secret-box AADs (core/crypto/secret-box.ts): the token in the center DB, the App Secret in the platform's wa_routes. */
export const waTokenAad = (dbName: string): string => `ecms:wa-token:${dbName}`;
export const waAppSecretAad = (tenantId: number): string => `ecms:wa-app-secret:${tenantId}`;
