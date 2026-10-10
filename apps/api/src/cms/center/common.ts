/**
 * Small helpers shared by the center-site services: who acts, the permission rules of the builder (never a
 * teacher-limited user: canEditSite / canPublishSite) and the tenant audit trail of every website edit.
 *
 * Audit (`audit_log`, the engine's «سجل التغييرات»): models `site-settings`, `site-page`, `site-media`,
 * `teacher-profile`, `group-public`, `site-publication`, `site-inquiry`, with the engine's actions (create / update /
 * delete / archive) and `changes` naming what moved (a publish is an `update` of `site-publication` with the new site
 * version). An autosaved page draft is recorded once per user and page every DRAFT_AUDIT_WINDOW_MIN minutes, so the
 * editor's 800 ms autosave never floods the log.
 */
import { ForbiddenException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { canEditSite, canPublishSite, userCan } from '@ecms/shared';
import { currentUser, maybeCtx, maybeUser } from '../../core/tenancy/tenant-context.js';
import { auditLog } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import type { AuditAction, Changes } from '../../registry/write/audit.js';

export const DRAFT_AUDIT_WINDOW_MIN = 10;

/** The acting user's id (null for jobs and public intake). */
export const uid = (): number | null => maybeUser()?.id ?? null;

const forbidden = (permission: string) => new ForbiddenException({ code: 'forbidden', details: { permission } });

/** The builder: site:edit and never a teacher-limited user (403 otherwise). */
export function assertSiteEditor(): void {
  if (!canEditSite(currentUser())) throw forbidden('site:edit');
}

/** Publishing: site:publish and never a teacher-limited user. */
export function assertSitePublisher(): void {
  if (!canPublishSite(currentUser())) throw forbidden('site:publish');
}

/** A second permission a builder tab needs (teacher:update for the teachers tab, group:update for groups). */
export function assertAlso(permission: string): void {
  if (!userCan(currentUser(), permission)) throw forbidden(permission);
}

/** One audit_log row of a website edit, in the caller's transaction. */
export async function siteAudit(conn: TenantConn, model: string, recordId: number | null, action: AuditAction, changes: Changes | null): Promise<void> {
  await conn.insert(auditLog).values({ userId: uid(), model, recordId, action, changes, ip: maybeCtx()?.ip ?? null });
}

/** Audit a page-draft autosave unless this user already has one for this page within the window. */
export async function auditDraftSave(conn: TenantConn, pageId: number, changes: Changes): Promise<void> {
  const user = uid();
  const r = await conn.execute(sql`
    select 1 from audit_log where model = 'site-page' and record_id = ${pageId} and action = 'update' and user_id is not distinct from ${user}::int
      and at > now() - make_interval(mins => ${DRAFT_AUDIT_WINDOW_MIN}) limit 1`);
  if (!r.rows.length) await siteAudit(conn, 'site-page', pageId, 'update', changes);
}

/**
 * JSON with every object's keys sorted: jsonb stores an object's keys in its own order, so a value read back never
 * equals a fresh one textually — compare through this.
 */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v ?? null, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Date)
    ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : x));
}

/** Deep equality of two JSON values (key order ignored). */
export const sameJson = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

/** `{key: [old, new]}` for the keys of `next` whose JSON differs from `prev`. */
export function jsonChanges(prev: Record<string, unknown> | null, next: Record<string, unknown>): Changes {
  const out: Changes = {};
  for (const [k, v] of Object.entries(next)) {
    const before = prev ? prev[k] : null;
    if (!sameJson(before, v)) out[k] = [before ?? null, v ?? null];
  }
  return out;
}

export const nowIso = (): string => new Date().toISOString();
