import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { TuiAvatar, TuiButtonLoading, TuiChevron } from '@taiga-ui/kit';
import { CHAT_TID, type UserRef } from '@ecms/shared';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { CopyButton } from '../../core/ui/copy-button';
import { CHAT_ASSIGNEES_PATH } from '@ecms/client/chat/chat-api';
import { CHAT_PIPES, chatFormat } from './chat-format';
import { UserAvatar } from '../../shared/ui/user-avatar';
import { avatarName, contactName, contextActions, initials, type ChatAction } from '@ecms/client/chat/chat.model';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import { ChatStore } from './chat.store';

/**
 * OWNER: W2. The open conversation's details (a column on a wide screen, a side sheet otherwise): the contact (the
 * WhatsApp name, the number left to right), the students this number belongs to (each with «فتح ملف الطالب», the full
 * student page) or «رقم غير مسجّل لدى المركز», the reply window, the assignee with «إسناد إلى» (chat:reply), the state
 * with «إغلاق المحادثة» / «إعادة فتح المحادثة», the opt-out with «إيقاف الرسائل لهذا الرقم» / «السماح بالرسائل مرة
 * أخرى» (asked first), and «حذف المحادثة» (whatsapp:manage only; asked first: «هل تريد حذف هذه المحادثة نهائيًا؟»).
 */
@Component({
  selector: 'ecms-chat-context',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiDataList, TuiDropdown, TuiIcon, TuiAvatar, TuiChevron, CopyButton, UserAvatar, ...CHAT_PIPES],
  providers: [CHAT_SCOPE],
  templateUrl: './chat-context.html',
  styleUrl: './chat-context.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatContext {
  protected readonly TID = CHAT_TID;
  protected readonly TID2 = CHAT_TID_W2;
  protected readonly store = inject(ChatStore);
  private readonly confirm = inject(ConfirmService);
  private readonly i18n = inject(I18nService);
  private readonly f = chatFormat(this.i18n);
  /** the side sheet's «إغلاق» (narrow screens) */
  readonly closed = output<void>();

  protected readonly c = this.store.conversation;
  protected readonly assignOpen = signal(false);
  protected readonly hasAssigneeList = CHAT_ASSIGNEES_PATH !== null;
  protected readonly name = computed(() => (this.c() ? contactName(this.c()!) : null));
  protected readonly initials = computed(() => (this.c() ? initials(avatarName(this.c()!)) : null));
  protected readonly windowText = computed(() => {
    const until = this.store.window().until;
    this.store.now();
    return until ? this.i18n.t('chat.context.windowOpen', { time: this.f.windowEnd(until) }) : this.i18n.t('chat.context.windowClosed');
  });

  /** the actions this user has on this conversation (chat.model.ts contextActions) */
  protected readonly actions = computed(() => (this.c() ? contextActions(this.store.can(), this.c()!) : []));
  protected has(a: ChatAction): boolean {
    return this.actions().includes(a);
  }

  protected isMe(u: UserRef): boolean {
    return u.id === this.store.meId();
  }

  protected openAssign(open: boolean): void {
    this.assignOpen.set(open);
    if (open) void this.store.ensureAssignees();
  }

  protected async assign(userId: number | null): Promise<void> {
    this.assignOpen.set(false);
    if (userId === (this.c()?.assignedTo?.id ?? null)) return;
    await this.store.assign(userId);
  }

  protected setClosed(closed: boolean): Promise<boolean> {
    return this.store.setClosed(closed);
  }

  protected async optOut(on: boolean): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t(on ? 'chat.context.optOutConfirm' : 'chat.context.optInConfirm'),
      message: this.i18n.t(on ? 'chat.context.optOutMessage' : 'chat.context.optInMessage'),
      confirmText: this.i18n.t(on ? 'chat.context.optOut' : 'chat.context.optIn'),
      danger: on, icon: on ? 'bell-off' : 'bell-ring',
    });
    if (ok) await this.store.setOptedOut(on);
  }

  protected async remove(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('chat.context.deleteConfirm'), message: this.i18n.t('chat.context.deleteMessage'),
      confirmText: this.i18n.t('chat.context.delete'), danger: true, icon: 'trash-2',
    });
    if (ok) await this.store.remove();
  }
}
