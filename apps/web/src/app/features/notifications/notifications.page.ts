import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCell, TuiHint, TuiIcon, TuiTitle } from '@taiga-ui/core';
import { TuiAvatar, TuiBadgeNotification, TuiButtonLoading, TuiChip, TuiSegmented, TuiSkeleton } from '@taiga-ui/kit';
import { NOTIF_CATEGORIES, NOTIF_LIMITS, TID, notifKindDef, type NotifCategory, type NotificationItem } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { NotificationText } from '@ecms/client/notifications/notification-text';
import { NotificationsStore, type NotifReadChange } from '../../core/notifications/notifications.store';
import { PageHeader } from '../../core/ui/page-header';
import { EmptyState } from '../../shared/ui/empty-state';

/** Lucide icon of each category (the chips and the empty state). */
const CATEGORY_ICON: Record<NotifCategory, string> = {
  money: 'banknote', attendance: 'clipboard-check', groups: 'users', system: 'settings', account: 'shield-check', announcement: 'megaphone',
};

/**
 * /notifications: every notification of the signed-in user, newest first, «عرض المزيد» pages back (cursor = the last
 * id). All / unread (TuiSegmented) and one category at a time (chips). A row opens its link and is marked read; it
 * can be marked read or deleted on its own. New ones arrive live at the top; reads from the bell or another tab apply.
 */
@Component({
  selector: 'ecms-notifications-page',
  imports: [
    TranslocoPipe, TuiAvatar, TuiBadgeNotification, TuiButton, TuiButtonLoading, TuiCell, TuiChip, TuiHint, TuiIcon, TuiSegmented, TuiSkeleton,
    TuiTitle, PageHeader, EmptyState,
  ],
  template: `
    <div class="page narrow enter">
      <ecms-page-header [title]="'notif.title' | transloco" [subtitle]="'notif.page.subtitle' | transloco">
        <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.check-check" [disabled]="!store.unread()"
                (click)="markAll()" [attr.data-testid]="TID.notif.markAllRead">{{ 'notif.markAllRead' | transloco }}</button>
      </ecms-page-header>

      <section class="card" [attr.data-testid]="TID.notif.page">
        <div class="filters" role="group" [attr.aria-label]="'notif.page.filter' | transloco">
          <tui-segmented size="s" class="seg" [activeItemIndex]="unreadOnly() ? 1 : 0">
            <button type="button" (click)="setUnread(false)">{{ 'notif.page.all' | transloco }}</button>
            <button type="button" (click)="setUnread(true)" [attr.data-testid]="TID.notif.filterUnread">
              {{ 'notif.page.unread' | transloco }}
              @if (unreadBadge(); as n) { <tui-badge-notification size="s" dir="ltr">{{ n }}</tui-badge-notification> }
            </button>
          </tui-segmented>
          <div class="chips" role="group" [attr.aria-label]="'notif.page.categories' | transloco" [attr.data-testid]="TID.notif.categories">
            @for (c of categories; track c) {
              <button tuiChip type="button" size="s" class="chip" [class.on]="category() === c" [appearance]="category() === c ? 'primary' : 'neutral'"
                      [attr.aria-pressed]="category() === c" (click)="toggleCategory(c)" [attr.data-testid]="TID.notif.category(c)">
                <tui-icon [icon]="'@tui.' + icons[c]" class="chip-ico" />{{ 'notif.cat.' + c | transloco }}
              </button>
            }
          </div>
        </div>

        @if (error() && !rows().length) {
          <div class="notice bad">
            <tui-icon icon="@tui.cloud-off" />
            <span class="grow">{{ 'notif.loadError' | transloco }}</span>
            <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.refresh-cw" (click)="reload()">{{ 'common.retry' | transloco }}</button>
          </div>
        } @else if (loading() && !rows().length) {
          <div class="list" aria-busy="true">
            @for (i of skeleton; track i) {
              <div tuiCell="m" class="item-row">
                <span tuiAvatar size="s" [round]="false" [tuiSkeleton]="true"></span>
                <span tuiTitle><span [tuiSkeleton]="true">تم تحصيل دفعة جديدة من الطالب</span><span tuiSubtitle [tuiSkeleton]="true">يوسف أحمد كامل: 300 ج.م.</span></span>
              </div>
            }
          </div>
        } @else if (!rows().length) {
          <ecms-empty-state [icon]="category() ? icons[category()!] : 'bell-off'" [title]="emptyTitle()" [message]="'notif.page.emptyHint' | transloco">
            @if (unreadOnly() || category()) {
              <button tuiButton type="button" appearance="secondary" size="s" (click)="clearFilters()">{{ 'notif.page.showAll' | transloco }}</button>
            }
          </ecms-empty-state>
        } @else {
          <div class="list" role="list">
            @for (row of rows(); track row.item.id) {
              <div tuiCell="m" class="item-row" role="listitem" [class.unread]="!row.item.readAt" [attr.data-testid]="TID.notif.item(row.item.id)">
                <span class="tile" [attr.data-severity]="row.text.severity" [tuiAvatar]="row.text.icon" size="s" [round]="false" aria-hidden="true"></span>
                <span tuiTitle class="text">
                  <button type="button" class="open" (click)="openItem(row.item)">{{ row.text.title }}</button>
                  @if (row.text.body) { <span tuiSubtitle class="body">{{ row.text.body }}</span> }
                  <span tuiSubtitle class="meta">
                    <span>{{ row.ago }}</span><span aria-hidden="true">·</span><span>{{ 'notif.cat.' + row.category | transloco }}</span>
                  </span>
                </span>
                <span class="actions">
                  @if (!row.item.readAt) {
                    <span class="dot" role="img" [attr.aria-label]="'notif.unread' | transloco"></span>
                    <button tuiIconButton type="button" appearance="flat" size="xs" iconStart="@tui.check" class="act"
                            [tuiHint]="'notif.page.markRead' | transloco" (click)="markRead(row.item)">{{ 'notif.page.markRead' | transloco }}</button>
                  }
                  <button tuiIconButton type="button" appearance="flat" size="xs" iconStart="@tui.trash-2" class="act"
                          [tuiHint]="'notif.page.delete' | transloco" (click)="remove(row.item)">{{ 'notif.page.delete' | transloco }}</button>
                </span>
              </div>
            }
          </div>
          @if (nextBefore()) {
            <div class="load-more">
              <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.chevrons-down" [loading]="loadingMore()" (click)="more()">
                {{ 'notif.page.more' | transloco }}
              </button>
            </div>
          }
        }
      </section>
    </div>
  `,
  styles: `
    .card { display: flex; flex-direction: column; gap: 12px; }
    .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; }
    .seg { flex: none; }
    .seg tui-badge-notification { margin-inline-start: 6px; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .chip { cursor: pointer; gap: 6px; }
    .chip-ico { font-size: 16px; }
    .chip:not(.on) .chip-ico { color: var(--ecms-text-3); }
    .chip:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }

    .list { display: flex; flex-direction: column; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); overflow: clip; }
    .item-row {
      position: relative; align-items: flex-start; padding-inline: 12px; color: var(--ecms-text);
      border-block-end: 1px solid var(--ecms-border); transition: background-color var(--ecms-dur) var(--ecms-ease);
    }
    .item-row:last-child { border-block-end: 0; }
    .item-row:hover { background: var(--ecms-surface-2); }
    .item-row.unread { background: color-mix(in srgb, var(--ecms-surface-2) 55%, transparent); }
    .item-row.unread:hover { background: var(--ecms-surface-2); }
    .tile { flex: none; background: var(--ecms-muted-bg); color: var(--ecms-muted); }
    .tile[data-severity='info'] { background: var(--ecms-info-bg); color: var(--ecms-info); }
    .tile[data-severity='success'] { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .tile[data-severity='warning'] { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .tile[data-severity='danger'] { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .text { min-inline-size: 0; gap: 2px; }
    /* the title is the row's button; its ::after covers the row, the actions sit above it */
    .open {
      all: unset; cursor: pointer; font-weight: 400; line-height: 1.45; overflow-wrap: anywhere; text-align: start;
    }
    .open::after { content: ''; position: absolute; inset: 0; }
    .open:focus-visible::after { outline: 2px solid var(--ecms-focus); outline-offset: -2px; border-radius: var(--ecms-radius-s); }
    .item-row.unread .open { font-weight: 600; }
    .body { display: block; color: var(--ecms-text-2); line-height: 1.45; overflow-wrap: anywhere; }
    .meta { display: flex; flex-wrap: wrap; gap: 6px; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .actions { position: relative; z-index: 1; display: flex; align-items: center; gap: 2px; flex: none; align-self: center; }
    .act { color: var(--ecms-text-2); }
    .dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--ecms-ink); margin-inline: 6px; }
    .load-more { display: flex; justify-content: center; }
    .grow { flex: 1; align-self: center; }
    @media (max-width: 599.98px) {
      .seg { inline-size: 100%; }
      .seg > button { flex: 1; }
      .chips { flex-wrap: nowrap; overflow-x: auto; margin-inline: -16px; padding-inline: 16px; scrollbar-width: none; }
      .chip { flex: none; min-block-size: 36px; }
      .item-row { padding-inline: 10px 4px; }
      .load-more button { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationsPage {
  protected readonly TID = TID;
  protected readonly categories = NOTIF_CATEGORIES;
  protected readonly icons = CATEGORY_ICON;
  protected readonly skeleton = [1, 2, 3, 4];
  protected readonly store = inject(NotificationsStore);
  private text = inject(NotificationText);
  private toast = inject(Toast);

  readonly unreadOnly = signal(false);
  readonly category = signal<NotifCategory | null>(null);
  readonly items = signal<NotificationItem[]>([]);
  readonly nextBefore = signal<number | null>(null);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly error = signal(false);
  /** bumped on every filter change: an older answer is dropped */
  private query = 0;

  readonly rows = computed(() => {
    const now = this.store.now();
    return this.items().map((item) => ({ item, text: this.text.render(item), ago: this.text.ago(item.createdAt, now), category: item.category ?? notifKindDef(item.kind).category }));
  });
  readonly unreadBadge = computed(() => this.text.badge(this.store.unread()));
  readonly emptyTitle = computed(() => {
    const key = this.category() ? 'notif.page.emptyCategory' : this.unreadOnly() ? 'notif.page.emptyUnread' : 'notif.empty';
    return this.text.env().t(key);
  });

  constructor() {
    const destroy = inject(DestroyRef);
    // new notifications at the top when they fit the filter
    this.store.arrivals$.pipe(takeUntilDestroyed(destroy)).subscribe((item) => {
      if (!this.matches(item) || this.loading()) return;
      this.items.update((list) => (list.some((i) => i.id === item.id) ? list : [item, ...list].sort((a, b) => b.id - a.id)));
    });
    this.store.reads$.pipe(takeUntilDestroyed(destroy)).subscribe((change) => this.applyRead(change));
    this.store.removed$.pipe(takeUntilDestroyed(destroy)).subscribe((id) => this.items.update((list) => list.filter((i) => i.id !== id)));
    void this.reload();
  }

  private matches(item: NotificationItem): boolean {
    const c = this.category();
    return (!this.unreadOnly() || !item.readAt) && (!c || item.category === c);
  }

  /** Read rows stay in the unread view until the next load (rows jumping away under the pointer is worse). */
  private applyRead(change: NotifReadChange) {
    const ids = new Set(change.ids ?? []);
    const readAt = new Date().toISOString();
    this.items.update((list) =>
      list.map((i) => (!i.readAt && (change.all ? !change.category || i.category === change.category : ids.has(i.id)) ? { ...i, readAt } : i)),
    );
  }

  async reload() {
    const q = ++this.query;
    this.loading.set(true);
    this.error.set(false);
    try {
      const page = await this.store.list({ unread: this.unreadOnly(), category: this.category(), limit: NOTIF_LIMITS.pageSize });
      if (q !== this.query) return;
      this.items.set(page.items);
      this.nextBefore.set(page.nextBefore);
    } catch {
      if (q === this.query) {
        this.items.set([]);
        this.error.set(true);
      }
    } finally {
      if (q === this.query) this.loading.set(false);
    }
  }

  async more() {
    const before = this.nextBefore();
    if (!before || this.loadingMore()) return;
    const q = this.query;
    this.loadingMore.set(true);
    try {
      const page = await this.store.list({ before, unread: this.unreadOnly(), category: this.category(), limit: NOTIF_LIMITS.pageSize });
      if (q !== this.query) return;
      this.items.update((list) => {
        const have = new Set(list.map((i) => i.id));
        return [...list, ...page.items.filter((i) => !have.has(i.id))];
      });
      this.nextBefore.set(page.nextBefore);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.loadingMore.set(false);
    }
  }

  setUnread(on: boolean) {
    if (this.unreadOnly() === on) return;
    this.unreadOnly.set(on);
    void this.reload();
  }

  toggleCategory(c: NotifCategory) {
    this.category.update((cur) => (cur === c ? null : c));
    void this.reload();
  }

  clearFilters() {
    this.unreadOnly.set(false);
    this.category.set(null);
    void this.reload();
  }

  openItem(item: NotificationItem) {
    this.store.open(item);
  }

  async markRead(item: NotificationItem) {
    try {
      await this.store.markRead(item);
    } catch (e) {
      this.toast.error(e);
    }
  }

  async markAll() {
    try {
      await this.store.markAllRead();
    } catch (e) {
      this.toast.error(e);
    }
  }

  async remove(item: NotificationItem) {
    try {
      await this.store.remove(item);
    } catch (e) {
      this.toast.error(e);
    }
  }
}
