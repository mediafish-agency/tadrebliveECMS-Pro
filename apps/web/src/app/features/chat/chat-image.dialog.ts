import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { dialogContext } from '../../core/ui/dialogs';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import { ChatStore } from './chat.store';

export interface ChatImageData {
  /** the blob URL the thread already holds */
  url: string;
  mediaId: number;
  filename: string;
}

/** OWNER: W2. A photo of a conversation, large («تنزيل» saves it under its name). */
@Component({
  selector: 'ecms-chat-image-dialog',
  imports: [TranslocoPipe, TuiButton],
  providers: [CHAT_SCOPE],
  template: `
    <figure class="fig" [attr.data-testid]="TID.lightbox">
      <img [src]="ctx.data.url" [alt]="'chat.image.title' | transloco" />
    </figure>
    <div class="dialog-actions">
      <button tuiButton type="button" appearance="secondary" iconStart="@tui.download" (click)="download()">{{ 'chat.image.download' | transloco }}</button>
      <button tuiButton type="button" appearance="accent" (click)="ctx.close()">{{ 'chat.image.close' | transloco }}</button>
    </div>
  `,
  styles: `
    .fig { margin: 0; display: grid; place-items: center; background: var(--ecms-surface-2); border-radius: var(--ecms-radius-m); overflow: hidden; }
    img { display: block; max-inline-size: 100%; max-block-size: 70dvh; object-fit: contain; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatImageDialog {
  protected readonly TID = CHAT_TID_W2;
  protected readonly ctx = dialogContext<ChatImageData, void>();
  private readonly store = inject(ChatStore);

  protected download(): void {
    void this.store.download(this.ctx.data.mediaId, this.ctx.data.filename);
  }
}
