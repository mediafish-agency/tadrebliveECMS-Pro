import { DOCUMENT, ChangeDetectionStrategy, Component, DestroyRef, Injector, computed, effect, inject, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { filter, firstValueFrom, map } from 'rxjs';
import { CHAT_TID, type ChatConversationDto } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { PageHeader } from '../../core/ui/page-header';
import { ChatApi } from '@ecms/client/chat/chat-api';
import { ChatList } from './chat-list';
import { CHAT_SCOPE } from './chat.scope';
import { ChatStore } from './chat.store';

/** /chat/<id> of the router-level URL (also under /admin), or null. */
export function threadIdOf(url: string): number | null {
  const m = /^\/chat\/(\d{1,10})(?:[/?#]|$)/.exec(url);
  return m ? Number(m[1]) : null;
}

/**
 * OWNER: W2 (Phase 5). «محادثات واتساب» (/chat): one card holding the conversation list and the outlet of the thread
 * (docs/PHASE5-PLAN.md §B; the master-detail of pos.page.scss inside the shell). Its width decides (a container query):
 * ≥ 1080 px list | thread | details, 720–1079 list | thread (details as a side sheet), below one pane at a time — the
 * list, or the thread with «رجوع» (on a phone /chat/:id is its own page). The page provides one ChatApi + ChatStore per
 * visit and wires the live side in: the minute clock (the reply window), the tab's visibility (mark read) and the
 * notifications stream's state (a catch-up after a drop).
 */
@Component({
  selector: 'ecms-chat-page',
  imports: [RouterOutlet, TranslocoPipe, TuiButton, PageHeader, ChatList],
  providers: [ChatApi, ChatStore, CHAT_SCOPE],
  template: `
    <section class="chat ecms-canvas" [class.has-thread]="threadId() !== null" [attr.data-testid]="TID.page">
      <ecms-page-header class="head" [title]="'chat.title' | transloco">
        @if (store.can().reply) {
          <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.message-circle-plus" (click)="startNew()" [attr.data-testid]="TID.start">
            {{ 'chat.new' | transloco }}
          </button>
        }
      </ecms-page-header>
      <div class="panes">
        <ecms-chat-list class="list-pane" />
        <div class="thread-pane"><router-outlet /></div>
      </div>
    </section>
  `,
  styleUrl: './chat.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatPage {
  protected readonly TID = CHAT_TID;
  protected readonly store = inject(ChatStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly injector = inject(Injector);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(Toast);
  private readonly doc = inject(DOCUMENT);
  private readonly notif = inject(NotificationsStore);
  private readonly transloco = inject(TranslocoService);

  private readonly url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  protected readonly threadId = computed(() => threadIdOf(this.url()));

  constructor() {
    const destroyRef = inject(DestroyRef);
    void this.store.loadList();

    // the reply window closes by the clock
    const tick = setInterval(() => this.store.now.set(Date.now()), 30_000);
    const onVisibility = () => {
      this.store.now.set(Date.now());
      this.store.setVisible(this.doc.visibilityState !== 'hidden');
    };
    this.doc.addEventListener('visibilitychange', onVisibility);
    destroyRef.onDestroy(() => {
      clearInterval(tick);
      this.doc.removeEventListener('visibilitychange', onVisibility);
    });

    // the stream's state: a catch-up after a drop, polling while it is down
    effect(() => {
      const c = this.notif.connection();
      untracked(() => this.store.onConnection(c));
    });

    // the open conversation went away (deleted here or elsewhere): back to the list
    this.store.gone.pipe(takeUntilDestroyed(destroyRef)).subscribe(() => {
      if (this.store.busy() !== 'delete') this.toast.info(this.i18n.t('chat.thread.deleted'));
      if (this.threadId() !== null) void this.router.navigate(['/chat']);
    });

    // /chat?student=<id>: «محادثة جديدة» for that student
    const student = Number(this.route.snapshot.queryParamMap.get('student'));
    if (Number.isInteger(student) && student > 0 && this.store.can().reply) {
      queueMicrotask(() => void this.startNew(student));
    }
  }

  /** «محادثة جديدة» (chat:reply): a student, one of their numbers, the `contact` template → the new conversation. */
  async startNew(studentId: number | null = null): Promise<void> {
    const { ChatStartDialog } = await import('./chat-start.dialog');
    // opened from /chat?student= before the page drew anything: the scope's texts first (the dialog's title)
    await firstValueFrom(this.transloco.load(`chat/${this.i18n.lang()}`)).catch(() => undefined);
    const c = await this.dialogs.open<ChatConversationDto, { studentId: number | null }>(ChatStartDialog, {
      label: this.i18n.t('chat.start.title'), size: 'm', injector: this.injector, data: { studentId },
    });
    if (c) await this.router.navigate(['/chat', c.id]);
  }
}
