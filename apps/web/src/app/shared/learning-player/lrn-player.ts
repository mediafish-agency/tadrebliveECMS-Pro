import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, inject, input, signal, viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiIcon, TuiLoader, TuiSlider } from '@taiga-ui/core';
import { LEARNING_ERRORS, localizeDeviceLabel, type L } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnPlayerCore, type HlsStatic, type LrnPlayTransport, type LrnPlayerSnapshot } from '@ecms/client/learn/player-core';
import { LRN_SPEEDS, clockOf } from '@ecms/client/learn/player-config';
import { LRN_PLAYER_TEXT, fillPlayerText } from './lrn-player-text';

/** The test ids of the player (web-local: LEARN_TID is step 0's). */
export const LRN_PLAYER_TID = {
  root: 'learn-player', start: 'learn-player-start', toggle: 'learn-player-toggle', back: 'learn-player-back', forward: 'learn-player-forward',
  seek: 'learn-player-seek', time: 'learn-player-time', speed: 'learn-player-speed', quality: 'learn-player-quality', qualityOption: 'learn-player-quality-option',
  fullscreen: 'learn-player-fullscreen', watermark: 'learn-player-watermark', message: 'learn-player-message', action: 'learn-player-action',
  notice: 'learn-player-notice', ended: 'learn-player-ended', views: 'learn-player-views',
} as const;

/** What the page hears from the player (NgComponentOutlet passes inputs only: a callback). */
export type LrnPlayerEvent = 'started' | 'ended' | 'stopped';

/** hls.js's LIGHT build (AES-128 included; its own lazy chunk — S3: 119 KB gz + the 41 KB worker ≤ the 180 KB budget). */
const loadHls = (): Promise<HlsStatic> => import('hls.js/light').then((m) => m.default as unknown as HlsStatic);
/** L-DRM (inert as shipped): Shaka Player's chunk, reached only when a start answers `drm` */
const loadDrm = () => import('./drm-shaka').then((m) => m.loadShakaDrm());

const HIDE_CONTROLS_MS = 3000;

/**
 * OWNER: player-embeds (Phase 9b, W4). The protected video player (docs/PHASE9-LMS-PLAN.md §6, §9.2): the core
 * (@ecms/client/learn/player-core: the session, hls.js, beats, the watermark and its tamper checks) on this
 * component's elements, with our own controls (no `controls` attribute): play, ±10 s, the position, speed 0.75–2×,
 * quality «تلقائي / 720 / 480 / 360», fullscreen OF THE CONTAINER (the watermark goes with it; an iPhone gets a CSS
 * fullscreen), keyboard shortcuts. The <video>: crossorigin="anonymous" (every fetch of it in CORS mode — the browser's
 * own HLS on an iPhone included: player-core.ts corsVideo), playsinline, no picture-in-picture, no remote playback, no
 * AirPlay, no context menu. The stops (taken over, revoked, expired, limit, tamper) and the start's refusals are said in the
 * player. Lazy: the portal's lesson page imports this file only for a video lesson; hls.js is a chunk of its own.
 * The transport is the caller's (the portal's learner calls; the staff preview's later).
 */
@Component({
  selector: 'ecms-lrn-player',
  imports: [FormsModule, TuiButton, TuiIcon, TuiLoader, TuiSlider],
  template: `
    <div #box class="lrn-player" tabindex="-1" role="region" [attr.aria-label]="t(text.player)" [class.pseudo-fs]="s().pseudoFullscreen" [class.fs]="s().fullscreen"
         [class.quiet]="quiet()" [attr.data-testid]="TID.root" [attr.data-status]="s().status" [attr.data-stop]="s().stop" [attr.data-engine]="s().engine"
         [attr.data-session]="s().sessionCode" [attr.data-nudges]="s().nudges" (pointermove)="wake()" (pointerdown)="wake()" (keydown)="onKey($event)">
      <video #video crossorigin="anonymous" playsinline webkit-playsinline disablepictureinpicture disableremoteplayback x-webkit-airplay="deny" preload="none"
             (click)="tapVideo()"></video>
      <!-- the poster as an image in CORS mode, never the <video poster> attribute: a poster is fetched without CORS by
           Firefox (the HTML standard) and with it by Chromium, and a CDN that does not vary by Origin would keep one
           answer for both (p9b-int); shown until the first play -->
      @if (posterUrl() && showPoster()) {
        <img class="poster" crossorigin="anonymous" [src]="posterUrl()" alt="" aria-hidden="true" data-testid="learn-player-poster" />
      }
      <div #wm class="lrn-wm" data-lrn-watermark aria-hidden="true" [attr.data-testid]="TID.watermark"></div>

      @if (s().status === 'idle' || (s().status === 'ready' && s().needsPress)) {
        <button type="button" class="big-play" (click)="press()" [attr.aria-label]="t(text.play) + (title() ? ': ' + title() : '')" [attr.data-testid]="TID.start">
          <span class="disc" aria-hidden="true"><tui-icon icon="@tui.play" /></span>
        </button>
      } @else if (s().status === 'starting' || (s().status === 'ready' && s().waiting)) {
        <div class="spinner" role="status" [attr.aria-label]="t(text.loading)"><tui-loader size="l" [inheritColor]="true" /></div>
      }

      @if (s().status === 'ready') {
        <div class="bar" (click)="$event.stopPropagation()">
          <input tuiSlider type="range" class="seek" dir="ltr" [min]="0" [max]="max()" [step]="1" [ngModel]="scrub() ?? s().time"
                 (ngModelChange)="scrub.set($event)" (change)="commitScrub()" [attr.aria-label]="t(text.seek)" [attr.aria-valuetext]="clock(scrub() ?? s().time)"
                 [attr.data-testid]="TID.seek" />
          <div class="row" dir="ltr">
            <button tuiIconButton type="button" size="s" appearance="flat" class="ctl" [iconStart]="s().playing ? '@tui.pause' : '@tui.play'"
                    (click)="core?.toggle()" [attr.data-testid]="TID.toggle">{{ t(s().playing ? text.pause : text.resume) }}</button>
            <button tuiIconButton type="button" size="s" appearance="flat" class="ctl" iconStart="@tui.rotate-ccw" (click)="core?.skip(-10)" [attr.data-testid]="TID.back">{{ t(text.back10) }}</button>
            <button tuiIconButton type="button" size="s" appearance="flat" class="ctl" iconStart="@tui.rotate-cw" (click)="core?.skip(10)" [attr.data-testid]="TID.forward">{{ t(text.forward10) }}</button>
            <span class="time" [attr.data-testid]="TID.time">{{ clock(s().time) }} / {{ clock(max()) }}</span>
            <span class="grow"></span>
            <button tuiButton type="button" size="s" appearance="flat" class="ctl txt" aria-haspopup="menu" [attr.aria-expanded]="menu() === 'speed'"
                    (click)="toggleMenu('speed')" [attr.aria-label]="t(text.speed) + ': ' + s().speed + '×'" [attr.data-testid]="TID.speed">{{ s().speed }}×</button>
            @if (s().levels.length > 1) {
              <button tuiButton type="button" size="s" appearance="flat" class="ctl txt" aria-haspopup="menu" [attr.aria-expanded]="menu() === 'quality'"
                      (click)="toggleMenu('quality')" [attr.aria-label]="t(text.quality) + ': ' + qualityLabel()" [attr.data-testid]="TID.quality">{{ qualityLabel() }}</button>
            }
            <button tuiIconButton type="button" size="s" appearance="flat" class="ctl" [iconStart]="s().fullscreen || s().pseudoFullscreen ? '@tui.minimize' : '@tui.maximize'"
                    (click)="core?.toggleFullscreen()" [attr.data-testid]="TID.fullscreen">{{ t(s().fullscreen || s().pseudoFullscreen ? text.exitFullscreen : text.fullscreen) }}</button>
          </div>
        </div>
      }

      @if (s().status === 'ready' && menu(); as which) {
        <div class="menu" role="menu" [attr.aria-label]="t(which === 'speed' ? text.speed : text.quality)" (click)="$event.stopPropagation()" (keydown.escape)="menu.set(null)">
          @if (which === 'speed') {
            @for (r of speedList; track r) {
              <button type="button" role="menuitemradio" class="item" [attr.aria-checked]="s().speed === r" (click)="setSpeed(r)">{{ r }}×</button>
            }
          } @else {
            <button type="button" role="menuitemradio" class="item" [attr.aria-checked]="s().level === -1" (click)="setLevel(-1)" [attr.data-testid]="TID.qualityOption + '-auto'">{{ t(text.auto) }}</button>
            @for (q of s().levels; track q.index) {
              <button type="button" role="menuitemradio" class="item" [attr.aria-checked]="s().level === q.index" (click)="setLevel(q.index)"
                      [attr.data-testid]="TID.qualityOption + '-' + q.height">{{ q.height }}p</button>
            }
          }
        </div>
      }

      @if (message(); as m) {
        <div class="msg" role="alert" [attr.data-testid]="TID.message">
          <tui-icon icon="@tui.shield-alert" aria-hidden="true" />
          <p>{{ m.text }}</p>
          @if (m.devices.length) {
            <ul class="devices" [attr.aria-label]="t(text.devices)">
              @for (d of m.devices; track $index) { <li><bdi>{{ d }}</bdi></li> }
            </ul>
          }
          @if (m.action; as a) {
            <button tuiButton type="button" size="m" appearance="primary" (click)="act(a.kind)" [attr.data-testid]="TID.action">{{ t(a.label) }}</button>
          }
        </div>
      }
    </div>
    <div class="below">
      @if (views(); as v) { <p class="small" [attr.data-testid]="TID.views">{{ fill(t(text.views), { used: v.used, max: v.max }) }}</p> }
      @if (s().ended) { <p class="ok" role="status" [attr.data-testid]="TID.ended"><tui-icon icon="@tui.circle-check" />{{ t(text.ended) }}</p> }
      <p class="notice" [attr.data-testid]="TID.notice"><tui-icon icon="@tui.shield" aria-hidden="true" />{{ t(audience() === 'staff' ? text.staffNotice : text.notice) }}</p>
    </div>
  `,
  styles: `
    :host { display: block; }
    .lrn-player { position: relative; inline-size: 100%; aspect-ratio: 16 / 9; background: #000; border-radius: var(--ecms-radius-m, 12px); overflow: hidden;
      color: #fff; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; outline: none; }
    .lrn-player:focus-visible { box-shadow: 0 0 0 3px var(--ecms-focus, #6aa0ff); }
    .lrn-player.fs { border-radius: 0; aspect-ratio: auto; inline-size: 100%; block-size: 100%; max-block-size: 100vh; }
    /* an iPhone (no element fullscreen): the container covers the visual viewport — inset 0 alone, never 100vw / 100dvh,
       which can be larger than what is shown (the controls would fall off its bottom) */
    .lrn-player.pseudo-fs { position: fixed; inset: 0; z-index: 2000; aspect-ratio: auto; inline-size: auto; block-size: auto; border-radius: 0; }
    video { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: contain; background: #000; }
    .poster { position: absolute; inset: 0; z-index: 1; inline-size: 100%; block-size: 100%; object-fit: contain; background: #000; pointer-events: none; }
    /* the watermark: placed by the core (left / top / opacity / font size only); nothing else may move or hide it */
    .lrn-wm { position: absolute; left: 0; top: 0; z-index: 3; pointer-events: none; color: #fff; font-weight: 600; line-height: 1.3; white-space: nowrap;
      font-family: var(--ecms-font, system-ui, sans-serif); opacity: 0.18;
      text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.9), -1px -1px 0 rgba(0, 0, 0, 0.9), 1px -1px 0 rgba(0, 0, 0, 0.9), -1px 1px 0 rgba(0, 0, 0, 0.9); }
    .lrn-wm span { display: block; }
    .big-play { position: absolute; inset: 0; z-index: 4; display: grid; place-items: center; border: 0; background: rgba(0, 0, 0, 0.25); cursor: pointer; color: #fff; }
    .big-play:focus-visible { outline: 3px solid #fff; outline-offset: -6px; }
    .disc { display: grid; place-items: center; inline-size: 72px; block-size: 72px; border-radius: 50%; background: rgba(0, 0, 0, 0.6); tui-icon { font-size: 34px; } }
    .spinner { position: absolute; inset: 0; z-index: 4; display: grid; place-items: center; pointer-events: none; color: #fff; }
    .bar { position: absolute; inset-inline: 0; inset-block-end: 0; z-index: 5; padding: 18px 8px 4px; background: linear-gradient(transparent, rgba(0, 0, 0, 0.75));
      transition: opacity 0.2s; color: #fff; }
    .quiet .bar { opacity: 0; pointer-events: none; }
    .seek { display: block; inline-size: 100%; color: #fff; }
    .row { display: flex; align-items: center; gap: 2px; flex-wrap: nowrap; }
    .ctl { color: #fff !important; flex: none; }
    .txt { min-inline-size: 44px; font-variant-numeric: tabular-nums; }
    .time { font-size: 12px; font-variant-numeric: tabular-nums; padding-inline: 6px; white-space: nowrap; }
    .grow { flex: 1 1 auto; }
    /* one row above the controls (a phone's 16:9 player is short); it wraps, and scrolls if it must */
    .menu { position: absolute; inset-inline: 8px; inset-block-end: 56px; z-index: 6; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px;
      max-block-size: calc(100% - 64px); overflow-y: auto; }
    .menu .item { background: rgba(20, 20, 20, 0.92) !important; }
    .menu .item { border: 0; background: none; color: #fff; font: inherit; font-size: 14px; text-align: start; padding: 8px 12px; border-radius: 6px; cursor: pointer;
      font-variant-numeric: tabular-nums; min-block-size: 36px; }
    .menu .item[aria-checked='true'] { background: #fff !important; color: #111; font-weight: 600; }
    .menu .item:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
    .msg { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 16px;
      background: rgba(0, 0, 0, 0.85); text-align: center; tui-icon { font-size: 32px; } p { margin: 0; max-inline-size: 46ch; line-height: 1.7; } }
    .devices { margin: 0; padding: 0; list-style: none; font-size: 13px; opacity: 0.9; }
    .below { display: flex; flex-direction: column; gap: 6px; margin-block-start: 8px; }
    .below p { margin: 0; display: flex; align-items: flex-start; gap: 6px; font-size: 13px; line-height: 1.6; color: var(--ecms-text-2, #555); }
    .below .ok { color: var(--ecms-ok, #1a7f37); }
    .below tui-icon { flex: none; font-size: 16px; margin-block-start: 2px; }
    @media (max-width: 420px) { .time { display: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnPlayer {
  protected readonly TID = LRN_PLAYER_TID;
  protected readonly text = LRN_PLAYER_TEXT;
  protected readonly speedList = LRN_SPEEDS;
  private readonly i18n = inject(I18nService);
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private readonly wm = viewChild.required<ElementRef<HTMLElement>>('wm');

  /** the session's API calls (the portal's learner calls; the staff preview's) */
  readonly transport = input.required<LrnPlayTransport>();
  readonly title = input('');
  readonly durationSec = input(0);
  readonly posterUrl = input<string | null>(null);
  readonly audience = input<'learner' | 'staff'>('learner');
  /** «عدد مرات المشاهدة» when the lesson has one */
  readonly views = input<{ used: number; max: number } | null>(null);
  readonly onEvent = input<((e: LrnPlayerEvent) => void) | null>(null);

  protected core: LrnPlayerCore | null = null;
  protected readonly s = signal<LrnPlayerSnapshot>({
    status: 'idle', stop: null, failure: null, engine: null, playing: false, waiting: false, ended: false, time: 0, duration: 0, buffered: 0, speed: 1,
    levels: [], level: -1, playingHeight: null, fullscreen: false, pseudoFullscreen: false, sessionCode: null, needsPress: false, nudges: 0,
  });
  protected readonly menu = signal<'speed' | 'quality' | null>(null);
  protected readonly scrub = signal<number | null>(null);
  protected readonly quiet = signal(false);
  /** the poster until the first play (never again after it: a pause shows the picture) */
  protected readonly showPoster = computed(() => !this.s().playing && this.s().time === 0 && !this.s().ended);
  protected readonly max = computed(() => Math.max(1, Math.floor(this.s().duration || this.durationSec() || 0)));
  protected readonly qualityLabel = computed(() => {
    const s = this.s();
    return s.level === -1 ? this.t(this.text.auto) : `${s.levels.find((l) => l.index === s.level)?.height ?? ''}p`;
  });
  /** The stop's or the refusal's message and its action. */
  protected readonly message = computed<{ text: string; devices: string[]; action: { kind: 'restart' | 'reload'; label: L } | null } | null>(() => {
    const s = this.s();
    const err = (code: keyof typeof LEARNING_ERRORS) => this.t(LEARNING_ERRORS[code].message);
    const say = (text: string, action: { kind: 'restart' | 'reload'; label: L } | null = null, devices: string[] = []) => ({ text, devices, action });
    if (s.status === 'failed') {
      const f = s.failure as { error?: { code?: string; message?: unknown; details?: { devices?: { label?: unknown }[] } }; code?: string } | null;
      const code = f?.error?.code ?? f?.code;
      // the API's own sentence for a code shared does not list (learn_native_off, too_many_requests…), else ours
      const text = code && code in LEARNING_ERRORS ? err(code as keyof typeof LEARNING_ERRORS) : typeof f?.error?.message === 'string' ? f.error.message : this.t(this.text.failed);
      // the devices' labels in the reader's language (Q1; the API answers in the request's, a language switch since follows)
      const devices = code === 'learn_device_limit'
        ? (f?.error?.details?.devices ?? []).map((d) => localizeDeviceLabel(String(d.label ?? ''), this.i18n.lang()) ?? '').filter(Boolean).slice(0, 5) : [];
      const final = code === 'learn_app_only' || code === 'learn_video_off' || code === 'learn_views_used' || code === 'learn_native_off' || code === 'learn_device_limit';
      return say(text, final ? null : { kind: 'restart', label: this.text.retry }, devices);
    }
    if (s.status !== 'stopped') return null;
    switch (s.stop) {
      case 'taken_over': return say(err('learn_play_taken_over'), { kind: 'restart', label: this.text.takenOverAction });
      case 'revoked': return say(err('learn_play_revoked'));
      case 'expired': return say(err('learn_play_expired'), { kind: 'restart', label: this.text.restart });
      case 'limit': return say(err('learn_views_used'));
      case 'tamper': return say(this.t(this.text.tamper), { kind: 'reload', label: this.text.reload });
      case 'unsupported': return say(this.t(this.text.unsupported));
      default: return say(this.t(this.text.network), { kind: 'restart', label: this.text.retry });
    }
  });

  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private lastStatus: LrnPlayerSnapshot['status'] = 'idle';

  constructor() {
    afterNextRender(() => {
      this.core = new LrnPlayerCore({
        video: this.video().nativeElement, container: this.box().nativeElement, overlay: this.wm().nativeElement, transport: this.transport(), loadHls, loadDrm,
        durationHint: this.durationSec(),
        onChange: (snap) => this.onChange(snap),
      });
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.hideTimer) clearTimeout(this.hideTimer);
      this.core?.destroy();
    });
  }

  protected t(v: L): string {
    return this.i18n.l(v);
  }

  protected fill = fillPlayerText;
  protected clock = clockOf;

  private onChange(snap: LrnPlayerSnapshot): void {
    const was = this.s();
    this.s.set(snap);
    if (snap.status !== this.lastStatus) {
      if (snap.status === 'ready' && this.lastStatus === 'starting') this.onEvent()?.('started');
      if (snap.status === 'stopped' || snap.status === 'failed') this.onEvent()?.('stopped');
      this.lastStatus = snap.status;
    }
    if (snap.ended && !was.ended) this.onEvent()?.('ended');
    if (!snap.playing) this.quiet.set(false);
    else if (!was.playing) this.wake();
  }

  /** The big button: the press starts the session (inside the gesture: iOS unlocks the element there). */
  protected press(): void {
    const c = this.core;
    if (!c) return;
    if (this.s().status === 'ready') void c.toggle();
    else void c.start();
    this.box().nativeElement.focus({ preventScroll: true });
  }

  /** A tap on the picture: the controls first when they are hidden (a phone), else play / pause. */
  protected tapVideo(): void {
    if (this.menu()) return void this.menu.set(null);
    if (this.quiet()) this.wake();
    else this.core?.toggle();
  }

  protected act(kind: 'restart' | 'reload'): void {
    if (kind === 'reload') location.reload();
    else void this.core?.restart();
  }

  protected toggleMenu(which: 'speed' | 'quality'): void {
    this.menu.set(this.menu() === which ? null : which);
    this.wake();
  }

  protected setSpeed(r: number): void {
    this.core?.setSpeed(r);
    this.menu.set(null);
  }

  protected setLevel(i: number): void {
    this.core?.setLevel(i);
    this.menu.set(null);
  }

  protected commitScrub(): void {
    const v = this.scrub();
    this.scrub.set(null);
    if (v !== null) this.core?.seekTo(Number(v));
  }

  /** The controls show on any touch or move, and hide after 3 s while playing. */
  protected wake(): void {
    this.quiet.set(false);
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (this.s().playing && !this.menu()) this.quiet.set(true);
    }, HIDE_CONTROLS_MS);
  }

  /** Space / K play-pause, ← → 10 s (the timeline runs left to right), F fullscreen, Escape leaves the CSS fullscreen. */
  protected onKey(e: KeyboardEvent): void {
    const c = this.core;
    if (!c || this.s().status !== 'ready') return;
    const target = e.target as HTMLElement | null;
    if (target && target.tagName === 'INPUT') return; // the slider handles its own arrows
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k') c.toggle();
    else if (k === 'arrowright') c.skip(10);
    else if (k === 'arrowleft') c.skip(-10);
    else if (k === 'f') void c.toggleFullscreen();
    else if (k === 'escape' && this.s().pseudoFullscreen) void c.toggleFullscreen();
    else return;
    e.preventDefault();
    this.wake();
  }
}
