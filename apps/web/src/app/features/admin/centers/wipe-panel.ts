import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiStatus } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import type { TenantWipeDto, TenantWipeKind, TenantWipePreview } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { PlatformApi } from '../platform-api';
import { WipeDialog, type WipeDialogData } from './wipe.dialog';
import { WIPE_PERM, countRows, dumpLine, isLive, jobEnded, jobSteps, shouldPoll, wipeKinds } from './wipe-view';

/** How often the job panel asks for the jobs while one runs. */
const POLL_MS = 2000;

const STATE_APPEARANCE: Record<TenantWipeDto['state'], string> = { queued: 'info', running: 'info', done: 'positive', failed: 'negative' };
const STEP_ICON: Record<string, string> = { pending: 'circle', running: 'loader', done: 'circle-check', failed: 'circle-x' };

/**
 * The center page's «منطقة الخطر» (center-wipe.ts): «إعادة تهيئة» and «حذف المركز» for `tenant:wipe` (the platform owner)
 * when the center's status allows them (the preview's canReset / canDelete) and no job runs — each through WipeDialog —
 * and the newest wipe job of the center for every member who reads it: its steps, counts (the files the purge deleted
 * too), the safety copy's line («نسخة الأمان متاحة حتى …»), the failure, and «استكمال» of a job that failed after the
 * drop (`tenant:wipe`). The panel polls the jobs every 2 s while one runs and tells the page (`changed`) when a job
 * starts or ends, so the center's status and its preview are read again.
 */
@Component({
  selector: 'ecms-wipe-panel',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiStatus, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (job(); as j) {
      <section class="card" [attr.data-testid]="TID.wipeJob" [attr.data-state]="j.state" [attr.data-kind]="j.kind">
        <header class="section-header">
          <span class="section-icon"><tui-icon [icon]="j.kind === 'delete' ? '@tui.trash-2' : '@tui.rotate-ccw'" /></span>
          <div>
            <h2>{{ 'platform.wipe.job.' + j.kind | transloco }}</h2>
            <div class="hint">{{ 'platform.wipe.job.started' | transloco: { at: (j.createdAt | appDate: 'datetime') } }}</div>
          </div>
          <span tuiBadge tuiStatus size="m" class="state" [appearance]="stateAppearance[j.state]">{{ 'platform.wipe.state.' + j.state | transloco }}</span>
        </header>
        @if (j.reason) { <p class="reason"><b>{{ 'platform.wipe.reasonLabel' | transloco }}</b> <bdi>{{ j.reason }}</bdi></p> }
        <ol class="steps">
          @for (s of steps(); track s.step) {
            <li [class]="'st-' + s.state" [attr.data-testid]="TID.wipeStep(s.step)" [attr.data-state]="s.state">
              <tui-icon [icon]="'@tui.' + stepIcon[s.state]" [class.spin]="s.state === 'running'" />
              <span>{{ s.label | l }}</span>
            </li>
          }
        </ol>
        @if (counts().length) {
          <ul class="counts">
            @for (c of counts(); track c.key) { <li [attr.data-key]="c.key">{{ 'platform.wipe.counts.' + c.key | transloco: { n: (c.n | num) } }}</li> }
          </ul>
        }
        @if (dump(); as dl) {
          <p class="dump" [attr.data-testid]="TID.wipeDump" [attr.data-kind]="dl.kind">
            <tui-icon icon="@tui.archive" />
            @if (dl.kind === 'kept') { {{ 'platform.wipe.dumpUntil' | transloco: { at: (dl.until | appDate: 'datetime') } }} }
            @else { {{ 'platform.wipe.dumpDeleted' | transloco }} }
          </p>
        }
        @if (j.state === 'failed') {
          <div class="notice bad" role="alert">
            <tui-icon icon="@tui.circle-alert" />
            <div class="grow">
              <div class="strong">{{ (j.resumable ? 'platform.wipe.failedAfterDrop' : 'platform.wipe.failedRestored') | transloco }}</div>
              @if (j.error) { <span class="mono err" dir="auto">{{ j.error }}</span> }
            </div>
          </div>
          @if (j.resumable && canWipe()) {
            <div class="resume">
              <button tuiButton type="button" appearance="accent" size="m" iconStart="@tui.play" (click)="resume(j)" [loading]="resuming()"
                      [attr.data-testid]="TID.wipeResume">{{ 'platform.wipe.resume' | transloco }}</button>
            </div>
          }
        }
      </section>
    }

    @if (kinds().length) {
      <section class="card danger" [attr.data-testid]="TID.dangerZone">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.triangle-alert" /></span>
          <div>
            <h2>{{ 'platform.wipe.title' | transloco }}</h2>
            <div class="hint">{{ 'platform.wipe.hint' | transloco }}</div>
          </div>
        </header>
        <div class="actions-list">
          @for (k of kinds(); track k) {
            <div class="act">
              <div class="act-text">
                <span class="strong">{{ 'platform.wipe.' + k + '.action' | transloco }}</span>
                <small>{{ 'platform.wipe.' + k + '.summary' | transloco }}</small>
              </div>
              <button tuiButton type="button" size="m" appearance="secondary-destructive" [iconStart]="k === 'delete' ? '@tui.trash-2' : '@tui.rotate-ccw'"
                      (click)="open(k)" [attr.data-testid]="TID.wipeAction(k)">{{ 'platform.wipe.' + k + '.action' | transloco }}</button>
            </div>
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host { display: contents; }
    .danger { border: 1px solid var(--ecms-bad); }
    .danger .section-icon { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .state { margin-inline-start: auto; }
    .reason { margin: 0 0 var(--ecms-space-3); color: var(--ecms-text-2); overflow-wrap: anywhere; }
    .reason b { color: var(--ecms-text); font-weight: 600; }
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .steps li { display: flex; align-items: center; gap: var(--ecms-space-2); color: var(--ecms-text-3); }
    .steps li tui-icon { flex: none; font-size: 18px; }
    .steps .st-running { color: var(--ecms-text); font-weight: 600; }
    .steps .st-done { color: var(--ecms-text-2); }
    .steps .st-done tui-icon { color: var(--ecms-ok); }
    .steps .st-failed { color: var(--ecms-bad); font-weight: 600; }
    .spin { animation: wipe-spin 1.2s linear infinite; }
    @keyframes wipe-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
    .counts { list-style: none; margin: var(--ecms-space-3) 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .counts li { padding: 4px 10px; border-radius: var(--ecms-radius-pill); background: var(--ecms-surface-2); font: var(--ecms-font-caption);
      font-variant-numeric: tabular-nums; }
    .dump { display: flex; align-items: center; gap: var(--ecms-space-2); margin: var(--ecms-space-3) 0 0; color: var(--ecms-text-2); }
    .notice { margin-block-start: var(--ecms-space-3); }
    .grow { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .err { overflow-wrap: anywhere; font-size: 12px; }
    .resume { margin-block-start: var(--ecms-space-3); }
    .actions-list { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .act { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-3); }
    .act + .act { padding-block-start: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .act-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .act-text small { color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6; }
    .act [tuiButton] { flex: none; }
    @media (max-width: 599.98px) {
      .act { flex-direction: column; align-items: stretch; }
    }
  `,
})
export class WipePanel {
  readonly tenantId = input.required<number>();
  readonly slug = input.required<string>();
  readonly centerName = input('');
  /** the center's status (a change re-reads the jobs) */
  readonly status = input<string | null>(null);
  /** GET API.platform.tenantWipePreview (null while loading, or on an older API: nothing is offered then) */
  readonly preview = input<TenantWipePreview | null>(null);
  /** a job started or ended: the page reads the center and the preview again */
  readonly changed = output<void>();

  protected readonly TID = ADMIN_TID;
  protected readonly stateAppearance = STATE_APPEARANCE;
  protected readonly stepIcon = STEP_ICON;
  private api = inject(PlatformApi);
  private access = inject(PlatformAccess);
  private dialogs = inject(EcmsDialogs);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private destroyRef = inject(DestroyRef);
  private destroyed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** the newest load: an older one that answers later neither overwrites the jobs nor starts a second poll */
  private seq = 0;

  readonly jobs = signal<TenantWipeDto[]>([]);
  readonly resuming = signal(false);
  protected readonly canWipe = computed(() => this.access.can(WIPE_PERM));
  protected readonly job = computed(() => this.jobs()[0] ?? null);
  protected readonly kinds = computed(() => (isLive(this.job()) ? [] : wipeKinds(this.preview(), (p) => this.access.can(p))));
  protected readonly steps = computed(() => {
    const j = this.job();
    return j ? jobSteps(j) : [];
  });
  protected readonly counts = computed(() => countRows(this.job()?.counts));
  protected readonly dump = computed(() => {
    const j = this.job();
    return j ? dumpLine(j) : null;
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.stop();
    });
    effect(() => {
      const id = this.tenantId();
      this.status();
      this.preview();
      untracked(() => void this.load(id));
    });
  }

  /** Read the jobs; poll again in 2 s while the newest one runs. */
  async load(id = this.tenantId()): Promise<void> {
    this.stop();
    const seq = ++this.seq;
    const before = this.job();
    try {
      const jobs = await firstValueFrom(this.api.wipes(id));
      if (this.destroyed || seq !== this.seq) return;
      this.jobs.set(jobs);
    } catch {
      // an older API, or a member who may not read them: no panel
      if (!this.destroyed && seq === this.seq) this.jobs.set([]);
      return;
    }
    if (jobEnded(before, this.job())) this.changed.emit();
    if (shouldPoll(this.jobs()) && !this.destroyed) this.timer = setTimeout(() => void this.load(id), POLL_MS);
  }

  async open(kind: TenantWipeKind): Promise<void> {
    const preview = this.preview();
    if (!preview) return;
    const data: WipeDialogData = { tenantId: this.tenantId(), kind, slug: this.slug(), centerName: this.centerName(), preview };
    const job = await this.dialogs.open<TenantWipeDto, WipeDialogData>(WipeDialog, {
      data, label: this.i18n.t(`platform.wipe.${kind}.title`), size: 'm', destroyRef: this.destroyRef,
    });
    if (!job) return;
    this.toast.success(this.i18n.t(`platform.wipe.${kind}.started`));
    this.jobs.update((list) => [job, ...list.filter((j) => j.id !== job.id)]);
    this.changed.emit();
    void this.load();
  }

  async resume(job: TenantWipeDto): Promise<void> {
    if (this.resuming()) return;
    this.resuming.set(true);
    try {
      const next = await firstValueFrom(this.api.resumeWipe(this.tenantId(), job.id));
      this.jobs.update((list) => list.map((j) => (j.id === next.id ? next : j)));
      this.toast.success(this.i18n.t('platform.wipe.resumed'));
      this.changed.emit();
      void this.load();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.resuming.set(false);
    }
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
