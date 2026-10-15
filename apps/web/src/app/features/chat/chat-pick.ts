import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { EmptyState } from '../../shared/ui/empty-state';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import { ChatStore } from './chat.store';

/** OWNER: W2. /chat on a wide screen: the thread pane before a conversation is chosen («اختر محادثة»). */
@Component({
  selector: 'ecms-chat-pick',
  imports: [TranslocoPipe, EmptyState],
  providers: [CHAT_SCOPE],
  template: `
    <div class="pick" [attr.data-testid]="TID.pick">
      <ecms-empty-state icon="messages-square" [title]="'chat.thread.pick' | transloco" [message]="'chat.thread.pickHint' | transloco" />
    </div>
  `,
  styles: `
    :host { display: flex; flex: 1 1 auto; min-block-size: 0; }
    .pick { flex: 1; display: grid; place-items: center; background: var(--ecms-canvas); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatPickPane {
  protected readonly TID = CHAT_TID_W2;

  constructor() {
    inject(ChatStore).closeThread();
  }
}
