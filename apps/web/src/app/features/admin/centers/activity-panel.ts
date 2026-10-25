import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { TenantActivityDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, NumPipe } from '../../../core/i18n/pipes';
import { isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE, PlatformApi, statusAppearance } from '../platform-api';
import { activationOption, activityCountRows, activityFirstRows } from './activity.model';

/**
 * A center's «النشاط» card (@ecms/shared sales.ts; GET API.platform.tenantActivity, tenant:read): did it really start
 * using ECMS Pro in its first days — the activation badge (the same words and colour as the centers list's), the counts
 * read hourly from its own database (students, groups, sessions with attendance, attendance marks, payments) and the
 * first student / group / attendance / payment. Before the first read (a center just created, or not active) it says so.
 * Hidden when the endpoint is not served (an older API).
 */
@Component({
  selector: 'ecms-activity-panel',
  imports: [TranslocoPipe, TuiBadge, TuiIcon, TuiStatus, AppDatePipe, NumPipe],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!missing()) {
      <section class="card" [attr.data-testid]="TID.activityPanel">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.activity" /></span>
          <div class="heads">
            <h2>{{ 'platform.activity.title' | transloco }}</h2>
            <div class="hint">{{ 'platform.activity.hint' | transloco }}</div>
          </div>
          @if (badge(); as b) {
            <div class="actions">
              <span tuiBadge tuiStatus size="m" [appearance]="appearance(b.color)" [attr.data-testid]="TID.activation" [attr.data-activation]="b.value">
                {{ i18n.l(b.label) }}
              </span>
            </div>
          }
        </header>
        @if (dto(); as d) {
          @if (d.metrics) {
            <dl class="kv">
              @for (r of counts(); track r.key) {
                <dt>{{ r.label | transloco }}</dt>
                <dd class="num" [attr.data-testid]="TID.activityRow(r.key)">{{ r.value | num }}</dd>
              }
            </dl>
            <h3 class="group">{{ 'platform.activity.firstsTitle' | transloco }}</h3>
            <dl class="kv">
              @for (r of firsts(); track r.key) {
                <dt>{{ r.label | transloco }}</dt>
                <dd [attr.data-testid]="TID.activityRow(r.key)">
                  @if (r.at) { <bdi class="num">{{ r.at | appDate: 'datetime' }}</bdi> } @else { <span class="muted">{{ 'platform.activity.notYet' | transloco }}</span> }
                </dd>
              }
            </dl>
            <p class="caption">
              {{ 'platform.activity.window' | transloco: { hours: d.windowHours } }}
              @if (d.computedAt) { <span class="updated">{{ 'platform.activity.computedAt' | transloco: { at: (d.computedAt | appDate: 'datetime') } }}</span> }
            </p>
          } @else {
            <p class="muted" [attr.data-testid]="TID.activityRow('none')">{{ 'platform.activity.notComputed' | transloco }}</p>
          }
        } @else if (failed()) {
          <p class="muted">{{ 'errors.generic' | transloco }}</p>
        } @else {
          <span class="skeleton sk"></span>
        }
      </section>
    }
  `,
  styles: `
    .heads { min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .section-header { flex-wrap: wrap; }
    .group { margin: var(--ecms-space-5) 0 var(--ecms-space-3); font: var(--ecms-font-subheading); }
    .muted { color: var(--ecms-text-2); margin: 0; }
    .caption { margin: var(--ecms-space-4) 0 0; color: var(--ecms-text-3); font: var(--ecms-font-caption); line-height: 1.6; }
    .updated { display: block; }
    .sk { display: block; block-size: 160px; }
  `,
})
export class ActivityPanel {
  readonly tenantId = input.required<number>();
  protected readonly TID = ADMIN_TID;
  protected readonly i18n = inject(I18nService);
  private api = inject(PlatformApi);
  protected readonly dto = signal<TenantActivityDto | null>(null);
  protected readonly missing = signal(false);
  protected readonly failed = signal(false);
  protected readonly counts = computed(() => activityCountRows(this.dto()));
  protected readonly firsts = computed(() => activityFirstRows(this.dto()));
  protected readonly badge = computed(() => activationOption(this.dto()?.activation));
  protected readonly appearance = statusAppearance;

  constructor() {
    effect(() => {
      const id = this.tenantId();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: number): Promise<void> {
    this.failed.set(false);
    try {
      this.dto.set(await firstValueFrom(this.api.activity(id)));
    } catch (e) {
      if (isMissingEndpoint(e)) this.missing.set(true);
      else this.failed.set(true);
    }
  }
}
