import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, type HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {
  API, type AccessMode, type AppBootFlags, type BootResponse, type BootSurface, type L, type LearningBootFlags, type PortalAuthConfig, type PortalBootFlags,
  type TenantPublicInfo, type WaBootFlags,
} from '@ecms/shared';
import { PORTAL_PATH } from '../http/public-link';

/**
 * Why the host could not be booted. Values double as i18n keys under `auth.boot.`. `tenant_resetting` /
 * `tenant_reset_failed`: the center's data is being reset or deleted (center-wipe.ts; core/context/center-resetting.ts) —
 * the boot error asks again by itself.
 */
export type BootErrorCode =
  | 'tenant_not_found' | 'tenant_suspended' | 'tenant_unavailable' | 'tenant_resetting' | 'tenant_reset_failed' | 'network' | 'boot_failed';

const PLATFORM_TITLE: L = { ar: 'لوحة تحكم المنصة', en: 'Platform console' };
const PRODUCT_NAME: L = { ar: 'ECMS Pro', en: 'ECMS Pro' };

/** Which host we're on (platform console vs a center) — loaded once at startup from GET /api/boot. */
@Injectable({ providedIn: 'root' })
export class AppContext {
  private http = inject(HttpClient);
  readonly boot = signal<BootResponse | null>(null);
  readonly kind = computed(() => this.boot()?.kind ?? 'tenant');
  readonly isPlatform = computed(() => this.kind() === 'platform');
  /**
   * Phase 7 (docs/PHASE7-PLAN.md §A.3): the platform host's face this page was booted on (BootResponse.surface) —
   * `console` (the console's own host), `site` (the marketing host once the console moved: the signup wizard and the
   * download page only, no session, every console route a full redirect to consoleOrigin()), `both` (the platform host
   * before the move: today). null on center hosts and before boot.
   */
  readonly surface = computed<BootSurface | null>(() => {
    const b = this.boot();
    return b?.kind === 'platform' ? (b.surface ?? 'both') : null;
  });
  /** The platform console runs here: the platform host before the move, the console's own host after it — never the marketing host. */
  readonly isConsole = computed(() => this.isPlatform() && this.surface() !== 'site');
  /**
   * The public site this host's editors edit: the marketing origin on the platform (BootResponse.siteOrigin — whichever
   * host the console runs on), the center's own origin on a center host (its website). The SEO previews show it.
   */
  readonly siteOrigin = computed<string>(() => {
    const b = this.boot();
    return b?.kind === 'platform' && b.siteOrigin ? b.siteOrigin : location.origin;
  });
  /** The console's origin once it has a host of its own (BootResponse.consoleOrigin), else null (the console is under /admin). */
  readonly consoleOrigin = computed<string | null>(() => this.boot()?.consoleOrigin ?? null);
  readonly tenant = computed<TenantPublicInfo | null>(() => this.boot()?.tenant ?? null);
  /**
   * The center's access mode «اشتراك المركز» (BootResponse.access): full, read_only (banner), billing_only (the minimal
   * paywall shell: the owner reaches only the subscription route). 'full' on the platform host and before boot.
   */
  readonly access = computed<AccessMode>(() => this.boot()?.access ?? 'full');
  /**
   * The center's website is switched on (BootResponse.siteEnabled, Phase 3): the staff app's entry is then `/admin`
   * (core/auth/landing.ts staffEntryHref). false on the platform host, before boot and for every center without one.
   */
  readonly siteEnabled = computed(() => this.boot()?.kind === 'tenant' && this.boot()?.siteEnabled === true);
  /**
   * The student and guardian portal (BootResponse.portal, Phase 4): `available` = the platform made it available to this
   * center (the settings section «بوابة الطلاب وأولياء الأمور» and the portal permissions in the roles editor show);
   * `enabled` = also switched on (the student page's «البوابة» tab shows). Both false on the platform host, before boot
   * and for every center the platform has not listed: the staff app then shows nothing of the portal.
   */
  readonly portal = computed<PortalBootFlags>(() => {
    const b = this.boot();
    const p = b?.kind === 'tenant' ? b.portal : undefined;
    return { available: p?.available === true, enabled: p?.available === true && p.enabled === true };
  });
  /**
   * The center's WhatsApp Business (BootResponse.whatsapp, Phase 5): null while the platform has not made it available
   * (the platform host, before boot, every center not listed) — then the staff app shows nothing of it (no settings
   * section, no permissions in the roles editor, no «محادثات واتساب» menu) and every message goes through wa.me. Else
   * `active`, `paused`, `chat` (the inbox menu) and the send mode of each kind (waSendMode).
   */
  readonly whatsapp = computed<WaBootFlags | null>(() => {
    const b = this.boot();
    return b?.kind === 'tenant' && b.whatsapp?.available === true ? b.whatsapp : null;
  });
  /**
   * «التعلّم» (BootResponse.learning, Phase 9): null while the platform has not made it available (the platform host,
   * before boot, every center not listed) — then the staff app shows nothing of it (no menu entry, no permissions in the
   * roles editor, no student tab, `/learning` → home). Else `video` (protected video, P2) and `app` (the learner area is
   * open: the portal's «التعلّم»).
   */
  readonly learning = computed<LearningBootFlags | null>(() => {
    const b = this.boot();
    return b?.kind === 'tenant' && b.learning?.available === true ? b.learning : null;
  });
  /**
   * The «ECMS Pro» app (BootResponse.app, Phase 8): null while the platform setting `apps` does not list the center (the
   * default) — then the web shows nothing of Phase 8 (P8-W: the devices panels list web sessions only, no kiosk pairing,
   * no «تطبيق المحمول» settings section, `/app` says «قريبًا»). Else `push`.
   */
  readonly app = computed<AppBootFlags | null>(() => {
    const b = this.boot();
    return b?.kind === 'tenant' && b.app?.mobile === true ? b.app : null;
  });
  /** The center's own subdomain (BootResponse.primaryHost, sent only with `app`): the pairing QR's and the poster's host. */
  readonly primaryHost = computed<string | null>(() => (this.app() ? (this.boot()?.primaryHost ?? null) : null));
  /** D1 (desktop.ts): the console switched the «تطبيق الكمبيوتر» links on (BootResponse.desktopDownloads; every host). */
  readonly desktopDownloads = computed<boolean>(() => this.boot()?.desktopDownloads === true);
  /** The media CDN origin while the server stores media on Spaces (BootResponse.mediaBase; mediaHref), else null. */
  readonly mediaBase = computed<string | null>(() => this.boot()?.mediaBase ?? null);
  /** Boot error code (see BootErrorCode) or null when the host resolved fine. */
  readonly error = signal<string | null>(null);

  /** Host of the platform console, also the base domain of center subdomains (`<slug>.<platformHost>`). */
  readonly platformHost = computed(() => this.boot()?.platformHost ?? location.hostname.split('.').slice(-2).join('.'));
  /** Bilingual display name of this host: center names, the platform console title, or the product name before boot. */
  readonly displayName = computed<L>(() => {
    const t = this.tenant();
    if (t) return { ar: t.nameAr, en: t.nameEn || t.nameAr };
    return this.boot()?.kind === 'platform' ? PLATFORM_TITLE : PRODUCT_NAME;
  });
  readonly logoUrl = computed(() => this.tenant()?.logoUrl ?? null);
  readonly brand = computed(() => this.tenant()?.brand ?? null);

  /** The portal's config that came with the boot of a `/portal/**` page (BootResponse.portalConfig), until the portal takes it. */
  private portalConfig: PortalAuthConfig | null = null;

  async load(): Promise<void> {
    try {
      // a `/portal/**` page asks for the portal's config with the boot (one call instead of two in a row; Phase 4)
      const portalPage = typeof location !== 'undefined' && PORTAL_PATH.test(location.pathname);
      const boot = await firstValueFrom(this.http.get<BootResponse>(portalPage ? API.bootPortal : API.boot));
      const { portalConfig, ...rest } = boot;
      this.portalConfig = portalConfig ?? null;
      this.boot.set(rest);
      this.error.set(null);
    } catch (e: unknown) {
      this.error.set(bootErrorCode(e as HttpErrorResponse));
    }
  }

  /** The portal's config from the boot, once (the portal shell; later shells ask API.portal.auth.config themselves). */
  takePortalConfig(): PortalAuthConfig | null {
    const c = this.portalConfig;
    this.portalConfig = null;
    return c;
  }

  /** Live-update the public tenant info after the center settings change (name, logo, brand). */
  patchTenant(patch: Partial<TenantPublicInfo>): void {
    const b = this.boot();
    if (b?.tenant) this.boot.set({ ...b, tenant: { ...b.tenant, ...patch } });
  }

  /** Public URL of a center by slug, keeping the current scheme/port (dev: http://x.ecms.localhost:4300). */
  centerUrl(slug: string): string {
    const port = location.port ? `:${location.port}` : '';
    return `${location.protocol}//${slug}.${this.platformHost()}${port}`;
  }
}

function bootErrorCode(e: HttpErrorResponse | undefined): BootErrorCode | string {
  const code = (e?.error as { code?: string } | null)?.code;
  if (code) return code;
  switch (e?.status) {
    case 0: return 'network';
    case 404: return 'tenant_not_found';
    case 423: return 'tenant_suspended';
    case 503: return 'tenant_unavailable';
    default: return 'boot_failed';
  }
}
