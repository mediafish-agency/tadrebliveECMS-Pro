import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiLoader } from '@taiga-ui/core';
import { LEARNING_PLAYBACK, type PlayBeat, type PlayStart, type PlayStopReason } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { VideoApi } from './video-api';
import { watermarkText } from './video-model';

type HlsCtor = typeof import('hls.js').default;
type HlsInstance = InstanceType<HlsCtor>;

/**
 * OWNER: video-core (Phase 9b; docs/PHASE9-LMS-PLAN.md §4.5 «Staff preview», §6.5). The lesson editor's preview of a
 * READY protected video: POST LEARNING_PATHS.mediaPlay starts a staff session (one per member: a second preview anywhere
 * ends this one), hls.js plays its playlists — the staff bearer added to same-origin `/api/` URLs only, never to the
 * CDN — with S3's buffering (30 s ahead, 60 s max, 30 s behind: keys stay inside the session's window), a beat every 30 s
 * and on every seek (the key window follows the position), the member's name, the session code and the time moving over
 * the picture. The learner's player (controls, the tamper checks, native HLS) is player-embeds' component; this one is
 * the staff's check that the processing worked. hls.js is loaded with the preview only (a lazy chunk).
 */
@Component({
  selector: 'ecms-lrn-video-preview',
  imports: [TranslocoPipe, TuiButton, TuiLoader],
  styles: `
    :host { display: block; }
    .box { position: relative; inline-size: 100%; max-inline-size: 720px; aspect-ratio: 16 / 9; background: #000; border-radius: var(--ecms-radius-m); overflow: hidden; }
    video { inline-size: 100%; block-size: 100%; display: block; }
    .wm { position: absolute; pointer-events: none; color: #fff; font-size: 14px; line-height: 1.4; opacity: 0.35; text-shadow: 0 0 1px #000, 0 0 2px #000;
      transition: inset 0.6s ease; white-space: nowrap; direction: ltr; unicode-bidi: plaintext; }
    .over { position: absolute; inset: 0; display: grid; place-items: center; color: #fff; text-align: center; padding: 16px; }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 8px; }
  `,
  template: `
    @if (start(); as p) {
      <div class="box" data-testid="lrn-video-preview">
        <video #video playsinline controls disablePictureInPicture disableRemotePlayback x-webkit-airplay="deny" [attr.poster]="poster() || null"
               (contextmenu)="$event.preventDefault()" [attr.aria-label]="'learning.video.preview' | transloco"></video>
        <div class="wm" aria-hidden="true" [style.inset-block-start.%]="wmY()" [style.inset-inline-start.%]="wmX()">
          @for (l of wmLines(); track $index) { <div>{{ l }}</div> }
        </div>
        @if (stopped(); as why) {
          <div class="over" role="alert"><span>{{ 'learning.video.stopped.' + why | transloco }}</span></div>
        }
      </div>
      <div class="acts">
        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.x" (click)="close()">{{ 'learning.video.closePreview' | transloco }}</button>
      </div>
    } @else {
      <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.play" [disabled]="busy()" (click)="open()" data-testid="lrn-video-preview-open">
        @if (busy()) { <tui-loader size="s" [inheritColor]="true" /> } {{ 'learning.video.preview' | transloco }}
      </button>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnVideoPreview {
  readonly mediaId = input.required<number>();
  readonly poster = input<string | null>(null);
  private readonly api = inject(VideoApi);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(Toast);
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  protected readonly start = signal<PlayStart | null>(null);
  protected readonly busy = signal(false);
  protected readonly stopped = signal<PlayStopReason | null>(null);
  protected readonly now = signal(new Date());
  protected readonly wmX = signal(6);
  protected readonly wmY = signal(8);
  protected readonly wmLines = computed(() => watermarkText(this.start()?.watermark.lines ?? [], this.now()));
  private hls: HlsInstance | null = null;
  private timers: ReturnType<typeof setInterval>[] = [];
  private bytes = 0;
  private level: PlayBeat['level'] = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => void this.close());
  }

  protected async open(): Promise<void> {
    this.busy.set(true);
    try {
      const p = await this.api.preview(this.mediaId());
      const { default: Hls } = await import('hls.js');
      this.stopped.set(null);
      this.start.set(p);
      await new Promise((r) => setTimeout(r));
      const el = this.video()?.nativeElement;
      if (!el) return;
      if (!Hls.isSupported()) {
        this.stopped.set('expired');
        return;
      }
      const origin = location.origin;
      const hls = new Hls({
        enableWorker: false, maxBufferLength: 30, maxBufferSize: 0, maxMaxBufferLength: 60, backBufferLength: 30, capLevelToPlayerSize: true,
        xhrSetup: (xhr, url) => {
          const u = new URL(url, origin);
          const token = this.auth.accessToken();
          if (u.origin === origin && u.pathname.startsWith('/api/') && token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        },
        keyLoadPolicy: { default: {
          maxTimeToFirstByteMs: 8000, maxLoadTimeMs: 20_000,
          timeoutRetry: { maxNumRetry: LEARNING_PLAYBACK.keyRetries, retryDelayMs: LEARNING_PLAYBACK.keyRetryDelayMs, maxRetryDelayMs: LEARNING_PLAYBACK.keyRetryDelayMs },
          errorRetry: { maxNumRetry: LEARNING_PLAYBACK.keyRetries, retryDelayMs: LEARNING_PLAYBACK.keyRetryDelayMs, maxRetryDelayMs: LEARNING_PLAYBACK.keyRetryDelayMs },
        } },
      });
      this.hls = hls;
      hls.on(Hls.Events.FRAG_LOADED, (_e, d) => {
        this.bytes += d.frag.stats.loaded;
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_e, d) => {
        const h = hls.levels[d.level]?.height;
        this.level = h ? (`${h >= 1000 ? 1080 : h >= 700 ? 720 : h >= 470 ? 480 : 360}p` as PlayBeat['level']) : null;
      });
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (d.fatal) this.stopped.set(this.stopped() ?? 'expired');
      });
      el.addEventListener('seeking', () => void this.beat());
      hls.loadSource(p.masterUrl);
      hls.attachMedia(el);
      this.timers.push(setInterval(() => void this.beat(), p.heartbeatSec * 1000));
      this.timers.push(setInterval(() => this.now.set(new Date()), 15_000));
      this.timers.push(setInterval(() => this.move(), (LEARNING_PLAYBACK.watermark.moveMinSec + LEARNING_PLAYBACK.watermark.moveMaxSec) * 500));
    } catch (e) {
      this.start.set(null);
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  private move(): void {
    this.wmX.set(4 + Math.random() * 56);
    this.wmY.set(4 + Math.random() * 78);
  }

  private async beat(): Promise<void> {
    const p = this.start();
    const el = this.video()?.nativeElement;
    if (!p || !el || this.stopped()) return;
    const b: PlayBeat = {
      pos: el.currentTime || 0, playing: !el.paused, level: this.level, bytes: this.bytes, buffered: 0, visible: document.visibilityState === 'visible',
      fullscreen: !!document.fullscreenElement, events: {},
    };
    this.bytes = 0;
    try {
      const a = await this.api.beat(p.sessionId, b);
      if ('stop' in a) this.stop(a.stop);
    } catch {
      // a lost beat: the next one carries the position
    }
  }

  private stop(why: PlayStopReason): void {
    this.stopped.set(why);
    this.video()?.nativeElement.pause();
    this.hls?.stopLoad();
  }

  protected async close(): Promise<void> {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    const p = this.start();
    const pos = this.video()?.nativeElement.currentTime ?? 0;
    this.hls?.destroy();
    this.hls = null;
    this.start.set(null);
    if (p && !this.stopped()) await this.api.end(p.sessionId, pos).catch(() => undefined);
    this.stopped.set(null);
  }
}
