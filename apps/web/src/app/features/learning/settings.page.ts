import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiIcon, TuiLabel, TuiLoader, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputNumber, TuiSwitch } from '@taiga-ui/kit';
import {
  LEARNING_PROCESSOR_NOTICE, LRN_STUDENT_SIGN_IN, LRN_STUDENT_STATUSES, LRN_TID, renderPortalNotice,
  type LrnSettingsDto, type LrnSettingsValues, type LrnSettingsWrite, type LrnStudentSignIn, type LrnStudentStatus,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { LearningApi } from './learning-api';
import { LEARNING_SCOPE } from './learning.scope';
import { LRN_FORM_STYLES } from './ui/lrn-styles';
import { LrnVideoSettings } from './video-settings';

type Editable = Pick<LrnSettingsValues, 'enabled' | 'studentSignIn' | 'guardiansCanStudy' | 'allowedStatuses' | 'resultsToExams' | 'completionPct'>;
const KEYS: (keyof Editable)[] = ['enabled', 'studentSignIn', 'guardiansCanStudy', 'allowedStatuses', 'resultsToExams', 'completionPct'];
const pick = (s: LrnSettingsDto): Editable => ({
  enabled: s.enabled, studentSignIn: s.studentSignIn, guardiansCanStudy: s.guardiansCanStudy, allowedStatuses: [...s.allowedStatuses],
  resultsToExams: s.resultsToExams, completionPct: s.completionPct,
});

/** The PUT of what changed (pure). */
export function settingsWrite(saved: Editable, now: Editable): LrnSettingsWrite {
  const w: LrnSettingsWrite = {};
  for (const k of KEYS) if (JSON.stringify(saved[k]) !== JSON.stringify(now[k])) (w as Record<string, unknown>)[k] = now[k];
  return w;
}

/**
 * OWNER: L-W2. /learning/settings «إعدادات التعلّم» (learning:manage; docs/PHASE9-LMS-PLAN.md §9.1, D3): what learners need
 * before they see «التعلّم» — the portal open, and the OWNER's acceptance of «إشعار معالجة بيانات التعلّم» (its paragraphs
 * shown here) — then the switch; how students sign in (code and PIN, their own mobile, both or none), whether guardians
 * may study, which student statuses keep access, results to «الاختبارات», the completion share. Phase 9b (video-core):
 * the protected-video settings (devices, streams, the watermark, sources, native HLS, «جودة 1080p») in video-settings.ts,
 * while the platform lists the center for video.
 */
@Component({
  selector: 'ecms-learning-settings-page',
  imports: [FormsModule, RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCheckbox, TuiIcon, TuiInputNumber, TuiLabel, TuiLoader, TuiRadio, TuiSwitch, TuiTextfield, AppDatePipe, LrnVideoSettings],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .req { display: flex; gap: var(--ecms-space-3); align-items: flex-start; }
    .req.ok { color: var(--ecms-ok); }
    .req.no { color: var(--ecms-warn); }
    .req p { margin: 0; color: var(--ecms-text); }
    .notice-text { max-block-size: 320px; overflow-y: auto; padding: var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .notice-text p { margin-block: 0 0.6em; line-height: 1.7; }
    .checks { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3) var(--ecms-space-5); }
    form.card { gap: var(--ecms-space-5); }
    .form-actions { margin-block-start: 0; }
  `],
  template: `
    @if (!dto()) {
      <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
    } @else {
      <section class="card stack" [attr.data-testid]="TID.settings.page">
        <h2 class="lrn-title">{{ 'learning.settings.before' | transloco }}</h2>
        <div class="req" [class.ok]="dto()!.availability.portalOpen" [class.no]="!dto()!.availability.portalOpen">
          <tui-icon [icon]="dto()!.availability.portalOpen ? '@tui.circle-check' : '@tui.circle-alert'" />
          <div>
            <p>{{ (dto()!.availability.portalOpen ? 'learning.settings.portalOpen' : 'learning.settings.portalClosed') | transloco }}</p>
            @if (!dto()!.availability.portalOpen) { <a routerLink="/settings/center/portal">{{ 'learning.settings.portalLink' | transloco }}</a> }
          </div>
        </div>
        <div class="req" [class.ok]="accepted()" [class.no]="!accepted()">
          <tui-icon [icon]="accepted() ? '@tui.circle-check' : '@tui.circle-alert'" />
          <div class="stack">
            @if (accepted()) {
              <p>{{ 'learning.settings.noticeAccepted' | transloco: { date: (dto()!.availability.processorAddendum.acceptedAt | appDate) } }}</p>
            } @else {
              @if (noticeUpdated()) {
                <!-- Phase 9b (player-embeds): the owner accepted an earlier version; «التعلّم» stays on, a lesson from a platform other than YouTube waits for this one -->
                <p class="updated" [attr.data-testid]="'lrn-settings-notice-updated'"><strong>{{ 'learning.settings.noticeUpdatedBadge' | transloco }}</strong> {{ 'learning.settings.noticeUpdated' | transloco }}</p>
              } @else {
                <p>{{ 'learning.settings.noticeNeeded' | transloco }}</p>
              }
              <div class="notice-text" tabindex="0" role="region" [attr.aria-label]="i18n.l(notice.title)" [attr.data-testid]="TID.settings.notice">
                <p><strong>{{ i18n.l(notice.title) }}</strong></p>
                @for (p of noticeParagraphs(); track $index) { <p>{{ p }}</p> }
              </div>
              @if (isOwner()) {
                <div><button tuiButton type="button" size="m" appearance="accent" [loading]="accepting()" (click)="accept()" [attr.data-testid]="TID.settings.acceptNotice">{{ 'learning.settings.accept' | transloco }}</button></div>
              } @else {
                <p class="hint">{{ 'learning.settings.ownerOnly' | transloco }}</p>
              }
            }
          </div>
        </div>
      </section>

      <form ngNoForm class="card stack" (submit.prevent)="save()">
        <label class="lrn-toggle">
          <input tuiSwitch type="checkbox" [ngModel]="form().enabled" (ngModelChange)="patch({ enabled: !!$event })" [disabled]="!canEnable() && !form().enabled"
                 [attr.data-testid]="TID.settings.enable" />
          <span class="lrn-text"><span class="lrn-label strong">{{ 'learning.settings.enabled' | transloco }}</span>
            <span class="lrn-hint">{{ (canEnable() ? 'learning.settings.enabledHint' : 'learning.settings.enableBlocked') | transloco }}</span></span>
        </label>

        <fieldset class="lrn-set">
          <legend class="field-label">{{ 'learning.settings.signIn' | transloco }}</legend>
          <div class="lrn-choices" role="radiogroup" [attr.aria-label]="'learning.settings.signIn' | transloco" [attr.data-testid]="TID.settings.signInModes">
            @for (m of signInModes; track m) {
              <label class="lrn-choice" [class.on]="form().studentSignIn === m">
                <input tuiRadio type="radio" name="signin" [value]="m" [ngModel]="form().studentSignIn" (ngModelChange)="patch({ studentSignIn: $event })" [attr.data-testid]="TID.settings.signIn + '-' + m" />
                <span class="lrn-text"><span class="lrn-label">{{ 'learning.settings.signInModes.' + m | transloco }}</span>
                  <span class="lrn-hint">{{ 'learning.settings.signInHints.' + m | transloco }}</span></span>
              </label>
            }
          </div>
        </fieldset>

        <label class="lrn-toggle">
          <input tuiSwitch type="checkbox" [ngModel]="form().guardiansCanStudy" (ngModelChange)="patch({ guardiansCanStudy: !!$event })" />
          <span class="lrn-text"><span class="lrn-label">{{ 'learning.settings.guardiansCanStudy' | transloco }}</span>
            <span class="lrn-hint">{{ 'learning.settings.guardiansCanStudyHint' | transloco }}</span></span>
        </label>

        <fieldset class="lrn-set" [attr.data-testid]="TID.settings.statuses">
          <legend class="field-label">{{ 'learning.settings.statuses' | transloco }}</legend>
          <div class="checks">
            @for (s of statuses; track s) {
              <label class="lrn-toggle">
                <input tuiCheckbox type="checkbox" [ngModel]="form().allowedStatuses.includes(s)" (ngModelChange)="toggleStatus(s, $event)" />
                <span class="lrn-label">{{ 'learning.settings.statusNames.' + s | transloco }}</span>
              </label>
            }
          </div>
          @if (!form().allowedStatuses.length) { <p class="hint bad" role="alert">{{ 'learning.settings.statusesNeeded' | transloco }}</p> }
        </fieldset>

        <label class="lrn-toggle">
          <input tuiSwitch type="checkbox" [ngModel]="form().resultsToExams" (ngModelChange)="patch({ resultsToExams: !!$event })" />
          <span class="lrn-text"><span class="lrn-label">{{ 'learning.settings.resultsToExams' | transloco }}</span>
            <span class="lrn-hint">{{ 'learning.settings.resultsToExamsHint' | transloco }}</span></span>
        </label>

        <div class="form-grid">
        <div class="field">
          <tui-textfield>
            <label tuiLabel for="lrn-settings-completion">{{ 'learning.settings.completionPct' | transloco }}</label>
            <input tuiInputNumber id="lrn-settings-completion" [min]="50" [max]="100" postfix=" %" [ngModel]="form().completionPct" (ngModelChange)="patch({ completionPct: +$event || 90 })" />
          </tui-textfield>
          <small class="field-hint">{{ 'learning.settings.completionPctHint' | transloco }}</small>
        </div>
        </div>

        <div class="form-actions">
          <button tuiButton type="submit" appearance="accent" [loading]="busy()" [disabled]="!dirty() || !form().allowedStatuses.length" [attr.data-testid]="TID.settings.save">{{ 'common.save' | transloco }}</button>
        </div>
      </form>
      <!-- Phase 9b (video-core): protected video's settings, while the platform lists the center for video -->
      @if (dto()!.availability.video) { <ecms-lrn-video-settings [dto]="dto()!" (saved)="apply($event)" /> }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningSettingsPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly auth = inject(AuthService);
  private readonly ctx = inject(AppContext);
  protected readonly notice = LEARNING_PROCESSOR_NOTICE;
  protected readonly signInModes = LRN_STUDENT_SIGN_IN;
  protected readonly statuses = LRN_STUDENT_STATUSES;
  protected readonly dto = signal<LrnSettingsDto | null>(null);
  private readonly saved = signal<Editable | null>(null);
  protected readonly form = signal<Editable>({ enabled: false, studentSignIn: 'phone_code', guardiansCanStudy: false, allowedStatuses: ['active'], resultsToExams: true, completionPct: 90 });
  protected readonly busy = signal(false);
  protected readonly accepting = signal(false);

  protected readonly isOwner = computed(() => !!this.auth.user()?.isOwner);
  protected readonly accepted = computed(() => {
    const a = this.dto()?.availability.processorAddendum;
    return !!a && a.accepted === a.current;
  });
  /** an earlier version accepted, a newer one in force (Phase 9b: v2 names the outside video platforms) */
  protected readonly noticeUpdated = computed(() => {
    const a = this.dto()?.availability.processorAddendum;
    return !!a && a.accepted !== null && a.accepted < a.current;
  });
  protected readonly canEnable = computed(() => this.accepted() && !!this.dto()?.availability.portalOpen);
  protected readonly dirty = computed(() => { const s = this.saved(); return !!s && Object.keys(settingsWrite(s, this.form())).length > 0; });
  protected readonly noticeParagraphs = computed(() => renderPortalNotice(this.notice, this.i18n.lang(), this.i18n.l(this.ctx.displayName())));

  constructor() {
    this.api.settings().then((s) => this.apply(s), (e) => this.toast.error(e));
  }

  protected apply(s: LrnSettingsDto): void {
    this.dto.set(s);
    this.saved.set(pick(s));
    this.form.set(pick(s));
  }

  protected patch(p: Partial<Editable>): void {
    this.form.update((f) => ({ ...f, ...p }));
  }

  protected toggleStatus(s: LrnStudentStatus, on: boolean): void {
    const cur = this.form().allowedStatuses;
    this.patch({ allowedStatuses: on ? [...new Set([...cur, s])] : cur.filter((x) => x !== s) });
  }

  protected async accept(): Promise<void> {
    this.accepting.set(true);
    try {
      this.apply(await this.api.acceptNotice({ version: this.notice.version }));
      this.toast.success(this.i18n.t('learning.settings.noticeDone'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.accepting.set(false);
    }
  }

  protected async save(): Promise<void> {
    const s = this.saved();
    if (!s || this.busy()) return;
    this.busy.set(true);
    try {
      this.apply(await this.api.saveSettings(settingsWrite(s, this.form())));
      this.toast.success(this.i18n.t('learning.settings.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected signInLabel(m: LrnStudentSignIn): string {
    return this.i18n.t(`learning.settings.signInModes.${m}`);
  }
}
