import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiChip, TuiSwitch } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import type { ApiError, Domain, M2O, PlatformSettings, SaasReadinessKey } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { M2oAutocomplete } from '../../../shared/ui/m2o-autocomplete';
import { SettingsSection } from '../../settings/center/settings-section';
import { AdminApi } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { readinessFailed } from '../billing/billing-view';
import { BillingModeSwitch } from '../billing/billing-mode.switch';
import { settingResource } from './setting-resource';

/**
 * «الفوترة» (platform_settings.billing, docs/BILLING.md §3–§4): switch invoicing on or off, and the test centers
 * `testTenantIds` — while the deployment runs ODOO_ENV=test only these centers can be invoiced. The API's rules (B1,
 * platform/settings/billing-rule.ts): in production `enabled: true` is refused until «جاهزية الفوترة» passes (422
 * readiness_failed with the failing items, shown here; the checklist itself is «التكاملات › جاهزية الفوترة»); the test centers
 * are the platform OWNER's to change (403 owner_only), every other member sees them read-only. Turning billing on asks
 * for confirmation. OWNER: W4. Cart payments (W2): «طريقة دفع المراكز» (BillingModeSwitch) switches `billing.mode` with
 * its own confirmed PUT; this section's save keeps the stored mode (`...v`).
 */
@Component({
  selector: 'ecms-platform-billing-section',
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, TuiButton, TuiChip, TuiIcon, TuiSwitch, SettingsSection, M2oAutocomplete, BillingModeSwitch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="receipt-text" [title]="'platform.settings.sections.billing' | transloco" [hint]="'platform.settings.hints.billing' | transloco"
                           [savable]="canEdit() && !res.missing()" [dirty]="dirty()" [saving]="res.saving()" [saveTestId]="TID.settingsSave"
                           (save)="save()" (discard)="reset()">
      <label class="switch-row" [class.on]="enabled.value">
        <input tuiSwitch type="checkbox" [formControl]="enabled" [attr.data-testid]="TID.settingsField('billing.enabled')" />
        <span class="sw-text">
          <span class="sw-title">{{ 'platform.settings.billing.enabled' | transloco }}</span>
          <span class="sw-hint">{{ (enabled.value ? 'platform.settings.billing.enabledOn' : 'platform.settings.billing.enabledOff') | transloco }}</span>
        </span>
      </label>
      @if (blockers().length) {
        <div class="notice bad" role="alert" [attr.data-testid]="'admin-billing-readiness-failed'">
          <tui-icon icon="@tui.shield-alert" />
          <span>{{ 'platform.settings.billing.readinessFailed' | transloco }}
            @for (k of blockers(); track k; let last = $last) { «{{ 'platform.billing.readiness.items.' + k | transloco }}»@if (!last) {، } }</span>
        </div>
      }

      <h3 class="sub-title">{{ 'platform.settings.billing.testTitle' | transloco }}</h3>
      <p class="muted">{{ 'platform.settings.billing.testHint' | transloco }}</p>
      <div class="chips" [attr.data-testid]="TID.settingsField('billing.testTenantIds')">
        @for (t of tenants(); track t.id) {
          <span tuiChip size="s" class="chip">
            <bdi>{{ t.display }}</bdi>
            @if (canEditTests()) {
              <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="remove(t.id)">{{ 'common.remove' | transloco }}</button>
            }
          </span>
        } @empty { <span class="muted">{{ 'platform.settings.billing.noTests' | transloco }}</span> }
      </div>
      @if (canEditTests()) {
        <ecms-m2o-autocomplete class="adder" [formControl]="adder" model="tenant" [domain]="pickDomain()" [label]="'platform.settings.billing.addTest' | transloco"
                               [testId]="TID.settingsField('billing.addTest')" (picked)="add($event)" />
      } @else {
        <p class="small"><tui-icon icon="@tui.lock" />{{ 'platform.settings.billing.ownerOnly' | transloco }}</p>
      }

      <hr class="divider" />
      <!-- cart payments (W2): «طريقة دفع المراكز», the billing.mode switch (its own PUT, confirmed; B4's rules) -->
      <ecms-billing-mode-switch [res]="res" [canEdit]="canEdit() && !res.missing()" [locked]="dirty()" />

      <hr class="divider" />
      <div class="links">
        <a class="small" [routerLink]="['/settings', 'integrations']" [attr.data-testid]="TID.readiness + '-link'"><tui-icon icon="@tui.list-checks" />{{ 'platform.settings.billing.readinessLink' | transloco }}</a>
        <a class="small" routerLink="/billing/invoices"><tui-icon icon="@tui.receipt-text" />{{ 'platform.settings.billing.openInvoices' | transloco }}</a>
      </div>
    </ecms-settings-section>
  `,
  styleUrl: './settings-sections.scss',
  styles: `
    .switch-row {
      display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
      input { flex: none; margin-block-start: 2px; }
    }
    .sw-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .sw-title { font-weight: 600; color: var(--ecms-text); }
    .sw-hint { color: var(--ecms-text-2); font-size: 13px; line-height: 1.5; }
    .notice { margin-block-start: var(--ecms-space-3); }
    .chips { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); margin-block: var(--ecms-space-3); align-items: center; }
    .chip { gap: 4px; }
    .adder { display: block; max-inline-size: 420px; }
    .links { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-5); }
    .small { display: inline-flex; align-items: center; gap: 6px; font: var(--ecms-font-caption); color: var(--ecms-text-3); margin-block-start: var(--ecms-space-3);
      tui-icon { font-size: 14px; } }
    a.small { color: var(--ecms-link); text-decoration: none; margin-block-start: 0; min-block-size: 32px; } a.small:hover { text-decoration: underline; }
  `,
})
export class PlatformBillingSection {
  protected readonly TID = ADMIN_TID;
  protected readonly res = settingResource('billing');
  private access = inject(PlatformAccess);
  private models = inject(ModelApi);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private adminApi = inject(AdminApi);

  protected readonly canEdit = computed(() => this.access.can('settings:platform'));
  /** the test centers are the platform owner's (B1's write rule; 403 owner_only otherwise) */
  protected readonly canEditTests = computed(() => this.canEdit() && this.access.role() === 'owner' && !this.res.missing());

  readonly enabled = new FormControl(false, { nonNullable: true });
  readonly adder = new FormControl<number | null>(null);
  /** the test centers being edited (id + name) */
  readonly tenants = signal<M2O[]>([]);
  private readonly enabledValue = signal(false);
  /** the items a refused save named (422 readiness_failed) */
  private readonly refusedItems = signal<SaasReadinessKey[]>([]);

  protected readonly dirty = computed(() => {
    const v = this.res.value();
    if (!v) return false;
    return this.enabledValue() !== v.enabled || !sameIds(this.tenants().map((t) => t.id), v.testTenantIds);
  });
  /** what keeps billing from being switched on: the refused save's items */
  protected readonly blockers = computed(() => this.refusedItems());
  protected readonly pickDomain = computed<Domain | null>(() => {
    const ids = this.tenants().map((t) => t.id);
    return ids.length ? (['id', 'not in', ids] as Domain) : null;
  });

  constructor() {
    this.enabled.valueChanges.subscribe((v) => this.enabledValue.set(v));
    effect(() => {
      const v = this.res.value();
      untracked(() => (v ? void this.reset() : undefined));
    });
    effect(() => (this.canEdit() && !this.res.missing() ? this.enabled.enable({ emitEvent: false }) : this.enabled.disable({ emitEvent: false })));
  }

  async reset(): Promise<void> {
    const v = this.res.value();
    if (!v) return;
    this.enabled.setValue(v.enabled);
    this.refusedItems.set([]);
    this.tenants.set(await this.names(v.testTenantIds));
  }

  /** the centers' names (tenant:read; the ids alone when the names cannot be read) */
  private async names(ids: readonly number[]): Promise<M2O[]> {
    if (!ids.length) return [];
    try {
      const r = await firstValueFrom(this.models.search<{ nameAr: string; slug: string }>('tenant', { domain: ['id', 'in', [...ids]], fields: ['nameAr', 'slug'], limit: ids.length }));
      const byId = new Map(r.records.map((t) => [t.id, `${t.nameAr} (${t.slug})`]));
      return ids.map((id) => ({ id, display: byId.get(id) ?? `#${id}` }));
    } catch {
      return ids.map((id) => ({ id, display: `#${id}` }));
    }
  }

  protected add(t: M2O | null): void {
    if (t && !this.tenants().some((x) => x.id === t.id)) this.tenants.update((list) => [...list, t]);
    this.adder.setValue(null);
  }

  protected remove(id: number): void {
    this.tenants.update((list) => list.filter((t) => t.id !== id));
  }

  async save(): Promise<void> {
    const v = this.res.value();
    if (!v) return;
    // `...v` keeps the keys this section does not edit (cart payments: `mode`, switched by B4's control)
    const next: PlatformSettings['billing'] = { ...v, enabled: this.enabled.value, testTenantIds: this.tenants().map((t) => t.id) };
    if (next.enabled && !v.enabled) {
      const ok = await this.confirm.ask({
        title: this.i18n.t('platform.settings.billing.confirmTitle'), message: this.i18n.t('platform.settings.billing.confirmMessage'),
        confirmText: this.i18n.t('platform.settings.billing.confirmOk'), icon: 'receipt-text',
      });
      if (!ok) return;
    }
    this.refusedItems.set([]);
    const saved = await this.saveRaw(next);
    if (saved) void this.reset();
  }

  /**
   * The PUT itself (not settingResource.save, which shows only the API's message): a 422 readiness_failed lists its
   * items under the switch, a 403 owner_only says who may change the test centers, a 409 reloads the stored value.
   */
  private async saveRaw(next: PlatformSettings['billing']): Promise<boolean> {
    if (this.res.missing()) {
      this.toast.info(this.i18n.t('platform.notAvailable'));
      return false;
    }
    this.res.saving.set(true);
    try {
      const dto = await firstValueFrom(this.adminApi.saveSetting('billing', next, this.res.version()));
      this.res.value.set(dto?.value ?? next);
      this.res.version.set(dto?.version ?? (this.res.version() ?? 0) + 1);
      this.res.updatedAt.set(dto?.updatedAt ?? new Date().toISOString());
      this.toast.success(this.i18n.t('common.saved'));
      return true;
    } catch (e) {
      const failed = readinessFailed(e);
      const status = (e as { status?: number }).status;
      const code = (e as { error?: Partial<ApiError> }).error?.code;
      if (failed.length) {
        this.refusedItems.set(failed);
        this.toast.error({ message: this.i18n.t('platform.billing.errors.readiness_failed') });
      } else if (code === 'owner_only') this.toast.error({ message: this.i18n.t('platform.settings.billing.ownerOnly') });
      else if (status === 409) {
        this.toast.error(e, 'platform.settings.conflict');
        await this.res.load();
      } else this.toast.error(e);
      return false;
    } finally {
      this.res.saving.set(false);
    }
  }
}

function sameIds(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && [...a].sort((x, y) => x - y).every((x, i) => x === [...b].sort((p, q) => p - q)[i]);
}
