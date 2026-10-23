import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiLabel, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiChip, TuiInputNumber, TuiSwitch } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { LRN_TID, TID, type Domain, type LearningPlatformSetting, type M2O } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelFor } from '../../../engine/form/label-for';
import { M2oAutocomplete } from '../../../shared/ui/m2o-autocomplete';
import { TimeInput } from '../../../shared/ui/time-input';
import { SettingsSection } from '../../settings/center/settings-section';
import { PlatformAccess } from '../platform-access';
import { learningLosses, sameIds } from './learning-availability';
import {
  VIDEO_MODES, sameVideo, sameWorkerForm, videoListing, videoLosses, videoModeOf, videoWithoutLearning, workerFromForm, workerToForm,
  type VideoMode, type WorkerForm,
} from './learning-video';
import { settingResource } from './setting-resource';

const VIDEO_ICON: Record<VideoMode, string> = { off: 'video-off', all: 'clapperboard', some: 'list-checks' };

/**
 * L-C1 + p9c — /admin/settings/learning «التعلّم» (platform_settings.learning, LearningPlatformSettingsSchema;
 * settings:platform), one card and one save:
 *  - which centers «التعلّم» EXISTS for — every center, or a chosen list (the pilot: demo). Availability does not turn
 *    it on: a listed center's owner still accepts «إشعار معالجة بيانات التعلّم» and turns it on in the center's own
 *    settings, and learners reach it only while the center's portal is open. Taking a center off closes «التعلّم» there
 *    at once (its courses and data stay) — asked first;
 *  - «الفيديو المحمي» (`video`): off, every center that has «التعلّم», or a chosen list; a chosen center without
 *    «التعلّم» is marked (it gets no video until it has «التعلّم»). Taking video away stops uploads and playback there
 *    at once, the live sessions end within a minute (the videos stay) — asked first (learning-video.ts videoLosses);
 *  - «معالجة الفيديو» (`worker`): the converter's pause, the night window (Africa/Cairo), the daytime share and the queue
 *    per center (the worker reads them within a minute).
 * Fields this section does not know are kept as stored. Labels: the `platform` scope.
 */
@Component({
  selector: 'ecms-platform-learning-section',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiChip, TuiError, TuiIcon, TuiInputNumber, TuiLabel, LabelFor, TuiRadio, TuiSwitch, TuiTextfield,
    SettingsSection, M2oAutocomplete, TimeInput,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="book-open-check" [title]="'platform.settings.sections.learning' | transloco" [hint]="'platform.settings.hints.learning' | transloco"
                           [savable]="canEdit() && !res.missing()" [dirty]="dirty()" [saving]="res.saving()" [saveTestId]="TID.admin.settingsSave"
                           (save)="save()" (discard)="reset()" [attr.data-testid]="LTID.section">
      <div class="notice explain"><tui-icon icon="@tui.info" /><span>{{ 'platform.settings.learning.explain' | transloco }}</span></div>

      <label class="switch-row" [class.on]="allValue()">
        <input tuiSwitch type="checkbox" [formControl]="all" [attr.data-testid]="LTID.all" />
        <span class="sw-text">
          <span class="sw-title">{{ 'platform.settings.learning.all' | transloco }}</span>
          <span class="sw-hint">{{ (allValue() ? 'platform.settings.learning.allOn' : 'platform.settings.learning.allOff') | transloco }}</span>
        </span>
      </label>

      <h3 class="sub-title">{{ 'platform.settings.learning.listTitle' | transloco }}</h3>
      <p class="muted">{{ (allValue() ? 'platform.settings.learning.listIgnored' : 'platform.settings.learning.listHint') | transloco }}</p>
      <div class="chips" [class.ignored]="allValue()" [attr.data-testid]="LTID.tenants">
        @for (t of tenants(); track t.id) {
          <span tuiChip size="s" class="chip" [attr.data-tenant]="t.id">
            <bdi>{{ t.display }}</bdi>
            @if (canEdit()) {
              <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="remove(t.id)">{{ 'common.remove' | transloco }}</button>
            }
          </span>
        } @empty { <span class="muted">{{ 'platform.settings.learning.none' | transloco }}</span> }
      </div>
      @if (canEdit()) {
        <ecms-m2o-autocomplete class="adder" [formControl]="adder" model="tenant" [domain]="pickDomain()" [label]="'platform.settings.learning.add' | transloco"
                               [testId]="LTID.add" (picked)="add($event)" />
      }

      <!-- «الفيديو المحمي» -->
      <section class="block" aria-labelledby="lrn-console-video-title">
        <h3 class="sub-title block-title" id="lrn-console-video-title"><tui-icon icon="@tui.video" />{{ 'platform.settings.learning.videoTitle' | transloco }}</h3>
        <p class="muted">{{ 'platform.settings.learning.videoExplain' | transloco }}</p>
        <div class="modes" role="radiogroup" aria-labelledby="lrn-console-video-title">
          @for (m of videoModes; track m) {
            <label class="mode" [class.on]="videoModeValue() === m">
              <input tuiRadio type="radio" [formControl]="videoMode" [value]="m" [attr.data-testid]="VTID.mode(m)" />
              <tui-icon [icon]="'@tui.' + videoIcon[m]" class="mode-ico" />
              <span class="mode-text">
                <span class="mode-title">{{ 'platform.settings.learning.videoModes.' + m | transloco }}</span>
                <span class="mode-hint">{{ 'platform.settings.learning.videoModeHints.' + m | transloco }}</span>
              </span>
            </label>
          }
        </div>
        @if (videoModeValue() === 'all' && !learningAny()) {
          <div class="notice warn after-modes"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'platform.settings.learning.videoAllNoLearning' | transloco }}</span></div>
        }
        @if (videoModeValue() !== 'off') {
          <p class="muted list-hint">{{ (videoModeValue() === 'all' ? 'platform.settings.learning.videoListIgnored' : 'platform.settings.learning.videoListHint') | transloco }}</p>
          <div class="chips" [class.ignored]="videoModeValue() === 'all'" [attr.data-testid]="VTID.tenants">
            @for (t of videoTenants(); track t.id) {
              <span tuiChip size="s" class="chip" [class.no-learning]="noLearning().has(t.id)" [attr.data-tenant]="t.id" [attr.data-no-learning]="noLearning().has(t.id) || null">
                @if (noLearning().has(t.id)) {
                  <tui-icon icon="@tui.triangle-alert" class="chip-warn" role="img" [attr.aria-label]="'platform.settings.learning.videoNoLearningChip' | transloco" />
                }
                <bdi>{{ t.display }}</bdi>
                @if (canEdit()) {
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="removeVideo(t.id)">{{ 'common.remove' | transloco }}</button>
                }
              </span>
            } @empty { <span class="muted">{{ 'platform.settings.learning.videoNone' | transloco }}</span> }
          </div>
          @if (canEdit()) {
            <ecms-m2o-autocomplete class="adder" [formControl]="videoAdder" model="tenant" [domain]="videoPickDomain()"
                                   [label]="'platform.settings.learning.videoAdd' | transloco" [testId]="VTID.add" (picked)="addVideo($event)" />
          }
          @if (videoModeValue() === 'some' && noLearning().size) {
            <div class="notice warn after-list" [attr.data-testid]="VTID.noLearning">
              <tui-icon icon="@tui.triangle-alert" /><span>{{ 'platform.settings.learning.videoNoLearning' | transloco }}</span>
            </div>
          }
        }
      </section>

      <!-- «معالجة الفيديو» (the converter's controls) -->
      <section class="block" aria-labelledby="lrn-console-worker-title">
        <h3 class="sub-title block-title" id="lrn-console-worker-title"><tui-icon icon="@tui.cpu" />{{ 'platform.settings.learning.workerTitle' | transloco }}</h3>
        <p class="muted">{{ 'platform.settings.learning.workerExplain' | transloco }}</p>
        <form class="worker" [formGroup]="worker" (ngSubmit)="save()" novalidate>
          <label class="switch-row" [class.on]="workerValue().paused">
            <input tuiSwitch type="checkbox" formControlName="paused" [attr.data-testid]="VTID.paused" />
            <span class="sw-text">
              <span class="sw-title">{{ 'platform.settings.learning.paused' | transloco }}</span>
              <span class="sw-hint">{{ (workerValue().paused ? 'platform.settings.learning.pausedOn' : 'platform.settings.learning.pausedOff') | transloco }}</span>
            </span>
          </label>
          <fieldset class="window">
            <legend>{{ 'platform.settings.learning.window' | transloco }}</legend>
            <div class="form-grid">
              <ecms-time-input formControlName="from" defaultPeriod="pm" [label]="'platform.settings.learning.from' | transloco" [testId]="VTID.from" />
              <ecms-time-input formControlName="to" defaultPeriod="am" [label]="'platform.settings.learning.to' | transloco" [testId]="VTID.to" />
            </div>
            <small class="field-hint">{{ 'platform.settings.learning.windowHint' | transloco }}</small>
          </fieldset>
          <div class="form-grid">
            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ 'platform.settings.learning.duty' | transloco }}</label>
                <input tuiInputNumber formControlName="dutyPct" [min]="0" [max]="100" postfix=" %" [attr.data-testid]="VTID.duty" />
              </tui-textfield>
              <tui-error formControlName="dutyPct" />
              <small class="field-hint">{{ 'platform.settings.learning.dutyHint' | transloco }}</small>
            </div>
            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ 'platform.settings.learning.queue' | transloco }}</label>
                <input tuiInputNumber formControlName="maxQueued" [min]="1" [max]="100" [attr.data-testid]="VTID.queue" />
              </tui-textfield>
              <tui-error formControlName="maxQueued" />
              <small class="field-hint">{{ 'platform.settings.learning.queueHint' | transloco }}</small>
            </div>
          </div>
        </form>
      </section>
    </ecms-settings-section>
  `,
  styleUrl: './settings-sections.scss',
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
    .chip.no-learning { box-shadow: inset 0 0 0 1px var(--ecms-warn); }
    .chip-warn { flex: none; font-size: 14px; color: var(--ecms-warn); }
    .adder { display: block; max-inline-size: 420px; }

    .block { margin-block-start: var(--ecms-space-6); padding-block-start: var(--ecms-space-5); border-block-start: 1px solid var(--ecms-border); }
    .block-title { display: flex; align-items: center; gap: var(--ecms-space-2); margin-block-start: 0; tui-icon { font-size: 18px; color: var(--ecms-text-2); } }
    .block .modes { margin-block-start: var(--ecms-space-3); }
    .list-hint { margin-block-start: var(--ecms-space-4); }
    .after-modes { margin-block-start: var(--ecms-space-3); }
    .after-list { margin-block-start: var(--ecms-space-3); }
    .worker { display: flex; flex-direction: column; gap: var(--ecms-space-4); margin-block-start: var(--ecms-space-3); }
    .window {
      display: flex; flex-direction: column; gap: var(--ecms-space-2); margin: 0; min-inline-size: 0;
      padding: var(--ecms-space-3) var(--ecms-space-4) var(--ecms-space-4); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
    }
    legend { padding-inline: 6px; font-weight: 600; color: var(--ecms-text); }
  `,
})
export class PlatformLearningSection {
  protected readonly TID = TID;
  protected readonly LTID = LRN_TID.console.settings;
  protected readonly VTID = LRN_TID.console.video;
  protected readonly videoModes = VIDEO_MODES;
  protected readonly videoIcon = VIDEO_ICON;
  protected readonly res = settingResource('learning');
  private access = inject(PlatformAccess);
  private models = inject(ModelApi);
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);

  protected readonly canEdit = computed(() => this.access.can('settings:platform'));

  /* ------------------------------------------------------------------ «التعلّم» availability */

  readonly all = new FormControl(false, { nonNullable: true });
  readonly adder = new FormControl<number | null>(null);
  readonly tenants = signal<M2O[]>([]);
  protected readonly allValue = signal(false);
  /** «التعلّم» reaches at least one center (as the form stands) */
  protected readonly learningAny = computed(() => this.allValue() || this.tenants().length > 0);
  protected readonly pickDomain = computed<Domain | null>(() => notIn(this.tenants()));

  /* ------------------------------------------------------------------ «الفيديو المحمي» */

  readonly videoMode = new FormControl<VideoMode>('off', { nonNullable: true });
  readonly videoAdder = new FormControl<number | null>(null);
  readonly videoTenants = signal<M2O[]>([]);
  protected readonly videoModeValue = signal<VideoMode>('off');
  protected readonly videoPickDomain = computed<Domain | null>(() => notIn(this.videoTenants()));
  /** «مراكز محددة»: the chosen video centers without «التعلّم» as the form stands (marked; they get no video) */
  protected readonly noLearning = computed(() => new Set(this.videoModeValue() !== 'some' ? [] : videoWithoutLearning(
    { allCenters: this.allValue(), tenantIds: this.tenants().map((t) => t.id) }, this.videoTenants().map((t) => t.id),
  )));

  /* ------------------------------------------------------------------ «معالجة الفيديو» */

  readonly worker = new FormGroup({
    paused: new FormControl(false, { nonNullable: true }),
    from: new FormControl<string | null>(null, { validators: [Validators.required] }),
    to: new FormControl<string | null>(null, { validators: [Validators.required] }),
    dutyPct: new FormControl<number | null>(null, { validators: [Validators.required, Validators.min(0), Validators.max(100)] }),
    maxQueued: new FormControl<number | null>(null, { validators: [Validators.required, Validators.min(1), Validators.max(100)] }),
  });
  protected readonly workerValue = signal<WorkerForm>(this.worker.getRawValue());

  protected readonly dirty = computed(() => {
    const v = this.res.value();
    if (!v) return false;
    return this.allValue() !== v.allCenters || !sameIds(this.tenants().map((t) => t.id), v.tenantIds)
      || !sameVideo(this.videoNext(), v.video) || !sameWorkerForm(this.workerValue(), workerToForm(v.worker));
  });

  constructor() {
    this.all.valueChanges.subscribe((v) => this.allValue.set(v));
    this.videoMode.valueChanges.subscribe((v) => this.videoModeValue.set(v));
    this.worker.valueChanges.subscribe(() => this.workerValue.set(this.worker.getRawValue()));
    effect(() => {
      const v = this.res.value();
      untracked(() => (v ? void this.reset() : undefined));
    });
    effect(() => {
      const on = this.canEdit() && !this.res.missing();
      for (const c of [this.all, this.videoMode, this.worker]) {
        if (on) c.enable({ emitEvent: false });
        else c.disable({ emitEvent: false });
      }
    });
  }

  /** the video listing as the form stands */
  private videoNext() {
    return videoListing(this.videoModeValue(), this.videoTenants().map((t) => t.id));
  }

  async reset(): Promise<void> {
    const v = this.res.value();
    if (!v) return;
    this.all.setValue(v.allCenters);
    this.videoMode.setValue(videoModeOf(v.video));
    this.worker.reset(workerToForm(v.worker));
    this.workerValue.set(this.worker.getRawValue());
    const named = await this.names([...new Set([...v.tenantIds, ...v.video.tenantIds])]);
    this.tenants.set(v.tenantIds.map((id) => named.get(id)!));
    this.videoTenants.set(v.video.tenantIds.map((id) => named.get(id)!));
  }

  /** the centers' names (tenant:read; the ids alone when the names cannot be read) */
  private async names(ids: readonly number[]): Promise<Map<number, M2O>> {
    const fallback = (id: number): M2O => ({ id, display: `#${id}` });
    if (!ids.length) return new Map();
    try {
      const r = await firstValueFrom(this.models.search<{ nameAr: string; slug: string }>('tenant', { domain: ['id', 'in', [...ids]], fields: ['nameAr', 'slug'], limit: ids.length }));
      const byId = new Map(r.records.map((t) => [t.id, `${t.nameAr} (${t.slug})`]));
      return new Map(ids.map((id) => [id, byId.has(id) ? { id, display: byId.get(id)! } : fallback(id)]));
    } catch {
      return new Map(ids.map((id) => [id, fallback(id)]));
    }
  }

  protected add(t: M2O | null): void {
    if (t && !this.tenants().some((x) => x.id === t.id)) this.tenants.update((list) => [...list, t]);
    this.adder.setValue(null);
  }

  protected remove(id: number): void {
    this.tenants.update((list) => list.filter((t) => t.id !== id));
  }

  protected addVideo(t: M2O | null): void {
    if (t && !this.videoTenants().some((x) => x.id === t.id)) this.videoTenants.update((list) => [...list, t]);
    this.videoAdder.setValue(null);
  }

  protected removeVideo(id: number): void {
    this.videoTenants.update((list) => list.filter((t) => t.id !== id));
  }

  async save(): Promise<void> {
    const v = this.res.value();
    if (!v) return;
    const worker = workerFromForm(this.worker.getRawValue(), v.worker);
    if (!worker) return this.worker.markAllAsTouched();
    // fields this section does not know stay as stored
    const next: LearningPlatformSetting = { ...v, allCenters: this.allValue(), tenantIds: this.tenants().map((t) => t.id), video: this.videoNext(), worker };
    const t = (k: string) => this.i18n.t(`platform.settings.learning.${k}`);
    const losses = learningLosses(v, next);
    if (next.allCenters && !v.allCenters) {
      if (!(await this.ask({ title: t('confirmAllTitle'), message: t('confirmAllMessage'), confirmText: t('confirmAll'), icon: 'book-open-check' }))) return;
    } else if (losses !== 'none') {
      const message = t(losses === 'all' ? 'confirmCloseAll' : 'confirmCloseSome');
      if (!(await this.ask({ title: t('confirmCloseTitle'), message, confirmText: t('confirmClose'), danger: true, icon: 'lock' }))) return;
    }
    const video = videoLosses(v, next);
    if (video !== 'none') {
      const message = t(video === 'off' ? 'confirmVideoOff' : video === 'all' ? 'confirmVideoAll' : 'confirmVideoSome');
      if (!(await this.ask({ title: t('confirmVideoTitle'), message, confirmText: t('confirmVideo'), danger: true, icon: 'video-off' }))) return;
    }
    if (await this.res.save(next)) void this.reset();
  }

  private ask(o: { title: string; message: string; confirmText: string; icon: string; danger?: boolean }): Promise<boolean> {
    return this.confirm.ask({ ...o, confirmTestId: 'learning-console-confirm' });
  }
}

const notIn = (list: readonly M2O[]): Domain | null => (list.length ? (['id', 'not in', list.map((t) => t.id)] as Domain) : null);
