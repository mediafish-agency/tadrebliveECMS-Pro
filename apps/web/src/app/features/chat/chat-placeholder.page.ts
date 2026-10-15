import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { CHAT_TID } from '@ecms/shared';
import { PageHeader } from '../../core/ui/page-header';
import { EmptyState } from '../../shared/ui/empty-state';

/** OWNER: W2. wa-0's placeholder of «محادثات واتساب» («قريبًا») until the inbox lands. */
@Component({
  selector: 'ecms-chat-placeholder',
  imports: [TranslocoPipe, PageHeader, EmptyState],
  template: `
    <section class="page" [attr.data-testid]="TID.placeholder">
      <ecms-page-header [title]="'nav.chat' | transloco" icon="message-circle" [pinnable]="false" />
      <ecms-empty-state icon="message-circle" [title]="'common.comingSoonTitle' | transloco" [message]="'common.comingSoon' | transloco" />
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatPlaceholderPage {
  protected readonly TID = CHAT_TID;
}
