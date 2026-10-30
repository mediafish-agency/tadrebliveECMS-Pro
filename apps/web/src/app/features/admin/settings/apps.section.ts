import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChip, TuiSwitch, TuiTextarea } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { APP_RELEASE_PLATFORMS, APP_WEB_TID, SEMVER_RE, TID, type AppsPlatformSetting, type Domain, type M2O, type MobilePlatform } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ModelApi } from '../../../core/api/model-api.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { LabelFor } from '../../../engine/form/label-for';
import { M2oAutocomplete } from '../../../shared/ui/m2o-autocomplete';
import { SettingsSection } from '../../settings/center/settings-section';
import { PlatformAccess } from '../platform-access';
import { sameIds } from './learning-availability';
import { appsLosses, releaseErrors, releaseFromForm, releaseToForm, sameRelease, type ReleaseFields, type ReleaseForm } from './apps-settings';
import { settingResource } from './setting-resource';

const RELEASE_FIELDS = ['latest', 'min', 'soft', 'storeUrl'] as const;
type ReleaseField = (typeof RELEASE_FIELDS)[number];

const platformGroup = () =>
  new FormGroup({
    latest: new FormControl('', { nonNullable: true }),
    min: new FormControl('', { nonNullable: true }),
    soft: new FormControl('', { nonNullable: true }),
    storeUrl: new FormControl('', { nonNullable: true }),
  });

/**
 * OWNER: P8-W (Phase 8, D12 + plan §2.10). /admin/settings/apps «تطبيق ECMS Pro» (settings:platform), two cards:
 *  - «إتاحة التطبيق» (platform setting `apps`): the centers the app works for — every center or a chosen list (the
 *    pilot) — push notifications, and the optional phone directory of «نسيت عنوان المركز؟» (OFF until the DPIA update
 *    and the owner's and the lawyer's yes). Taking centers off stops the app there at once (asked first);
 *  - «إصدارات التطبيق» (`app_release`): per platform the latest, the minimum (below it the app must be updated) and the
 *    soft threshold (below it the app suggests updating), the store link (https on play.google.com / apps.apple.com
 *    only) and the release notes. Each field is checked as the shared schema checks it (apps-settings.ts).
 * Labels: the `platform` scope (`platform.settings.apps.*`).
 */
@Component({
  selector: 'ecms-platform-apps-section',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiChip, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiSwitch, TuiTextarea, TuiTextfield,
    SettingsSection, M2oAutocomplete,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cards" [attr.data-testid]="ATID.section">
      <ecms-settings-section icon="tablet-smartphone" [title]="'platform.settings.apps.availabilityTitle' | transloco" [hint]="'platform.settings.hints.apps' | transloco"
                             [savable]="canEdit() && !apps.missing()" [dirty]="appsDirty()" [saving]="apps.saving()" [saveTestId]="ATID.save"
                             (save)="saveApps()" (discard)="resetApps()">
        <div class="notice explain"><tui-icon icon="@tui.info" /><span>{{ 'platform.settings.apps.explain' | transloco }}</span></div>

        <label class="switch-row" [class.on]="allValue()">
          <input tuiSwitch type="checkbox" [formControl]="all" [attr.data-testid]="ATID.mobileAll" />
          <span class="sw-text">
            <span class="sw-title">{{ 'platform.settings.apps.all' | transloco }}</span>
            <span class="sw-hint">{{ (allValue() ? 'platform.settings.apps.allOn' : 'platform.settings.apps.allOff') | transloco }}</span>
          </span>
        </label>

        <h3 class="sub-title">{{ 'platform.settings.apps.listTitle' | transloco }}</h3>
        <p class="muted">{{ (allValue() ? 'platform.settings.apps.listIgnored' : 'platform.settings.apps.listHint') | transloco }}</p>
        <div class="chips" [class.ignored]="allValue()" [attr.data-testid]="ATID.mobileCenters">
          @for (t of tenants(); track t.id) {
            <span tuiChip size="s" class="chip" [attr.data-tenant]="t.id">
              <bdi>{{ t.display }}</bdi>
              @if (canEdit()) {
                <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="remove(t.id)">{{ 'common.remove' | transloco }}</button>
              }
            </span>
          } @empty { <span class="muted">{{ 'platform.settings.apps.none' | transloco }}</span> }
        </div>
        @if (canEdit()) {
          <ecms-m2o-autocomplete class="adder" [formControl]="adder" model="tenant" [domain]="pickDomain()" [label]="'platform.settings.apps.add' | transloco"
                                 [testId]="ATID.add" (picked)="add($event)" />
        }

        <h3 class="sub-title">{{ 'platform.settings.apps.servicesTitle' | transloco }}</h3>
        <label class="switch-row" [class.on]="pushValue()">
          <input tuiSwitch type="checkbox" [formControl]="push" [attr.data-testid]="ATID.push" />
          <span class="sw-text">
            <span class="sw-title">{{ 'platform.settings.apps.push' | transloco }}</span>
            <span class="sw-hint">{{ 'platform.settings.apps.pushHint' | transloco }}</span>
          </span>
        </label>
        <label class="switch-row" [class.on]="directoryValue()">
          <input tuiSwitch type="checkbox" [formControl]="directory" [attr.data-testid]="ATID.directory" />
          <span class="sw-text">
            <span class="sw-title">{{ 'platform.settings.apps.directory' | transloco }}</span>
            <span class="sw-hint">{{ 'platform.settings.apps.directoryHint' | transloco }}</span>
          </span>
        </label>
      </ecms-settings-section>

      <ecms-settings-section icon="rocket" [title]="'platform.settings.apps.releaseTitle' | transloco" [hint]="'platform.settings.apps.releaseHint' | transloco"
                             [savable]="canEdit() && !release.missing()" [dirty]="releaseDirty()" [saving]="release.saving()" [saveTestId]="ATID.releaseSave"
                             (save)="saveRelease()" (discard)="resetRelease()">
        <form [formGroup]="releaseForm" (ngSubmit)="saveRelease()" novalidate>
          @for (p of platforms; track p) {
            <fieldset class="platform" [formGroupName]="p" [attr.data-testid]="ATID.release(p)">
              <legend><tui-icon icon="@tui.smartphone" /><span dir="ltr">{{ platformName(p) }}</span></legend>
              <div class="form-grid cols-3">
                @for (f of versionFields; track f) {
                  <div class="field">
                    <tui-textfield>
                      <label tuiLabel>{{ 'platform.settings.apps.' + f | transloco }}</label>
                      <input tuiInput [formControlName]="f" dir="ltr" class="ltr" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="1.0.0"
                             maxlength="11" [attr.data-testid]="ATID.release(p) + '-' + f" />
                    </tui-textfield>
                    @if (shown(p, f); as e) { <tui-error [error]="'platform.settings.apps.errors.' + e | transloco" /> }
                    @if (f !== 'latest') { <small class="field-hint">{{ 'platform.settings.apps.' + f + 'Hint' | transloco }}</small> }
                  </div>
                }
              </div>
              <div class="field">
                <tui-textfield>
                  <label tuiLabel>{{ 'platform.settings.apps.storeUrl' | transloco }}</label>
                  <input tuiInput formControlName="storeUrl" dir="ltr" class="ltr" inputmode="url" autocomplete="off" spellcheck="false" maxlength="300"
                         [placeholder]="storePlaceholder[p]" [attr.data-testid]="ATID.release(p) + '-storeUrl'" />
                </tui-textfield>
                @if (shown(p, 'storeUrl'); as e) { <tui-error [error]="'platform.settings.apps.errors.' + e | transloco" /> }
                <small class="field-hint">{{ 'platform.settings.apps.storeUrlHint.' + p | transloco }}</small>
              </div>
            </fieldset>
          }
          <div class="form-grid">
            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ 'platform.settings.apps.notesAr' | transloco }}</label>
                <textarea tuiTextarea formControlName="notesAr" [min]="2" [max]="5" maxlength="500" dir="rtl" lang="ar"
                          [attr.data-testid]="ATID.release('notes') + '-ar'"></textarea>
              </tui-textfield>
              @if (shown(null, 'notesAr'); as e) { <tui-error [error]="'platform.settings.apps.errors.' + e | transloco" /> }
            </div>
            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ 'platform.settings.apps.notesEn' | transloco }}</label>
                <textarea tuiTextarea formControlName="notesEn" [min]="2" [max]="5" maxlength="500" dir="ltr" lang="en"
                          [attr.data-testid]="ATID.release('notes') + '-en'"></textarea>
              </tui-textfield>
              @if (shown(null, 'notesEn'); as e) { <tui-error [error]="'platform.settings.apps.errors.' + e | transloco" /> }
            </div>
          </div>
          <small class="field-hint">{{ 'platform.settings.apps.notesHint' | transloco }}</small>
        </form>
      </ecms-settings-section>

      <ecms-settings-section icon="monitor" [title]="'platform.settings.apps.desktopTitle' | transloco" [hint]="'platform.settings.apps.desktopHint' | transloco"
                             [savable]="canEdit() && !desktop.missing()" [dirty]="desktopDirty()" [saving]="desktop.saving()" [saveTestId]="ATID.desktopSave"
                             (save)="saveDesktop()" (discard)="resetDesktop()">
        <div class="field desktop-min">
          <tui-textfield>
            <label tuiLabel>{{ 'platform.settings.apps.min' | transloco }}</label>
            <input tuiInput [formControl]="desktopMin" dir="ltr" class="ltr" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="0.3.0" maxlength="11"
                   [attr.data-testid]="ATID.desktopMin" />
          </tui-textfield>
          @if (desktopMinError()) { <tui-error [error]="'platform.settings.apps.errors.version' | transloco" /> }
          <small class="field-hint">{{ 'platform.settings.apps.desktopMinHint' | transloco }}</small>
        </div>
        <label class="switch-row" [class.on]="desktopLinksValue()">
          <input tuiSwitch type="checkbox" [formControl]="desktopLinks" [attr.data-testid]="ATID.desktopLinks" />
          <span class="sw-text">
            <span class="sw-title">{{ 'platform.settings.apps.desktopLinks' | transloco }}</span>
            <span class="sw-hint">{{ 'platform.settings.apps.desktopLinksHint' | transloco }}</span>
          </span>
        </label>
      </ecms-settings-section>
    </div>
  `,
  styleUrl: './settings-sections.scss',
  styles: `
    .cards { display: flex; flex-direction: column; gap: 12px; }
    .explain { margin-block-end: var(--ecms-space-4); }
    .switch-row {
      display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
      & + .switch-row { margin-block-start: var(--ecms-space-2); }
      input { flex: none; margin-block-start: 2px; }
    }
    .sw-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .sw-title { font-weight: 600; color: var(--ecms-text); }
    .sw-hint { color: var(--ecms-text-2); font-size: 13px; line-height: 1.5; }
    .sub-title { margin-block: var(--ecms-space-5) var(--ecms-space-2); }
    .muted { margin: var(--ecms-space-1) 0 0; font: var(--ecms-font-caption); line-height: 1.6; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); margin-block: var(--ecms-space-3); align-items: center; }
    .chips.ignored .chip { opacity: .55; }
    .chip { gap: 4px; max-inline-size: 100%; bdi { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } }
    .adder { display: block; max-inline-size: 420px; }
    .platform { display: flex; flex-direction: column; gap: var(--ecms-space-3); margin: 0; padding: var(--ecms-space-3) var(--ecms-space-4) var(--ecms-space-4);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); min-inline-size: 0; }
    legend { display: inline-flex; align-items: center; gap: 6px; padding-inline: 6px; font-weight: 600; tui-icon { font-size: 18px; color: var(--ecms-text-2); } }
    .ltr { text-align: start; }
    .desktop-min { max-inline-size: 320px; margin-block-end: var(--ecms-space-3); }
  `,
})
export class PlatformAppsSection {
  protected readonly TID = TID;
  protected readonly ATID = APP_WEB_TID.consoleApps;
  protected readonly platforms = APP_RELEASE_PLATFORMS;
  protected readonly versionFields = ['latest', 'min', 'soft'] as const;
  protected readonly storePlaceholder: Record<MobilePlatform, string> = {
    android: 'https://play.google.com/store/apps/details?id=…', ios: 'https://apps.apple.com/app/…',
  };
  protected readonly apps = settingResource('apps');
  protected readonly release = settingResource('app_release');
  protected readonly desktop = settingResource('desktop_release');
  private access = inject(PlatformAccess);
  private models = inject(ModelApi);
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);

  protected readonly canEdit = computed(() => this.access.can('settings:platform'));

  /* ------------------------------------------------------------------ availability (`apps`) */

  readonly all = new FormControl(false, { nonNullable: true });
  readonly push = new FormControl(false, { nonNullable: true });
  readonly directory = new FormControl(false, { nonNullable: true });
  readonly adder = new FormControl<number | null>(null);
  readonly tenants = signal<M2O[]>([]);
  protected readonly allValue = signal(false);
  protected readonly pushValue = signal(false);
  protected readonly directoryValue = signal(false);
  protected readonly appsDirty = computed(() => {
    const v = this.apps.value();
    return !!v && (this.allValue() !== v.mobile.allCenters || this.pushValue() !== v.push || this.directoryValue() !== v.directory
      || !sameIds(this.tenants().map((t) => t.id), v.mobile.tenantIds));
  });
  protected readonly pickDomain = computed<Domain | null>(() => {
    const ids = this.tenants().map((t) => t.id);
    return ids.length ? (['id', 'not in', ids] as Domain) : null;
  });

  /* ------------------------------------------------------------------ the desktop app (`desktop_release`) */

  readonly desktopMin = new FormControl('', { nonNullable: true });
  readonly desktopLinks = new FormControl(false, { nonNullable: true });
  protected readonly desktopMinValue = signal('');
  protected readonly desktopLinksValue = signal(false);
  protected readonly desktopMinError = computed(() => {
    const v = this.desktopMinValue().trim();
    return !!v && !SEMVER_RE.test(v);
  });
  protected readonly desktopDirty = computed(() => {
    const v = this.desktop.value();
    return !!v && ((v.min ?? '') !== this.desktopMinValue().trim() || v.downloads !== this.desktopLinksValue());
  });

  /* ------------------------------------------------------------------ versions (`app_release`) */

  readonly releaseForm = new FormGroup({
    android: platformGroup(),
    ios: platformGroup(),
    notesAr: new FormControl('', { nonNullable: true }),
    notesEn: new FormControl('', { nonNullable: true }),
  });
  private readonly releaseValue = signal<ReleaseForm>(this.releaseForm.getRawValue());
  private readonly releaseSaved = signal<ReleaseForm | null>(null);
  protected readonly releaseDirty = computed(() => {
    const saved = this.releaseSaved();
    return !!saved && !sameRelease(saved, this.releaseValue());
  });
  private readonly errors = computed(() => releaseErrors(this.releaseValue()));
  /** a field's error once it was changed (or a save was tried) */
  private readonly tried = signal(false);

  constructor() {
    this.all.valueChanges.subscribe((v) => this.allValue.set(v));
    this.push.valueChanges.subscribe((v) => this.pushValue.set(v));
    this.directory.valueChanges.subscribe((v) => this.directoryValue.set(v));
    this.releaseForm.valueChanges.subscribe(() => this.releaseValue.set(this.releaseForm.getRawValue()));
    this.desktopMin.valueChanges.subscribe((v) => this.desktopMinValue.set(v));
    this.desktopLinks.valueChanges.subscribe((v) => this.desktopLinksValue.set(v));
    effect(() => {
      const v = this.desktop.value();
      untracked(() => (v ? this.resetDesktop() : undefined));
    });
    effect(() => {
      const on = this.canEdit() && !this.desktop.missing();
      for (const c of [this.desktopMin, this.desktopLinks]) {
        if (on) c.enable({ emitEvent: false });
        else c.disable({ emitEvent: false });
      }
    });
    effect(() => {
      const v = this.apps.value();
      untracked(() => (v ? void this.resetApps() : undefined));
    });
    effect(() => {
      const v = this.release.value();
      untracked(() => (v ? this.resetRelease() : undefined));
    });
    effect(() => {
      const on = this.canEdit() && !this.apps.missing();
      for (const c of [this.all, this.push, this.directory]) {
        if (on) c.enable({ emitEvent: false });
        else c.disable({ emitEvent: false });
      }
    });
    effect(() => (this.canEdit() && !this.release.missing() ? this.releaseForm.enable({ emitEvent: false }) : this.releaseForm.disable({ emitEvent: false })));
  }

  protected platformName(p: MobilePlatform): string {
    return p === 'ios' ? 'iOS' : 'Android';
  }

  /** The error key of a field (`platform` null: the notes), shown once the field changed or a save was tried. */
  protected shown(platform: MobilePlatform | null, field: ReleaseField | 'notesAr' | 'notesEn'): string | null {
    const key = platform ? `${platform}.${field}` : field;
    const e = this.errors()[key];
    if (!e) return null;
    const control = platform ? this.releaseForm.controls[platform].controls[field as keyof ReleaseFields] : this.releaseForm.controls[field as 'notesAr' | 'notesEn'];
    return this.tried() || control.dirty ? e : null;
  }

  async resetApps(): Promise<void> {
    const v = this.apps.value();
    if (!v) return;
    this.all.setValue(v.mobile.allCenters);
    this.push.setValue(v.push);
    this.directory.setValue(v.directory);
    this.tenants.set(await this.names(v.mobile.tenantIds));
  }

  resetDesktop(): void {
    const v = this.desktop.value();
    if (!v) return;
    this.desktopMin.setValue(v.min ?? '');
    this.desktopLinks.setValue(v.downloads);
  }

  async saveDesktop(): Promise<void> {
    if (this.desktopMinError()) return;
    await this.desktop.save({ min: this.desktopMinValue().trim() || null, downloads: this.desktopLinksValue() });
  }

  resetRelease(): void {
    const v = this.release.value();
    if (!v) return;
    const f = releaseToForm(v);
    this.releaseForm.reset(f);
    this.releaseValue.set(this.releaseForm.getRawValue());
    this.releaseSaved.set(this.releaseForm.getRawValue());
    this.tried.set(false);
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

  async saveApps(): Promise<void> {
    const v = this.apps.value();
    if (!v) return;
    const next: AppsPlatformSetting = {
      mobile: { allCenters: this.allValue(), tenantIds: this.tenants().map((t) => t.id) }, push: this.pushValue(), directory: this.directoryValue(),
    };
    const t = (k: string) => this.i18n.t(`platform.settings.apps.${k}`);
    if (next.mobile.allCenters && !v.mobile.allCenters) {
      const ok = await this.confirm.ask({ title: t('confirmAllTitle'), message: t('confirmAllMessage'), confirmText: t('confirmAll'), icon: 'tablet-smartphone', confirmTestId: this.ATID.confirm });
      if (!ok) return;
    } else {
      const losses = appsLosses(v, next);
      if (losses !== 'none') {
        const ok = await this.confirm.ask({
          title: t('confirmCloseTitle'), message: t(losses === 'all' ? 'confirmCloseAll' : 'confirmCloseSome'), confirmText: t('confirmClose'),
          danger: true, icon: 'lock', confirmTestId: this.ATID.confirm,
        });
        if (!ok) return;
      }
    }
    if (next.directory && !v.directory) {
      const ok = await this.confirm.ask({ title: t('confirmDirectoryTitle'), message: t('confirmDirectoryMessage'), confirmText: t('confirmDirectory'), danger: true, icon: 'shield-alert', confirmTestId: this.ATID.confirm });
      if (!ok) return;
    }
    if (await this.apps.save(next)) void this.resetApps();
  }

  async saveRelease(): Promise<void> {
    this.tried.set(true);
    if (Object.keys(this.errors()).length) return;
    if (await this.release.save(releaseFromForm(this.releaseForm.getRawValue()))) this.resetRelease();
  }
}
