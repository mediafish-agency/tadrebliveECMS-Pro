import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { CHAT_TID, type ChatMessageDto } from '@ecms/shared';
import { CHAT_PIPES } from './chat-format';
import { ChatMedia, type ChatMediaKind } from './chat-media';
import { TICK_ICON, mapLink, tickOf, type ReactionChip } from './chat.model';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import type { LocalSend } from './chat.store';

/** A reply's quote: who wrote the quoted message and its text (or its kind). */
export interface ChatQuote {
  who: string;
  text: string;
}

const MEDIA_KINDS: readonly string[] = ['image', 'sticker', 'audio', 'video', 'document'];

/**
 * OWNER: W2. One message of a thread: the contact's on the start side, the center's on the end side (RTL-aware: logical
 * CSS), the quote of the message it replies to, its content by kind (text, a template's text with its tag, a photo, a
 * sticker, a voice note, a video, a document, a location, «رسالة من نوع غير مدعوم»), who sent it (a staff member, or the
 * source: a reminder, an automatic message, a login link), the time, the status tick (✓ «تم الإرسال», ✓✓ «تم التسليم»,
 * blue ✓✓ «تمت القراءة»; failed with «إعادة الإرسال»; an automatic send cancelled on purpose, muted) and the reactions.
 */
@Component({
  selector: 'ecms-chat-bubble',
  imports: [TranslocoPipe, TuiButton, TuiIcon, ChatMedia, ...CHAT_PIPES],
  providers: [CHAT_SCOPE],
  host: { '[class.out]': "m().direction === 'out'", '[class.first]': 'first()', '[class.bare]': "m().kind === 'sticker'" },
  template: `
    @let msg = m();
    <div class="bubble" [attr.data-kind]="msg.kind" [attr.data-status]="msg.status" [attr.data-testid]="TID.message(msg.id)">
      <span class="sr-only">{{ (msg.direction === 'out' ? 'chat.msg.you' : 'chat.msg.contact') | transloco }}:</span>
      @if (quote(); as q) {
        <button type="button" class="quote" (click)="jump.emit(msg.replyTo!)">
          <span class="q-who">{{ q.who }}</span>
          <bdi class="q-text">{{ q.text }}</bdi>
        </button>
      }
      @if (msg.template) {
        <span class="tag"><tui-icon icon="@tui.file-text" aria-hidden="true" />{{ ('chat.templates.kind.' + msg.template.kind) | transloco }}</span>
      }
      @if (mediaKind(); as k) {
        @if (msg.media) { <ecms-chat-media [media]="msg.media" [kind]="k" (loaded)="loaded.emit()" /> }
        @else { <p class="muted-line"><tui-icon icon="@tui.file-x" />{{ ('chat.msg.kind.' + k) | transloco }}</p> }
      }
      @if (msg.kind === 'location' && msg.location; as loc) {
        <a class="loc" [href]="map()" target="_blank" rel="noopener noreferrer">
          <span class="loc-ico" aria-hidden="true"><tui-icon icon="@tui.map-pin" /></span>
          <span class="loc-text">
            <span class="loc-name">{{ loc.name || ('chat.msg.location.title' | transloco) }}</span>
            @if (loc.address) { <bdi class="loc-addr">{{ loc.address }}</bdi> }
            <span class="loc-open">{{ 'chat.msg.location.open' | transloco }}</span>
          </span>
        </a>
      }
      @if (msg.kind === 'unsupported') {
        <p class="muted-line"><tui-icon icon="@tui.circle-help" />{{ 'chat.msg.unsupported' | transloco }}</p>
      }
      @if (msg.body && msg.kind !== 'unsupported') { <p class="text" dir="auto">{{ msg.body }}</p> }
      <div class="meta">
        @if (msg.direction === 'out') {
          @if (msg.sentBy) { <bdi class="who">{{ msg.sentBy.name }}</bdi> }
          @else if (sourceKey(); as s) { <span class="who">{{ ('chat.msg.source.' + s) | transloco }}</span> }
        }
        <time class="time" [attr.datetime]="msg.at">{{ msg.at | chatTime }}</time>
        @if (tick(); as t) {
          <span class="tick" [attr.data-tick]="t" [attr.title]="('chat.msg.status.' + t) | transloco" [attr.data-testid]="TID2.tick(msg.id)">
            <tui-icon [icon]="'@tui.' + icons[t]" aria-hidden="true" /><span class="sr-only">{{ ('chat.msg.status.' + t) | transloco }}</span>
          </span>
        }
      </div>
      @if (tick() === 'failed') {
        <div class="fail" role="status">
          <tui-icon icon="@tui.circle-alert" aria-hidden="true" />
          <span [attr.title]="msg.error?.title || null">{{ 'chat.msg.status.failed' | transloco }}</span>
          @if (canResend()) {
            <button tuiButton type="button" appearance="secondary" size="xs" iconStart="@tui.refresh-cw" (click)="resend.emit()" [attr.data-testid]="TID2.resend(msg.id)">
              {{ 'chat.msg.resend' | transloco }}
            </button>
          }
        </div>
      } @else if (tick() === 'skipped') {
        <p class="skipped">{{ 'chat.msg.status.skipped' | transloco }}</p>
      }
      @if (reactions().length) {
        <span class="reacts">
          @for (r of reactions(); track r.direction) {
            <span class="react" [attr.title]="(r.direction === 'in' ? 'chat.msg.reactionIn' : 'chat.msg.reactionOut') | transloco: { emoji: r.emoji }">{{ r.emoji }}</span>
          }
        </span>
      }
    </div>
    @if (canReply() && msg.kind !== 'reaction') {
      <button tuiIconButton type="button" appearance="flat" size="xs" class="act" iconStart="@tui.reply" (click)="reply.emit()" [attr.data-testid]="TID2.reply(msg.id)">
        {{ 'chat.msg.reply' | transloco }}
      </button>
    }
  `,
  styleUrl: './chat-bubble.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatBubble {
  protected readonly TID = CHAT_TID;
  protected readonly TID2 = CHAT_TID_W2;
  protected readonly icons = TICK_ICON;
  readonly m = input.required<ChatMessageDto>();
  readonly first = input(true);
  readonly reactions = input<ReactionChip[]>([]);
  readonly quote = input<ChatQuote | null>(null);
  readonly canResend = input(false);
  readonly canReply = input(false);
  readonly resend = output<void>();
  readonly reply = output<void>();
  readonly jump = output<number>();
  readonly loaded = output<void>();

  protected readonly tick = computed(() => tickOf(this.m()));
  protected readonly mediaKind = computed<ChatMediaKind | null>(() => (MEDIA_KINDS.includes(this.m().kind) ? (this.m().kind as ChatMediaKind) : null));
  protected readonly map = computed(() => (this.m().location ? mapLink(this.m().location!) : null));
  /** an outbound message ECMS sent on its own (no staff member) */
  protected readonly sourceKey = computed(() => {
    const s = this.m().source;
    return s === 'reminder' || s === 'auto' || s === 'portal_link' || s === 'system' ? s : null;
  });
}

/**
 * OWNER: W2. A send not answered yet (the optimistic bubble: «جارٍ الإرسال…» / «جارٍ رفع الملف…»), or refused by the
 * API here (its reason, «إعادة الإرسال» with the same clientKey, «إزالة»).
 */
@Component({
  selector: 'ecms-chat-local-bubble',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiLoader, ...CHAT_PIPES],
  providers: [CHAT_SCOPE],
  host: { class: 'out first' },
  template: `
    @let l = p();
    <div class="bubble local" [attr.data-state]="l.state" data-kind="local">
      @if (l.kind === 'template' && l.template) {
        <span class="tag"><tui-icon icon="@tui.file-text" aria-hidden="true" />{{ ('chat.templates.kind.' + l.template) | transloco }}</span>
      }
      @if (l.kind === 'file') {
        @if (l.previewUrl) { <img class="local-img" [src]="l.previewUrl" alt="" /> }
        @else { <span class="local-file"><tui-icon icon="@tui.paperclip" aria-hidden="true" /><bdi>{{ l.file?.name }}</bdi></span> }
      }
      @if (l.text && !(l.kind === 'file' && l.fileKind === 'audio')) { <p class="text" dir="auto">{{ l.text }}</p> }
      <div class="meta">
        <time class="time" [attr.datetime]="l.at">{{ l.at | chatTime }}</time>
        @if (l.state === 'sending') {
          <span class="tick" data-tick="clock"><tui-loader size="xs" /><span class="sr-only">{{ (l.kind === 'file' ? 'chat.msg.uploading' : 'chat.msg.sending') | transloco }}</span></span>
        }
      </div>
      @if (l.state === 'failed') {
        <div class="fail" role="alert">
          <tui-icon icon="@tui.circle-alert" aria-hidden="true" />
          <span>{{ l.error || ('chat.msg.status.failed' | transloco) }}</span>
          <span class="fail-actions">
            <button tuiButton type="button" appearance="secondary" size="xs" iconStart="@tui.refresh-cw" (click)="retry.emit()" [attr.data-testid]="TID2.resend(l.key)">
              {{ 'chat.msg.resend' | transloco }}
            </button>
            <button tuiButton type="button" appearance="flat" size="xs" (click)="discard.emit()">{{ 'chat.msg.discard' | transloco }}</button>
          </span>
        </div>
      }
    </div>
  `,
  styleUrl: './chat-bubble.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatLocalBubble {
  protected readonly TID2 = CHAT_TID_W2;
  readonly p = input.required<LocalSend>();
  readonly retry = output<void>();
  readonly discard = output<void>();
}
