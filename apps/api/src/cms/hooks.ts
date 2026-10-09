/**
 * Engine hooks of the CMS models (`cms-post`, `cms-category`, `cms-redirect`; registry/platform.ts). They run inside
 * the engine's platform write transaction (registry/scope.ts inWriteTx → runInPlatformTx), so the epoch bump they make
 * and the purge it queues follow that transaction (sent after its commit, never after a rollback). ecms-site renders
 * these rows straight from the database, so the hooks re-check what the generic write path accepted:
 *  - posts / categories: their bilingual JSON with registry/json-widgets.ts checkBilingual (and the model's limits), the
 *    slug as one path segment, a post's tags and its category of the same section; a published post's new address
 *    (slug, section, help category) and a help category's new slug add the 301s from the old paths; a category with
 *    posts keeps its section; a change to a published post or to any category bumps the epoch;
 *  - redirects: `fromPath` stored as cmsRedirectFrom() returns it (null → 422), `toPath` must pass isSafeRedirectTo()
 *    (no javascript:, protocol-relative or http:), both in their WHATWG URL serialization (`/مقال` → `/%D9%85…`: the
 *    form browsers request — ecms-site looks the raw request path up — and the only form a Location header can carry),
 *    the code is 301 or 302; a redirect to itself or one that leads back to its own source through other redirects (a
 *    same-site path, or an https URL of the platform host) is refused; every change bumps the epoch.
 * Engine writes of platform models are not in platform_audit by themselves: redirects, categories and the live fields
 * of a published post are recorded here, after the commit.
 */
import { and, eq, inArray, or } from 'drizzle-orm';
import { checkBilingual, cmsRedirectFrom, isCmsRedirectCode, isSafeRedirectTo, type CmsPostKind, type L } from '@ecms/shared';
import { env } from '../config/env.js';
import { queueAfterCommit } from '../core/tenancy/tenant-context.js';
import { cmsCategories, cmsPosts, cmsRedirects } from '../db/platform.schema.js';
import type { PlatformConn } from '../db/types.js';
import { platformAuditLog } from '../platform/audit.js';
import { registerHooks, type Values } from '../registry/hooks.js';
import { issue, validationError, type WriteIssue } from '../registry/write/validator.js';
import { movePost, redirectMovedPath } from './links.js';
import { cmsPostPath, helpCategoryPath } from './paths.js';
import { assertCategory, isPostLive } from './posts.service.js';
import { bumpSiteEpoch } from './site-purge.js';

const SEGMENT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ICON_RE = /^[a-z0-9-]{1,40}$/;
/** schemas.ts savePostDraftSchema's tag rule */
const TAG_RE = /^[\p{L}\p{N} _-]+$/u;
const MAX_TAGS = 12;
/** Hops followed through cms_redirects when checking a new redirect for a loop. */
const MAX_REDIRECT_HOPS = 10;

const MESSAGES: Record<string, L> = {
  slug_invalid: { ar: 'استخدم حروفًا إنجليزية صغيرة وأرقامًا وشرطات فقط', en: 'Use lowercase letters, digits and hyphens only' },
  path_invalid: { ar: 'المسار غير صحيح. يجب أن يبدأ بـ / داخل الموقع نفسه.', en: 'Invalid path: it must start with / on this site' },
  target_unsafe: { ar: 'الرابط غير مسموح به. استخدم مسارًا يبدأ بـ / أو رابطًا يبدأ بـ https://', en: 'Not allowed: use a path starting with / or an https:// link' },
  code_invalid: { ar: 'اختر 301 (دائم) أو 302 (مؤقت)', en: 'Choose 301 (permanent) or 302 (temporary)' },
  redirect_loop: { ar: 'لا يمكن التوجيه إلى المسار نفسه', en: 'A path cannot redirect to itself' },
  redirect_cycle: { ar: 'هذا التوجيه يكوّن حلقة مع توجيه آخر يعود إلى المسار نفسه', en: 'This redirect forms a loop with another redirect back to the same path' },
  tag_invalid: { ar: 'استخدم في الوسم حروفًا وأرقامًا ومسافات وشرطات فقط (40 حرفًا على الأكثر)', en: 'Use letters, digits, spaces and hyphens only in a tag (40 characters at most)' },
  category_in_use: { ar: 'لا يمكن نقل التصنيف إلى قسم آخر لأنه يضم مقالات', en: 'This category has posts: it cannot move to the other section' },
};
const custom = (path: string, code: keyof typeof MESSAGES): WriteIssue => ({ path, code, message: MESSAGES[code] });

/** Re-check the bilingual fields present in `values` (trimmed values are written back). */
function checkTexts(values: Values, fields: Record<string, { maxLen: number; required?: boolean }>, out: WriteIssue[]): void {
  for (const [key, opts] of Object.entries(fields)) {
    if (!(key in values)) continue;
    if (values[key] === null && !opts.required) continue;
    const r = checkBilingual(values[key], opts);
    if (r.ok) values[key] = r.value;
    else out.push(issue(key, r.code));
  }
}

function checkSegment(values: Values, key: string, out: WriteIssue[]): void {
  if (!(key in values)) return;
  const v = typeof values[key] === 'string' ? (values[key] as string).trim() : values[key];
  if (typeof v !== 'string' || !SEGMENT_RE.test(v) || v.length > 120) out.push(custom(key, 'slug_invalid'));
  else values[key] = v;
}

/** Tags: what the CMS endpoint accepts (≤ 12, letters / digits / spaces / '-' / '_', ≤ 40 characters each), trimmed. */
function checkTags(values: Values, out: WriteIssue[]): void {
  if (!('tags' in values) || values['tags'] === null) return;
  const tags = values['tags'];
  if (!Array.isArray(tags) || tags.length > MAX_TAGS) {
    out.push(issue('tags', 'too_big'));
    return;
  }
  const clean = tags.map((t) => (typeof t === 'string' ? t.trim() : ''));
  if (clean.some((t) => !TAG_RE.test(t) || t.length > 40)) out.push(custom('tags', 'tag_invalid'));
  else values['tags'] = clean;
}

function fail(out: WriteIssue[]): void {
  if (out.length) throw validationError(out);
}

/** Record a platform_audit entry once the engine's transaction committed (never for a rolled-back write). */
function auditAfterCommit(action: string, details: Record<string, unknown>): void {
  const log = () => void platformAuditLog(action, null, details);
  if (!queueAfterCommit(log)) log();
}

/* ------------------------------------------------------------------ cms-post */

const POST_TEXTS = { title: { maxLen: 200, required: true }, excerpt: { maxLen: 300 }, authorName: { maxLen: 80 } };

async function postBeforeCreate(values: Values, tx: PlatformConn): Promise<Values> {
  const out: WriteIssue[] = [];
  checkTexts(values, POST_TEXTS, out);
  checkSegment(values, 'slug', out);
  checkTags(values, out);
  fail(out);
  await assertCategory(tx, values['kind'] as CmsPostKind, values['categoryId'] as number | null | undefined);
  return values;
}

async function postBeforeUpdate(id: number, values: Values, tx: PlatformConn): Promise<Values> {
  const out: WriteIssue[] = [];
  checkTexts(values, POST_TEXTS, out);
  checkSegment(values, 'slug', out);
  checkTags(values, out);
  fail(out);
  const [old] = await tx.select().from(cmsPosts).where(eq(cmsPosts.id, id));
  if (!old) return values;
  const kind = (values['kind'] as CmsPostKind | undefined) ?? old.kind;
  const slug = (values['slug'] as string | undefined) ?? old.slug;
  const categoryId = 'categoryId' in values ? (values['categoryId'] as number | null) : old.categoryId;
  if ('categoryId' in values || kind !== old.kind) await assertCategory(tx, kind, categoryId);
  // a live post's new address (slug, section, help category): 301s from the old one
  if (isPostLive(old)) await movePost(tx, old, { kind, slug, categoryId });
  // the editor saves with If-Match: an edit here is «someone else changed it» for an editor who has the post open
  const changes = Object.entries(values).some(([k, v]) => JSON.stringify((old as Record<string, unknown>)[k]) !== JSON.stringify(v));
  return changes ? { ...values, draftRev: old.draftRev + 1 } : values;
}

/** The engine passes only the written columns: the post's state is read back. */
async function postAfterUpdate(row: Values & { id: number }, changed: Values, tx: PlatformConn): Promise<void> {
  const [post] = await tx.select({ status: cmsPosts.status, publishedAt: cmsPosts.publishedAt }).from(cmsPosts).where(eq(cmsPosts.id, row.id));
  if (!post || !isPostLive(post)) return;
  await bumpSiteEpoch(tx);
  auditAfterCommit('cms.post.update_live', { postId: row.id, fields: Object.keys(changed).filter((k) => k !== 'draftRev') });
}

/* ------------------------------------------------------------------ cms-category */

const CATEGORY_TEXTS = { name: { maxLen: 80, required: true }, description: { maxLen: 300 } };

function categoryValues(values: Values): Values {
  const out: WriteIssue[] = [];
  checkTexts(values, CATEGORY_TEXTS, out);
  checkSegment(values, 'slug', out);
  if ('icon' in values && values['icon'] !== null && (typeof values['icon'] !== 'string' || !ICON_RE.test(values['icon']))) out.push(issue('icon', 'invalid_type'));
  fail(out);
  return values;
}

/**
 * A category edit: a category with posts keeps its section (its posts must match it); a help category's new slug moves
 * its page (`/help/<category>`) and every live article in it (`/help/<category>/<slug>`), with 301s from the old paths.
 */
async function categoryBeforeUpdate(id: number, values: Values, tx: PlatformConn): Promise<Values> {
  categoryValues(values);
  const [old] = await tx.select().from(cmsCategories).where(eq(cmsCategories.id, id));
  if (!old) return values;
  const kind = (values['kind'] as CmsPostKind | undefined) ?? old.kind;
  const slug = (values['slug'] as string | undefined) ?? old.slug;
  if (kind !== old.kind) {
    const [used] = await tx.select({ id: cmsPosts.id }).from(cmsPosts).where(eq(cmsPosts.categoryId, id)).limit(1);
    if (used) throw validationError([custom('kind', 'category_in_use')]);
  }
  if (old.kind === 'help' && kind === 'help' && slug !== old.slug) {
    await redirectMovedPath(tx, helpCategoryPath(old.slug), helpCategoryPath(slug));
    const live = await tx.select({ slug: cmsPosts.slug, status: cmsPosts.status, publishedAt: cmsPosts.publishedAt }).from(cmsPosts)
      .where(and(eq(cmsPosts.categoryId, id), eq(cmsPosts.kind, 'help'), or(eq(cmsPosts.status, 'published'), eq(cmsPosts.status, 'scheduled'))));
    for (const p of live) {
      if (isPostLive(p)) await redirectMovedPath(tx, cmsPostPath('help', p.slug, old.slug)!, cmsPostPath('help', p.slug, slug)!);
    }
  }
  return values;
}

/* ------------------------------------------------------------------ cms-redirect */

const URL_BASE = 'https://redirect.invalid';

/**
 * A same-site path (with its query and fragment) or an https URL in its WHATWG serialization — non-ASCII and spaces
 * percent-encoded, dot segments resolved, the host lowercased — or null when it does not parse.
 */
function serialized(target: string): string | null {
  try {
    if (!target.startsWith('/')) return new URL(target).href;
    const u = new URL(target, URL_BASE);
    return u.origin === URL_BASE ? u.pathname + u.search + u.hash : null;
  } catch {
    return null;
  }
}

/** A redirect source as stored and looked up: cmsRedirectFrom() of its serialized path. */
function redirectFrom(raw: unknown): string | null {
  const from = typeof raw === 'string' ? cmsRedirectFrom(raw) : null;
  const path = from === null ? null : serialized(from);
  return path === null ? null : cmsRedirectFrom(path);
}

/** The same-site path a target leads to (a path, or an https URL of the platform host or its www alias); null for another site. */
function sameSitePath(to: string): string | null {
  if (to.startsWith('/')) return to;
  try {
    const host = new URL(to).hostname;
    const platform = env().PLATFORM_HOST.toLowerCase();
    return host === platform || host === `www.${platform}` ? serialized(new URL(to).pathname) : null;
  } catch {
    return null;
  }
}

async function redirectValues(values: Values, tx: PlatformConn, id: number | null): Promise<Values> {
  const out: WriteIssue[] = [];
  if ('fromPath' in values) {
    const from = redirectFrom(values['fromPath']);
    if (from === null) out.push(custom('fromPath', 'path_invalid'));
    else values['fromPath'] = from;
  }
  if ('toPath' in values) {
    const raw = typeof values['toPath'] === 'string' ? values['toPath'].trim() : '';
    const to = isSafeRedirectTo(raw) ? serialized(raw) : null;
    if (to === null || !isSafeRedirectTo(to)) out.push(custom('toPath', 'target_unsafe'));
    else values['toPath'] = to;
  }
  if ('code' in values && !isCmsRedirectCode(values['code'])) out.push(custom('code', 'code_invalid'));
  fail(out);
  let from = values['fromPath'] as string | undefined;
  let to = values['toPath'] as string | undefined;
  if (id !== null && (from === undefined || to === undefined)) {
    const [old] = await tx.select().from(cmsRedirects).where(eq(cmsRedirects.id, id));
    from ??= old?.fromPath;
    to ??= old?.toPath;
  }
  const local = to === undefined ? null : sameSitePath(to);
  if (from && local !== null && cmsRedirectFrom(local) === from) throw validationError([custom('toPath', 'redirect_loop')]);
  if (from && local !== null && (await leadsBackTo(tx, local, from, id))) throw validationError([custom('toPath', 'redirect_cycle')]);
  return values;
}

/**
 * Whether following the redirects from `to` (same-site paths, as ecms-site would, up to MAX_REDIRECT_HOPS) comes back
 * to `from`: a visitor would bounce between them forever. `selfId` = the redirect being edited (its old row is ignored).
 */
async function leadsBackTo(tx: PlatformConn, to: string, from: string, selfId: number | null): Promise<boolean> {
  let at: string | null = to;
  for (let hop = 0; hop < MAX_REDIRECT_HOPS && at !== null; hop++) {
    const path = cmsRedirectFrom(at);
    if (path === null) return false;
    if (path === from) return true;
    const [next] = await tx.select({ id: cmsRedirects.id, to: cmsRedirects.toPath }).from(cmsRedirects).where(eq(cmsRedirects.fromPath, path));
    if (!next || next.id === selfId) return false;
    at = sameSitePath(next.to);
  }
  return false;
}

/* ------------------------------------------------------------------ registration */

const bump = async (tx: PlatformConn): Promise<void> => {
  await bumpSiteEpoch(tx);
};

export function registerCmsHooks(): void {
  registerHooks<PlatformConn>('cms-post', { beforeCreate: postBeforeCreate, beforeUpdate: postBeforeUpdate, afterUpdate: postAfterUpdate });
  registerHooks<PlatformConn>('cms-category', {
    beforeCreate: (values) => categoryValues(values),
    beforeUpdate: categoryBeforeUpdate,
    afterCreate: async (row, tx) => {
      await bump(tx);
      auditAfterCommit('cms.category.create', { categoryId: row['id'], kind: row['kind'], slug: row['slug'] });
    },
    afterUpdate: async (row, changed, tx) => {
      await bump(tx);
      auditAfterCommit('cms.category.update', { categoryId: row['id'], fields: Object.keys(changed) });
    },
  });
  registerHooks<PlatformConn>('cms-redirect', {
    beforeCreate: (values, tx) => redirectValues(values, tx, null),
    beforeUpdate: (id, values, tx) => redirectValues(values, tx, id),
    afterCreate: async (row, tx) => {
      await bump(tx);
      auditAfterCommit('cms.redirect.create', { redirectId: row['id'], fromPath: row['fromPath'], toPath: row['toPath'], code: row['code'] });
    },
    afterUpdate: async (row, changed, tx) => {
      await bump(tx);
      // the engine hands over the written columns: the redirect as it now is is read back
      const [now] = await tx.select({ fromPath: cmsRedirects.fromPath, toPath: cmsRedirects.toPath, code: cmsRedirects.code }).from(cmsRedirects).where(eq(cmsRedirects.id, Number(row['id'])));
      auditAfterCommit('cms.redirect.update', { redirectId: row['id'], ...now, fields: Object.keys(changed) });
    },
    beforeDelete: async (ids, tx) => {
      const gone = await tx.select({ id: cmsRedirects.id, fromPath: cmsRedirects.fromPath, toPath: cmsRedirects.toPath }).from(cmsRedirects).where(inArray(cmsRedirects.id, ids));
      await bump(tx);
      auditAfterCommit('cms.redirect.delete', { redirects: gone });
    },
  });
}
