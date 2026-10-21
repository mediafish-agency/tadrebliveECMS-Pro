import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCell, TuiDropdown, TuiHint, TuiIcon, TuiLink, TuiTitle } from '@taiga-ui/core';
import { TuiAvatar, TuiBadgeNotification, TuiBadgedContent, TuiSkeleton } from '@taiga-ui/kit';
import { TID, type NotificationItem } from '@ecms/shared';
import { Toast } from '../feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { DesktopNotifier } from '../notifications/desktop-notifier';
import { NotificationText } from '@ecms/client/notifications/notification-text';
import { NOTIF_TIMING, NotificationsStore } from '../notifications/notifications.store';

const PHONE_QUERY = '(max-width: 599.98px)';

/**
 * Top-bar bell: unread count badge (99+ at most) and, on desktop, a dropdown panel with the 8 latest notifications
 * (TuiCell rows: the kind's icon tile in its severity colour, title, body, relative time, unread dot), «تحديد الكل
 * كمقروء», «عرض كل الإشعارات», an empty state and the offer to turn on desktop alerts. On phones (< 600px) the bell
 * opens the /notifications page instead. The topbar shows it on center hosts only.
 */
@Component({
  selector: 'ecms-notification-bell',
  imports: [
    RouterLink, TranslocoPipe, TuiAvatar, TuiBadgeNotification, TuiBadgedContent, TuiButton, TuiCell, TuiDropdown, TuiHint, TuiIcon, TuiLink,
    TuiSkeleton, TuiTitle,
  ],
  template: `
    <tui-badged-content class="wrap">
      @if (badge(); as b) {
        <tui-badge-notification tuiSlot="top" size="s" dir="ltr" class="bell-count" [attr.data-testid]="TID.notif.bellBadge" aria-hidden="true">{{ b }}</tui-badge-notification>
      }
      <button tuiIconButton type="button" appearance="flat" size="s" class="bell" iconStart="@tui.bell"
              [tuiDropdown]="phone() ? null : panel" [tuiDropdownOpen]="open()" (tuiDropdownOpenChange)="setOpen($event)" [tuiDropdownEnabled]="!phone()"
              tuiDropdownRole="dialog" tuiDropdownAlign="end" [tuiDropdownMaxHeight]="720" (click)="phone() && openPage()"
              [tuiHint]="open() ? null : ('notif.title' | transloco)" [attr.data-testid]="TID.notif.bell">{{ label() }}</button>
    </tui-badged-content>

    <ng-template #panel>
      <section class="panel" aria-labelledby="notif-panel-title" [attr.data-testid]="TID.notif.panel">
        <header class="head">
          <h2 class="h" id="notif-panel-title">{{ 'notif.title' | transloco }}</h2>
          <button tuiButton type="button" appearance="flat" size="xs" iconStart="@tui.check-check" class="all"
                  [disabled]="!store.unread()" (click)="markAll()" [attr.data-testid]="TID.notif.markAllRead">
            {{ 'notif.markAllRead' | transloco }}
          </button>
        </header>

        @if (offerDesktop()) {
          <div class="offer">
            <tui-icon icon="@tui.monitor-dot" class="offer-ico" />
            <span class="offer-text">{{ 'notif.desktopPrompt' | transloco }}</span>
            <button tuiLink type="button" class="offer-btn" (click)="enableDesktop()">{{ 'notif.desktopEnable' | transloco }}</button>
          </div>
        }

        <div class="list" role="list">
          @if (!store.recentLoaded() && !rows().length) {
            @for (i of skeleton; track i) {
              <div tuiCell="m" class="item-row" role="listitem">
                <span tuiAvatar size="s" [round]="false" [tuiSkeleton]="true"></span>
                <span tuiTitle><span [tuiSkeleton]="true">تم تحصيل دفعة جديدة</span><span tuiSubtitle [tuiSkeleton]="true">يوسف أحمد: 300 ج.م.</span></span>
              </div>
            }
          } @else {
            @for (row of rows(); track row.item.id) {
              <button tuiCell="m" type="button" class="item-row" role="listitem" [class.unread]="!row.item.readAt" (click)="openItem(row.item)"
                      [attr.data-testid]="TID.notif.item(row.item.id)">
                <span class="tile" [attr.data-severity]="row.text.severity" [tuiAvatar]="row.text.icon" size="s" [round]="false" aria-hidden="true"></span>
                <span tuiTitle class="text">
                  <span class="title">{{ row.text.title }}</span>
                  @if (row.text.body) { <span tuiSubtitle class="body">{{ row.text.body }}</span> }
                  <span tuiSubtitle class="time">{{ row.ago }}</span>
                </span>
                @if (!row.item.readAt) { <span class="dot" role="img" [attr.aria-label]="'notif.unread' | transloco"></span> }
              </button>
            } @empty {
              <div class="empty">
                <span class="empty-ico" aria-hidden="true"><tui-icon icon="@tui.bell-off" /></span>
                <strong>{{ 'notif.empty' | transloco }}</strong>
                <span class="empty-note">{{ 'notif.emptyHint' | transloco }}</span>
              </div>
            }
          }
        </div>

        <footer class="foot">
          <a tuiButton appearance="secondary" size="s" routerLink="/notifications" class="view-all" (click)="setOpen(false)"
             [attr.data-testid]="TID.notif.viewAll">{{ 'notif.viewAll' | transloco }}</a>
        </footer>
      </section>
    </ng-template>
  `,
  styles: `
    :host { display: inline-flex; }
    .wrap { --t-radius: var(--ecms-radius-m); }
    .bell { color: var(--ecms-text-2); }
    .bell-count { pointer-events: none; font-variant-numeric: tabular-nums; }

    .panel { inline-size: min(400px, calc(100vw - 32px)); display: flex; flex-direction: column; }
    .head { display: flex; align-items: center; gap: 8px; padding: 12px 12px 8px 16px; }
    .h { font: var(--ecms-font-heading); margin: 0; flex: 1; min-inline-size: 0; }
    .all { color: var(--ecms-text-2); }
    .offer {
      display: flex; align-items: center; gap: 8px; margin: 0 12px 8px; padding: 8px 12px;
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); font: var(--ecms-font-caption); color: var(--ecms-text-2);
    }
    .offer-ico { font-size: 18px; flex: none; color: var(--ecms-text-2); }
    .offer-text { flex: 1; min-inline-size: 0; }
    .offer-btn { flex: none; font-weight: 500; }
    .list { display: flex; flex-direction: column; gap: 2px; padding: 0 8px; max-block-size: min(480px, 60vh); overflow-y: auto; }
    .item-row {
      inline-size: 100%; box-sizing: border-box; border-radius: var(--ecms-radius-m); text-align: start; align-items: flex-start;
      position: relative; padding-inline-end: 28px; color: var(--ecms-text);
    }
    button.item-row { cursor: pointer; transition: background-color var(--ecms-dur) var(--ecms-ease); }
    button.item-row:hover { background: var(--ecms-surface-2); }
    button.item-row:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .tile { flex: none; background: var(--ecms-muted-bg); color: var(--ecms-muted); }
    .tile[data-severity='info'] { background: var(--ecms-info-bg); color: var(--ecms-info); }
    .tile[data-severity='success'] { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .tile[data-severity='warning'] { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .tile[data-severity='danger'] { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .text { min-inline-size: 0; gap: 2px; }
    .title { font-weight: 400; line-height: 1.45; overflow-wrap: anywhere; }
    .item-row.unread .title { font-weight: 600; }
    .body { display: block; color: var(--ecms-text-2); line-height: 1.45; overflow-wrap: anywhere; }
    .time { display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .dot {
      position: absolute; inset-inline-end: 12px; inset-block-start: 18px;
      inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--ecms-ink);
    }
    .empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 28px 16px 24px; text-align: center; }
    .empty-ico { display: grid; place-items: center; inline-size: 48px; block-size: 48px; border-radius: 16px; background: var(--ecms-surface-2); color: var(--ecms-text-2); font-size: 22px; margin-block-end: 4px; }
    .empty-note { color: var(--ecms-text-2); font: var(--ecms-font-caption); max-inline-size: 30ch; }
    .foot { padding: 8px 12px 12px; border-block-start: 1px solid var(--ecms-border); margin-block-start: 8px; }
    .view-all { inline-size: 100%; }
    @media (max-width: 599.98px) {
      /* 40px touch target like the other top-bar buttons (the global hitbox adds the rest) */
      .bell[tuiIconButton] { --t-size: var(--tui-height-m); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationBell {
  protected readonly TID = TID;
  protected readonly store = inject(NotificationsStore);
  private text = inject(NotificationText);
  private i18n = inject(I18nService);
  private router = inject(Router);
  private prefs = inject(UserPrefs);
  private toast = inject(Toast);
  private desktop = inject(DesktopNotifier);
  protected readonly skeleton = [1, 2, 3];

  readonly phone = toSignal(inject(BreakpointObserver).observe(PHONE_QUERY).pipe(map((s) => s.matches)), {
    initialValue: typeof matchMedia === 'function' && matchMedia(PHONE_QUERY).matches,
  });
  readonly open = signal(false);

  /** «99+» at most, in the user's numerals; null = no badge */
  readonly badge = computed(() => this.text.badge(this.store.unread()));
  readonly label = computed(() => {
    const n = this.store.unread();
    return n > 0 ? this.i18n.t('notif.bellUnread', { count: n }) : this.i18n.t('notif.bell');
  });
  readonly rows = computed(() => {
    const now = this.store.now();
    return this.store.recent().slice(0, NOTIF_TIMING.recentPage).map((item) => ({ item, text: this.text.render(item), ago: this.text.ago(item.createdAt, now) }));
  });
  /** the browser can show popups, the user has not turned them on yet and has not blocked them */
  readonly offerDesktop = computed(() => this.desktop.supported && !this.desktop.enabled() && this.desktop.permission() !== 'denied');

  setOpen(open: boolean) {
    this.open.set(open);
    this.store.panelOpen.set(open);
    if (open) void this.store.loadRecent().catch(() => undefined);
  }

  openPage() {
    void this.router.navigateByUrl('/notifications');
  }

  openItem(item: NotificationItem) {
    if (item.link) this.setOpen(false);
    this.store.open(item);
  }

  async markAll() {
    try {
      await this.store.markAllRead();
    } catch (e) {
      this.toast.error(e);
    }
  }

  /** From the click itself: the browser asks for permission, then the preference is saved. */
  async enableDesktop() {
    const p = await this.desktop.request();
    if (p !== 'granted') return;
    try {
      await this.prefs.save({ notificationPrefs: { desktop: true } });
      this.toast.success(this.i18n.t('notif.desktopEnabled'));
    } catch (e) {
      this.toast.error(e);
    }
  }
}
