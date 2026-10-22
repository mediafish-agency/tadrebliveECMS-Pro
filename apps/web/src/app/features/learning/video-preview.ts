import { NgComponentOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal, type Type } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiLoader } from '@taiga-ui/core';
import { AuthService } from '../../core/auth/auth.service';
import type { LrnPlayerEvent } from '../../shared/learning-player/lrn-player';

/**
 * OWNER: video-core (Phase 9b; docs/PHASE9-LMS-PLAN.md §4.5 «Staff preview», §6.5). The lesson editor's preview of a
 * READY protected video, in the SAME player learners get (player-embeds' `ecms-lrn-player`: the core, its controls, the
 * moving watermark and its tamper checks) through the staff transport (learning-player/staff-transport.ts): the press
 * on the player starts a staff session (POST LEARNING_PATHS.mediaPlay — one per member: a second preview anywhere ends
 * this one), hls.js plays its playlists with the staff bearer on same-origin `/api/` URLs only, the beats and the end
 * go to the staff routes, and the watermark shows the member's name, the session code and the time.
 * p9b-int: this replaced video-core's stand-in (its own hls.js and overlay). The player's component is a lazy chunk
 * (loaded with a ready video only); hls.js is loaded at the press. «إغلاق المعاينة» ends the session (the player is
 * destroyed: its core sends the end) and puts a fresh, idle player back.
 */
@Component({
  selector: 'ecms-lrn-video-preview',
  imports: [NgComponentOutlet, TranslocoPipe, TuiButton, TuiLoader],
  styles: `
    :host { display: block; inline-size: 100%; }
    .box { inline-size: 100%; max-inline-size: 720px; }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 8px; }
    .wait { display: grid; place-items: center; inline-size: 100%; max-inline-size: 720px; aspect-ratio: 16 / 9; background: #000; color: #fff;
      border-radius: var(--ecms-radius-m); }
  `,
  template: `
    <div class="box" data-testid="lrn-video-preview" [attr.aria-label]="'learning.video.preview' | transloco" role="group">
      @if (player(); as comp) {
        <ng-container *ngComponentOutlet="comp; inputs: inputs()" />
      } @else if (failed()) {
        <p class="hint" role="alert">{{ 'learning.video.previewFailed' | transloco }}</p>
        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'learning.video.retry' | transloco }}</button>
      } @else {
        <div class="wait" role="status"><tui-loader size="m" [inheritColor]="true" /></div>
      }
    </div>
    @if (started()) {
      <div class="acts">
        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.x" (click)="close()" data-testid="lrn-video-preview-close">
          {{ 'learning.video.closePreview' | transloco }}
        </button>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnVideoPreview {
  readonly mediaId = input.required<number>();
  readonly poster = input<string | null>(null);
  readonly title = input('');
  readonly durationSec = input(0);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  protected readonly player = signal<Type<unknown> | null>(null);
  protected readonly failed = signal(false);
  protected readonly started = signal(false);
  private readonly transportOf = signal<((mediaId: number) => unknown) | null>(null);
  private readonly onEvent = (e: LrnPlayerEvent): void => {
    if (e === 'started') this.started.set(true);
  };
  protected readonly inputs = computed(() => ({
    transport: this.transportOf()?.(this.mediaId()), title: this.title(), durationSec: this.durationSec(), posterUrl: this.poster(), audience: 'staff',
    onEvent: this.onEvent,
  }));

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      const [{ LrnPlayer }, { staffPlayTransport }] = await Promise.all([
        import('../../shared/learning-player/lrn-player'), import('../../shared/learning-player/staff-transport'),
      ]);
      this.transportOf.set((id: number) => staffPlayTransport(this.http, () => this.auth.accessToken(), id));
      this.player.set(LrnPlayer);
    } catch {
      this.failed.set(true);
    }
  }

  /** «إغلاق المعاينة»: the player goes (its core ends the session), a fresh idle one comes back. */
  protected close(): void {
    const comp = this.player();
    this.started.set(false);
    this.player.set(null);
    setTimeout(() => this.player.set(comp));
  }
}
