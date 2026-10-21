import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, output, signal, viewChild,
} from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { LEARN_TID } from '@ecms/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { isYoutubeId, youtubeInfo } from './learn-model';

/** The player's origin: the frame's address, the messages' check and the CSP's frame-src (L-X) are this one. */
export const YOUTUBE_ORIGIN = 'https://www.youtube-nocookie.com';

/** A window of our own origin (reading its address throws for any other). */
function sameOrigin(w: Window): boolean {
  try {
    return typeof w.location.href === 'string';
  } catch {
    return false;
  }
}

/** YouTube's player states (the widget protocol): -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued. */
export const YT_PLAYING = 1;
export const YT_ENDED = 0;

/**
 * OWNER: L-W3. A YouTube lesson's player behind a press-to-load FACADE (docs/PHASE9-LMS-PLAN.md §9.2, L-X): nothing is
 * asked of YouTube before «تشغيل الفيديو» (no frame, no thumbnail — img-src is 'self'), then the privacy-enhanced
 * player (www.youtube-nocookie.com, the only frame-src the learning CSP adds), with `enablejsapi` so it reports its time
 * and state by postMessage (the widget protocol; no YouTube script on our page: script-src stays 'self'). Messages are
 * taken only from that origin and from this frame. The frame sends the page's origin only
 * (`strict-origin-when-cross-origin`; YouTube refuses an embed without it).
 */
@Component({
  selector: 'ecms-learn-youtube',
  imports: [TranslocoDirective, TuiIcon],
  template: `
    <div class="yt" *transloco="let t" [attr.data-testid]="TID.lesson.youtube">
      @if (src(); as s) {
        <iframe #frame [src]="s" [title]="title()" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
                referrerpolicy="strict-origin-when-cross-origin" (load)="listen()"></iframe>
      } @else {
        <button type="button" class="facade" (click)="play()" [disabled]="!valid()" [attr.data-testid]="TID.lesson.youtubePlay">
          <span class="play" aria-hidden="true"><tui-icon icon="@tui.play" /></span>
          <span class="label">{{ t('portal.learn.youtube.play') }}</span>
          <span class="hint">{{ t('portal.learn.youtube.hint') }}</span>
        </button>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .yt { position: relative; inline-size: 100%; aspect-ratio: 16 / 9; border-radius: var(--ecms-radius-m); overflow: hidden; background: #111; }
    iframe { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; border: 0; }
    .facade { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 16px;
      border: 0; cursor: pointer; color: #fff; background: radial-gradient(circle at 50% 40%, #3a3a3a, #111); font: inherit; text-align: center; }
    .facade:focus-visible { outline: 3px solid var(--ecms-focus); outline-offset: -3px; }
    .play { display: grid; place-items: center; inline-size: 68px; block-size: 48px; border-radius: 14px; background: #e00; tui-icon { font-size: 26px; } }
    .label { font-weight: 600; font-size: 16px; }
    .hint { font-size: 12px; color: #ddd; max-inline-size: 40ch; line-height: 1.6; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnYoutube {
  protected readonly TID = LEARN_TID;
  private sanitizer = inject(DomSanitizer);
  private i18n = inject(I18nService);
  private frame = viewChild<ElementRef<HTMLIFrameElement>>('frame');

  readonly videoId = input.required<string>();
  readonly title = input('');
  /** where to start (the last position), seconds */
  readonly startAt = input(0);
  /** every report of the player: its time and whether it plays */
  readonly tick = output<{ time: number; playing: boolean }>();
  /** the video reached its end */
  readonly ended = output<void>();

  protected readonly valid = computed(() => isYoutubeId(this.videoId()));
  protected readonly src = signal<SafeResourceUrl | null>(null);
  private state = -1;
  private time = 0;
  private heard = false;
  private retry: ReturnType<typeof setInterval> | null = null;

  constructor() {
    const onMessage = (e: MessageEvent) => this.onMessage(e);
    window.addEventListener('message', onMessage);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('message', onMessage);
      if (this.retry) clearInterval(this.retry);
    });
  }

  /** «تشغيل الفيديو»: only now the frame (an id that is not one never reaches an address). */
  protected play(): void {
    const id = this.videoId();
    if (!isYoutubeId(id)) return;
    const q = new URLSearchParams({
      autoplay: '1', enablejsapi: '1', rel: '0', playsinline: '1', hl: this.i18n.lang(), origin: location.origin,
      ...(this.startAt() > 1 ? { start: String(Math.floor(this.startAt())) } : {}),
    });
    // a fixed origin + a checked id: the only address this frame can have
    this.src.set(this.sanitizer.bypassSecurityTrustResourceUrl(`${YOUTUBE_ORIGIN}/embed/${id}?${q.toString()}`));
  }

  /** The frame loaded: ask the player to report (again until it answers: it may not be ready at `load`). */
  protected listen(): void {
    let tries = 0;
    const ask = () => {
      const w = this.frame()?.nativeElement.contentWindow;
      if (!w || this.heard || ++tries > 20) {
        if (this.retry) clearInterval(this.retry);
        this.retry = null;
        return;
      }
      // still the frame's first blank document (our own origin; some browsers fire `load` for it): not yet the player
      if (sameOrigin(w)) return;
      w.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YOUTUBE_ORIGIN);
      w.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 1, channel: 'widget' }), YOUTUBE_ORIGIN);
    };
    ask();
    if (this.retry) clearInterval(this.retry);
    this.retry = setInterval(ask, 500);
  }

  private onMessage(e: MessageEvent): void {
    if (e.origin !== YOUTUBE_ORIGIN || !this.frame() || e.source !== this.frame()!.nativeElement.contentWindow) return;
    const info = youtubeInfo(e.data);
    if (!info) return;
    this.heard = true;
    if (info.state !== undefined) {
      const was = this.state;
      this.state = info.state;
      if (info.state === YT_ENDED && was !== YT_ENDED) this.ended.emit();
    }
    if (info.time !== undefined) this.time = info.time;
    if (info.time !== undefined || info.state !== undefined) this.tick.emit({ time: this.time, playing: this.state === YT_PLAYING });
  }
}
