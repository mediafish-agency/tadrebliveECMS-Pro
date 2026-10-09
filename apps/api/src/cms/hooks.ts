/**
 * Engine hooks of the CMS models (`cms-post`, `cms-category`, `cms-redirect`; registry/platform.ts). They run inside
 * the engine's platform write transaction (registry/scope.ts inWriteTx → runInPlatformTx), so the epoch bump they make
 * and the purge it queues follow that transaction (sent after its commit, never after a rollback). ecms-site renders
 * these rows straight from the database, so the hooks re-check what the generic write path accepted:
 *  - posts / categories: their bilingual JSON with registry/json-widgets.ts checkBilingual (and the model's limits), the
 *    slug as one path segment, a post's category of the same section; a published post's new slug (or section) adds
 *    the 301s from its old paths; a change to a published post or to any category bumps the epoch;
 *  - redirects: `fromPath` stored as cmsRedirectFrom() returns it (null → 422), `toPath` must pass isSafeRedirectTo()
 *    (no javascript:, protocol-relative or http:), the code is 301 or 302, a redirect to itself is refused; every
 *    change bumps the epoch.
 */
import { eq } from 'drizzle-orm';
import { checkBilingual, cmsRedirectFrom, isCmsRedirectCode, isSafeRedirectTo, type CmsPostKind, type L } from '@ecms/shared';
import { cmsPosts, cmsRedirects } from '../db/platform.schema.js';
import type { PlatformConn } from '../db/types.js';
import { registerHooks, type Values } from '../registry/hooks.js';
import { issue, validationError, type WriteIssue } from '../registry/write/validator.js';
import { redirectMovedPath } from './links.js';
import { cmsPostPath, normalizePath } from './paths.js';
import { assertCategory, isPostLive } from './posts.service.js';
import { bumpSiteEpoch } from './site-purge.js';

const SEGMENT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ICON_RE = /^[a-z0-9-]{1,40}$/;

const MESSAGES: Record<string, L> = {
  slug_invalid: { ar: 'استخدم حروفًا إنجليزية صغيرة وأرقامًا وشرطات فقط', en: 'Use lowercase letters, digits and hyphens only' },
  path_invalid: { ar: 'المسار غير صحيح. يجب أن يبدأ بـ / داخل الموقع نفسه.', en: 'Invalid path: it must start with / on this site' },
  target_unsafe: { ar: 'الرابط غير مسموح به. استخدم مسارًا يبدأ بـ / أو رابطًا يبدأ بـ https://', en: 'Not allowed: use a path starting with / or an https:// link' },
  code_invalid: { ar: 'اختر 301 (دائم) أو 302 (مؤقت)', en: 'Choose 301 (permanent) or 302 (temporary)' },
  redirect_loop: { ar: 'لا يمكن التوجيه إلى المسار نفسه', en: 'A path cannot redirect to itself' },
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

function fail(out: WriteIssue[]): void {
  if (out.length) throw validationError(out);
}

/* ------------------------------------------------------------------ cms-post */

const POST_TEXTS = { title: { maxLen: 200, required: true }, excerpt: { maxLen: 300 }, authorName: { maxLen: 80 } };

async function postBeforeCreate(values: Values, tx: PlatformConn): Promise<Values> {
  const out: WriteIssue[] = [];
  checkTexts(values, POST_TEXTS, out);
  checkSegment(values, 'slug', out);
  fail(out);
  await assertCategory(tx, values['kind'] as CmsPostKind, values['categoryId'] as number | null | undefined);
  return values;
}

async function postBeforeUpdate(id: number, values: Values, tx: PlatformConn): Promise<Values> {
  const out: WriteIssue[] = [];
  checkTexts(values, POST_TEXTS, out);
  checkSegment(values, 'slug', out);
  fail(out);
  const [old] = await tx.select().from(cmsPosts).where(eq(cmsPosts.id, id));
  if (!old) return values;
  const kind = (values['kind'] as CmsPostKind | undefined) ?? old.kind;
  const slug = (values['slug'] as string | undefined) ?? old.slug;
  if ('categoryId' in values || kind !== old.kind) await assertCategory(tx, kind, 'categoryId' in values ? (values['categoryId'] as number | null) : old.categoryId);
  if (isPostLive(old) && (kind !== old.kind || slug !== old.slug)) await redirectMovedPath(tx, cmsPostPath(old.kind, old.slug), cmsPostPath(kind, slug));
  return values;
}

/** The engine passes only the written columns: the post's state is read back. */
async function postAfterUpdate(row: Values & { id: number }, _changed: Values, tx: PlatformConn): Promise<void> {
  const [post] = await tx.select({ status: cmsPosts.status, publishedAt: cmsPosts.publishedAt }).from(cmsPosts).where(eq(cmsPosts.id, row.id));
  if (post && isPostLive(post)) await bumpSiteEpoch(tx);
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

/* ------------------------------------------------------------------ cms-redirect */

async function redirectValues(values: Values, tx: PlatformConn, id: number | null): Promise<Values> {
  const out: WriteIssue[] = [];
  if ('fromPath' in values) {
    const from = typeof values['fromPath'] === 'string' ? cmsRedirectFrom(values['fromPath']) : null;
    if (from === null) out.push(custom('fromPath', 'path_invalid'));
    else values['fromPath'] = from;
  }
  if ('toPath' in values) {
    const to = typeof values['toPath'] === 'string' ? values['toPath'].trim() : '';
    if (!isSafeRedirectTo(to)) out.push(custom('toPath', 'target_unsafe'));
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
  if (from && to && to.startsWith('/') && normalizePath(to) === from) throw validationError([custom('toPath', 'redirect_loop')]);
  return values;
}

/* ------------------------------------------------------------------ registration */

const bump = async (tx: PlatformConn): Promise<void> => {
  await bumpSiteEpoch(tx);
};

export function registerCmsHooks(): void {
  registerHooks<PlatformConn>('cms-post', { beforeCreate: postBeforeCreate, beforeUpdate: postBeforeUpdate, afterUpdate: postAfterUpdate });
  registerHooks<PlatformConn>('cms-category', {
    beforeCreate: (values) => categoryValues(values),
    beforeUpdate: (_id, values) => categoryValues(values),
    afterCreate: (_row, tx) => bump(tx),
    afterUpdate: (_row, _changed, tx) => bump(tx),
  });
  registerHooks<PlatformConn>('cms-redirect', {
    beforeCreate: (values, tx) => redirectValues(values, tx, null),
    beforeUpdate: (id, values, tx) => redirectValues(values, tx, id),
    afterCreate: (_row, tx) => bump(tx),
    afterUpdate: (_row, _changed, tx) => bump(tx),
    beforeDelete: (_ids, tx) => bump(tx),
  });
}
