import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiTitle } from '@taiga-ui/core';
import { TuiAvatar, TuiButtonLoading } from '@taiga-ui/kit';
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { PlatformAlertItem } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { DisplayFormats } from '../../../engine/display/display-formats';
import { AdminApi, isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { PlatformBadgesStore } from '../platform-badges';
import { KNOWN_ALERT_KINDS, alertSubjectLink, alertSubjectText } from './dashboard-figures';

/** severity → icon tile (DESIGN.md §5e: red only for critical) */
const SEVERITY_ICON: Record<string, string> = { critical: 'siren', warning: 'triangle-alert', info: 'info' };
/**
 * «يحتاج إلى متابعة»: the open ops alerts (critical first) with «إغلاق التنبيه» for `ops-alert:ack`. A center slug as
 * subject links to the center. Used by the dashboard and the health page.
 */
@Component({
  selector: 'ecms-alerts-card',
  imports: [RouterLink, TranslocoPipe, TuiAvatar, TuiButton, TuiButtonLoading, TuiCardLarge, TuiHeader, TuiIcon, TuiTitle, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section tuiCardLarge class="panel" [attr.data-testid]="TID.alerts">
      <header tuiHeader class="panel-head">
        <h2 tuiTitle class="ttl">{{ 'platform.alerts.title' | transloco }}
          @if (open().length) { <span class="badge num">{{ open().length | num }}</span> }
        </h2>
        <a class="more nudge-chevron" routerLink="/m/ops-alert">{{ 'platform.alerts.all' | transloco }}<span class="chevron" aria-hidden="true"></span></a>
      </header>
      @if (!alerts().length) {
        <p class="empty ok"><span class="empty-ico"><tui-icon icon="@tui.circle-check" /></span>{{ 'platform.alerts.none' | transloco }}</p>
      } @else {
        <ul class="alerts">
          @for (a of alerts(); track a.id) {
            <li class="alert" [attr.data-severity]="a.severity">
              <span class="ico" [tuiAvatar]="'@tui.' + icon(a.severity)" size="s" [round]="false" aria-hidden="true"></span>
              <div class="body">
                <div class="line">
                  <span class="kind">@if (known(a.kind)) { {{ 'platform.alerts.kinds.' + a.kind | transloco }} } @else { <bdi dir="ltr">{{ a.kind }}</bdi> }</span>
                  <span class="sev">{{ 'platform.alerts.severity.' + a.severity | transloco }}</span>
                </div>
                <div class="meta">
                  @if (a.subject) {
                    @let text = subjectText(a);
                    @if (centerLink(a); as to) {
                      <a class="subject" [routerLink]="to.link" [queryParams]="to.query">
                        @if (text) { {{ text.words }}@if (text.ref) { · <bdi dir="ltr">{{ text.ref }}</bdi> } } @else { <bdi dir="ltr">{{ a.subject }}</bdi> }
                      </a>
                    } @else if (text) {
                      <span class="subject">{{ text.words }}@if (text.ref) { · <bdi dir="ltr">{{ text.ref }}</bdi> }</span>
                    } @else { <bdi class="subject" dir="ltr">{{ a.subject }}</bdi> }
                  }
                  <span>{{ 'platform.alerts.lastAt' | transloco }} {{ a.lastAt | appDate: 'datetime' }}</span>
                  @if (a.count > 1) { <span>{{ 'platform.alerts.count' | transloco }} {{ a.count | num }}</span> }
                </div>
              </div>
              @if (canAck()) {
                <button tuiButton type="button" size="s" appearance="secondary" (click)="ack(a)" [loading]="busy() === a.id"
                        [disabled]="busy() !== null && busy() !== a.id" [attr.data-testid]="TID.alertAck(a.id)">{{ 'platform.alerts.ack' | transloco }}</button>
              }
            </li>
          }
        </ul>
        @if (more() > 0) {
          <a class="rest" routerLink="/m/ops-alert">{{ 'platform.alerts.more' | transloco: { n: (more() | num) } }}</a>
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; min-inline-size: 0; }
    .panel { min-inline-size: 0; font: var(--ecms-font-body); background: var(--ecms-surface); }
    .panel-head { align-items: center; min-block-size: 32px; }
    .ttl { flex-direction: row; align-items: center; gap: var(--ecms-space-2); font: var(--ecms-font-heading); }
    .badge { min-inline-size: 22px; padding: 0 6px; border-radius: var(--ecms-radius-pill); background: var(--ecms-ink-soft); color: var(--ecms-text);
      font-size: 12px; font-weight: 600; line-height: 22px; text-align: center; }
    .more { margin-inline-start: auto; display: inline-flex; align-items: center; gap: 6px; color: var(--ecms-link); font-size: 13px; font-weight: 500;
      text-decoration: none; white-space: nowrap; }
    .more .chevron { font-size: 10px; }
    .more:hover { text-decoration: underline; }
    .empty { display: flex; align-items: center; gap: var(--ecms-space-3); margin: 0; padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .empty-ico { flex: none; display: grid; place-items: center; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface); font-size: 18px; }
    .alerts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .alert { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--ecms-space-3);
      padding: 10px var(--ecms-space-2); border-block-end: 1px solid var(--ecms-border); }
    .alert:last-child { border-block-end: 0; }
    .rest { display: block; padding: var(--ecms-space-3) var(--ecms-space-2) 0; color: var(--ecms-link); font-size: 13px; font-weight: 500; text-decoration: none; }
    .rest:hover { text-decoration: underline; }
    .ico { background: var(--ecms-info-bg); color: var(--ecms-info); }
    [data-severity='warning'] .ico { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    [data-severity='critical'] .ico { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .body { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .line { display: flex; align-items: baseline; gap: var(--ecms-space-2); min-inline-size: 0; }
    .kind { font-weight: 600; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .sev { flex: none; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .meta { display: flex; flex-wrap: wrap; gap: 2px var(--ecms-space-3); color: var(--ecms-text-2); font-size: 12px; }
    a.subject { color: var(--ecms-link); text-decoration: none; }
    a.subject:hover { text-decoration: underline; }
    @media (max-width: 599.98px) {
      .kind { white-space: normal; }
      .alert { grid-template-columns: auto minmax(0, 1fr); }
      .alert button { grid-column: 2; justify-self: start; }
    }
  `,
})
export class AlertsCard {
  protected readonly TID = ADMIN_TID;
  readonly items = input<PlatformAlertItem[]>([]);
  /** at most this many rows (the rest behind «كل التنبيهات»); null = all */
  readonly limit = input<number | null>(null);
  /** an alert was acknowledged (the page drops it from its data) */
  readonly acked = output<number>();

  private api = inject(AdminApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private access = inject(PlatformAccess);
  private badges = inject(PlatformBadgesStore);
  private display = inject(DisplayFormats);
  /** acknowledged here, hidden until the page reloads */
  private readonly gone = signal<ReadonlySet<number>>(new Set());
  protected readonly busy = signal<number | null>(null);
  protected readonly open = computed(() => this.items().filter((a) => !this.gone().has(a.id)));
  protected readonly alerts = computed(() => {
    const n = this.limit();
    return n === null ? this.open() : this.open().slice(0, n);
  });
  protected readonly more = computed(() => this.open().length - this.alerts().length);
  protected readonly canAck = computed(() => this.access.can('ops-alert:ack'));

  protected icon(severity: string): string {
    return SEVERITY_ICON[severity] ?? 'info';
  }

  protected known(kind: string): boolean {
    return KNOWN_ALERT_KINDS.has(kind);
  }

  protected centerLink(a: PlatformAlertItem) {
    return alertSubjectLink(a);
  }

  /** the subject's words (a param may be words itself: DisplayFormats.words), null = the subject as it is */
  protected subjectText(a: PlatformAlertItem): { words: string; ref: string | null } | null {
    const t = alertSubjectText(a.subject, a.kind, a.details);
    const words = this.display.words(t);
    return words === null ? null : { words, ref: t!.ref ?? null };
  }

  protected async ack(a: PlatformAlertItem): Promise<void> {
    this.busy.set(a.id);
    try {
      await firstValueFrom(this.api.ackAlert(a.id));
      this.gone.update((s) => new Set([...s, a.id]));
      this.acked.emit(a.id);
      this.toast.success(this.i18n.t('platform.alerts.acked'));
      void this.badges.refresh();
    } catch (e) {
      if (isMissingEndpoint(e)) this.toast.info(this.i18n.t('platform.notAvailable'));
      else this.toast.error(e);
    } finally {
      this.busy.set(null);
    }
  }
}
