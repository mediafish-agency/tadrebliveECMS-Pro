import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputNumber, TuiSwitch } from '@taiga-ui/kit';
import { LRN_TID, LRN_WATERMARK_FIELDS, type LrnSettingsDto, type LrnWatermarkField } from '@ecms/shared';
import { videoSettingsForm, videoSettingsWrite, type VideoSettingsForm } from './video-model';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LearningApi } from './learning-api';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

/**
 * OWNER: video-core (Phase 9b; docs/PHASE9-LMS-PLAN.md §9.1 «إعدادات التعلّم», §6.4, §6.5, §6.8). learning:manage, while
 * protected video is on for the center: the devices per student (1–5), playbacks at a time (1–2), the watermark's lines
 * (first name, code, session code, time by default — never the phone unless chosen) and its opacity, how long sources are
 * kept, the iPhone fallback (native HLS), «جودة 1080p»; and the honest protection text the owner approved (§6.8).
 */
@Component({
  selector: 'ecms-lrn-video-settings',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCheckbox, TuiIcon, TuiInputNumber, TuiLabel, TuiSwitch, TuiTextfield],
  styles: [LRN_FORM_STYLES, `
    :host { display: block; }
    .checks { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3) var(--ecms-space-5); }
    .honest { display: flex; gap: var(--ecms-space-3); align-items: flex-start; padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .honest p { margin: 0; line-height: 1.7; }
    form.card { gap: var(--ecms-space-5); }
  `],
  template: `
    <form ngNoForm class="card stack" (submit.prevent)="save()" [attr.data-testid]="TID.settings.video">
      <h2 class="lrn-title">{{ 'learning.video.settings.title' | transloco }}</h2>
      <div class="honest" role="note"><tui-icon icon="@tui.shield" /><p>{{ 'learning.video.settings.honest' | transloco }}</p></div>
      <div class="form-grid">
        <div class="field">
          <tui-textfield>
            <label tuiLabel for="lrn-video-devices">{{ 'learning.video.settings.devices' | transloco }}</label>
            <input tuiInputNumber id="lrn-video-devices" [min]="1" [max]="5" [ngModel]="form().deviceLimit" (ngModelChange)="patch({ deviceLimit: +$event })" data-testid="lrn-video-devices" />
          </tui-textfield>
          <small class="field-hint">{{ 'learning.video.settings.devicesHint' | transloco }}</small>
        </div>
        <div class="field">
          <tui-textfield>
            <label tuiLabel for="lrn-video-streams">{{ 'learning.video.settings.streams' | transloco }}</label>
            <input tuiInputNumber id="lrn-video-streams" [min]="1" [max]="2" [ngModel]="form().concurrentStreams" (ngModelChange)="patch({ concurrentStreams: +$event })" />
          </tui-textfield>
          <small class="field-hint">{{ 'learning.video.settings.streamsHint' | transloco }}</small>
        </div>
        <div class="field">
          <tui-textfield>
            <label tuiLabel for="lrn-video-keep">{{ 'learning.video.settings.keep' | transloco }}</label>
            <input tuiInputNumber id="lrn-video-keep" [min]="0" [max]="365" [ngModel]="form().keepSourceDays" (ngModelChange)="patch({ keepSourceDays: +$event })" />
          </tui-textfield>
          <small class="field-hint">{{ 'learning.video.settings.keepHint' | transloco }}</small>
        </div>
        <div class="field">
          <tui-textfield>
            <label tuiLabel for="lrn-video-opacity">{{ 'learning.video.settings.opacity' | transloco }}</label>
            <input tuiInputNumber id="lrn-video-opacity" [min]="0.12" [max]="0.35" [step]="0.01" [ngModel]="form().opacity" (ngModelChange)="patch({ opacity: +$event })" />
          </tui-textfield>
          <small class="field-hint">{{ 'learning.video.settings.opacityHint' | transloco }}</small>
        </div>
      </div>
      <fieldset class="lrn-set">
        <legend class="field-label">{{ 'learning.video.settings.watermark' | transloco }}</legend>
        <div class="checks">
          @for (f of fields; track f) {
            <label class="lrn-toggle">
              <input tuiCheckbox type="checkbox" [ngModel]="form().fields.includes(f)" (ngModelChange)="toggle(f, $event)" [attr.data-testid]="'lrn-video-wm-' + f" />
              <span class="lrn-label">{{ 'learning.video.settings.fields.' + f | transloco }}</span>
            </label>
          }
        </div>
        @if (!form().fields.length) { <p class="hint bad" role="alert">{{ 'learning.video.settings.fieldsNeeded' | transloco }}</p> }
      </fieldset>
      <label class="lrn-toggle">
        <input tuiSwitch type="checkbox" [ngModel]="form().nativeHls" (ngModelChange)="patch({ nativeHls: !!$event })" />
        <span class="lrn-text"><span class="lrn-label">{{ 'learning.video.settings.nativeHls' | transloco }}</span>
          <span class="lrn-hint">{{ 'learning.video.settings.nativeHlsHint' | transloco }}</span></span>
      </label>
      <label class="lrn-toggle">
        <input tuiSwitch type="checkbox" [ngModel]="form().video1080p" (ngModelChange)="patch({ video1080p: !!$event })" data-testid="lrn-video-1080p" />
        <span class="lrn-text"><span class="lrn-label">{{ 'learning.video.settings.hd' | transloco }}</span>
          <span class="lrn-hint">{{ 'learning.video.settings.hdHint' | transloco }}</span></span>
      </label>
      <div class="form-actions">
        <button tuiButton type="submit" appearance="accent" [loading]="busy()" [disabled]="!dirty() || !form().fields.length" data-testid="lrn-video-settings-save">{{ 'common.save' | transloco }}</button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnVideoSettings {
  protected readonly TID = LRN_TID;
  readonly dto = input.required<LrnSettingsDto>();
  readonly saved = output<LrnSettingsDto>();
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly fields = LRN_WATERMARK_FIELDS;
  private readonly base = signal<VideoSettingsForm | null>(null);
  protected readonly form = signal<VideoSettingsForm>({ deviceLimit: 2, concurrentStreams: 1, fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18, keepSourceDays: 30, nativeHls: true, video1080p: false });
  protected readonly busy = signal(false);
  protected readonly dirty = computed(() => { const b = this.base(); return !!b && Object.keys(videoSettingsWrite(b, this.form())).length > 0; });

  constructor() {
    effect(() => {
      const f = videoSettingsForm(this.dto());
      untracked(() => {
        this.base.set(f);
        this.form.set(f);
      });
    });
  }

  protected patch(p: Partial<VideoSettingsForm>): void {
    this.form.update((f) => ({ ...f, ...p }));
  }

  protected toggle(f: LrnWatermarkField, on: boolean): void {
    const cur = this.form().fields;
    this.patch({ fields: on ? [...new Set([...cur, f])] : cur.filter((x) => x !== f) });
  }

  protected async save(): Promise<void> {
    const b = this.base();
    if (!b || this.busy()) return;
    this.busy.set(true);
    try {
      const s = await this.api.saveSettings(videoSettingsWrite(b, this.form()));
      this.saved.emit(s);
      this.toast.success(this.i18n.t('learning.settings.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
