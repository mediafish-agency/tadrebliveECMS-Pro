import { ChangeDetectionStrategy, Component, ElementRef, Injector, computed, inject, model, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiTextarea } from '@taiga-ui/kit';
import { CHAT_TID, WA_LIMITS, type ChatMessageDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { CHAT_PIPES, chatFormat } from './chat-format';
import { ChatTemplateDialog, type ChatTemplateChoice } from './chat-template.dialog';
import {
  ATTACH_ACCEPT, MAX_UPLOAD_MB, attachKind, attachProblem, composeLimit, composeProblem, composerMode, sendsOnEnter, snippet, takesCaption,
  type AttachKind,
} from '@ecms/client/chat/chat.model';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import { ChatStore } from './chat.store';
import { compressImage } from './image-compress';

interface Picked {
  file: File;
  kind: AttachKind;
  /** an image's thumbnail (an object URL; revoked when the file goes) */
  preview: string | null;
}

/**
 * OWNER: W2. The composer of the open conversation (chat:reply holders only; a reader sees a line saying so):
 *  - the 24-hour window: «نافذة الرد مفتوحة حتى 6:40 م» above the field, or — closed — «انتهت نافذة الرد (24 ساعة).
 *    يمكنك إرسال قالب معتمد فقط.» with «اختيار قالب» instead of the field (an opted-out number takes no template);
 *  - plain text (no emoji picker), Enter sends, Shift+Enter a new line, ≤ 4096 (a caption ≤ 1024), the count near the end;
 *  - a file by «إرفاق ملف» or dropped on the thread: photos compressed here first, ≤ 10 MB («الملف أكبر من الحد المسموح به
 *    (10 ميجابايت)»), the types the API takes; the text becomes its caption (none on a voice note);
 *  - a reply to a message (the bar above the field, «إلغاء الرد»);
 *  - paused by Meta: the warning, nothing sent.
 * Every send appears at once as an optimistic bubble (the store).
 */
@Component({
  selector: 'ecms-chat-composer',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiIcon, TuiLoader, TuiTextfield, TuiTextarea, ...CHAT_PIPES],
  providers: [CHAT_SCOPE],
  templateUrl: './chat-composer.html',
  styleUrl: './chat-composer.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatComposer {
  protected readonly TID = CHAT_TID;
  protected readonly TID2 = CHAT_TID_W2;
  protected readonly accept = ATTACH_ACCEPT;
  protected readonly store = inject(ChatStore);
  private readonly i18n = inject(I18nService);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly injector = inject(Injector);
  private readonly f = chatFormat(this.i18n);

  /** the message being answered (the thread sets it from a bubble's «رد») */
  readonly replyTo = model<ChatMessageDto | null>(null);

  private readonly field = viewChild<ElementRef<HTMLTextAreaElement>>('field');
  private readonly picker = viewChild<ElementRef<HTMLInputElement>>('picker');

  protected readonly text = signal('');
  protected readonly picked = signal<Picked | null>(null);
  protected readonly preparing = signal(false);
  protected readonly fileError = signal<string | null>(null);

  protected readonly win = this.store.window;
  protected readonly optedOut = computed(() => this.store.conversation()?.optedOut === true);
  protected readonly windowText = computed(() => {
    const until = this.win().until;
    this.store.now();
    return until ? this.i18n.t('chat.composer.windowOpen', { time: this.f.windowEnd(until) }) : '';
  });
  protected readonly limit = computed(() => composeLimit(!!this.picked()));
  protected readonly length = computed(() => this.text().trim().length);
  protected readonly showCount = computed(() => this.length() > this.limit() - 200);
  protected readonly countText = computed(() => this.i18n.t('chat.composer.count', { n: this.f.num(this.length()), max: this.f.num(this.limit()) }));
  protected readonly problem = computed(() => composeProblem(this.text(), !!this.picked()));
  protected readonly captionOff = computed(() => !!this.picked() && !takesCaption(this.picked()!.kind));
  /** readonly / closed (the template picker) / open (chat.model.ts composerMode) */
  protected readonly mode = computed(() => composerMode(this.store.can(), this.win().open, this.optedOut(), this.store.paused()));
  protected readonly canSend = computed(() => this.mode().send && !this.preparing() && (this.captionOff() ? !!this.picked() : this.problem() === null));
  protected readonly replyWho = computed(() => {
    const m = this.replyTo();
    if (!m) return '';
    return m.direction === 'out' ? this.i18n.t('chat.msg.you') : this.store.conversation()?.profileName?.trim() || this.f.phone(this.store.conversation()?.phone);
  });
  protected readonly replyText = computed(() => {
    const m = this.replyTo();
    return m ? (snippet(m) ?? this.i18n.t(`chat.msg.kind.${m.kind}`)) : '';
  });

  protected onKey(e: KeyboardEvent): void {
    if (!sendsOnEnter(e)) return;
    e.preventDefault();
    void this.send();
  }

  async send(): Promise<void> {
    if (!this.canSend()) return;
    const p = this.picked();
    if (p) {
      const caption = takesCaption(p.kind) ? this.text().trim() || null : null;
      this.dropFile();
      if (caption) this.text.set('');
      this.replyTo.set(null);
      await this.store.sendFile(p.file, caption);
      return;
    }
    const text = this.text().trim();
    const reply = this.replyTo();
    this.text.set('');
    this.replyTo.set(null);
    this.focus();
    await this.store.sendText(text, reply?.id ?? null);
  }

  protected browse(): void {
    this.picker()?.nativeElement.click();
  }

  protected onPick(e: Event): void {
    const el = e.target as HTMLInputElement;
    const f = el.files?.[0];
    el.value = '';
    if (f) void this.takeFile(f);
  }

  /** A picked or dropped file: checked, a photo compressed, then held until «إرسال». */
  async takeFile(f: File): Promise<void> {
    if (this.mode().mode !== 'open') return;
    this.fileError.set(null);
    const problem = attachProblem(f);
    if (problem) {
      this.fileError.set(this.problemText(problem));
      return;
    }
    const kind = attachKind(f)!;
    let file = f;
    if (kind === 'image') {
      this.preparing.set(true);
      try {
        file = await compressImage(f, WA_LIMITS.mediaOutMaxBytes);
      } finally {
        this.preparing.set(false);
      }
    }
    if (file.size > WA_LIMITS.mediaOutMaxBytes) {
      this.fileError.set(this.problemText('too_large'));
      return;
    }
    this.dropFile();
    this.picked.set({ file, kind, preview: kind === 'image' ? URL.createObjectURL(file) : null });
    this.focus();
  }

  protected dropFile(): void {
    const p = this.picked();
    if (p?.preview) URL.revokeObjectURL(p.preview);
    this.picked.set(null);
  }

  private problemText(p: 'type' | 'too_large'): string {
    return p === 'type' ? this.i18n.t('chat.composer.badType') : this.i18n.t('chat.composer.tooLarge', { mb: this.f.num(MAX_UPLOAD_MB) });
  }

  /** «اختيار قالب»: a template and the student it is about → sent (the server fills its parameters). */
  async pickTemplate(): Promise<void> {
    const c = this.store.conversation();
    if (!c) return;
    const choice = await this.dialogs.open<ChatTemplateChoice>(ChatTemplateDialog, {
      label: this.i18n.t('chat.templates.title'), size: 'm', injector: this.injector,
    });
    if (choice) await this.store.sendTemplate(choice.kind, choice.studentId, choice.preview);
  }

  focus(): void {
    queueMicrotask(() => this.field()?.nativeElement.focus());
  }
}
