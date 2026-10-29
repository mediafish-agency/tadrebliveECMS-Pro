import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiChip, TuiSkeleton } from '@taiga-ui/kit';
import { LMS_ENVIRONMENT_LABELS, LMS_ERRORS, TID } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../core/ui/page-header';
import { ListView } from '../../engine/list/list-view';
import { EmptyState } from '../../shared/ui/empty-state';
import { LmsRowActions } from './lms-actions';
import { LmsStatusService } from './lms-status.service';
import { listDomain, parseSummaryKey, summaryChips, type SummaryChip, type SummaryKey } from './lms-summary';

/** Columns of the embedded list (the rest are in its column chooser). */
const COLUMNS = ['studentId', 'periodMonth', 'courseName', 'status', 'accountNumber', 'attempts', 'updatedAt'];

/**
 * /lms/subscriptions «اشتراكات المنصة» (?status=attention|live|all|<status>): summary chips of the current environment +
 * instance (each sets the list's domain), «إعادة المحاولة للمتعثرة» (every row that needs attention), and the engine
 * list of `lms-subscription` (search, filters, group-by, export). A row opens its form (FORM_OVERRIDES).
 */
@Component({
  selector: 'ecms-lms-subscriptions-page',
  imports: [
    RouterLink, TranslocoDirective, TuiBadge, TuiButton, TuiButtonLoading, TuiChip, TuiHint, TuiIcon, TuiSkeleton, PageHeader, ListView, EmptyState,
    ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('lms')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.lms.subscriptions.page">
      <ecms-page-header [title]="t('lms.subs.title')" [subtitle]="subtitle()">
        <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.refresh-cw" (click)="refresh()"
                [tuiHint]="t('lms.subs.refresh')">{{ t('lms.subs.refresh') }}</button>
        @if (lms.canManage()) {
          <a tuiButton appearance="flat" size="s" iconStart="@tui.link-2" routerLink="/lms/courses" [attr.data-testid]="TID.lms.subscriptions.mappingLink">{{ t('lms.subs.mapping') }}</a>
        }
        @if (lms.canSync()) {
          <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.rotate-cw" [loading]="retrying()" (click)="retryStuck()"
                  [disabled]="!lms.attention() || !lms.enabled()" [attr.data-testid]="TID.lms.subscriptions.retryFailed">{{ t('lms.subs.retryStuck') }}</button>
        }
      </ecms-page-header>

      @if (!canRead()) {
        <div class="card"><ecms-empty-state icon="ban" [title]="t('lms.common.notAllowed')" [message]="t('lms.common.notAllowedHint')" /></div>
      } @else {
        @if (lms.status(); as s) {
          @if (!s.configured || !s.enabled) {
            <div class="notice muted" role="status">
              <tui-icon icon="@tui.plug" />
              <span class="grow">{{ t(s.configured ? 'lms.subs.disabled' : 'lms.subs.notConfigured') }}</span>
              @if (lms.canManage()) { <a tuiButton appearance="secondary" size="xs" routerLink="/settings/center/lms">{{ t('lms.subs.openSettings') }}</a> }
            </div>
          } @else if (s.paused) {
            <div class="notice warn" role="status">
              <tui-icon icon="@tui.circle-pause" />
              <span class="grow">{{ t('lms.subs.paused') }} {{ pausedReason() }}</span>
              @if (lms.canManage()) { <a tuiButton appearance="secondary" size="xs" routerLink="/settings/center/lms">{{ t('lms.subs.openSettings') }}</a> }
            </div>
          }
        }

        <div class="chips" role="radiogroup" [attr.aria-label]="t('lms.subs.summaryLabel')" [attr.data-testid]="TID.lms.subscriptions.chips">
          @if (lms.status() || lms.failed()) {
            @for (c of chips(); track c.key) {
              <button tuiChip type="button" size="s" role="radio" class="chip" [class.on]="c.key === key()" [attr.aria-checked]="c.key === key()"
                      [appearance]="c.key === key() ? 'primary' : 'neutral'" (click)="pick(c.key)" [attr.data-testid]="TID.lms.subscriptions.summary(c.key)">
                @if (c.tone) { <span class="dot" [attr.data-tone]="c.tone" aria-hidden="true"></span> }
                {{ chipLabel(c) }}
                <span tuiBadge size="s" class="count" [appearance]="c.key === 'attention' && c.count ? 'warning' : 'neutral'">{{ c.count | num }}</span>
              </button>
            }
          } @else {
            @for (i of [1, 2, 3]; track i) { <span tuiChip size="s" [tuiSkeleton]="true">— — — — —</span> }
          }
        </div>

        @if (ready()) {
          <ecms-list-view model="lms-subscription" [embedded]="true" [domain]="domain()" [refresh]="version()" [columns]="columns"
                          [createAction]="false" />
        }
      }
    </section>
  `,
  styles: `
    .grow { flex: 1; align-self: center; }
    .chips { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .chip { cursor: pointer; gap: 6px; }
    .chip .count { font-variant-numeric: tabular-nums; }
    .chip.on .count { background: color-mix(in srgb, currentColor 18%, transparent); color: inherit; }
    .dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--ecms-muted); flex: none; }
    .dot[data-tone='success'] { background: var(--ecms-ok); }
    .dot[data-tone='warning'] { background: var(--ecms-warn); }
    .dot[data-tone='danger'] { background: var(--ecms-bad); }
    .dot[data-tone='info'] { background: var(--ecms-info); }
    @media (max-width: 599.98px) {
      .chips { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin-inline: -16px; padding-inline: 16px; padding-block: 2px; }
      .chip { flex: none; min-block-size: 40px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LmsSubscriptionsPage {
  /** ?status= (component input binding) */
  readonly statusParam = input<string | undefined>(undefined, { alias: 'status' });
  protected readonly TID = TID;
  protected readonly columns = COLUMNS;
  protected readonly lms = inject(LmsStatusService);
  private actions = inject(LmsRowActions);
  private router = inject(Router);
  private i18n = inject(I18nService);
  private auth = inject(AuthService);

  /** the chip picked on this page (wins over the URL until the next navigation) */
  private readonly picked = signal<SummaryKey | null>(null);
  readonly version = signal(0);
  readonly retrying = signal(false);

  /** the list needs lms-subscription:read (seeded with lms:sync); never teacher-limited users (lms.allowed) */
  readonly canRead = computed(() => {
    this.auth.user();
    return this.lms.allowed() && this.auth.can('lms-subscription:read');
  });
  readonly chips = computed<SummaryChip[]>(() => summaryChips(this.lms.status()?.counts ?? {}));
  readonly key = computed<SummaryKey>(() => this.picked() ?? parseSummaryKey(this.statusParam(), this.lms.status()?.counts));
  readonly domain = computed(() => listDomain(this.key()));
  /** the list waits for the default chip (it depends on the counts) unless the URL names one */
  readonly ready = computed(() => !!this.statusParam() || !!this.picked() || !!this.lms.status() || this.lms.failed());
  readonly pausedReason = computed(() => {
    const code = this.lms.status()?.pausedReason;
    return code ? this.i18n.l(LMS_ERRORS[code]?.message) : '';
  });
  readonly subtitle = computed(() => {
    const s = this.lms.status();
    if (!s?.configured) return this.i18n.t('lms.subs.subtitle');
    const env = this.i18n.l(LMS_ENVIRONMENT_LABELS[s.environment].label);
    return s.instanceName ? `${env} · ${s.instanceName}` : env;
  });

  constructor() {
    void this.lms.reload();
    // the counts changed (an lms.* notification, an action here): refresh the list in place
    let last: string | null = null;
    effect(() => {
      const counts = JSON.stringify(this.lms.status()?.counts ?? null);
      untracked(() => {
        if (last !== null && counts !== last) this.version.update((v) => v + 1);
        last = counts;
      });
    });
  }

  protected chipLabel(c: SummaryChip): string {
    return c.label ? this.i18n.l(c.label) : this.i18n.t(`lms.subs.summary.${c.key}`);
  }

  pick(key: SummaryKey): void {
    this.picked.set(key);
    void this.router.navigate([], { queryParams: { status: key }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  refresh(): void {
    void this.lms.reload();
    this.version.update((v) => v + 1);
  }

  async retryStuck(): Promise<void> {
    this.retrying.set(true);
    try {
      if (await this.actions.retryMany({ status: 'attention' }, this.lms.attention())) this.version.update((v) => v + 1);
    } finally {
      this.retrying.set(false);
    }
  }
}
