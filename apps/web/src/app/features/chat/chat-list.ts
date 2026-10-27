import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild, viewChildren } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiTextfield } from '@taiga-ui/core';
import { TuiAvatar, TuiBadgeNotification, TuiButtonLoading, TuiChip, TuiSkeleton } from '@taiga-ui/kit';
import { CHAT_FILTERS, CHAT_TID, type ChatConversationDto, type ChatFilter } from '@ecms/shared';
import { EmptyState } from '../../shared/ui/empty-state';
import { CHAT_PIPES } from './chat-format';
import { UserAvatar } from '../../shared/ui/user-avatar';
import { avatarName, contactName, initials, previewOf, replyWindow } from '@ecms/client/chat/chat.model';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import { ChatStore } from './chat.store';

/**
 * OWNER: W2. The conversation list (the master pane): the search (a student's name → their numbers, the number's digits,
 * the WhatsApp profile name), the filters «الكل / غير المقروءة / المسندة إليّ / غير المسندة / المغلقة», and one row per
 * conversation — avatar initials, the contact's name or number (left to right), the matched students, the preview, the
 * time, the unread count, the assignee and the reply window's dot. Rows are links (/chat/:id) with a roving tab stop:
 * ↑ ↓ Home End move between them, Enter opens. The next page loads near the end of the scroll (and by «عرض المزيد»).
 */
@Component({
  selector: 'ecms-chat-list',
  imports: [
    RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiInput, TuiTextfield, TuiAvatar, TuiBadgeNotification, TuiButtonLoading, TuiChip, TuiSkeleton, EmptyState,
    UserAvatar, ...CHAT_PIPES,
  ],
  providers: [CHAT_SCOPE],
  templateUrl: './chat-list.html',
  styleUrl: './chat-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatList {
  protected readonly TID = CHAT_TID;
  protected readonly TID2 = CHAT_TID_W2;
  protected readonly store = inject(ChatStore);
  protected readonly filters = CHAT_FILTERS;
  protected readonly skeletons = [1, 2, 3, 4, 5, 6];

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly rows = viewChildren<ElementRef<HTMLAnchorElement>>('row');
  /** the row holding the list's tab stop */
  private readonly focusIndex = signal(-1);

  protected readonly tooShort = computed(() => {
    const q = this.store.query().trim();
    return q.length > 0 && q.length < 2;
  });
  protected readonly stop = computed(() => {
    const i = this.focusIndex();
    const list = this.store.list();
    if (i >= 0 && i < list.length) return i;
    const sel = list.findIndex((c) => c.id === this.store.selectedId());
    return sel >= 0 ? sel : 0;
  });

  protected name(c: ChatConversationDto): string | null {
    return contactName(c);
  }
  protected initialsOf(c: ChatConversationDto): string | null {
    return initials(avatarName(c));
  }
  protected windowOpen(c: ChatConversationDto): boolean {
    return replyWindow(c, this.store.now()).open;
  }
  protected previewKind(c: ChatConversationDto): string | null {
    const p = previewOf(c.lastPreview);
    return p && 'kind' in p ? p.kind : null;
  }
  protected previewText(c: ChatConversationDto): string | null {
    const p = previewOf(c.lastPreview);
    return p && 'text' in p ? p.text : null;
  }
  protected mine(c: ChatConversationDto): boolean {
    return c.assignedTo?.id === this.store.meId();
  }

  protected pick(f: ChatFilter): void {
    this.focusIndex.set(-1);
    this.store.setFilter(f);
    this.scroller()?.nativeElement.scrollTo({ top: 0 });
  }

  protected onSearch(e: Event): void {
    this.focusIndex.set(-1);
    this.store.setQuery((e.target as HTMLInputElement).value);
  }

  protected clear(): void {
    this.store.setQuery('');
  }

  /** The next page when the end of the list comes near. */
  protected onScroll(): void {
    const el = this.scroller()?.nativeElement;
    if (el && el.scrollTop + el.clientHeight > el.scrollHeight - 240) void this.store.loadMore();
  }

  /** ↑ ↓ Home End: the tab stop moves between the rows (the focused row is the one Enter opens). */
  protected onKey(e: KeyboardEvent): void {
    const n = this.store.list().length;
    if (!n) return;
    const cur = this.rows().findIndex((r) => r.nativeElement === e.target);
    const from = cur >= 0 ? cur : this.stop();
    let to = from;
    if (e.key === 'ArrowDown') to = Math.min(n - 1, from + 1);
    else if (e.key === 'ArrowUp') to = Math.max(0, from - 1);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = n - 1;
    else return;
    e.preventDefault();
    this.focusIndex.set(to);
    this.rows()[to]?.nativeElement.focus();
    if (to === n - 1) void this.store.loadMore();
  }

  protected onFocus(i: number): void {
    this.focusIndex.set(i);
  }
}
