import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiChip, TuiSwitch } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { TID, WA_TID, type Domain, type M2O, type WhatsappPlatformSetting } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { I18nService } from '../../core/i18n/i18n.service';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { PlatformAccess } from '../admin/platform-access';
import { settingResource } from '../admin/settings/setting-resource';
import { sameIds } from '../portal-admin/console-portal.model';
import { SettingsSection } from '../settings/center/settings-section';
import { waAvailabilityLosses } from './console-whatsapp.model';

/**
 * OWNER: W1 (Phase 5). /admin/settings/whatsapp «واتساب للأعمال» (platform_settings.whatsapp, WhatsappPlatformSetting;
 * settings:platform): which centers may connect their own WhatsApp Business number — every center, or a chosen list
 * (the pilot: demo first). Availability switches nothing on: a listed center still connects its number, its owner
 * accepts the processor notice, and it is enabled in the center's settings. Taking a center off the list (or «جميع
 * المراكز» off) sends it back to wa.me links and the central codes at once — asked first. Labels: the `platform` scope.
 */
@Component({
  selector: 'ecms-platform-whatsapp-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiChip, TuiIcon, TuiSwitch, SettingsSection, M2oAutocomplete],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="message-circle-more" [title]="'platform.settings.sections.whatsapp' | transloco" [hint]="'platform.settings.hints.whatsapp' | transloco"
                           [savable]="canEdit() && !res.missing()" [dirty]="dirty()" [saving]="res.saving()" [saveTestId]="TID.admin.settingsSave"
                           (save)="save()" (discard)="reset()" [attr.data-testid]="WA_TID.consoleSection">
      <div class="notice explain"><tui-icon icon="@tui.info" /><span>{{ 'platform.settings.whatsapp.explain' | transloco }}</span></div>

      <label class="switch-row" [class.on]="allValue()">
        <input tuiSwitch type="checkbox" [formControl]="all" [attr.data-testid]="WA_TID.consoleAll" />
        <span class="sw-text">
          <span class="sw-title">{{ 'platform.settings.whatsapp.all' | transloco }}</span>
          <span class="sw-hint">{{ (allValue() ? 'platform.settings.whatsapp.allOn' : 'platform.settings.whatsapp.allOff') | transloco }}</span>
        </span>
      </label>

      <h3 class="sub-title">{{ 'platform.settings.whatsapp.listTitle' | transloco }}</h3>
      <p class="muted">{{ (allValue() ? 'platform.settings.whatsapp.listIgnored' : 'platform.settings.whatsapp.listHint') | transloco }}</p>
      <div class="chips" [class.ignored]="allValue()" [attr.data-testid]="WA_TID.consoleTenants">
        @for (t of tenants(); track t.id) {
          <span tuiChip size="s" class="chip" [attr.data-tenant]="t.id">
            <bdi>{{ t.display }}</bdi>
            @if (canEdit()) {
              <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="remove(t.id)">{{ 'common.remove' | transloco }}</button>
            }
          </span>
        } @empty { <span class="muted">{{ 'platform.settings.whatsapp.none' | transloco }}</span> }
      </div>
      @if (canEdit()) {
        <ecms-m2o-autocomplete class="adder" [formControl]="adder" model="tenant" [domain]="pickDomain()" [label]="'platform.settings.whatsapp.add' | transloco"
                               [testId]="TID.admin.settingsField('whatsapp.addTenant')" (picked)="add($event)" />
      }
    </ecms-settings-section>
  `,
  styleUrl: '../admin/settings/settings-sections.scss',
  styles: `
    .explain { margin-block-end: var(--ecms-space-4); }
    .switch-row {
      display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
      input { flex: none; margin-block-start: 2px; }
    }
    .sw-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .sw-title { font-weight: 600; color: var(--ecms-text); }
    .sw-hint { color: var(--ecms-text-2); font-size: 13px; line-height: 1.5; }
    .sub-title { margin-block-start: var(--ecms-space-5); }
    .muted { margin: var(--ecms-space-1) 0 0; font: var(--ecms-font-caption); line-height: 1.6; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); margin-block: var(--ecms-space-3); align-items: center; }
    .chips.ignored .chip { opacity: .55; }
    .chip { gap: 4px; max-inline-size: 100%; bdi { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } }
    .adder { display: block; max-inline-size: 420px; }
  `,
})
export class PlatformWhatsappSection {
  protected readonly TID = TID;
  protected readonly WA_TID = WA_TID;
  protected readonly res = settingResource('whatsapp');
  private access = inject(PlatformAccess);
  private models = inject(ModelApi);
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);

  protected readonly canEdit = computed(() => this.access.can('settings:platform'));
  readonly all = new FormControl(false, { nonNullable: true });
  readonly adder = new FormControl<number | null>(null);
  /** the listed centers being edited (id + name) */
  readonly tenants = signal<M2O[]>([]);
  protected readonly allValue = signal(false);

  protected readonly dirty = computed(() => {
    const v = this.res.value();
    return !!v && (this.allValue() !== v.allCenters || !sameIds(this.tenants().map((t) => t.id), v.tenantIds));
  });
  protected readonly pickDomain = computed<Domain | null>(() => {
    const ids = this.tenants().map((t) => t.id);
    return ids.length ? (['id', 'not in', ids] as Domain) : null;
  });

  constructor() {
    this.all.valueChanges.subscribe((v) => this.allValue.set(v));
    effect(() => {
      const v = this.res.value();
      untracked(() => (v ? void this.reset() : undefined));
    });
    effect(() => (this.canEdit() && !this.res.missing() ? this.all.enable({ emitEvent: false }) : this.all.disable({ emitEvent: false })));
  }

  async reset(): Promise<void> {
    const v = this.res.value();
    if (!v) return;
    this.all.setValue(v.allCenters);
    this.tenants.set(await this.names(v.tenantIds));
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
    const next: WhatsappPlatformSetting = { allCenters: this.allValue(), tenantIds: this.tenants().map((t) => t.id) };
    const losses = waAvailabilityLosses(v, next);
    if (next.allCenters && !v.allCenters) {
      const ok = await this.confirm.ask({
        title: this.i18n.t('platform.settings.whatsapp.confirmAllTitle'), message: this.i18n.t('platform.settings.whatsapp.confirmAllMessage'),
        confirmText: this.i18n.t('platform.settings.whatsapp.confirmAll'), icon: 'message-circle-more', confirmTestId: 'wa-console-confirm',
      });
      if (!ok) return;
    } else if (losses !== 'none') {
      const ok = await this.confirm.ask({
        title: this.i18n.t('platform.settings.whatsapp.confirmCloseTitle'),
        message: this.i18n.t(losses === 'all' ? 'platform.settings.whatsapp.confirmCloseAll' : 'platform.settings.whatsapp.confirmCloseSome'),
        confirmText: this.i18n.t('platform.settings.whatsapp.confirmClose'), danger: true, icon: 'message-circle-off', confirmTestId: 'wa-console-confirm',
      });
      if (!ok) return;
    }
    if (await this.res.save(next)) void this.reset();
  }
}
