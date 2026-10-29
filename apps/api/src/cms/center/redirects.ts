/**
 * SEO-B «تحويل الروابط القديمة»: a center site's old addresses stay alive (tenant `site_redirects`, migration 0024). When
 * the public slug of a custom page (`/p/<slug>`, at its publish), a course (`/courses/<slug>`, group_public) or a teacher
 * (`/teachers/<slug>`, teacher_profiles) changes, the API writes `old → new` in the caller's transaction:
 *  - the new address is live: a redirect that started there is dropped (a slug given back to an item, or taken by another);
 *  - chains collapse: every `x → old` becomes `x → new`, so a visitor is never sent twice;
 *  - loops are refused: the collapse never makes `x → x` (the row that started at `new` is gone first), and the table's
 *    site_redirects_loop_chk backs it.
 * The snapshot publishes the newest CENTER_SEO_LIMITS.redirectsMax (siteRedirects); ecms-site answers them with a 301
 * before its 404 and only while the old path resolves to nothing and the new one to a page (routes.ts redirectFor).
 */
import { sql } from 'drizzle-orm';
import { CENTER_SEO_LIMITS, isCenterSlug, type CenterSitePayload, type CenterSiteRedirect } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { rows } from '../../modules/billing/sql.js';

/** The path prefix of each kind of renamed item (Arabic-site paths; `/en` follows by itself). */
export type RedirectKind = 'p' | 'courses' | 'teachers';

export const redirectPath = (kind: RedirectKind, slug: string): string => `/${kind}/${slug}`;

/**
 * Record that `kind`'s item moved from `oldSlug` to `newSlug` (nothing when either is not a slug or they are equal).
 * Inside the caller's transaction, after its own write succeeded.
 */
export async function recordSlugChange(tx: TenantConn, kind: RedirectKind, oldSlug: string | null | undefined, newSlug: string, by: number | null): Promise<void> {
  if (!oldSlug || oldSlug === newSlug || !isCenterSlug(oldSlug) || !isCenterSlug(newSlug)) return;
  const from = redirectPath(kind, oldSlug);
  const to = redirectPath(kind, newSlug);
  await tx.execute(sql`delete from site_redirects where from_path = ${to}`);
  await tx.execute(sql`update site_redirects set to_path = ${to} where to_path = ${from}`);
  await tx.execute(sql`
    insert into site_redirects (from_path, to_path, created_by) values (${from}, ${to}, ${by})
    on conflict (from_path) do update set to_path = excluded.to_path, created_at = now(), created_by = excluded.created_by`);
}

/** A slug that is live now (a new item, or one given back): no redirect may start at its address any more. */
export async function dropRedirectFrom(tx: TenantConn, kind: RedirectKind, slug: string): Promise<void> {
  if (isCenterSlug(slug)) await tx.execute(sql`delete from site_redirects where from_path = ${redirectPath(kind, slug)}`);
}

/** The redirects a snapshot carries: the newest first, at most CENTER_SEO_LIMITS.redirectsMax. */
export async function siteRedirects(conn: TenantConn): Promise<CenterSiteRedirect[]> {
  const list = await rows<{ from: string; to: string }>(conn, sql`
    select from_path as "from", to_path as "to" from site_redirects order by created_at desc, id desc limit ${CENTER_SEO_LIMITS.redirectsMax}`);
  return list.map((r) => ({ from: r.from, to: r.to }));
}

/** `redirects` as the payload carries it: the key only with at least one (absent = none, as in every earlier snapshot). */
export const withRedirects = <P extends CenterSitePayload>(p: P, redirects: readonly CenterSiteRedirect[] | null | undefined): P => {
  const { redirects: _was, ...rest } = p;
  return (redirects?.length ? { ...rest, redirects: [...redirects] } : rest) as P;
};
