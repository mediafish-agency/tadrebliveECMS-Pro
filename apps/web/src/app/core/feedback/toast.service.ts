import { ChangeDetectionStrategy, Component, Injectable, inject } from '@angular/core';
import { type TuiPortalContext } from '@taiga-ui/cdk';
import { TuiLink, type TuiNotificationOptions, TuiNotificationService } from '@taiga-ui/core';
import { PolymorpheusComponent, injectContext } from '@taiga-ui/polymorpheus';
import type { ApiError, NotifSeverity, NotificationItem } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { NotificationText } from '@ecms/client/notifications/notification-text';

interface LiveToastData {
  body: string;
  /** «عرض»: opens the item (mark read + its link); absent when the item has no link */
  open: (() => void) | null;
  openLabel: string;
}

/** Body of a live notification toast: the text (as text, never HTML) and an «عرض» link. */
@Component({
  selector: 'ecms-live-toast',
  imports: [TuiLink],
  template: `
    @if (ctx.data.body) { <span class="body">{{ ctx.data.body }}</span> }
    @if (ctx.data.open) {
      <button tuiLink type="button" class="open" (click)="open()">{{ ctx.data.openLabel }}</button>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
    .body { overflow-wrap: anywhere; }
    .open { font-weight: 500; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class LiveToast {
  protected readonly ctx = injectContext<TuiPortalContext<TuiNotificationOptions<LiveToastData>, void>>();

  open() {
    this.ctx.data.open?.();
    this.ctx.$implicit.complete();
  }
}

const SEVERITY_APPEARANCE: Record<NotifSeverity, string> = { info: 'info', success: 'positive', warning: 'warning', danger: 'negative' };

/** Notifications (Taiga UI). error() understands ApiError bodies ({code, message:{ar,en}}). */
@Injectable({ providedIn: 'root' })
export class Toast {
  private notify = inject(TuiNotificationService);
  private i18n = inject(I18nService);
  private text = inject(NotificationText);

  success(message: string) {
    this.notify.open(message, { appearance: 'positive', icon: '@tui.circle-check', autoClose: 2500 } as never).subscribe();
  }
  info(message: string) {
    this.notify.open(message, { appearance: 'info', icon: '@tui.info', autoClose: 3500 } as never).subscribe();
  }
  error(err: unknown, fallbackKey = 'errors.generic') {
    this.notify.open(this.message(err, fallbackKey), { appearance: 'negative', icon: '@tui.circle-alert', autoClose: 6000 } as never).subscribe();
  }

  /**
   * A notification that just arrived (the notifications store calls it while the tab is visible and the bell panel is
   * closed): its title and body from the shared renderer, the kind's icon in the severity's colour, and «عرض» when
   * it has a link.
   */
  live(item: NotificationItem, open?: () => void) {
    const r = this.text.render(item);
    const data: LiveToastData = { body: r.body, open: open && item.link ? open : null, openLabel: this.i18n.t('notif.toast.open') };
    this.notify
      .open(new PolymorpheusComponent(LiveToast), { label: r.title, data, appearance: SEVERITY_APPEARANCE[r.severity], icon: r.icon, autoClose: 6000, closable: true } as never)
      .subscribe();
  }

  /** Best human message for an HttpErrorResponse / ApiError. */
  message(err: unknown, fallbackKey = 'errors.generic'): string {
    const body = (err as { error?: ApiError })?.error ?? (err as ApiError);
    const m = body?.message;
    if (m && typeof m === 'object') return this.i18n.l(m);
    if (typeof m === 'string' && m) return m;
    if (body?.code) {
      const k = `errors.${body.code}`;
      const t = this.i18n.t(k);
      if (t && t !== k) return t;
    }
    return this.i18n.t(fallbackKey);
  }
}
