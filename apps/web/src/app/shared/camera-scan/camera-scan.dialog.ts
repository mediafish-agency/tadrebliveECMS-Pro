import {
  ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, viewChild,
} from '@angular/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { dialogContext } from '../../core/ui/dialogs';
import {
  CameraScanner, ReadGate, type CameraMemory, type FrameGrabber, type MediaDevicesLike, type ScannerView, type StreamLike,
} from './camera-scanner';
import { cropRect, decodeSize, pickDecoder, type BarcodeDetectorCtor, type FrameDecoder } from './scan-decoder';

/** Shared by every opening in this tab: the same code right after a read is ignored; the camera picked stays picked. */
const GATE = new ReadGate();
const MEMORY: CameraMemory = { deviceId: null };

const loadZxing = (): Promise<FrameDecoder> => import('./zxing-decoder').then((m) => m.createZxingDecoder());

/** The <video> shows the stream; each grab draws the part under the framing box into a canvas (scaled down). */
export function videoGrabber(video: HTMLVideoElement, frame: HTMLElement, doc: Document): FrameGrabber {
  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return {
    async attach(stream: StreamLike) {
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream as unknown as MediaStream;
      try {
        await video.play();
      } catch {
        // muted inline video may always play; a refusal only means no frames (nothing read)
      }
    },
    detach() {
      video.srcObject = null;
    },
    grab() {
      if (!ctx || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
      const view = video.getBoundingClientRect();
      const box = frame.getBoundingClientRect();
      const r = cropRect({ w: video.videoWidth, h: video.videoHeight }, { w: view.width, h: view.height }, { w: box.width, h: box.height });
      const s = decodeSize(r);
      if (canvas.width !== s.w) canvas.width = s.w;
      if (canvas.height !== s.h) canvas.height = s.h;
      ctx.drawImage(video, r.x, r.y, r.w, r.h, 0, 0, s.w, s.h);
      return { source: canvas, pixels: () => ctx.getImageData(0, 0, s.w, s.h) };
    },
  };
}

/**
 * The camera scanner on screen (opened by camera-scan.ts in a full-screen Taiga dialog): the live picture, a card-shaped
 * framing box, «وجّه الكاميرا إلى رمز QR أو الرمز الشريطي», «إلغاء» (Esc too), «تبديل الكاميرا» with more than one camera,
 * the torch when the camera has one; why the camera did not start, with «إعادة المحاولة». A read closes it with the text.
 * The logic is CameraScanner (camera-scanner.ts). Mobile-first: the picture fills the screen, the bars follow the safe
 * areas, every control is 56 px; RTL through logical properties; the bars and the error panel on the theme's tokens.
 */
@Component({
  selector: 'ecms-camera-scan',
  imports: [TranslocoDirective, TuiButton, TuiHint, TuiIcon, TuiLoader],
  providers: [provideTranslocoScope('pos')],
  host: { '[attr.data-testid]': 'TID.dialog', '[attr.data-phase]': 'view().phase', '[attr.data-decoder]': 'view().decoder' },
  template: `
    <ng-container *transloco="let t; read: 'pos.camera'">
      <video #video class="video" [class.mirrored]="view().mirrored" autoplay muted playsinline disablepictureinpicture
             aria-hidden="true" [attr.data-testid]="TID.video"></video>
      <div #frame class="frame" [class.live]="view().phase === 'live'" aria-hidden="true">
        <span class="corner c1"></span><span class="corner c2"></span><span class="corner c3"></span><span class="corner c4"></span>
        <span class="beam"></span>
      </div>

      <header class="bar top">
        <p class="title" aria-hidden="true">{{ t('title') }}</p>
        @if (view().phase !== 'error') {
          <p class="hint" role="status">{{ view().phase === 'starting' ? t('starting') : t('hint') }}</p>
        }
      </header>

      @if (view().phase === 'starting') {
        <tui-loader class="loader" size="xl" [inheritColor]="true" />
      }

      @if (view().phase === 'error' && view().error; as code) {
        <section class="error" role="alert" [attr.data-testid]="TID.error" [attr.data-error]="code">
          <tui-icon icon="@tui.camera-off" class="error-ico" />
          <h3 class="error-title">{{ t('errorTitle') }}</h3>
          <p class="error-text">{{ t('errors.' + code) }}</p>
          @if (retryable()) {
            <button tuiButton type="button" size="l" appearance="primary" iconStart="@tui.refresh-ccw" [attr.data-testid]="TID.retry"
                    (click)="retry()">{{ t('retry') }}</button>
          }
        </section>
      }

      <footer class="bar bottom">
        <span class="side">
          @if (view().torch !== 'none') {
            <button tuiIconButton type="button" size="l" appearance="secondary" [iconStart]="view().torch === 'on' ? '@tui.flashlight-off' : '@tui.flashlight'"
                    [tuiHint]="view().torch === 'on' ? t('torchOff') : t('torchOn')"
                    [attr.data-testid]="TID.torch" (click)="torch()">{{ view().torch === 'on' ? t('torchOff') : t('torchOn') }}</button>
          }
        </span>
        <button tuiButton type="button" size="l" appearance="secondary" iconStart="@tui.x" class="cancel" [attr.data-testid]="TID.cancel"
                (click)="cancel()">{{ t('cancel') }}</button>
        <span class="side end">
          @if (view().cameras > 1) {
            <button tuiIconButton type="button" size="l" appearance="secondary" iconStart="@tui.switch-camera" [tuiHint]="t('switch')"
                    [attr.data-testid]="TID.switch" [disabled]="view().phase === 'starting'" (click)="switchCamera()">{{ t('switch') }}</button>
          }
        </span>
      </footer>
    </ng-container>
  `,
  styles: `
    :host {
      position: absolute; inset: 0; z-index: 2; display: block; overflow: hidden;
      background: #000; color: var(--tui-text-primary);
      --cam-box: min(84vw, 560px, calc((100dvh - 15rem) * 1.6));
    }
    .video {
      position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: cover; background: #000;
      &.mirrored { transform: scaleX(-1); }
    }
    :host([data-phase='error']) .video, :host([data-phase='paused']) .video { visibility: hidden; }

    /* the framing box: card-shaped, centred; the picture outside it is dimmed */
    .frame {
      position: absolute; inset: 0; margin: auto; inline-size: var(--cam-box); block-size: calc(var(--cam-box) * 5 / 8);
      border-radius: 1rem; box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.5); pointer-events: none;
    }
    :host([data-phase='error']) .frame { display: none; }
    .corner {
      position: absolute; inline-size: 2.5rem; block-size: 2.5rem; border: 0.25rem solid #fff; filter: drop-shadow(0 0 2px rgb(0 0 0 / 0.6));
      &.c1 { inset-block-start: -2px; inset-inline-start: -2px; border-inline-end: 0; border-block-end: 0; border-start-start-radius: 1rem; }
      &.c2 { inset-block-start: -2px; inset-inline-end: -2px; border-inline-start: 0; border-block-end: 0; border-start-end-radius: 1rem; }
      &.c3 { inset-block-end: -2px; inset-inline-start: -2px; border-inline-end: 0; border-block-start: 0; border-end-start-radius: 1rem; }
      &.c4 { inset-block-end: -2px; inset-inline-end: -2px; border-inline-start: 0; border-block-start: 0; border-end-end-radius: 1rem; }
    }
    .beam {
      position: absolute; inset-inline: 8%; inset-block-start: 50%; block-size: 2px; border-radius: 1px;
      background: var(--tui-status-positive, #3aa981); opacity: 0;
    }
    .frame.live .beam { opacity: 0.9; animation: cam-beam 2.4s ease-in-out infinite alternate; }
    @keyframes cam-beam { from { inset-block-start: 12%; } to { inset-block-start: 88%; } }
    @media (prefers-reduced-motion: reduce) { .frame.live .beam { animation: none; } }

    /* the bars: the theme's surface, a little see-through, inside the safe areas */
    .bar {
      position: absolute; inset-inline: 0; z-index: 1;
      background: color-mix(in srgb, var(--tui-background-base) 92%, transparent);
    }
    .top {
      inset-block-start: 0; text-align: center;
      padding: max(0.75rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right)) 0.75rem max(1rem, env(safe-area-inset-left));
    }
    .title { margin: 0; font: var(--tui-typography-heading-h6); }
    .hint { margin: 0.25rem 0 0; font: var(--tui-typography-body-m); color: var(--tui-text-secondary); }
    .bottom {
      inset-block-end: 0; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 0.75rem;
      padding: 0.75rem max(1rem, env(safe-area-inset-right)) max(0.75rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
    }
    .side { display: flex; justify-content: flex-start; min-inline-size: 3.5rem; }
    .side.end { justify-content: flex-end; }
    .cancel { min-inline-size: 9rem; }

    .loader { position: absolute; inset: 0; margin: auto; block-size: 4rem; color: #fff; }

    /* why the camera did not start */
    .error {
      position: absolute; inset-block-start: 50%; inset-inline: 1rem; translate: 0 -50%; margin-inline: auto; z-index: 1;
      max-inline-size: 28rem; display: flex; flex-direction: column; align-items: center; gap: 0.75rem; text-align: center;
      padding: 1.5rem; border-radius: 1.25rem; background: var(--tui-background-elevation-1); color: var(--tui-text-primary);
      box-shadow: var(--tui-shadow-popup);
    }
    .error-ico { font-size: 2.5rem; color: var(--tui-status-negative); }
    .error-title { margin: 0; font: var(--tui-typography-heading-h6); }
    .error-text { margin: 0; font: var(--tui-typography-body-m); color: var(--tui-text-secondary); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CameraScanDialog {
  protected readonly TID = TID.pos.cameraScan;
  private readonly ctx = dialogContext<undefined, string>();
  private readonly doc = inject(DOCUMENT);
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private readonly frame = viewChild.required<ElementRef<HTMLElement>>('frame');

  protected readonly view = signal<ScannerView>({ phase: 'idle', error: null, cameras: 0, torch: 'none', mirrored: false, decoder: null });
  /** «إعادة المحاولة» only where trying again can help (not on http, not in a browser without the camera API) */
  protected readonly retryable = computed(() => {
    const e = this.view().error;
    return e !== 'insecure' && e !== 'unsupported';
  });
  private scanner: CameraScanner | null = null;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (this.scanner) return;
      const win = this.doc.defaultView as (Window & { BarcodeDetector?: BarcodeDetectorCtor }) | null;
      const nav = win?.navigator;
      this.scanner = new CameraScanner(
        {
          secure: win?.isSecureContext ?? false,
          media: nav?.mediaDevices as unknown as MediaDevicesLike | undefined,
          decoder: () => pickDecoder({ BarcodeDetector: win?.BarcodeDetector ?? null, loadFallback: loadZxing }),
          fallback: loadZxing,
          grabber: videoGrabber(this.video().nativeElement, this.frame().nativeElement, this.doc),
          gate: GATE,
          memory: MEMORY,
          vibrate: typeof nav?.vibrate === 'function' ? (ms) => nav.vibrate(ms) : undefined,
          visibility: {
            hidden: () => this.doc.visibilityState === 'hidden',
            listen: (fn) => {
              this.doc.addEventListener('visibilitychange', fn);
              return () => this.doc.removeEventListener('visibilitychange', fn);
            },
          },
        },
        { change: (v) => this.view.set(v), result: (text) => this.ctx.close(text) },
      );
      void this.scanner.start();
    });
    // Esc, «إلغاء», a read or the page going away: every track stops
    destroyRef.onDestroy(() => this.scanner?.close());
  }

  protected cancel(): void {
    this.scanner?.close();
    this.ctx.dismiss();
  }

  protected retry(): void {
    void this.scanner?.start();
  }

  protected switchCamera(): void {
    void this.scanner?.switchCamera();
  }

  protected torch(): void {
    void this.scanner?.setTorch(this.view().torch !== 'on');
  }
}
