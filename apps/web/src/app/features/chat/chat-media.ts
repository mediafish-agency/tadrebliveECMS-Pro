import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { chatSafeFilename, type ChatMediaDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { CHAT_PIPES } from './chat-format';
import { ChatImageDialog } from './chat-image.dialog';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import { ChatStore } from './chat.store';
import { blobMediaAllowed } from './media-csp';

export type ChatMediaKind = 'image' | 'sticker' | 'audio' | 'video' | 'document';

/**
 * The name «تنزيل» saves a file under: the API's Content-Disposition rule (@ecms/shared chatSafeFilename) — the sender's
 * name without its path / control / bidi characters, with the extension of the SNIFFED type (R5: `invoice.bat` holding a
 * PDF saves as `invoice.pdf`, never as a script); `media-<id>.<ext>` when Meta sent no name.
 */
export function downloadName(media: Pick<ChatMediaDto, 'filename' | 'mime' | 'id'>): string {
  return chatSafeFilename(media.filename, media.id, media.mime);
}

/**
 * OWNER: W2. One media object of a message, fetched as a blob through the store (the Authorization header goes with the
 * request: no token ever appears in a URL) once it comes into view: a photo (a tap opens it large), a sticker, a voice
 * note / audio file and a video (players only when the page's CSP lets blob: media play — media-csp.ts —, else
 * «تنزيل»), a document («تنزيل» under its own name). Not stored yet («جارٍ تنزيل الملف…»: a `message` frame follows),
 * or never viewable (failed / too large / blocked): a muted line.
 */
@Component({
  selector: 'ecms-chat-media',
  imports: [NgTemplateOutlet, TranslocoPipe, TuiButton, TuiIcon, TuiLoader, ...CHAT_PIPES],
  providers: [CHAT_SCOPE],
  template: `
    @let m = media();
    @if (m.status !== 'stored') {
      <p class="note" [class.wait]="m.status === 'pending'">
        @if (m.status === 'pending') { <tui-loader size="xs" /> } @else { <tui-icon icon="@tui.file-x" /> }
        {{ ('chat.msg.media.' + m.status) | transloco }}
      </p>
    } @else {
      @switch (kind()) {
        @case ('image') {
          <button type="button" class="photo" [class.ready]="!!url()" (click)="openPhoto()" [disabled]="!url()"
                  [attr.aria-label]="'chat.msg.media.open' | transloco" [attr.data-testid]="TID.image(m.id)">
            @if (url(); as u) { <img [src]="u" alt="" (load)="loaded.emit()" /> }
            @else if (state() === 'failed') { <span class="ph bad"><tui-icon icon="@tui.image-off" />{{ 'chat.msg.media.loadError' | transloco }}</span> }
            @else { <span class="ph"><tui-loader size="s" /></span> }
          </button>
          @if (state() === 'failed') { <button tuiButton type="button" appearance="flat" size="xs" (click)="load()">{{ 'chat.msg.media.retry' | transloco }}</button> }
        }
        @case ('sticker') {
          <span class="sticker">
            @if (url(); as u) { <img [src]="u" [alt]="'chat.msg.kind.sticker' | transloco" (load)="loaded.emit()" /> }
            @else { <span class="ph"><tui-loader size="s" /></span> }
          </span>
        }
        @case ('audio') {
          @if (players() && url(); as u) {
            <audio class="audio" controls preload="metadata" [src]="u" (loadedmetadata)="loaded.emit()"></audio>
          } @else {
            <ng-container [ngTemplateOutlet]="file" />
          }
        }
        @case ('video') {
          @if (players() && playing() && url(); as u) {
            <video class="video" controls autoplay playsinline [src]="u" (loadedmetadata)="loaded.emit()"></video>
          } @else if (players()) {
            <button type="button" class="video-tile" (click)="play()" [attr.aria-label]="'chat.msg.media.play' | transloco">
              @if (state() === 'loading') { <tui-loader size="m" /> } @else { <tui-icon icon="@tui.play" /> }
              <span class="meta">{{ 'chat.msg.kind.video' | transloco }} @if (m.bytes) { · {{ m.bytes | chatSize }} }</span>
            </button>
          } @else {
            <ng-container [ngTemplateOutlet]="file" />
          }
        }
        @default {
          <ng-container [ngTemplateOutlet]="file" />
        }
      }
    }
    <ng-template #file>
      <div class="file">
        <span class="file-ico" aria-hidden="true"><tui-icon [icon]="fileIcon()" /></span>
        <span class="file-text">
          @if (media().filename) {
            <bdi class="file-name">{{ name() }}</bdi>
            <span class="file-meta">{{ ('chat.msg.kind.' + kind()) | transloco }}@if (media().bytes) { · {{ media().bytes | chatSize }} }</span>
          } @else {
            <span class="file-name">{{ ('chat.msg.kind.' + kind()) | transloco }}</span>
            @if (media().bytes) { <span class="file-meta">{{ media().bytes | chatSize }}</span> }
          }
          @if ((kind() === 'audio' || kind() === 'video') && players() === false) { <span class="file-meta">{{ 'chat.msg.media.noPlayer' | transloco }}</span> }
        </span>
        <button tuiIconButton type="button" appearance="secondary" size="s" iconStart="@tui.download" (click)="download()"
                [attr.data-testid]="TID.download(media().id)">{{ 'chat.msg.media.download' | transloco }}</button>
      </div>
    </ng-template>
  `,
  styleUrl: './chat-media.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatMedia {
  protected readonly TID = CHAT_TID_W2;
  readonly media = input.required<ChatMediaDto>();
  readonly kind = input.required<ChatMediaKind>();
  /** the image / player got its size (the thread keeps its bottom) */
  readonly loaded = output<void>();

  private readonly store = inject(ChatStore);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly url = signal<string | null>(null);
  protected readonly state = signal<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  /** blob: audio / video may play here (null until the page's policy is known) */
  protected readonly players = signal<boolean | null>(null);
  protected readonly playing = signal(false);
  protected readonly name = computed(() => downloadName(this.media()));
  protected readonly fileIcon = computed(() => {
    const k = this.kind();
    if (k === 'audio') return '@tui.file-audio';
    if (k === 'video') return '@tui.file-video';
    return /pdf/.test(this.media().mime) ? '@tui.file-text' : '@tui.file';
  });

  /** the media id the loading was set up for (a `pending` object becomes `stored` later: a `message` frame refetches it) */
  private setupFor: number | null = null;

  constructor() {
    const destroyRef = inject(DestroyRef);
    effect(() => {
      const m = this.media();
      const k = this.kind();
      if (m.status !== 'stored' || this.setupFor === m.id) return;
      untracked(() => {
        this.setupFor = m.id;
        afterNextRender(() => this.setup(k, destroyRef), { injector: this.injector });
      });
    });
  }

  private setup(k: ChatMediaKind, destroyRef: DestroyRef): void {
    if (k === 'document') return;
    if (k === 'audio' || k === 'video') {
      void blobMediaAllowed().then((ok) => {
        this.players.set(ok);
        if (ok && k === 'audio') this.whenVisible(destroyRef, () => void this.load());
      });
      return;
    }
    this.whenVisible(destroyRef, () => void this.load());
  }

  /** Runs `then` once the element is near the viewport (at once without IntersectionObserver). */
  private whenVisible(destroyRef: DestroyRef, then: () => void): void {
    const win = this.host.nativeElement.ownerDocument.defaultView;
    if (!win || typeof win.IntersectionObserver !== 'function') {
      then();
      return;
    }
    const io = new win.IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        then();
      }
    }, { rootMargin: '300px 0px' });
    io.observe(this.host.nativeElement);
    destroyRef.onDestroy(() => io.disconnect());
  }

  async load(): Promise<void> {
    if (this.state() === 'loading' || this.url()) return;
    this.state.set('loading');
    try {
      this.url.set(await this.store.mediaUrl(this.media().id));
      this.state.set('ready');
    } catch {
      this.state.set('failed');
    }
  }

  protected async play(): Promise<void> {
    await this.load();
    if (this.url()) this.playing.set(true);
  }

  protected download(): void {
    void this.store.download(this.media().id, this.name());
  }

  protected async openPhoto(): Promise<void> {
    const url = this.url();
    if (!url) return;
    await this.dialogs.open(ChatImageDialog, {
      label: this.i18n.t('chat.image.title'), size: 'l', injector: this.injector, data: { url, mediaId: this.media().id, filename: this.name() },
    });
  }
}
