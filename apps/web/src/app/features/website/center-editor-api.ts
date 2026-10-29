import { inject, signal, type Provider, type ProviderToken } from '@angular/core';
import { catchError, map, throwError, type Observable } from 'rxjs';
import {
  CENTER_BLOCK_CATALOG, CENTER_SITE_LIMITS, CENTER_SLUG_RE, canEditSite, canPublishSite, centerPagePath, isCenterDecorativeMedia, isCenterPageKind,
  type CenterPageDoc, type CenterSitePageDto, type CenterSitePageListItem, type CmsPageDoc, type CmsPageDto, type CmsPageKind,
  type CmsPageListItem, type CmsPublishResponse, type L,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { ModelApi } from '../../core/api/model-api.service';
import { apiCode, httpStatus } from '../../shared/site-editor/draft-saver';
import {
  SITE_EDITOR_ACCESS, SITE_EDITOR_API, SITE_EDITOR_CATALOG, SITE_EDITOR_ORIGIN, type MediaQuotaView, type SiteEditorAccess, type SiteEditorApi, type SiteEditorTexts,
} from '../../shared/site-editor/editor-api';
import { adoptCenterDraft, centerConsentIssues } from './consent';
import { WebsiteApi } from './website-api';
import { WebsiteStore } from './website.store';
import { formatBytes } from './website-format';

/**
 * Same-site paths of a center's site that are no `site_pages` row but always answer (the course / teacher detail
 * views of the public catalog, the staff entry, uploaded files): a link to them is never «broken».
 */
export const CENTER_BUILT_IN_PATHS: readonly string[] = ['/courses/*', '/teachers/*', '/news/*', '/admin*', '/files/*'];

/** A center page as the editor's platform-shaped DTO (editor-api.ts): the kind and the draft are the center's. */
export function toEditorPage(p: CenterSitePageDto): CmsPageDto {
  return {
    ...p,
    kind: p.kind as unknown as CmsPageKind,
    draft: p.draft as unknown as CmsPageDoc,
    status: p.status,
    publishAt: null,
    legalVersion: null,
  };
}

export function toEditorListItem(p: CenterSitePageListItem): CmsPageListItem {
  return {
    id: p.id, slug: p.slug, kind: p.kind as unknown as CmsPageKind, title: p.title, status: p.status, publishState: p.publishState,
    publishedAt: p.publishedAt, publishAt: null, draftUpdatedAt: p.draftUpdatedAt, langs: p.langs, nav: p.nav,
  };
}

/** The public path of a center page ('/', '/about', '/p/<slug>'); null for an unknown kind or a bad custom slug. */
export const centerPublicPath = (page: { kind: string; slug: string }): string | null =>
  isCenterPageKind(page.kind) ? centerPagePath({ kind: page.kind, slug: page.slug }, 'ar') : null;

/**
 * A refused publish whose answer names no field (`site_payload_too_large`, `site_consent_missing` without details):
 * the dialog lists it as one page-level issue with its own text instead of an empty «مطلوب».
 */
export function withPageLevelIssue(e: unknown): unknown {
  const code = apiCode(e);
  if (httpStatus(e) !== 422 || (code !== 'site_payload_too_large' && code !== 'site_consent_missing')) return e;
  const err = e as { error?: { details?: unknown } };
  const d = err.error?.details;
  if (Array.isArray(d) && d.length) return e;
  if (d && typeof d === 'object' && Array.isArray((d as { issues?: unknown[] }).issues) && (d as { issues: unknown[] }).issues.length) return e;
  const issue = { sectionId: null, path: '', lang: null, code: code === 'site_payload_too_large' ? 'site_payload_too_large' : 'consent_missing' };
  return { ...(e as object), error: { ...(err.error ?? {}), details: [issue] } };
}

export interface CenterEditorContext {
  /** the center's name (the SEO previews) */
  siteName(): L | null;
  /** the site offers English (site_settings.langs) */
  englishOn(): boolean;
  /** the media quota (from API.website.status) */
  quota(): Observable<MediaQuotaView>;
  texts: SiteEditorTexts;
}

/** The site editor's API for scope 'center' (a center's own website): API.website.* through WebsiteApi. */
export function centerEditorApi(api: WebsiteApi, ctx: CenterEditorContext): SiteEditorApi {
  return {
    scope: 'center',
    loadPage: (id) => api.page(id).pipe(map(toEditorPage)),
    saveDraft: (id, rev, body) =>
      api.savePage(id, rev, { draft: body.draft as unknown as CenterPageDoc, title: body.title, nav: body.nav, langs: body.langs, ...(body.slug !== undefined ? { slug: body.slug } : {}) }),
    publish: (id, body) =>
      api.publishPage(id, { draftRev: body.draftRev, note: body.note ?? null }).pipe(
        map((r): CmsPublishResponse => ({ versionId: null, versionNo: r.versionNo, publishedAt: r.publishedAt, publishAt: null, epoch: r.siteVersion })),
        catchError((e: unknown) => throwError(() => withPageLevelIssue(e))),
      ),
    versions: (id) => api.versions(id),
    restore: (id, v) => api.restore(id, v),
    previewToken: (id) => api.previewToken(id),
    shareLink: (id) => api.shareLink(id),
    pages: () => api.pages().pipe(map((list) => list.map(toEditorListItem))),
    pageAddress: (kind) => (kind === 'custom' ? { fixed: false, prefix: '' } : { fixed: true }),
    publicPath: centerPublicPath,
    slugRule: { re: CENTER_SLUG_RE, max: CENTER_SITE_LIMITS.slugMax },
    builtInTargets: [],
    builtInPaths: CENTER_BUILT_IN_PATHS,
    // a center's pages may stay Arabic only: English is checked only where the page offers it
    bilingualKinds: new Set<string>(),
    canSchedule: false,
    siteName: () => ctx.siteName(),
    sectionIssues: centerConsentIssues,
    decorativeMedia: isCenterDecorativeMedia,
    adoptServerDraft: adoptCenterDraft,
    texts: ctx.texts,
    media: {
      list: (opts) => api.media(opts),
      upload: (media, meta) => api.uploadMedia(media, meta),
      update: (id, meta) => api.updateMedia(id, meta),
      remove: (id) => api.deleteMedia(id),
      capturePoster: (youtubeId) => api.youtubePoster(youtubeId),
      quota: () => ctx.quota(),
    },
  };
}

/** site:edit / site:publish of the signed-in center user (never a teacher-limited user); media follow site:edit. */
export function centerEditorAccess(auth: AuthService): SiteEditorAccess {
  const u = auth.user();
  return { edit: canEditSite(u), publish: canPublishSite(u), media: canEditSite(u) };
}

/**
 * The names of the users who confirmed a consent (the stamp holds a user id): fetched once per id through the engine
 * (`user` model; an id that cannot be read stays a number).
 */
export class StampNames {
  private readonly names = signal<ReadonlyMap<number, string>>(new Map());
  private readonly asked = new Set<number>();

  constructor(private readonly fetch: (ids: number[]) => Observable<{ id: number; name: string }[]>) {}

  name(id: number): string | null {
    const n = this.names().get(id);
    if (n !== undefined) return n;
    if (!this.asked.has(id)) {
      this.asked.add(id);
      this.fetch([id]).subscribe({
        next: (rows) => this.names.update((m) => { const next = new Map(m); for (const r of rows) next.set(r.id, r.name); return next; }),
        error: () => undefined,
      });
    }
    return null;
  }
}

/**
 * The route-level services re-provided on a component (WebsiteLayout, the page editor's page): the dialogs a screen
 * opens get its element injector, which does not reach the route's own providers, so they are made visible there.
 */
export function websiteElementProviders(): Provider[] {
  const again = <T>(token: ProviderToken<T>): Provider => ({ provide: token, useFactory: () => inject(token, { skipSelf: true }) });
  return [again(WebsiteApi), again(WebsiteStore), again(SITE_EDITOR_API), again(SITE_EDITOR_CATALOG), again(SITE_EDITOR_ACCESS), again(SITE_EDITOR_ORIGIN)];
}

/** The editor's providers for every /settings/website screen (website.routes.ts). */
export function centerEditorProviders(): Provider[] {
  return [
    { provide: SITE_EDITOR_CATALOG, useValue: CENTER_BLOCK_CATALOG },
    {
      provide: SITE_EDITOR_API,
      useFactory: () => {
        const api = inject(WebsiteApi);
        const store = inject(WebsiteStore);
        const app = inject(AppContext);
        const i18n = inject(I18nService);
        const auth = inject(AuthService);
        const models = inject(ModelApi);
        const date = new AppDatePipe();
        const names = new StampNames((ids) =>
          models.search<{ name: string }>('user', { domain: ['id', 'in', ids], fields: ['name'], limit: ids.length }).pipe(map((r) => r.records)),
        );
        const texts: SiteEditorTexts = {
          issue: (code) => (code === 'consent_missing' || code === 'site_payload_too_large' ? i18n.t(`website.editor.issue.${code}`) : null),
          consentStamp: (st) => {
            const me = auth.user();
            const who = me && me.id === st.by ? me.name : (names.name(st.by) ?? `#${st.by}`);
            return i18n.t('website.editor.consentStamp', { name: who, at: date.transform(st.at, 'datetime') });
          },
          consentPending: () => i18n.t('website.editor.consentPending'),
          consentNeeded: () => i18n.t('website.editor.consentNeeded'),
          englishBlocked: () => (store.englishOn() ? null : i18n.t('website.editor.englishOff')),
          builtIn: (key) => key,
          quota: (q) => i18n.t('website.media.quota', {
            used: formatBytes(q.usedBytes, i18n.lang()), max: formatBytes(q.maxBytes, i18n.lang()), count: q.usedCount, maxCount: q.maxCount,
          }),
        };
        return centerEditorApi(api, {
          siteName: () => app.displayName(),
          englishOn: () => store.englishOn(),
          quota: () => api.status().pipe(map((s) => s.media)),
          texts,
        });
      },
    },
    { provide: SITE_EDITOR_ACCESS, useFactory: () => { const auth = inject(AuthService); return () => centerEditorAccess(auth); } },
    // SEO-B: the SEO previews show the site's canonical address (the status: custom domain or subdomain), not this host
    { provide: SITE_EDITOR_ORIGIN, useFactory: () => { const store = inject(WebsiteStore); return () => centerSiteOrigin(store.status()?.url); } },
  ];
}

/** The site's public origin from the status URL (`https://alnour.example/` → `https://alnour.example`); '' = unknown. */
export function centerSiteOrigin(url: string | null | undefined): string {
  try {
    return url ? new URL(url).origin : '';
  } catch {
    return '';
  }
}
