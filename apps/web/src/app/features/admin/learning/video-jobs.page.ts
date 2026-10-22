import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
import type { LearningJobRow, LearningJobsResponse } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { PageHeader } from '../../../core/ui/page-header';
import { ConfirmService } from '../../../shared/ui/confirm-dialog';
import { KpiCard } from '../../../shared/ui/kpi-card';
import { PlatformAccess } from '../platform-access';
import { PLATFORM_SCOPE } from '../platform-api';
import { gb, hm } from './console-format';
import { LearningConsoleApi } from './learning-console-api';

/** A wait longer than this is «قائمة المعالجة طويلة» (the droplet signal, §5.10). */
const LONG_WAIT_SEC = 24 * 3600;

/**
 * OWNER: video-core (Phase 9b, L-C2; docs/PHASE9-LMS-PLAN.md §9.4 «معالجة الفيديو», §5.10). The transcoding worker as the
 * API last heard it (idle / working / paused and why / offline, its free disk and load), the job in hand (center, stage,
 * rendition, progress, paused and why, the active time), the queue in the worker's order with each ETA, the long-queue
 * warning (> 24 h: time for a droplet or the RAM / CPU upgrade), the last finished jobs with their reason, the throughput
 * (lecture hours a day) and the API's own p95 and memory. retry / cancel / prioritize for `tenant:provision`. Refreshed
 * every 30 s.
 */
@Component({
  selector: 'ecms-admin-video-jobs-page',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiLoader, TuiProgress, PageHeader, KpiCard, ...I18N_PIPES],
  providers: [PLATFORM_SCOPE],
  styles: `
    :host { display: block; }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--ecms-space-3); }
    @media (max-width: 1199.98px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    section.card { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    h2 { margin: 0; font: var(--ecms-font-title, 600 16px/1.4 inherit); }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-4); padding: var(--ecms-space-3); border: 1px solid var(--ecms-border);
      border-radius: var(--ecms-radius-m); }
    .who { flex: 1 1 220px; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .who .name { font-weight: 500; overflow-wrap: anywhere; }
    .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .bad { color: var(--ecms-bad); }
    .warn { color: var(--ecms-warn); }
    .acts { display: flex; flex-wrap: wrap; gap: var(--ecms-space-1); }
    progress { inline-size: min(100%, 260px); }
    .notice { display: flex; gap: 8px; align-items: center; }
  `,
  template: `
    <div class="page enter" data-testid="admin-learning-video">
      <ecms-page-header [title]="'platform.learning.video.title' | transloco" [subtitle]="'platform.learning.video.subtitle' | transloco">
        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'platform.learning.refresh' | transloco }}</button>
      </ecms-page-header>
      @if (!data()) {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else {
        @let d = data()!;
        @if (d.queueWaitSec !== null && d.queueWaitSec > longWait) {
          <div class="notice warn" role="alert" data-testid="admin-learning-long-queue"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'platform.learning.video.longQueue' | transloco: { h: hm(d.queueWaitSec) } }}</span></div>
        }
        <div class="kpis">
          <ecms-kpi-card [label]="'platform.learning.video.queued' | transloco" icon="list-ordered" [value]="d.queue.length" [hint]="'platform.learning.video.wait' | transloco: { h: hm(d.queueWaitSec) }" />
          <ecms-kpi-card [label]="'platform.learning.video.throughput' | transloco" icon="gauge" [value]="d.throughput.lectureHoursPerDay ?? '—'" [hint]="'platform.learning.video.throughputHint' | transloco" />
          <ecms-kpi-card [label]="'platform.learning.video.p95' | transloco" icon="activity" [tone]="d.api.p95Ms > 300 ? 'warn' : 'primary'" [value]="d.api.p95Ms + ' ms'" [hint]="'platform.learning.video.p95Hint' | transloco" />
          <ecms-kpi-card [label]="'platform.learning.video.memory' | transloco" icon="memory-stick" [value]="mb(d.api.rssBytes)" [hint]="d.api.memMaxBytes ? ('platform.learning.video.memMax' | transloco: { max: mb(d.api.memMaxBytes) }) : ''" />
        </div>

        <section class="card" data-testid="admin-learning-workers">
          <h2>{{ 'platform.learning.video.workers' | transloco }}</h2>
          @if (!d.workers.length) { <p class="meta">{{ 'platform.learning.video.noWorker' | transloco }}</p> }
          <ul>
            @for (w of d.workers; track w.workerId) {
              <li>
                <span class="who"><span class="name"><bdi dir="ltr">{{ w.workerId }}</bdi> · <bdi dir="ltr">{{ w.version }}</bdi></span>
                  <span class="meta">{{ 'platform.learning.video.lastSeen' | transloco: { at: (w.lastSeenAt | appDate: 'datetime') } }}
                    @if (w.capacity; as c) { · {{ 'platform.learning.video.freeDisk' | transloco: { gb: gb(c.freeDiskBytes) } }} · {{ 'platform.learning.video.load' | transloco: { n: c.load1 } }} }</span></span>
                <span [class.bad]="w.state === 'offline'" [class.warn]="w.state === 'paused'">{{ 'platform.learning.video.state.' + w.state | transloco }}
                  @if (w.pauseReason) { · {{ w.pauseReason }} }</span>
              </li>
            }
          </ul>
        </section>

        <section class="card" data-testid="admin-learning-current">
          <h2>{{ 'platform.learning.video.current' | transloco }}</h2>
          @if (!d.current.length) { <p class="meta">{{ 'platform.learning.video.idle' | transloco }}</p> }
          <ul>
            @for (j of d.current; track j.id) {
              <li>
                <span class="who"><span class="name">{{ j.tenant.name }}</span>
                  <span class="meta">#{{ j.id }} · {{ 'platform.learning.video.stage.' + (j.stage ?? 'download') | transloco }}@if (j.rendition) { · <bdi dir="ltr">{{ j.rendition }}</bdi> }
                    · {{ 'platform.learning.video.active' | transloco: { h: hm(j.activeSec) } }} · {{ 'platform.learning.video.eta' | transloco: { h: hm(j.etaSec) } }}</span>
                  @if (j.paused) { <span class="meta warn">{{ 'platform.learning.video.paused' | transloco: { why: j.pauseReason ?? '' } }}</span> }
                  <progress tuiProgressBar size="s" max="100" [value]="pct(j.progress)" [attr.aria-label]="'platform.learning.video.progress' | transloco"></progress>
                </span>
                @if (canAct()) { <span class="acts"><button tuiButton type="button" size="s" appearance="flat" (click)="act(j, 'cancel')">{{ 'platform.learning.video.cancel' | transloco }}</button></span> }
              </li>
            }
          </ul>
        </section>

        <section class="card" data-testid="admin-learning-queue">
          <h2>{{ 'platform.learning.video.queue' | transloco }}</h2>
          @if (!d.queue.length) { <p class="meta">{{ 'platform.learning.video.emptyQueue' | transloco }}</p> }
          <ul>
            @for (j of d.queue; track j.id; let i = $index) {
              <li>
                <span class="who"><span class="name">{{ i + 1 }}. {{ j.tenant.name }}</span>
                  <span class="meta">#{{ j.id }} · {{ gb(j.srcBytes) }} · {{ 'platform.learning.video.eta' | transloco: { h: hm(j.etaSec) } }}@if (j.priority > 0) { · {{ 'platform.learning.video.first' | transloco }} }
                    @if (j.attempt > 0) { · {{ 'platform.learning.video.attempt' | transloco: { n: j.attempt + 1 } }} }</span></span>
                @if (canAct()) {
                  <span class="acts">
                    @if (j.priority === 0) { <button tuiButton type="button" size="s" appearance="flat" (click)="act(j, 'prioritize')">{{ 'platform.learning.video.prioritize' | transloco }}</button> }
                    <button tuiButton type="button" size="s" appearance="flat" (click)="act(j, 'cancel')">{{ 'platform.learning.video.cancel' | transloco }}</button>
                  </span>
                }
              </li>
            }
          </ul>
        </section>

        <section class="card" data-testid="admin-learning-finished">
          <h2>{{ 'platform.learning.video.finished' | transloco }}</h2>
          @if (!d.finished.length) { <p class="meta">{{ 'platform.learning.video.noneFinished' | transloco }}</p> }
          <ul>
            @for (j of d.finished; track j.id) {
              <li>
                <span class="who"><span class="name">{{ j.tenant.name }}</span>
                  <span class="meta">#{{ j.id }} · @if (j.finishedAt) { {{ j.finishedAt | appDate: 'datetime' }} · }{{ 'platform.learning.video.active' | transloco: { h: hm(j.activeSec) } }}</span>
                  @if (j.status === 'failed' && j.lastError) { <span class="meta bad"><bdi dir="ltr">{{ j.lastError }}</bdi></span> }</span>
                <span [class.bad]="j.status === 'failed'">{{ 'platform.learning.video.status.' + j.status | transloco }}</span>
                @if (canAct() && (j.status === 'failed' || j.status === 'cancelled')) {
                  <span class="acts"><button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.refresh-cw" (click)="act(j, 'retry')">{{ 'platform.learning.video.retry' | transloco }}</button></span>
                }
              </li>
            }
          </ul>
        </section>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminVideoJobsPage {
  private readonly api = inject(LearningConsoleApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly i18n = inject(I18nService);
  private readonly access = inject(PlatformAccess);
  protected readonly data = signal<LearningJobsResponse | null>(null);
  protected readonly canAct = computed(() => this.access.canAny('tenant:provision'));
  protected readonly longWait = LONG_WAIT_SEC;
  protected readonly hm = hm;
  protected readonly gb = gb;

  constructor() {
    void this.load();
    const t = setInterval(() => void this.load(), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(t));
  }

  protected async load(): Promise<void> {
    try {
      this.data.set(await this.api.jobs());
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected pct(p: number | null): number {
    return Math.round((p ?? 0) * 100);
  }

  protected mb(b: number): string {
    return `${Math.round(b / 1024 / 1024)} MB`;
  }

  protected async act(j: LearningJobRow, action: 'retry' | 'cancel' | 'prioritize'): Promise<void> {
    if (action === 'cancel' && !(await this.confirm.ask({ title: this.i18n.t('platform.learning.video.cancelTitle'), message: j.tenant.name, danger: true, icon: 'circle-stop' }))) return;
    try {
      await this.api.action(j.id, action);
      await this.load();
    } catch (e) {
      this.toast.error(e);
    }
  }
}
