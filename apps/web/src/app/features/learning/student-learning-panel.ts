import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiProgress } from '@taiga-ui/kit';
import { LRN_ACCESS_KIND_LABELS, LRN_TID, localizeDeviceLabel, type LrnCredentialIssued, type LrnLearnerSource, type LrnStudentTabDto } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, DeviceLabelPipe } from '../../core/i18n/pipes';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LearningApi } from './learning-api';
import { VideoApi } from './video-api';
import { learningAccess } from './learning-access';
import { ATTEMPT_STATUS_OPTIONS, CREDENTIAL_STATE_OPTIONS } from './learning-labels';
import { LEARNING_SCOPE } from './learning.scope';
import { LrnSlipStore, slipQr } from './lrn-slips';

/**
 * OWNER: L-W2. The student page's «التعلّم» tab (the form extension `learning`; docs/PHASE9-LMS-PLAN.md §9.1): the courses
 * open to the student with where access comes from and the progress, the online quiz attempts, the devices (P2's
 * protected video; reset by learning:manage) and «بيانات الدخول إلى التعلّم» — issue or reset the PIN (shown ONCE, with
 * its slip: the code, the PIN, the QR of the login link — never the PIN in the QR — and «طباعة»), or stop it. A teacher
 * sees only their own courses (the API's scope).
 */
@Component({
  selector: 'ecms-student-learning-panel',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader, TuiProgress, AppDatePipe, DeviceLabelPipe, StatusBadge],
  providers: [LEARNING_SCOPE],
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    h3 { margin: 0 0 var(--ecms-space-2); font: var(--ecms-font-heading); }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); padding-block: var(--ecms-space-2); border-block-end: 1px solid var(--ecms-border); }
    li:last-child { border-block-end: 0; }
    .grow { flex: 1 1 200px; min-inline-size: 0; font-weight: 500; }
    .prog { display: flex; align-items: center; gap: var(--ecms-space-2); inline-size: 160px; }
    .prog progress { flex: 1; }
    .sources { display: flex; flex-wrap: wrap; gap: 4px; }
    .muted { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .cred { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .slip { display: flex; flex-wrap: wrap; gap: var(--ecms-space-4); align-items: center; padding: var(--ecms-space-4); border: 2px dashed var(--ecms-border-strong); border-radius: var(--ecms-radius-m); }
    .slip img { inline-size: 132px; block-size: 132px; image-rendering: pixelated; }
    .slip dl { display: grid; grid-template-columns: max-content auto; gap: var(--ecms-space-1) var(--ecms-space-3); margin: 0; }
    .slip dt { color: var(--ecms-text-2); }
    .slip dd { margin: 0; font: 600 20px / 1.4 ui-monospace, Menlo, Consolas, monospace; letter-spacing: 0.08em; }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
  `,
  template: `
    <div class="stack" [attr.data-testid]="TID.studentTab.panel">
      @if (!tab()) {
        <tui-loader size="m" [attr.aria-label]="'common.loading' | transloco" />
      } @else {
        @if (tab()!.credential; as cred) {
          <section class="card stack" [attr.aria-labelledby]="'lrn-cred-h'">
            <h3 id="lrn-cred-h">{{ 'learning.studentTab.credential' | transloco }}</h3>
            <div class="cred">
              <ecms-status-badge [value]="cred.state" [options]="credOptions" [attr.data-testid]="TID.studentTab.credState" />
              @if (cred.issuedAt) { <span class="muted">{{ 'learning.studentTab.issuedAt' | transloco: { date: (cred.issuedAt | appDate: 'datetime') } }}</span> }
              @if (cred.lastUsedAt) { <span class="muted">{{ 'learning.studentTab.lastUsed' | transloco: { date: (cred.lastUsedAt | appDate: 'datetime') } }}</span> }
            </div>
            @if (issued(); as s) {
              <div class="slip" role="group" [attr.aria-label]="'learning.studentTab.slip' | transloco" [attr.data-testid]="TID.studentTab.slip">
                <img [src]="qr()" [alt]="'learning.studentTab.qrAlt' | transloco" />
                <dl>
                  <dt>{{ 'learning.studentTab.code' | transloco }}</dt><dd><bdi dir="ltr" [attr.data-testid]="TID.studentTab.slipCode">{{ s.code }}</bdi></dd>
                  <dt>{{ 'learning.studentTab.pin' | transloco }}</dt><dd><bdi dir="ltr" [attr.data-testid]="TID.studentTab.slipPin">{{ s.pin }}</bdi></dd>
                </dl>
                <p class="muted" style="flex-basis: 100%; margin: 0">{{ 'learning.studentTab.pinOnce' | transloco }}</p>
                <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.printer" (click)="print()" [attr.data-testid]="TID.studentTab.print">{{ 'common.print' | transloco }}</button>
              </div>
            }
            <div class="cred">
              <button tuiButton type="button" size="s" appearance="accent" iconStart="@tui.key-round" [loading]="busy()" (click)="issue()" [attr.data-testid]="TID.studentTab.issuePin">
                {{ (cred.state === 'none' ? 'learning.studentTab.issue' : 'learning.studentTab.reset') | transloco }}
              </button>
              @if (cred.state === 'active' || cred.state === 'locked') {
                <button tuiButton type="button" size="s" appearance="secondary-destructive" class="danger" [disabled]="busy()" (click)="disable()" [attr.data-testid]="TID.studentTab.disablePin">
                  {{ 'learning.studentTab.disable' | transloco }}
                </button>
              }
            </div>
          </section>
        }

        <section class="card">
          <h3>{{ 'learning.studentTab.courses' | transloco }}</h3>
          <ul>
            @for (c of tab()!.courses; track c.courseId) {
              <li>
                <span class="grow">{{ i18n.l(c.title) }}</span>
                <span class="sources">@for (s of c.sources; track s) { <span tuiBadge appearance="neutral" size="s">{{ sourceLabel(s) }}</span> }</span>
                <span class="prog"><progress tuiProgressBar size="s" max="100" [value]="c.progressPct" [attr.aria-label]="'learning.learners.progress' | transloco"></progress>{{ c.progressPct }}%</span>
                <span class="muted">{{ c.lastActivityAt ? (c.lastActivityAt | appDate) : ('learning.studentTab.noActivity' | transloco) }}</span>
              </li>
            } @empty { <li class="muted">{{ 'learning.studentTab.noCourses' | transloco }}</li> }
          </ul>
        </section>

        <section class="card">
          <h3>{{ 'learning.studentTab.attempts' | transloco }}</h3>
          <ul>
            @for (a of tab()!.attempts; track a.attemptId) {
              <li>
                <span class="grow">{{ i18n.l(a.quizTitle) }}</span>
                <ecms-status-badge [value]="a.status" [options]="attemptOptions" />
                @if (a.score !== null) { <span><bdi dir="ltr">{{ a.score }} / {{ a.maxScore }}</bdi></span> }
                <span class="muted">{{ a.submittedAt ? (a.submittedAt | appDate: 'datetime') : '—' }}</span>
              </li>
            } @empty { <li class="muted">{{ 'learning.studentTab.noAttempts' | transloco }}</li> }
          </ul>
        </section>

        @if (access().manage && tab()!.devices.length) {
          <section class="card">
            <h3>{{ 'learning.studentTab.devices' | transloco }}</h3>
            <ul>
              @for (d of tab()!.devices; track d.id) {
                <!-- Phase 9b (video-core): a released device is shown as such; one device can be released alone -->
                <li [class.muted]="d.released" data-testid="lrn-student-device"><tui-icon [icon]="d.kind === 'app' ? '@tui.smartphone' : '@tui.monitor'" /><span class="grow">{{ (d.label | deviceLabel) ?? ('learning.studentTab.device' | transloco) }}</span>
                  <span class="muted">{{ d.lastSeen | appDate: 'datetime' }}</span>
                  @if (d.released) { <span class="muted">{{ 'learning.video.deviceReleased' | transloco }}</span> }
                  @else { <button tuiButton type="button" size="xs" appearance="flat" (click)="releaseDevice(d.id, d.label)">{{ 'learning.video.releaseDevice' | transloco }}</button> }
                </li>
              }
            </ul>
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.rotate-ccw" (click)="resetDevices()">{{ 'learning.studentTab.resetDevices' | transloco }}</button>
          </section>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentLearningPanel {
  readonly recordId = input<number | null>(null);
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly videoApi = inject(VideoApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly slips = inject(LrnSlipStore);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  protected readonly access = computed(() => learningAccess(this.auth.user()));
  protected readonly credOptions = CREDENTIAL_STATE_OPTIONS;
  protected readonly attemptOptions = ATTEMPT_STATUS_OPTIONS;
  protected readonly tab = signal<LrnStudentTabDto | null>(null);
  protected readonly issued = signal<LrnCredentialIssued | null>(null);
  protected readonly qr = computed(() => (this.issued() ? slipQr(this.issued()!.loginUrl) : ''));
  protected readonly busy = signal(false);

  constructor() {
    effect(() => {
      const id = this.recordId();
      untracked(() => id && void this.load(id));
    });
  }

  private async load(id: number): Promise<void> {
    try {
      this.tab.set(await this.api.student(id));
    } catch (e) {
      this.toast.error(e);
      this.tab.set({ studentId: id, courses: [], attempts: [], devices: [], credential: null });
    }
  }

  protected sourceLabel(s: LrnLearnerSource): string {
    return this.i18n.l(LRN_ACCESS_KIND_LABELS[s as keyof typeof LRN_ACCESS_KIND_LABELS]);
  }

  protected async issue(): Promise<void> {
    const id = this.recordId();
    const state = this.tab()?.credential?.state;
    if (!id) return;
    if (state && state !== 'none' && !(await this.confirm.ask({ title: this.i18n.t('learning.studentTab.resetTitle'), message: this.i18n.t('learning.studentTab.resetMessage') }))) return;
    this.busy.set(true);
    try {
      const c = await this.api.issueCredential(id);
      this.issued.set(c);
      await this.load(id);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected async disable(): Promise<void> {
    const id = this.recordId();
    if (!id || !(await this.confirm.ask({ title: this.i18n.t('learning.studentTab.disableTitle'), message: this.i18n.t('learning.studentTab.disableMessage'), danger: true }))) return;
    this.busy.set(true);
    try {
      await this.api.disableCredential(id);
      this.issued.set(null);
      await this.load(id);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected async resetDevices(): Promise<void> {
    const id = this.recordId();
    if (!id || !(await this.confirm.ask({ title: this.i18n.t('learning.studentTab.resetDevices') }))) return;
    try {
      await this.api.resetDevices(id);
      await this.load(id);
    } catch (e) {
      this.toast.error(e);
    }
  }

  /** Phase 9b (video-core): «إلغاء الجهاز» — one device's slot freed (the student signs in there again to use it). */
  protected async releaseDevice(deviceId: number, label: string | null): Promise<void> {
    const id = this.recordId();
    if (!id || !(await this.confirm.ask({ title: this.i18n.t('learning.video.releaseDevice'), message: localizeDeviceLabel(label, this.i18n.lang()) ?? '' }))) return;
    try {
      await this.videoApi.releaseDevice(id, deviceId);
      await this.load(id);
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected print(): void {
    const s = this.issued();
    const id = this.recordId();
    if (!s || !id) return;
    this.slips.keep({ ...s, studentId: id, name: '' });
    void this.router.navigate(['/print/learning/credentials'], { queryParams: { ids: id } });
  }
}
