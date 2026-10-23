/**
 * What ecms-site knows (docs/SAAS-DESIGN.md §1.4 item 5): on an epoch change it loads ALL published platform content —
 * pages with their published versions, the published globals, posts, categories, redirects, media, the public plans
 * and the non-secret platform_settings — into one immutable snapshot (expected under 3 MB), then answers every request
 * from memory. The epoch is polled every 15 s; a purge from the API re-reads until `epoch >= sent`.
 *
 * Data access sits behind `SiteSource` (db.ts: SQL over the SELECT-only pool; tests: an in-memory source). Rows are
 * re-validated here with the shared parsers: a bad row can never break a page (it is dropped or defaulted).
 * Phase 7 (P7-B): the browser tags' ids (`settings.tags`) come from `analytics` only while `browserTags` is on AND the
 * store was built with `tagsAllowed` — main.ts passes A.1's invariant (CONSOLE_HOST set, CONSOLE_ALSO_ON_PLATFORM off):
 * without it no page of this process ever names a vendor, whatever the settings say.
 */
import {
  DEFAULT_PLATFORM_SETTINGS, LIMIT_KEYS as LIMIT_KEYS_LIST, PLAN_ENTITLEMENT_KEYS, SITE_DOC_LIMITS, cmsRedirectFrom, emptySeo, isCmsRedirectCode,
  isSafeRedirectTo, parsePageDoc, parsePlatformSetting, readPlanEntitlements, siteSeoSchema,
  type CmsNavLink, type CmsPageKind, type L, type Lang, type LimitKey, type PlanEntitlementKey, type SaasPlansResponse, type SaasPublicAddon, type SiteSeo,
} from '@ecms/shared';
import type {
  SiteCategoryView, SiteGlobalsView, SiteMediaView, SitePageView, SitePostView, SitePostsView, SiteSettingsView,
} from '../site-kit/api.js';
import type { SiteTagIds } from '../site-kit/types.js';
import { sitePagePath } from '../site-kit/api.js';

/* ------------------------------------------------------------------ raw rows (as the source returns them) */

export interface RawPage { id: number; slug: string; kind: string; title: unknown; langs: unknown; legalVersion: string | null; doc: unknown; publishedAt: Date | string | null }
export interface RawPost {
  id: number; kind: string; slug: string; categoryId: number | null; title: unknown; excerpt: unknown; body: unknown; coverMediaId: number | null;
  authorName: unknown; tags: unknown; seo: unknown; langs: unknown; publishedAt: Date | string | null; updatedAt: Date | string | null; featured: boolean;
}
export interface RawCategory { id: number; kind: string; slug: string; name: unknown; description: unknown; icon: string | null; sort: number }
export interface RawRedirect { fromPath: string; toPath: string; code: number }
export interface RawMedia {
  id: number; mime: string; width: number; height: number; variants: unknown; ogVariant: unknown; alt: unknown; focal: unknown;
  /** Phase 7 (P7-C, platform 0010): absent in older sources = an image */
  kind?: string | null; durationMs?: number | null; posterMediaId?: number | null;
}
export interface RawPlanRow {
  code: string; name: unknown; tagline: unknown; features: unknown; highlight: boolean; trialDays: number;
  period: string | null; amountGross: number | string | null; currency: string | null;
  /** Phase 10 (platform 0018): `plans.entitlements` and `limits.learningStorageBytes`; absent in older sources */
  entitlements?: unknown; learningStorageBytes?: unknown;
}
/** Phase 10: a public add-on × one of its active prices (db.ts ADDONS_SQL). */
export interface RawAddonRow {
  code: string; name: unknown; description: unknown; limitKey: string; unitValue: number | string; requires: string | null; maxQuantity: number;
  period: string | null; amountGross: number | string | null;
}

export interface SiteData {
  epoch: number;
  pages: RawPage[];
  globals: { key: string; published: unknown }[];
  posts: RawPost[];
  categories: RawCategory[];
  redirects: RawRedirect[];
  media: RawMedia[];
  plans: RawPlanRow[];
  settings: { key: string; value: unknown }[];
  /** Phase 10: the public add-ons (absent in older sources and test doubles = none) */
  addons?: RawAddonRow[];
}

/** Where the data comes from: the platform DB (db.ts) or a test double. */
export interface SiteSource {
  /** `site_state.epoch` of the platform scope (0 when the row is missing) */
  epoch(): Promise<number>;
  /** everything published, read in one consistent (repeatable-read) snapshot */
  load(): Promise<SiteData>;
  /** an existing, non-archived center with this slug (`/signin`) */
  tenantExists(slug: string): Promise<boolean>;
  /** published help articles matching `q` over the normalized `search_text`, best first */
  searchHelp(q: string, limit: number): Promise<number[]>;
}

/* ------------------------------------------------------------------ the snapshot */

export interface Snapshot {
  epoch: number;
  loadedAt: number;
  /** published pages by their Arabic public path ('/', '/pricing', '/features/x') */
  pagesByPath: ReadonlyMap<string, SitePageView>;
  pages: readonly SitePageView[];
  system404: SitePageView | null;
  system500: SitePageView | null;
  globals: SiteGlobalsView;
  plans: SaasPlansResponse;
  settings: SiteSettingsView;
  media: ReadonlyMap<number, SiteMediaView>;
  posts: SitePostsView;
  blogBySlug: ReadonlyMap<string, SitePostView>;
  helpByPath: ReadonlyMap<string, { category: SiteCategoryView; post: SitePostView }>;
  categoriesBySlug: ReadonlyMap<string, SiteCategoryView>;
  postsById: ReadonlyMap<number, SitePostView>;
  redirects: ReadonlyMap<string, { to: string; code: 301 | 302 }>;
  /** approximate UTF-8 size of what was loaded (health) */
  bytes: number;
}

const isL = (v: unknown): v is L => !!v && typeof v === 'object' && typeof (v as L).ar === 'string' && typeof (v as L).en === 'string';
const asL = (v: unknown): L => (isL(v) ? { ar: v.ar, en: v.en } : { ar: '', en: '' });
const asLangs = (v: unknown): Lang[] => {
  const arr = Array.isArray(v) ? v.filter((x): x is Lang => x === 'ar' || x === 'en') : [];
  return arr.includes('ar') ? arr : ['ar', ...arr];
};
const iso = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString() : Number.isNaN(Date.parse(v)) ? null : new Date(v).toISOString());
const KINDS = new Set<CmsPageKind>(['home', 'features', 'feature', 'pricing', 'contact', 'demo', 'about', 'legal', 'landing', 'system_404', 'system_500', 'standard']);

function pageView(r: RawPage): SitePageView | null {
  if (!KINDS.has(r.kind as CmsPageKind)) return null;
  const parsed = parsePageDoc(r.doc);
  let doc: SitePageView['doc'];
  if (parsed.success) doc = parsed.data;
  else {
    // keep what can be shown: every section is re-checked by the renderer, the SEO falls back to empty
    const raw = (r.doc ?? {}) as { sections?: unknown; seo?: unknown };
    const seo = siteSeoSchema.safeParse(raw.seo);
    doc = { sections: Array.isArray(raw.sections) ? (raw.sections.slice(0, SITE_DOC_LIMITS.maxSections) as SitePageView['doc']['sections']) : [], seo: seo.success ? seo.data : emptySeo() };
  }
  // the published version carries the title it was published with (cms_page_versions.doc.title)
  const versionTitle = (r.doc as { title?: unknown } | null)?.title;
  return {
    id: r.id, slug: r.slug, kind: r.kind as CmsPageKind, title: isL(versionTitle) ? asL(versionTitle) : asL(r.title), langs: asLangs(r.langs), doc,
    legalVersion: r.legalVersion, publishedAt: iso(r.publishedAt),
  };
}

function postView(r: RawPost): SitePostView | null {
  if (r.kind !== 'blog' && r.kind !== 'help') return null;
  const seo = siteSeoSchema.safeParse(r.seo);
  const published = iso(r.publishedAt);
  return {
    id: r.id, kind: r.kind, slug: r.slug, categoryId: r.categoryId, title: asL(r.title), excerpt: asL(r.excerpt), body: asL(r.body),
    coverMediaId: r.coverMediaId, authorName: isL(r.authorName) ? asL(r.authorName) : null,
    tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string' && /^[\p{L}\p{N}-]{1,40}$/u.test(t)) : [],
    seo: seo.success ? (seo.data as SiteSeo) : emptySeo(), langs: asLangs(r.langs), publishedAt: published ?? new Date(0).toISOString(),
    updatedAt: iso(r.updatedAt), featured: !!r.featured,
  };
}

/**
 * The posts and categories the data-bound blocks and views read, from the rows POSTS_SQL / CATEGORIES_SQL return (bad
 * rows dropped or defaulted). Also the API's draft preview's `posts` input, so `blog-latest` / `help-search` preview
 * with exactly the live posts.
 */
export function sitePostsView(rows: readonly RawPost[], categoryRows: readonly RawCategory[]): { blog: SitePostView[]; help: SitePostView[]; categories: SiteCategoryView[] } {
  const categories = categoryRows.filter((c) => c.kind === 'blog' || c.kind === 'help').map((c): SiteCategoryView => ({
    id: c.id, kind: c.kind as 'blog' | 'help', slug: c.slug, name: asL(c.name), description: asL(c.description), icon: c.icon, sort: c.sort,
  }));
  const posts = rows.map(postView).filter((p): p is SitePostView => !!p);
  return { blog: posts.filter((p) => p.kind === 'blog'), help: posts.filter((p) => p.kind === 'help'), categories };
}

function mediaView(r: RawMedia): SiteMediaView | null {
  // Phase 7 (P7-C): an MP4 video (kind 'video') with its duration and poster; images as before
  const video = r.mime === 'video/mp4' && r.kind === 'video';
  if (!video && r.mime !== 'image/png' && r.mime !== 'image/jpeg' && r.mime !== 'image/webp') return null;
  const variants = Array.isArray(r.variants) ? (r.variants as SiteMediaView['variants']).filter((v) => v && typeof v.path === 'string' && Number.isFinite(v.w)) : [];
  const og = r.ogVariant && typeof (r.ogVariant as { path?: unknown }).path === 'string' ? (r.ogVariant as SiteMediaView['ogVariant']) : null;
  const focal = r.focal && typeof (r.focal as { x?: unknown }).x === 'number' ? (r.focal as SiteMediaView['focal']) : null;
  const extra = video
    ? { kind: 'video' as const, durationMs: Number.isInteger(r.durationMs) ? r.durationMs! : null, posterMediaId: Number.isInteger(r.posterMediaId) ? r.posterMediaId! : null }
    : {};
  return { id: r.id, mime: r.mime as SiteMediaView['mime'], width: r.width, height: r.height, variants, ogVariant: og, alt: asL(r.alt), focal, ...extra };
}

function plansOf(rows: RawPlanRow[], addonRows: readonly RawAddonRow[] = []): SaasPlansResponse {
  const byCode = new Map<string, SaasPlansResponse['plans'][number]>();
  for (const r of rows) {
    let plan = byCode.get(r.code);
    if (!plan) {
      const features = Array.isArray(r.features) ? r.features.filter((f) => f && typeof f === 'object' && isL((f as { text?: unknown }).text)).slice(0, 12) : [];
      plan = {
        code: r.code, name: asL(r.name), tagline: asL(r.tagline), highlight: !!r.highlight, trialDays: r.trialDays,
        features: features.map((f) => ({ icon: typeof (f as { icon?: unknown }).icon === 'string' ? (f as { icon: string }).icon : 'check', text: asL((f as { text: unknown }).text) })),
        prices: [],
      };
      // Phase 10: what the plan includes (a source without the column says nothing: no add-on line, as before)
      if (r.entitlements !== undefined) {
        const entitlements = readPlanEntitlements(r.entitlements);
        const bytes = Number(r.learningStorageBytes);
        plan.entitlements = entitlements;
        plan.includedStorageBytes = entitlements.learning && Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null;
      }
      byCode.set(r.code, plan);
    }
    const amount = r.amountGross === null ? NaN : Number(r.amountGross);
    if ((r.period === 'month' || r.period === 'year') && Number.isFinite(amount) && amount > 0) plan.prices.push({ period: r.period, amountGross: amount, currency: 'EGP' });
  }
  const out: SaasPlansResponse = { plans: [...byCode.values()], vatRate: 0.14, currency: 'EGP' };
  const addons = addonsOf(addonRows);
  if (addons.length) out.addons = addons;
  return out;
}

const ENTITLEMENT_KEYS = new Set<string>(PLAN_ENTITLEMENT_KEYS);
const LIMIT_KEYS = new Set<string>(LIMIT_KEYS_LIST);

/** Phase 10: the public add-ons from their rows (one per active price), well-formed rows only, in the rows' order. */
function addonsOf(rows: readonly RawAddonRow[]): SaasPublicAddon[] {
  const byCode = new Map<string, SaasPublicAddon>();
  for (const r of rows) {
    const unit = Number(r.unitValue);
    if (!LIMIT_KEYS.has(r.limitKey) || !Number.isSafeInteger(unit) || unit <= 0 || (r.requires !== null && !ENTITLEMENT_KEYS.has(r.requires))) continue;
    let addon = byCode.get(r.code);
    if (!addon) {
      addon = {
        code: r.code, name: asL(r.name), description: asL(r.description), limitKey: r.limitKey as LimitKey, unitValue: unit,
        requires: r.requires as PlanEntitlementKey | null, maxQuantity: r.maxQuantity, prices: [],
      };
      byCode.set(r.code, addon);
    }
    const amount = r.amountGross === null ? NaN : Number(r.amountGross);
    if ((r.period === 'month' || r.period === 'year') && Number.isFinite(amount) && amount > 0) addon.prices.push({ period: r.period, amountGross: amount, currency: 'EGP' });
  }
  return [...byCode.values()].filter((a) => a.prices.length > 0);
}

/** Options of the snapshot (main.ts). */
export interface SnapshotOptions {
  /** A.1's invariant held at boot (CONSOLE_HOST set, CONSOLE_ALSO_ON_PLATFORM off): the browser tags may be named */
  tagsAllowed?: boolean;
}

type SiteSettingsAnalytics = (typeof DEFAULT_PLATFORM_SETTINGS)['analytics'];

/** The enabled vendors' ids while `browserTags` is on (and the process allows tags); null otherwise. */
export function tagIdsOf(a: SiteSettingsAnalytics, allowed: boolean): SiteTagIds | null {
  if (!allowed || !a.browserTags) return null;
  const ids: SiteTagIds = {};
  if (a.ga4Enabled && a.ga4Id) ids.ga4 = a.ga4Id;
  if (a.gadsEnabled && a.gadsId) ids.gads = a.gadsId;
  if (a.metaEnabled && a.pixelId) ids.meta = a.pixelId;
  if (a.tiktokEnabled && a.tiktokPixelId) ids.tiktok = a.tiktokPixelId;
  return Object.keys(ids).length ? ids : null;
}

function settingsOf(rows: { key: string; value: unknown }[], opts: SnapshotOptions = {}): SiteSettingsView {
  const get = <K extends 'brand' | 'signup' | 'lifecycle' | 'analytics'>(key: K) =>
    parsePlatformSetting(key, rows.find((r) => r.key === key)?.value) ?? DEFAULT_PLATFORM_SETTINGS[key];
  const analytics = get('analytics');
  return {
    brand: get('brand'), signupMode: get('signup').mode, lifecycle: get('lifecycle'),
    collect: (analytics.ga4Enabled && !!analytics.ga4Id) || (analytics.metaEnabled && !!analytics.pixelId) || (analytics.tiktokEnabled && !!analytics.tiktokPixelId),
    tags: tagIdsOf(analytics, !!opts.tagsAllowed),
  };
}

const GLOBAL_KEYS = { nav: 'nav', footer: 'footer', seo_defaults: 'seoDefaults', announcement: 'announcement', consent_texts: 'consentTexts', contact: 'contact', social: 'social' } as const;

/* ------------------------------------------------------------------ globals, reshaped */

// The globals are on every page (header, footer, consent): a published row of the wrong shape (an `items` that is not
// a list …) would fail EVERY page, the 500 page included. The API validates them on save; here they are rebuilt field
// by field from what is well-formed, so a bad value is dropped or defaulted instead (@ecms/shared cms.ts types).
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const arr = (v: unknown, max = 50): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

function navLinks(v: unknown, depth = 0): CmsNavLink[] {
  return arr(v).flatMap((x): CmsNavLink[] => {
    const o = obj(x);
    const href = str(o?.['href']);
    if (!o || href === null || !isL(o['label'])) return [];
    return [{ label: asL(o['label']), href, ...(depth === 0 && Array.isArray(o['children']) ? { children: navLinks(o['children'], 1) } : {}) }];
  });
}

function link(v: unknown): { label: L; href: string } | null {
  const o = obj(v);
  const href = str(o?.['href']);
  return o && href !== null && isL(o['label']) ? { label: asL(o['label']), href } : null;
}

const GLOBAL_SHAPES: { [K in keyof SiteGlobalsView]: (o: Obj) => NonNullable<SiteGlobalsView[K]> } = {
  nav: (o) => ({ items: navLinks(o['items']), cta: link(o['cta']) }),
  footer: (o) => ({
    columns: arr(o['columns'], 8).flatMap((c) => (obj(c) ? [{ title: asL(obj(c)!['title']), links: navLinks(obj(c)!['links']) }] : [])),
    legalLine: asL(o['legalLine']), poweredBy: o['poweredBy'] !== false,
  }),
  seoDefaults: (o) => ({
    titleTemplate: asL(o['titleTemplate']), description: asL(o['description']),
    ogImageMediaId: Number.isSafeInteger(o['ogImageMediaId']) ? (o['ogImageMediaId'] as number) : null,
    verification: Object.fromEntries(Object.entries(obj(o['verification']) ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string')),
  }),
  announcement: (o) => ({ enabled: o['enabled'] === true, text: asL(o['text']), link: link(o['link']), startsAt: str(o['startsAt']), endsAt: str(o['endsAt']) }),
  consentTexts: (o) => ({
    version: Number.isSafeInteger(o['version']) && (o['version'] as number) > 0 ? (o['version'] as number) : 1,
    title: asL(o['title']), body: asL(o['body']), acceptAll: asL(o['acceptAll']), rejectAll: asL(o['rejectAll']), customize: asL(o['customize']),
    save: asL(o['save']), necessary: asL(o['necessary']), analytics: asL(o['analytics']), marketing: asL(o['marketing']), settingsLink: asL(o['settingsLink']),
  }),
  contact: (o) => ({
    phones: arr(o['phones'], 10).filter((x): x is string => typeof x === 'string'), whatsapp: str(o['whatsapp']), email: str(o['email']),
    address: asL(o['address']), hours: asL(o['hours']),
  }),
  social: (o) => ({
    facebook: str(o['facebook']), instagram: str(o['instagram']), youtube: str(o['youtube']), linkedin: str(o['linkedin']), tiktok: str(o['tiktok']), x: str(o['x']),
  }),
};

/** Build the in-memory snapshot from the loaded rows (pure; unit-tested). */
export function buildSnapshot(d: SiteData, now = Date.now(), opts: SnapshotOptions = {}): Snapshot {
  const pages = d.pages.map(pageView).filter((p): p is SitePageView => !!p);
  const pagesByPath = new Map<string, SitePageView>();
  for (const p of pages) {
    const path = sitePagePath(p, 'ar');
    if (path && !pagesByPath.has(path)) pagesByPath.set(path, p);
  }
  const globals: SiteGlobalsView = { nav: null, footer: null, seoDefaults: null, announcement: null, consentTexts: null, contact: null, social: null };
  for (const g of d.globals) {
    const k = GLOBAL_KEYS[g.key as keyof typeof GLOBAL_KEYS];
    const o = obj(g.published);
    if (k && o) (globals as unknown as Record<string, unknown>)[k] = GLOBAL_SHAPES[k](o);
  }
  const { blog, help, categories } = sitePostsView(d.posts, d.categories);
  const posts = [...blog, ...help];
  const categoriesBySlug = new Map(categories.filter((c) => c.kind === 'help').map((c) => [c.slug, c]));
  const helpByPath = new Map<string, { category: SiteCategoryView; post: SitePostView }>();
  for (const p of help) {
    const c = categories.find((x) => x.id === p.categoryId && x.kind === 'help');
    if (c) helpByPath.set(`${c.slug}/${p.slug}`, { category: c, post: p });
  }
  const redirects = new Map<string, { to: string; code: 301 | 302 }>();
  for (const r of d.redirects) {
    const raw = cmsRedirectFrom(r.fromPath);
    const serialized = raw === null ? null : redirectSerialized(raw);
    const from = serialized === null ? null : cmsRedirectFrom(serialized);
    const to = redirectSerialized(r.toPath);
    if (from && to && isSafeRedirectTo(to) && isCmsRedirectCode(r.code)) redirects.set(from, { to, code: r.code });
  }
  const media = new Map(d.media.map(mediaView).filter((m): m is SiteMediaView => !!m).map((m) => [m.id, m]));
  return {
    epoch: d.epoch, loadedAt: now, pagesByPath, pages,
    system404: pages.find((p) => p.kind === 'system_404') ?? null, system500: pages.find((p) => p.kind === 'system_500') ?? null,
    globals, plans: plansOf(d.plans, d.addons ?? []), settings: settingsOf(d.settings, opts), media,
    posts: { blog, help, categories }, blogBySlug: new Map(blog.map((p) => [p.slug, p])), helpByPath, categoriesBySlug,
    postsById: new Map(posts.map((p) => [p.id, p])), redirects, bytes: Buffer.byteLength(JSON.stringify(d)),
  };
}

const REDIRECT_BASE = 'https://redirect.invalid';

/**
 * A redirect path or target in its WHATWG serialization — what A2's cms-redirect hook stores (non-ASCII and spaces
 * percent-encoded, dot segments resolved). A defence for rows written outside that hook: Node throws ERR_INVALID_CHAR
 * on a non-ASCII `Location`, and browsers request an Arabic path percent-encoded. Null when it does not parse, or when
 * a "path" leaves the site (`//host`).
 */
function redirectSerialized(target: string): string | null {
  try {
    if (!target.startsWith('/')) return new URL(target).href;
    const u = new URL(target, REDIRECT_BASE);
    return u.origin === REDIRECT_BASE ? u.pathname + u.search + u.hash : null;
  } catch {
    return null;
  }
}

/** The live snapshot, reloaded on an epoch change (poll, or a purge). */
export class SiteStore {
  private current: Snapshot | null = null;
  private loading: Promise<Snapshot> | null = null;
  lastError: string | null = null;
  reloads = 0;

  constructor(readonly source: SiteSource, private readonly opts: SnapshotOptions = {}) {}

  get snapshot(): Snapshot | null {
    return this.current;
  }

  /** Load everything now (one load at a time; concurrent callers share it). */
  reload(): Promise<Snapshot> {
    this.loading ??= this.source.load().then((d) => {
      this.current = buildSnapshot(d, Date.now(), this.opts);
      this.reloads++;
      this.lastError = null;
      return this.current;
    }).finally(() => { this.loading = null; });
    return this.loading;
  }

  /** The poll: reload when the epoch moved (or nothing is loaded yet); true when it reloaded. */
  async refreshIfChanged(): Promise<boolean> {
    const epoch = await this.source.epoch();
    if (this.current && this.current.epoch === epoch) return false;
    await this.reload();
    return true;
  }

  /**
   * A purge: re-read until the snapshot's epoch reaches `min`, at most `tries` reads. The API sends the purge after its
   * commit, so the first read normally sees the epoch; the retries stay under the API's 2 s purge timeout.
   */
  async ensureEpoch(min: number, tries = 5, delayMs = 200): Promise<number> {
    for (let i = 0; i < tries; i++) {
      if (this.current && this.current.epoch >= min) return this.current.epoch;
      const epoch = await this.source.epoch();
      if (epoch >= min || !this.current) await this.reload();
      if (this.current && this.current.epoch >= min) return this.current.epoch;
      await new Promise((r) => setTimeout(r, delayMs));
    }
    return this.current?.epoch ?? -1;
  }
}
