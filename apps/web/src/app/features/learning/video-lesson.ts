import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
import { type LrnMediaDto } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { FileDrop } from '../../shared/ui/file-drop';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LearningApi } from './learning-api';
import { MEDIA_STATUS_OPTIONS } from './learning-labels';
import { bytesText } from './overview.page';
import { VideoApi } from './video-api';
import { LrnVideoPreview } from './video-preview';
import { LrnVideoState } from './video-state';
import { videoRefusal } from './video-model';
import { LrnVideoUploader } from './video-upload';
import { LrnQuotaToast } from './lrn-storage-upsell';

/** How often a video still being processed is read again. */
const POLL_MS = 10_000;
const ACCEPT = '.mp4,.mov,.m4v,.mkv,.webm,video/mp4,video/quicktime,video/x-m4v,video/x-matroska,video/webm';

/**
 * OWNER: video-core (Phase 9b; docs/PHASE9-LMS-PLAN.md §9.1 «video», §5.1). The video part of the lesson editor:
 *   - no file: a drop zone (MP4, MOV, M4V, MKV, WebM) and «لا تغلق الصفحة قبل اكتمال الرفع»;
 *   - uploading: the progress over the whole file (multipart, resumable in this tab: video-upload.ts) and «إلغاء الرفع»;
 *   - processing: its state (waiting and why / its place and ETA / the worker's stage and progress — video-state.ts),
 *     read again every 10 s; a failure's reason and «إعادة المحاولة»;
 *   - ready: the poster, the duration, the staff preview (video-preview.ts: the learners' ecms-lrn-player on the staff
 *     transport), «استبدال الفيديو» (the lesson keeps its video until a new one is uploaded).
 * A new upload is handed to the page (`mediaChange`), which saves its id with the lesson.
 */
@Component({
  selector: 'ecms-lrn-video-lesson',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiProgress, FileDrop, StatusBadge, LrnVideoPreview, LrnVideoState],
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .file { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .file .name { font-weight: 500; overflow-wrap: anywhere; }
    .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .poster { inline-size: 160px; aspect-ratio: 16 / 9; object-fit: cover; border-radius: var(--ecms-radius-m); background: #000; }
    .keep { display: flex; gap: 8px; align-items: center; font: var(--ecms-font-label); color: var(--ecms-warn); }
    .acts { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
  `,
  template: `
    @if (uploading()) {
      <div class="field">
        <span class="field-label">{{ 'learning.video.uploading' | transloco }}</span>
        <progress tuiProgressBar size="m" max="100" [value]="progress()" data-testid="lrn-video-upload-progress" [attr.aria-label]="'learning.video.uploading' | transloco"></progress>
        <span class="keep" role="status"><tui-icon icon="@tui.triangle-alert" />{{ 'learning.video.keepOpen' | transloco }}</span>
        <div class="acts"><button tuiButton type="button" size="s" appearance="flat" (click)="cancel()">{{ 'learning.video.cancelUpload' | transloco }}</button></div>
      </div>
    } @else if (shown(); as m) {
      <div class="file">
        <!-- the poster in CORS mode, as the player's <video crossorigin> asks for it: one cached answer serves both (a
             no-CORS copy in the browser's cache would be reused for the player's request and refused) -->
        @if (m.thumbUrl && m.status === 'ready') { <img class="poster" [src]="m.thumbUrl" crossorigin="anonymous" alt="" loading="lazy" /> } @else { <tui-icon icon="@tui.clapperboard" /> }
        <span>
          <span class="name">{{ m.title }}</span>
          <span class="meta"> · {{ size(m.bytes) }}@if (m.durationSec) { · <bdi dir="ltr">{{ duration(m.durationSec) }}</bdi> }</span>
        </span>
        <ecms-status-badge [value]="m.status" [options]="statusOptions" data-testid="lrn-video-status" />
      </div>
      @if (m.status !== 'ready') { <ecms-lrn-video-state [media]="m" /> }
      @else { <ecms-lrn-video-preview [mediaId]="m.id" [poster]="m.thumbUrl" [title]="m.title" [durationSec]="m.durationSec ?? 0" /> }
      <div class="acts">
        @if (m.status === 'failed') {
          <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.refresh-cw" [disabled]="busy()" (click)="retry(m)" data-testid="lrn-video-retry">{{ 'learning.video.retry' | transloco }}</button>
        }
        <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.upload" (click)="replace()">{{ 'learning.video.replace' | transloco }}</button>
      </div>
    } @else {
      <ecms-file-drop [accept]="accept" [maxSizeMb]="65536" [label]="'learning.video.drop' | transloco" [hint]="'learning.video.dropHint' | transloco"
                      testId="lrn-video-upload" (file)="upload($event)" />
      @if (replacing()) {
        <div class="acts"><button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.undo-2" (click)="replacing.set(false)">{{ 'learning.video.keepCurrent' | transloco }}</button></div>
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnVideoLesson {
  readonly media = input<LrnMediaDto | null>(null);
  readonly mediaChange = output<LrnMediaDto | null>();
  private readonly api = inject(LearningApi);
  private readonly video = inject(VideoApi);
  private readonly uploader = inject(LrnVideoUploader);
  private readonly quotaToast = inject(LrnQuotaToast);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly accept = ACCEPT;
  protected readonly statusOptions = MEDIA_STATUS_OPTIONS;
  protected readonly uploading = signal(false);
  protected readonly progress = signal(0);
  protected readonly busy = signal(false);
  /** «استبدال الفيديو»: the drop zone while the lesson keeps its current video until a new one is uploaded */
  protected readonly replacing = signal(false);
  /** the latest read of the media (polled while it is processed) */
  private readonly fresh = signal<LrnMediaDto | null | undefined>(undefined);
  protected readonly current = computed(() => (this.fresh() === undefined ? this.media() : this.fresh()));
  protected readonly shown = computed(() => (this.replacing() ? null : this.current()));
  private file: File | null = null;
  private abort: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const m = this.current();
      untracked(() => this.schedule(m));
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.timer) clearTimeout(this.timer);
      this.abort?.abort();
    });
  }

  private schedule(m: LrnMediaDto | null | undefined): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!m || m.kind !== 'video' || ['ready', 'failed', 'deleted', 'uploading'].includes(m.status)) return;
    this.timer = setTimeout(() => void this.refresh(m.id), POLL_MS);
  }

  private async refresh(id: number): Promise<void> {
    try {
      this.fresh.set(await this.api.mediaItem(id));
    } catch {
      this.schedule(this.current());
    }
  }

  protected size(b: number): string {
    return bytesText(b, this.i18n.lang());
  }

  protected duration(sec: number): string {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}`;
  }

  protected async upload(file: File): Promise<void> {
    if (videoRefusal(file)) return void this.toast.error({ message: this.i18n.t('learning.video.notVideo') });
    this.file = file;
    this.abort = new AbortController();
    this.uploading.set(true);
    this.progress.set(0);
    try {
      const m = await this.uploader.video(file, (f) => this.progress.set(Math.round(f * 100)), this.abort.signal);
      this.fresh.set(m);
      this.replacing.set(false);
      this.mediaChange.emit(m);
    } catch (e) {
      // Phase 10 (W1): a full learning storage offers «زيادة المساحة» (the owner) / «اطلب من مالك المركز»
      if ((e as { name?: string }).name !== 'AbortError' && !this.quotaToast.show(e)) this.toast.error(e);
    } finally {
      this.uploading.set(false);
      this.abort = null;
    }
  }

  protected async cancel(): Promise<void> {
    this.abort?.abort();
    if (this.file) await this.uploader.abort(this.file);
    this.uploading.set(false);
  }

  protected async retry(m: LrnMediaDto): Promise<void> {
    this.busy.set(true);
    try {
      this.fresh.set(await this.video.retry(m.id));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected replace(): void {
    this.replacing.set(true);
  }
}
