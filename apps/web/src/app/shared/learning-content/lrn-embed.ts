import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, output, signal, viewChild,
} from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import type { LrnEmbed } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import {
  LRN_EMBED_SOURCE_TID, LRN_EMBED_TEXT, YT_ENDED, YT_PLAYING, embedBox, embedFrameFor, embedFrameable, embedHost, embedPlatform, embedPlayText, fillEmbedText,
  frameAttributes, frameOrigin, youtubeWidgetInfo,
} from './lrn-embed-model';

/** A window of our own origin (reading its address throws for any other). */
function sameOrigin(w: Window): boolean {
  try {
    return typeof w.location.href === 'string';
  } catch {
    return false;
  }
}

/**
 * OWNER: player-embeds (Phase 9b). A lesson's video from another platform (or YouTube) behind a press-to-load FACADE
 * (docs/CONTRACTS.md «Phase 9b — step 0», embed.ts): before the press NOTHING is asked of the platform (no frame, no
 * thumbnail — the facade is drawn); it names the platform and the host the video comes from («يُعرض من: vimeo.com»).
 * The press builds the frame (lrn-embed-model.ts embedFrameFor: the canonical embed checked again, never this page's
 * host) and creates it here, its rules set before its address (frameAttributes; Angular refuses bindings to them):
 *   sandbox  = LRN_EMBED_SANDBOX_BASE (+ allow-popups allow-popups-to-escape-sandbox for a known platform), the tokens
 *              the browser knows only
 *   allow    = LRN_EMBED_ALLOW · referrerpolicy = LRN_EMBED_REFERRER_POLICY · allowfullscreen · a title.
 * With `listen` a YouTube frame speaks the widget protocol (enablejsapi + this origin): its time and state come back
 * as `tick` / `ended` (the portal's progress). Messages are taken only from the frame's own origin and window.
 * Used by the staff lesson editor's preview and the learner's lesson page.
 * Security review #12: once pressed, the line «يُعرض من: <host>» stays visible UNDER the frame — outside it, so a framed
 * page cannot draw over it (a fake «انتهت الجلسة» panel still shows whose page it is) — with, for a page of any other
 * website (`generic`), «موقع خارجي: لا تكتب فيه رقم المحمول أو أي كلمة مرور.».
 */
@Component({
  selector: 'ecms-lrn-embed',
  imports: [TuiIcon],
  template: `
    <div class="lrn-embed" [class.audio]="!!box().height" [style.aspect-ratio]="box().ratio" [style.block-size.px]="box().height"
         [attr.data-testid]="testId() || null" [attr.data-provider]="embed()?.provider ?? null">
      <!-- the frame is created here at the press (play()): never before -->
      <div #slot class="slot"></div>
      @if (frame()) {
      } @else if (frameable()) {
        <!-- its name is what it shows (the action, the platform's host, the note): axe's label-content rule -->
        <button type="button" class="facade" (click)="play()" [attr.data-testid]="playTestId() || null">
          <span class="play" aria-hidden="true"><tui-icon icon="@tui.play" /></span>
          <span class="label">{{ i18n.l(playText()) }}</span>
          <span class="from">{{ i18n.l(text.from) }} <bdi dir="ltr" class="host">{{ hostName() }}</bdi></span>
          @if (!box().height) { <span class="hint">{{ hint() }}</span> }
        </button>
      } @else {
        <p class="missing" role="status">{{ i18n.l(text.missing) }}</p>
      }
    </div>
    @if (frame()) {
      <p class="source" [attr.data-testid]="sourceTid" [attr.data-host]="hostName()">
        <tui-icon icon="@tui.globe" class="source-icon" />
        <span>{{ i18n.l(text.from) }} <bdi dir="ltr" class="host">{{ hostName() }}</bdi></span>
        @if (external()) { <span class="external">{{ i18n.l(text.external) }}</span> }
      </p>
    }
  `,
  styles: `
    :host { display: block; }
    .lrn-embed { position: relative; inline-size: 100%; aspect-ratio: 16 / 9; border-radius: var(--ecms-radius-m, 12px); overflow: hidden; background: #111; }
    .lrn-embed.audio { aspect-ratio: auto; }
    .slot { display: contents; }
    .slot ::ng-deep iframe { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; border: 0; }
    .facade { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 12px 16px;
      border: 0; cursor: pointer; color: #fff; background: radial-gradient(circle at 50% 40%, #3a3a3a, #111); font: inherit; text-align: center; }
    .audio .facade { flex-direction: row; flex-wrap: wrap; gap: 4px 12px; }
    .facade:focus-visible { outline: 3px solid var(--ecms-focus, #fff); outline-offset: -3px; }
    .play { display: grid; place-items: center; inline-size: 60px; block-size: 44px; border-radius: 14px; background: #fff; color: #111; tui-icon { font-size: 24px; } }
    .label { font-weight: 600; font-size: 16px; }
    .from { font-size: 13px; color: #eee; }
    .host { font-family: var(--ecms-font-mono, ui-monospace, monospace); }
    .hint { font-size: 12px; color: #ddd; max-inline-size: 42ch; line-height: 1.6; }
    .missing { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; padding: 16px; color: #fff; text-align: center; }
    .source { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 8px 0 0; font-size: 13px; line-height: 1.6; color: var(--ecms-text-2, #4b5563); }
    .source-icon { font-size: 16px; }
    .source .host { font-family: var(--ecms-font-mono, ui-monospace, monospace); color: var(--ecms-text, #111827); }
    .source .external { font-weight: 600; color: var(--ecms-text, #111827); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnEmbedView {
  protected readonly i18n = inject(I18nService);
  private readonly slot = viewChild.required<ElementRef<HTMLElement>>('slot');
  /** the frame created at the press */
  private frameEl: HTMLIFrameElement | null = null;
  protected readonly text = LRN_EMBED_TEXT;

  /** the stored, canonical embed (LrnLessonDto / LearnLessonView `embed`) */
  readonly embed = input<LrnEmbed | null | undefined>(null);
  /** the lesson's title (the frame's title, the facade's label) */
  readonly title = input('');
  /** YouTube: speak the widget protocol (the learner's progress) */
  readonly listen = input(false);
  /** YouTube: the resume point, seconds */
  readonly startAt = input(0);
  readonly testId = input('');
  readonly playTestId = input('');
  /** every report of a listening YouTube player: its time and whether it plays */
  readonly tick = output<{ time: number; playing: boolean }>();
  /** a listening YouTube player reached its end */
  readonly ended = output<void>();
  /** the press (the frame now loads) */
  readonly played = output<void>();

  private readonly host = typeof location === 'undefined' ? '' : location.hostname;
  protected readonly frameable = computed(() => embedFrameable(this.embed(), this.host));
  protected readonly box = computed(() => embedBox(this.embed()));
  protected readonly playText = computed(() => embedPlayText(this.embed()));
  protected readonly platform = computed(() => this.i18n.l(embedPlatform(this.embed())));
  protected readonly hostName = computed(() => embedHost(this.embed()));
  /** a page of any other website (not a known platform): the line under the frame warns about typing into it */
  protected readonly external = computed(() => this.embed()?.provider === 'generic');
  protected readonly sourceTid = LRN_EMBED_SOURCE_TID;
  protected readonly hint = computed(() => fillEmbedText(this.i18n.l(LRN_EMBED_TEXT.hint), { platform: this.platform() }));
  protected readonly frameTitle = computed(() => fillEmbedText(this.i18n.l(LRN_EMBED_TEXT.frameTitle), { title: this.title().trim() || this.platform(), platform: this.platform() }));

  protected readonly frame = signal<ReturnType<typeof embedFrameFor>>(null);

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

  /** The press: only now the frame (an embed that is not canonical never reaches an address). */
  protected play(): void {
    const e = this.embed();
    const listening = this.listen() && e?.provider === 'youtube';
    const f = embedFrameFor(e, { host: this.host, origin: listening ? location.origin : undefined, startAt: e?.provider === 'youtube' ? this.startAt() : undefined });
    if (!f) return;
    // the rules first, then the address built from a canonical embed (lrnEmbedFrameSrc): the only one this frame can have
    const el = document.createElement('iframe');
    const supports = (t: string) => typeof el.sandbox?.supports !== 'function' || el.sandbox.supports(t);
    for (const [k, v] of Object.entries(frameAttributes(f, this.frameTitle(), supports))) el.setAttribute(k, v);
    if (listening) el.addEventListener('load', () => this.listenNow());
    el.src = f.src;
    this.slot().nativeElement.replaceChildren(el);
    this.frameEl = el;
    this.frame.set(f);
    this.played.emit();
  }

  /** A listening YouTube frame loaded: ask the player to report (again until it answers: it may not be ready at `load`). */
  protected listenNow(): void {
    const f = this.frame();
    if (!f || !this.listen() || this.embed()?.provider !== 'youtube') return;
    const origin = frameOrigin(f.src);
    if (!origin) return;
    let tries = 0;
    const ask = () => {
      const w = this.frameEl?.contentWindow;
      if (!w || this.heard || ++tries > 20) {
        if (this.retry) clearInterval(this.retry);
        this.retry = null;
        return;
      }
      // still the frame's first blank document (our own origin; some browsers fire `load` for it): not yet the player
      if (sameOrigin(w)) return;
      w.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), origin);
      w.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 1, channel: 'widget' }), origin);
    };
    ask();
    if (this.retry) clearInterval(this.retry);
    this.retry = setInterval(ask, 500);
  }

  private onMessage(e: MessageEvent): void {
    const f = this.frame();
    if (!f || !this.listen() || e.origin !== frameOrigin(f.src) || !this.frameEl || e.source !== this.frameEl.contentWindow) return;
    const info = youtubeWidgetInfo(e.data);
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
