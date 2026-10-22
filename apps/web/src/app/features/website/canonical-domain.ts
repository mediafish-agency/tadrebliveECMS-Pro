import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiStatus } from '@taiga-ui/kit';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {
  API, CMS_IF_MATCH_HEADER, TID, canEditSite, cmsRevTag, type CenterSiteSettingsDto, type CenterSiteSettingsWrite, type TenantDomainInfo,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/* kept apart from the builder's WebsiteApi: «إعدادات المركز» loads only these two calls, not the editor's code */
const errStatus = (e: unknown): number | null => (e as { status?: number } | null)?.status ?? null;
const errCode = (e: unknown): string | null => (e as { error?: { code?: string } } | null)?.error?.code ?? null;

/** The verified custom domains a website may take as its main address (an unverified one never). */
export const canonicalCandidates = (domains: readonly TenantDomainInfo[]): TenantDomainInfo[] =>
  domains.filter((d) => d.kind === 'custom' && !!d.verifiedAt);

/**
 * «تعيينه نطاقًا أساسيًا للموقع» (docs/SAAS-DESIGN.md §6 «SEO per center»), under the custom domains of «إعدادات المركز
 * › النطاق»: a verified custom domain becomes the website's canonical address (`site_settings.canonical_domain`; A5
 * checks it is a verified domain of this center: 422 site_canonical_invalid). `tenant_domains.is_primary` is never
 * touched, so the `<slug>` subdomain stays the center's protected link. Shown to site:edit users while the website API
 * answers; nothing at all otherwise.
 */
@Component({
  selector: 'ecms-site-canonical-domain',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiStatus],
  providers: [provideTranslocoScope('website')],
  template: `
    @if (settings(); as s) {
      @if (domains().length || s.canonicalDomain) {
      <div class="canon" data-testid="website-canonical">
        <span class="field-label">{{ 'website.canonical.title' | transloco }}</span>
        <p class="field-hint">{{ 'website.canonical.hint' | transloco }}</p>
        @if (candidates().length) {
          <ul class="rows" role="list">
            @for (d of candidates(); track d.id) {
              <li class="row">
                <bdi dir="ltr" class="host">{{ d.domain }}</bdi>
                @if (s.canonicalDomain === d.domain) {
                  <span tuiBadge tuiStatus size="s" appearance="positive">{{ 'website.canonical.current' | transloco }}</span>
                  <button tuiButton type="button" size="s" appearance="flat" [loading]="busy() === d.id" [disabled]="!!busy()"
                          [attr.data-testid]="TID.website.canonical(d.id) + '-clear'" (click)="set(d.id, null)">{{ 'website.canonical.clear' | transloco }}</button>
                } @else {
                  <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.badge-check" [loading]="busy() === d.id" [disabled]="!!busy()"
                          [attr.data-testid]="TID.website.canonical(d.id)" (click)="set(d.id, d.domain)">{{ 'website.canonical.make' | transloco }}</button>
                }
              </li>
            }
          </ul>
        } @else {
          <p class="none"><tui-icon icon="@tui.info" />{{ 'website.canonical.noneVerified' | transloco }}</p>
        }
        @if (s.canonicalDomain && !isCandidate(s.canonicalDomain)) {
          <p class="none warn"><tui-icon icon="@tui.triangle-alert" />{{ 'website.canonical.gone' | transloco: { domain: s.canonicalDomain } }}</p>
        }
      </div>
      }
    }
  `,
  styles: `
    .canon { display: flex; flex-direction: column; gap: 4px; margin-block-start: 16px; padding-block-start: 16px; border-block-start: 1px solid var(--ecms-border); }
    .field-hint { margin: 0 0 8px; }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .host { flex: 1 1 160px; min-inline-size: 0; font-weight: 600; overflow-wrap: anywhere; }
    .none { display: flex; align-items: center; gap: 6px; margin: 0; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .none.warn { color: var(--ecms-warn); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SiteCanonicalDomain {
  protected readonly TID = TID;
  /** the center's domains (DomainSection's list) */
  readonly domains = input.required<readonly TenantDomainInfo[]>();
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly settings = signal<CenterSiteSettingsDto | null>(null);
  protected readonly busy = signal<number | null>(null);
  protected readonly candidates = computed(() => canonicalCandidates(this.domains()));

  constructor() {
    if (canEditSite(this.auth.user())) void this.load();
  }

  protected isCandidate(domain: string): boolean {
    return this.candidates().some((d) => d.domain === domain);
  }

  private async load(): Promise<void> {
    try {
      this.settings.set(await firstValueFrom(this.http.get<CenterSiteSettingsDto>(API.website.settings)));
    } catch {
      // the website API is not on this server (501) or not allowed: the section stays as it was before Phase 3
      this.settings.set(null);
    }
  }

  protected async set(id: number, domain: string | null): Promise<void> {
    const s = this.settings();
    if (!s || this.busy()) return;
    this.busy.set(id);
    try {
      const body: CenterSiteSettingsWrite = { canonicalDomain: domain };
      const headers = new HttpHeaders({ [CMS_IF_MATCH_HEADER]: cmsRevTag(s.draftRev) });
      this.settings.set(await firstValueFrom(this.http.put<CenterSiteSettingsDto>(API.website.settings, body, { headers })));
      this.toast.success(this.i18n.t(domain ? 'website.canonical.made' : 'website.canonical.cleared'));
    } catch (e) {
      if (errStatus(e) === 409) {
        await this.load();
        this.toast.info(this.i18n.t('website.canonical.stale'));
      } else if (errCode(e) === 'site_canonical_invalid') this.toast.error({ message: this.i18n.t('website.canonical.invalid') });
      else this.toast.error(e);
    } finally {
      this.busy.set(null);
    }
  }
}
