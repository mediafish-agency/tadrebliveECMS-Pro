import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLabel, TuiLoader, TuiTextfield, TuiInput } from '@taiga-ui/core';
import { cairoToday, type LearningUsageResponse, type LearningUsageRow } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { PageHeader } from '../../../core/ui/page-header';
import { PLATFORM_SCOPE } from '../platform-api';
import { share } from './console-format';
import { LearningConsoleApi } from './learning-console-api';

/**
 * OWNER: video-core (Phase 9b, L-C2; docs/PHASE9-LMS-PLAN.md §9.4 «استهلاك التعلّم», §12.4). Per center and Cairo month:
 * the storage (the month's last snapshot), the ESTIMATED viewing traffic (the session's min(reported, groups × bitrate) —
 * to compare with the DigitalOcean invoice monthly), play hours, sessions, uploads and processing minutes — each against
 * its limit (the center's own, its plan's or the default), the CSV of the same rows.
 */
@Component({
  selector: 'ecms-admin-learning-usage-page',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield, PageHeader],
  providers: [PLATFORM_SCOPE],
  styles: `
    :host { display: block; }
    .bar { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); align-items: flex-end; }
    .bar tui-textfield { inline-size: 180px; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    li.card { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .name { font-weight: 600; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--ecms-space-3); }
    .m { display: flex; flex-direction: column; gap: 4px; }
    .m .k { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .m .v { font-variant-numeric: tabular-nums; }
    .m.over .v { color: var(--ecms-bad); }
    .note { display: flex; gap: 8px; align-items: center; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
  `,
  template: `
    <div class="page enter" data-testid="admin-learning-usage">
      <ecms-page-header [title]="'platform.learning.usage.title' | transloco" [subtitle]="'platform.learning.usage.subtitle' | transloco" />
      <div class="card bar">
        <tui-textfield>
          <label tuiLabel for="lrn-usage-month">{{ 'platform.learning.usage.month' | transloco }}</label>
          <input tuiInput id="lrn-usage-month" type="month" [ngModel]="month()" (ngModelChange)="month.set($event)" data-testid="admin-learning-usage-month" />
        </tui-textfield>
        <button tuiButton type="button" size="m" appearance="secondary" iconStart="@tui.download" (click)="csv()" data-testid="admin-learning-usage-csv">{{ 'platform.learning.usage.csv' | transloco }}</button>
        <span class="note"><tui-icon icon="@tui.info" />{{ 'platform.learning.usage.estimated' | transloco }}</span>
      </div>
      @if (data() === null) {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (!data()!.rows.length) {
        <div class="card"><p class="note">{{ 'platform.learning.usage.empty' | transloco }}</p></div>
      } @else {
        <ul>
          @for (r of data()!.rows; track r.tenant.id) {
            <li class="card" data-testid="admin-learning-usage-row">
              <span class="name">{{ r.tenant.name }} <bdi dir="ltr" class="note">{{ r.tenant.slug }}</bdi></span>
              <div class="grid">
                <div class="m" [class.over]="r.storageBytes > r.storageLimit"><span class="k">{{ 'platform.learning.usage.storage' | transloco }}</span>
                  <bdi dir="ltr" class="v">{{ gb(r.storageBytes) }} / {{ gb(r.storageLimit) }} ({{ pct(r.storageBytes, r.storageLimit) }}%)</bdi></div>
                <div class="m" [class.over]="r.egressBytes > r.bandwidthLimit"><span class="k">{{ 'platform.learning.usage.egress' | transloco }}</span>
                  <bdi dir="ltr" class="v">{{ gb(r.egressBytes) }} / {{ gb(r.bandwidthLimit) }} ({{ pct(r.egressBytes, r.bandwidthLimit) }}%)</bdi></div>
                <div class="m"><span class="k">{{ 'platform.learning.usage.playHours' | transloco }}</span><bdi dir="ltr" class="v">{{ hours(r.playSeconds) }}</bdi></div>
                <div class="m"><span class="k">{{ 'platform.learning.usage.sessions' | transloco }}</span><bdi dir="ltr" class="v">{{ r.sessions }}</bdi></div>
                <div class="m"><span class="k">{{ 'platform.learning.usage.uploaded' | transloco }}</span><bdi dir="ltr" class="v">{{ gb(r.uploadedBytes) }}</bdi></div>
                <div class="m" [class.over]="r.transcodeSeconds / 60 > r.transcodeLimitMinutes"><span class="k">{{ 'platform.learning.usage.transcode' | transloco }}</span>
                  <bdi dir="ltr" class="v">{{ minutes(r) }} / {{ r.transcodeLimitMinutes }}</bdi></div>
              </div>
            </li>
          }
        </ul>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminLearningUsagePage {
  private readonly api = inject(LearningConsoleApi);
  private readonly toast = inject(Toast);
  protected readonly month = signal(cairoToday().slice(0, 7));
  protected readonly data = signal<LearningUsageResponse | null>(null);
  protected readonly pct = share;

  constructor() {
    effect(() => {
      const m = this.month();
      untracked(() => void this.load(m));
    });
  }

  private async load(month: string): Promise<void> {
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return;
    this.data.set(null);
    try {
      this.data.set(await this.api.usage(month));
    } catch (e) {
      this.data.set({ month, rows: [], estimated: true });
      this.toast.error(e);
    }
  }

  protected gb(b: number): string {
    return `${(b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 2)} GB`;
  }

  protected hours(sec: number): string {
    return (sec / 3600).toFixed(1);
  }

  protected minutes(r: LearningUsageRow): number {
    return Math.ceil(r.transcodeSeconds / 60);
  }

  protected async csv(): Promise<void> {
    try {
      await this.api.usageCsv(this.month());
    } catch (e) {
      this.toast.error(e);
    }
  }
}
