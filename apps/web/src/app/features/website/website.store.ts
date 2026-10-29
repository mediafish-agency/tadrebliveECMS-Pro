import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type {
  CenterPublishResponse, CenterSeoReadiness, CenterSitePageListItem, CenterSiteSettingsDto, CenterSiteStatus, CenterSiteSettingsWrite, CenterStarterResponse, SiteThemeKey,
  ThemeContrastIssue,
} from '@ecms/shared';
import { apiCode, httpStatus, isStale } from '../../shared/site-editor/draft-saver';
import { logoIconsForm, needsThumb, thumbForm } from './seo-assets';
import { WebsiteApi } from './website-api';

/** SEO-B: older media items given their 320 px thumbnail per visit of the builder (in the background, one at a time). */
export const THUMB_BACKFILL_PER_VISIT = 12;

export type WebsiteLoad = 'idle' | 'loading' | 'ready' | 'failed';

/** What a settings save came to (the page turns each into its own words). */
export type SettingsSaveOutcome =
  | { ok: true; settings: CenterSiteSettingsDto }
  /** 409 cms_stale_draft: someone saved the settings in between; the page offers «إعادة التحميل» */
  | { ok: false; reason: 'stale' }
  /** 422 site_theme_contrast: the colours fail WCAG AA (the server's measure) */
  | { ok: false; reason: 'contrast'; issues: ThemeContrastIssue[] }
  /** 422 site_canonical_invalid: not a verified custom domain of this center */
  | { ok: false; reason: 'canonical' }
  | { ok: false; reason: 'error'; error: unknown };

/** The ThemeContrastIssue[] of a 422 site_theme_contrast (`details` itself or `details.issues`). */
export function contrastIssuesOf(e: unknown): ThemeContrastIssue[] {
  const d = (e as { error?: { details?: unknown } } | null)?.error?.details;
  const list = Array.isArray(d) ? d : Array.isArray((d as { issues?: unknown } | null)?.issues) ? (d as { issues: unknown[] }).issues : [];
  return list.filter((i): i is ThemeContrastIssue => !!i && typeof i === 'object' && typeof (i as ThemeContrastIssue).pair === 'string');
}

/** A 501 `not_implemented`: the website API is not deployed on this server yet (p3-0 skeletons). */
export const isNotImplemented = (e: unknown): boolean => httpStatus(e) === 501 || apiCode(e) === 'not_implemented';

/**
 * The builder's shared state (one per visit of /settings/website, provided by the routes): the public status, the
 * `site_settings` row (saved with If-Match on its draftRev) and the pages list. Every screen reads it; saves go
 * through it so the revision stays right between screens.
 */
@Injectable()
export class WebsiteStore {
  private readonly api = inject(WebsiteApi);

  readonly status = signal<CenterSiteStatus | null>(null);
  readonly settings = signal<CenterSiteSettingsDto | null>(null);
  readonly pages = signal<CenterSitePageListItem[] | null>(null);
  readonly load = signal<WebsiteLoad>('idle');
  /** the API answers 501: the website endpoints are not on this server yet */
  readonly unavailable = signal(false);
  /** a settings save was refused as stale (409): saving waits for «إعادة التحميل» */
  readonly stale = signal(false);
  readonly saving = signal(false);
  /** SEO-B: «جاهزية محركات البحث» (null until loaded / when it failed) */
  readonly seo = signal<CenterSeoReadiness | null>(null);

  readonly englishOn = computed(() => this.settings()?.langs.includes('en') ?? false);
  readonly customPages = computed(() => (this.pages() ?? []).filter((p) => p.kind === 'custom' && p.status !== 'archived'));
  /** no page at all yet: the overview offers «إنشاء موقع مبدئي» */
  readonly empty = computed(() => this.pages() !== null && this.pages()!.filter((p) => p.status !== 'archived').length === 0);
  readonly home = computed(() => (this.pages() ?? []).find((p) => p.kind === 'home' && p.status !== 'archived') ?? null);
  /** visitors get the 503 page (a suspended or locked center): null while it is reachable or not known */
  readonly unavailableReason = computed(() => {
    const a = this.status()?.availability;
    return a && !a.available ? (a.reason ?? 'suspended') : null;
  });

  private loading: Promise<void> | null = null;

  /** GET the status, the settings and the pages (single-flight; a failure keeps what is shown). */
  reload(): Promise<void> {
    if (this.loading) return this.loading;
    if (!this.settings()) this.load.set('loading');
    this.loading = (async () => {
      try {
        const [status, settings, pages] = await Promise.all([
          firstValueFrom(this.api.status()), firstValueFrom(this.api.settings()), firstValueFrom(this.api.pages()),
        ]);
        this.status.set(status);
        this.settings.set(settings);
        this.pages.set(pages);
        this.stale.set(false);
        this.unavailable.set(false);
        this.load.set('ready');
      } catch (e) {
        if (isNotImplemented(e)) this.unavailable.set(true);
        if (!this.settings()) this.load.set('failed');
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  /** The first load (once per visit). */
  ensure(): Promise<void> {
    return this.load() === 'idle' ? this.reload() : (this.loading ?? Promise.resolve());
  }

  async refreshStatus(): Promise<void> {
    try {
      this.status.set(await firstValueFrom(this.api.status()));
    } catch {
      /* informative only */
    }
  }

  async refreshPages(): Promise<void> {
    try {
      this.pages.set(await firstValueFrom(this.api.pages()));
    } catch {
      /* the list keeps what it shows */
    }
  }

  /** PUT a subset of the settings with If-Match on the revision shown; one save at a time. */
  async saveSettings(patch: CenterSiteSettingsWrite): Promise<SettingsSaveOutcome> {
    const current = this.settings();
    if (!current) return { ok: false, reason: 'error', error: new Error('settings not loaded') };
    if (this.stale()) return { ok: false, reason: 'stale' };
    this.saving.set(true);
    try {
      const next = await firstValueFrom(this.api.saveSettings(current.draftRev, patch));
      this.settings.set(next);
      if (patch.enabled !== undefined) void this.refreshStatus();
      return { ok: true, settings: next };
    } catch (e) {
      if (isStale(e)) {
        this.stale.set(true);
        return { ok: false, reason: 'stale' };
      }
      if (httpStatus(e) === 422 && apiCode(e) === 'site_theme_contrast') return { ok: false, reason: 'contrast', issues: contrastIssuesOf(e) };
      if (httpStatus(e) === 422 && apiCode(e) === 'site_canonical_invalid') return { ok: false, reason: 'canonical' };
      return { ok: false, reason: 'error', error: e };
    } finally {
      this.saving.set(false);
    }
  }

  /** «نشر الموقع»: the settings and theme go live with the published pages; `rollback` republishes the previous ones. */
  async publishSite(rollback = false): Promise<CenterPublishResponse> {
    // SEO-B: the logo's icons first when they are missing (the snapshot carries them from this publish on)
    const icons = this.ensureLogoIcons();
    if (icons) await icons;
    const r = await firstValueFrom(this.api.publishSite(rollback));
    await Promise.all([this.refreshStatus(), rollback ? this.refreshPages() : Promise.resolve()]);
    return r;
  }

  /* ---------------------------------------------------------------- SEO-B */

  /** GET «جاهزية محركات البحث» (informative: a failure keeps what is shown). */
  async loadSeo(): Promise<void> {
    try {
      this.seo.set(await firstValueFrom(this.api.seo()));
    } catch {
      /* the card stays as it was */
    }
  }

  private iconsRun: Promise<void> | null = null;

  /**
   * The logo's favicon / apple-touch-icon sizes, when the status says they are missing for the current logo: made here
   * from the logo (seo-assets.ts) and stored by the API. Best effort, once at a time: a failure only leaves the site
   * with the logo as uploaded (as before), and a logo changed meanwhile (409) waits for the next status.
   */
  ensureLogoIcons(): Promise<void> | null {
    const st = this.status();
    if (st?.logoIcons !== 'missing' || !st.logoSha || typeof createImageBitmap !== 'function') return this.iconsRun;
    this.iconsRun ??= (async () => {
      try {
        const logo = await firstValueFrom(this.api.logo());
        await firstValueFrom(this.api.saveLogoIcons(await logoIconsForm(logo, st.logoSha!)));
        await this.refreshStatus();
      } catch {
        /* best effort */
      } finally {
        this.iconsRun = null;
      }
    })();
    return this.iconsRun;
  }

  private thumbsDone = false;

  /**
   * The lazy backfill of the media library's 320 px thumbnails: up to THUMB_BACKFILL_PER_VISIT older items per visit
   * (their narrowest stored variant fetched same-origin, resized here, checked and stored by the API; the live site gets
   * the smaller file with its next data refresh). New uploads make it themselves (image-prepare.ts).
   */
  async backfillThumbs(): Promise<number> {
    if (this.thumbsDone || typeof createImageBitmap !== 'function') return 0;
    this.thumbsDone = true;
    let made = 0;
    try {
      const items = (await firstValueFrom(this.api.media())).filter(needsThumb).slice(0, THUMB_BACKFILL_PER_VISIT);
      for (const m of items) {
        try {
          const source = await firstValueFrom(this.api.mediaThumbSource(m.id));
          await firstValueFrom(this.api.addMediaThumb(m.id, await thumbForm(source)));
          made++;
        } catch {
          /* the next visit tries again */
        }
      }
    } catch {
      /* the library did not load: nothing to do now */
    }
    return made;
  }

  /** «إنشاء موقع مبدئي»: drafts of every fixed page in `themeKey` (existing drafts kept unless `overwrite`). */
  async starter(themeKey: SiteThemeKey, overwrite = false): Promise<CenterStarterResponse> {
    const r = await firstValueFrom(this.api.starter({ themeKey, overwrite }));
    await Promise.all([this.refreshPages(), this.reloadSettingsOnly()]);
    return r;
  }

  private async reloadSettingsOnly(): Promise<void> {
    try {
      this.settings.set(await firstValueFrom(this.api.settings()));
      this.stale.set(false);
    } catch {
      /* kept */
    }
  }
}
