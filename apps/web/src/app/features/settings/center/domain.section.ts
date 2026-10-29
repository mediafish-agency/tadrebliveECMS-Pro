import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { TID, type ApiError, type TenantDomainInfo } from '@ecms/shared';
import { AppContext } from '../../../core/context/app-context';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { CopyButton } from '../../../core/ui/copy-button';
import { DomainList } from '../../../core/ui/domain-list';
import { SiteCanonicalDomain } from '../../website/canonical-domain';
import { SettingsApi } from '../settings-api';
import { DomainVerificationSteps, pendingVerifications, type DomainWithVerification } from './domain-verification';
import { SettingsSection } from './settings-section';

/**
 * Center link (`<slug>.<base>`) + custom domains with DNS verification. A custom domain is verified by a TXT
 * record carrying its own token plus a CNAME to this center's link (or an A record); the steps are shown per
 * pending domain (DomainVerificationSteps), so the list's generic CNAME how-to is turned off.
 */
@Component({
  selector: 'ecms-domain-section',
  imports: [TuiIcon, TranslocoPipe, CopyButton, DomainList, DomainVerificationSteps, SettingsSection, SiteCanonicalDomain],
  template: `
    <ecms-settings-section icon="globe" [title]="'settings.center.sections.domain' | transloco"
                           [hint]="'settings.center.hints.domain' | transloco" [savable]="false">
      <div class="primary">
        <span class="field-label">{{ 'settings.center.domain.primary' | transloco }}</span>
        <div class="link-box">
          <span class="link-ico" aria-hidden="true"><tui-icon icon="@tui.link" /></span>
          <a class="host" [href]="primaryUrl()" target="_blank" rel="noopener" [attr.data-testid]="TID.settings.primaryDomain"><bdi dir="ltr">{{ primaryHost() }}</bdi></a>
          <ecms-copy-button [value]="primaryUrl()" />
        </div>
        <p class="field-hint">{{ 'settings.center.domain.primaryHint' | transloco }}</p>
      </div>

      <hr class="divider" />
      <div class="custom-head">
        <span class="field-label">{{ 'settings.center.domain.custom' | transloco }}</span>
        <p class="field-hint">{{ 'settings.center.domain.customHint' | transloco }}</p>
      </div>
      <ecms-domain-list [domains]="customDomains()" [busyId]="busyId()" [adding]="adding()" [cnameTarget]="null"
                        (add)="add($event)" (verify)="verify($event)" (remove)="remove($event)" />
      @for (d of pending(); track d.id) {
        <ecms-domain-verification [domain]="d" />
      }
      <!-- «تعيينه نطاقًا أساسيًا للموقع» (Phase 3, W5): the website's canonical domain among the verified custom ones -->
      <ecms-site-canonical-domain [domains]="customDomains()" />
    </ecms-settings-section>
  `,
  styles: `
    .primary { display: flex; flex-direction: column; gap: 4px; }
    .primary .field-label { margin-block-end: 4px; }
    .link-box {
      display: flex; align-items: center; gap: 10px; padding-block: 8px; padding-inline: 8px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); border: 1px solid var(--ecms-border); max-inline-size: 560px;
    }
    .link-ico {
      display: grid; place-items: center; flex: none; inline-size: 32px; block-size: 32px; border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text-2);
      tui-icon { font-size: 18px; }
    }
    .host { flex: 1; min-inline-size: 0; color: var(--ecms-link); font-weight: 600; text-decoration: none; overflow-wrap: anywhere; }
    .host:hover { text-decoration: underline; }
    .custom-head { margin-block-end: 12px; }
    .custom-head .field-label { margin-block-end: 2px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DomainSection {
  protected readonly TID = TID;
  protected readonly ctx = inject(AppContext);
  private api = inject(SettingsApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private confirm = inject(ConfirmService);
  private list = viewChild(DomainList);

  readonly domains = signal<DomainWithVerification[]>([]);
  readonly busyId = signal<number | null>(null);
  readonly adding = signal(false);
  readonly primaryHost = computed(() => {
    const p = this.domains().find((d) => d.isPrimary && d.kind === 'subdomain') ?? this.domains().find((d) => d.kind === 'subdomain');
    return p?.domain ?? `${this.ctx.tenant()?.slug ?? ''}.${this.ctx.platformHost()}`;
  });
  readonly primaryUrl = computed(() => `https://${this.primaryHost()}`);
  readonly customDomains = computed(() => this.domains().filter((d) => d.kind === 'custom'));
  readonly pending = computed(() => pendingVerifications(this.customDomains()));

  constructor() {
    void this.load();
  }

  async load() {
    try {
      this.domains.set(await firstValueFrom(this.api.domains()));
    } catch (e) {
      this.toast.error(e);
    }
  }

  async add(domain: string) {
    this.adding.set(true);
    try {
      const d = await firstValueFrom(this.api.addDomain(domain));
      this.domains.update((list) => [...list.filter((x) => x.id !== d.id), d]);
      this.list()?.clear();
      this.toast.success(this.i18n.t('domains.added'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.adding.set(false);
    }
  }

  async verify(d: TenantDomainInfo) {
    this.busyId.set(d.id);
    try {
      const r = await firstValueFrom(this.api.verifyDomain(d.id));
      const next = { ...d, ...r };
      this.domains.update((list) => list.map((x) => (x.id === d.id ? next : x)));
      if (next.verifiedAt) this.toast.success(this.i18n.t('domains.verifiedOk'));
      else this.toast.info(this.i18n.t('domains.notYet'));
    } catch (e) {
      this.toast.error(e, 'domains.notYet');
      // the claim expired and was dropped by the server: show the list as it is now
      if ((e as { error?: ApiError })?.error?.code === 'domain_claim_expired') void this.load();
    } finally {
      this.busyId.set(null);
    }
  }

  async remove(d: TenantDomainInfo) {
    const ok = await this.confirm.ask({ title: this.i18n.t('domains.deleteTitle'), message: `${d.domain}\n${this.i18n.t('domains.deleteConfirm')}`, danger: true, icon: 'unlink' });
    if (!ok) return;
    this.busyId.set(d.id);
    try {
      await firstValueFrom(this.api.deleteDomain(d.id));
      this.domains.update((list) => list.filter((x) => x.id !== d.id));
      this.toast.success(this.i18n.t('domains.removed'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busyId.set(null);
    }
  }
}
