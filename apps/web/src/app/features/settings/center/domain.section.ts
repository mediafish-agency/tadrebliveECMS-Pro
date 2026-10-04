import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { ApiError, TenantDomainInfo } from '@ecms/shared';
import { AppContext } from '../../../core/context/app-context';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CopyButton } from '../../../core/ui/copy-button';
import { DomainList } from '../../../core/ui/domain-list';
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
  imports: [MatIconModule, TranslocoPipe, CopyButton, DomainList, DomainVerificationSteps, SettingsSection],
  template: `
    <ecms-settings-section icon="language" [title]="'settings.center.sections.domain' | transloco"
                           [hint]="'settings.center.hints.domain' | transloco" [savable]="false">
      <div class="primary">
        <span class="field-label">{{ 'settings.center.domain.primary' | transloco }}</span>
        <div class="link-box">
          <mat-icon>link</mat-icon>
          <a class="ltr strong" [href]="primaryUrl()" target="_blank" rel="noopener" data-testid="center-primary-domain">{{ primaryHost() }}</a>
          <ecms-copy-button [value]="primaryUrl()" />
        </div>
        <p class="muted small">{{ 'settings.center.domain.primaryHint' | transloco }}</p>
      </div>

      <hr class="divider" />
      <span class="field-label">{{ 'settings.center.domain.custom' | transloco }}</span>
      <p class="muted small hint">{{ 'settings.center.domain.customHint' | transloco }}</p>
      <ecms-domain-list [domains]="customDomains()" [busyId]="busyId()" [adding]="adding()" [cnameTarget]="null"
                        (add)="add($event)" (verify)="verify($event)" (remove)="remove($event)" />
      @for (d of pending(); track d.id) {
        <ecms-domain-verification [domain]="d" />
      }
    </ecms-settings-section>
  `,
  styles: `
    .link-box {
      display: flex; align-items: center; gap: 8px; padding-block: 6px; padding-inline: 12px 6px; border-radius: 12px;
      background: var(--mat-sys-surface-container); max-inline-size: 560px;
      a { flex: 1; color: inherit; text-decoration: none; overflow-wrap: anywhere; }
      mat-icon { color: var(--mat-sys-primary); }
    }
    .primary p { margin-block-start: 6px; }
    .hint { margin-block: -4px 12px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DomainSection {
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
    const ok = await this.confirm.ask({ title: this.i18n.t('domains.deleteTitle'), message: `${d.domain}\n${this.i18n.t('domains.deleteConfirm')}`, danger: true, icon: 'link_off' });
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
