import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiAvatar } from '@taiga-ui/kit';
import { CHAT_TID, type ChatMessageDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { ChatBubble, ChatLocalBubble, type ChatQuote } from './chat-bubble';
import { ChatComposer } from './chat-composer';
import { ChatContext } from './chat-context';
import { CHAT_PIPES, chatFormat } from './chat-format';
import { UserAvatar } from '../../shared/ui/user-avatar';
import { avatarName, canResend, contactName, initials, snippet } from '@ecms/client/chat/chat.model';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import { ChatStore } from './chat.store';

/** Within this many pixels of the end the thread counts as «at the bottom» (new messages scroll it). */
const BOTTOM_PX = 120;
/** Within this many pixels of the top the older page loads. */
const TOP_PX = 160;

/**
 * OWNER: W2. /chat/:id — one conversation: its head (on a phone «رجوع» to the list; on narrow screens «بيانات المحادثة»
 * opens the details as a side sheet), the thread (day separators, bubbles, the optimistic sends; older pages load when
 * the top comes near; a new message scrolls it when the reader is at the bottom, else «رسائل جديدة: n»; an aria-live
 * line reads each new inbound message), the composer, and the details column. Drop a file anywhere on it to attach it.
 * While it is on screen (and the tab visible) the store marks the conversation read.
 */
@Component({
  selector: 'ecms-chat-thread',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiLoader, TuiAvatar, EmptyState, ChatBubble, ChatLocalBubble, ChatComposer, ChatContext, UserAvatar, ...CHAT_PIPES],
  providers: [CHAT_SCOPE],
  host: { '(keydown.escape)': 'closeContext()' },
  templateUrl: './chat-thread.html',
  styleUrl: './chat-thread.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatThreadPane {
  protected readonly TID = CHAT_TID;
  protected readonly TID2 = CHAT_TID_W2;
  protected readonly store = inject(ChatStore);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  private readonly f = chatFormat(this.i18n);

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly composer = viewChild(ChatComposer);
  private readonly ctxPanel = viewChild<ElementRef<HTMLElement>>('ctx');
  private readonly infoBtn = viewChild<ElementRef<HTMLButtonElement>>('infoBtn');

  protected readonly c = this.store.conversation;
  protected readonly ctxOpen = signal(false);
  protected readonly atBottom = signal(true);
  protected readonly newCount = signal(0);
  protected readonly announce = signal('');
  protected readonly dragging = signal(false);
  protected readonly replyTo = signal<ChatMessageDto | null>(null);
  protected readonly flash = signal<number | null>(null);

  protected readonly name = computed(() => (this.c() ? contactName(this.c()!) : null));
  protected readonly initials = computed(() => (this.c() ? initials(avatarName(this.c()!)) : null));
  protected readonly contactLabel = computed(() => this.name() ?? this.f.phone(this.c()?.phone));
  protected readonly canReply = computed(() => this.store.can().reply && this.store.window().open && !this.store.paused());
  private readonly byId = computed(() => new Map(this.store.messages().map((m) => [m.id, m])));

  /** what the thread showed at the last check (to keep the reader's place) */
  private shown = { first: 0, last: 0, pending: 0, height: 0, top: 0, conv: 0 as number | null };
  private initialScroll = false;

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.route.paramMap.pipe(takeUntilDestroyed(destroyRef)).subscribe((p) => {
      const id = Number(p.get('id'));
      this.ctxOpen.set(false);
      this.replyTo.set(null);
      this.newCount.set(0);
      this.initialScroll = false;
      if (Number.isInteger(id) && id > 0) void this.store.open(id);
      else this.store.threadState.set('missing');
    });
    this.store.setThreadShown(true);
    destroyRef.onDestroy(() => this.store.setThreadShown(false));

    this.store.arrivals.pipe(takeUntilDestroyed(destroyRef)).subscribe((list) => {
      const last = list[list.length - 1]!;
      this.announce.set(this.i18n.t('chat.thread.announce', { text: snippet(last) ?? this.i18n.t(`chat.msg.kind.${last.kind}`) }));
      if (!this.atBottom()) this.newCount.update((n) => n + list.length);
    });

    // keep the reader's place: an older page keeps the view still, new messages scroll it when at the bottom
    effect(() => {
      const items = this.store.messages();
      const pending = this.store.openPending().length;
      const state = this.store.threadState();
      untracked(() => this.beforeRender(items, pending, state));
    });
  }

  private beforeRender(items: readonly ChatMessageDto[], pending: number, state: string): void {
    const el = this.scroller()?.nativeElement;
    const first = items[0]?.id ?? 0;
    const last = items[items.length - 1]?.id ?? 0;
    const prev = this.shown;
    const conv = this.store.selectedId();
    this.shown = { first, last, pending, height: el?.scrollHeight ?? 0, top: el?.scrollTop ?? 0, conv };
    if (state !== 'ready') return;
    const older = prev.conv === conv && prev.first > 0 && first < prev.first;
    const newer = last > prev.last || pending > prev.pending;
    const stick = !this.initialScroll || this.atBottom() || pending > prev.pending;
    afterNextRender(() => {
      const s = this.scroller()?.nativeElement;
      if (!s) return;
      if (!this.initialScroll) {
        this.initialScroll = true;
        this.toBottom(false);
        this.fillViewport();
        return;
      }
      if (older) s.scrollTop = prev.top + (s.scrollHeight - prev.height);
      else if (newer && stick) this.toBottom(false);
    }, { injector: this.injector });
  }

  /** A short thread that does not fill the pane: the older page at once (no scroll would ever ask for it). */
  private fillViewport(): void {
    const s = this.scroller()?.nativeElement;
    if (s && s.scrollHeight <= s.clientHeight + TOP_PX && this.store.before() !== null) void this.store.loadOlder();
  }

  protected onScroll(): void {
    const s = this.scroller()?.nativeElement;
    if (!s) return;
    const bottom = s.scrollHeight - s.scrollTop - s.clientHeight < BOTTOM_PX;
    this.atBottom.set(bottom);
    if (bottom) this.newCount.set(0);
    if (s.scrollTop < TOP_PX && this.initialScroll) void this.store.loadOlder();
  }

  toBottom(smooth = true): void {
    const s = this.scroller()?.nativeElement;
    if (!s) return;
    s.scrollTo({ top: s.scrollHeight, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
    this.atBottom.set(true);
    this.newCount.set(0);
  }

  /** An image / player got its size: stay at the bottom when the reader is there. */
  protected onMediaLoaded(): void {
    if (this.atBottom()) this.toBottom(false);
  }

  protected quoteOf(m: ChatMessageDto): ChatQuote | null {
    if (m.replyTo === null) return null;
    const q = this.byId().get(m.replyTo);
    if (!q) return { who: '', text: this.i18n.t('chat.msg.earlier') };
    return {
      who: q.direction === 'out' ? this.i18n.t('chat.msg.you') : this.contactLabel(),
      text: snippet(q) ?? this.i18n.t(`chat.msg.kind.${q.kind}`),
    };
  }

  protected resendable(m: ChatMessageDto): boolean {
    return this.store.can().reply && !this.store.paused() && canResend(m, this.store.window().open);
  }

  /** A quote's tap: its message, briefly marked. */
  protected jump(id: number): void {
    const el = this.scroller()?.nativeElement.querySelector<HTMLElement>(`[data-mid="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    this.flash.set(id);
    setTimeout(() => this.flash.set(null), 1600);
  }

  protected reply(m: ChatMessageDto): void {
    this.replyTo.set(m);
    this.composer()?.focus();
  }

  protected openContext(): void {
    this.ctxOpen.set(true);
    afterNextRender(() => this.ctxPanel()?.nativeElement.querySelector<HTMLElement>('button')?.focus(), { injector: this.injector });
  }

  /** The side sheet closes (its ×, Esc, the backdrop): the focus goes back to «بيانات المحادثة». */
  closeContext(): void {
    if (!this.ctxOpen()) return;
    this.ctxOpen.set(false);
    afterNextRender(() => this.infoBtn()?.nativeElement.focus(), { injector: this.injector });
  }

  /* ---------------------------------------------------------------- drop a file on the thread */

  protected onDragOver(e: DragEvent): void {
    if (!this.canReply() || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    this.dragging.set(true);
  }

  protected onDragLeave(e: DragEvent): void {
    const to = e.relatedTarget as Node | null;
    if (!to || !(e.currentTarget as HTMLElement).contains(to)) this.dragging.set(false);
  }

  protected onDrop(e: DragEvent): void {
    if (!this.canReply()) return;
    e.preventDefault();
    this.dragging.set(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) void this.composer()?.takeFile(f);
  }
}
