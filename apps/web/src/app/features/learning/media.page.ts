import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiSegmented } from '@taiga-ui/kit';
import { LRN_MEDIA_FAILURE_LABELS, LRN_TID, type LrnMediaDto, type LrnMediaKind, type LrnUsageMeter } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LearningApi } from './learning-api';
import { MEDIA_KIND_OPTIONS, MEDIA_STATUS_OPTIONS } from './learning-labels';
import { LEARNING_SCOPE } from './learning.scope';
import { LRN_FORM_STYLES } from './ui/lrn-styles';
import { bytesText } from './overview.page';
import { VideoApi } from './video-api';
import { LrnVideoState } from './video-state';
import { LrnStorageUpsell } from './lrn-storage-upsell';

const KINDS: (LrnMediaKind | 'all')[] = ['all', 'pdf', 'image', 'video'];

/**
 * OWNER: L-W2. /learning/media «ملفات التعلّم» (§9.1): PDFs, images (and P2's videos) with their size, status, failure,
 * the lessons using them and the owner; a PDF opens in a new tab (a navigation on its short-lived link, never fetched or
 * framed); delete is refused while a lesson uses the file (409 learn_media_in_use). Twenty a page («المزيد»).
 * Phase 10 (W1): from 90 % of the learning storage, «اقتربت / امتلأت مساحة التعلّم» with «زيادة المساحة» (the owner).
 */
@Component({
  selector: 'ecms-learning-media-page',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiLoader, TuiSegmented, AppDatePipe, StatusBadge, LrnVideoState, LrnStorageUpsell],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .bar { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); align-items: center; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .thumb { inline-size: 56px; block-size: 56px; flex: none; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); display: grid; place-items: center; overflow: hidden; color: var(--ecms-text-2); }
    .thumb img { inline-size: 100%; block-size: 100%; object-fit: cover; }
    .info { flex: 1 1 220px; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .info .name { font-weight: 500; overflow-wrap: anywhere; }
    .info .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .fail { color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .acts { display: flex; gap: var(--ecms-space-1); }
  `],
  template: `
    <!-- Phase 10 (W1): a full / almost full learning storage, with the way out (nothing below 90 %) -->
    @if (storage(); as st) { <ecms-lrn-storage-upsell [meter]="st" [onlyWhenNear]="true" /> }
    <div class="card bar" [attr.data-testid]="TID.media.page">
      <div class="lrn-scroll">
        <tui-segmented size="s" class="lrn-seg wide" [activeItemIndex]="kindIndex()" (activeItemIndexChange)="kind.set(kinds[$event]!)" [attr.aria-label]="'learning.media.kind' | transloco">
          @for (k of kinds; track k) { <button type="button">{{ 'learning.media.kinds.' + k | transloco }}</button> }
        </tui-segmented>
      </div>
    </div>
    @if (items() === null) {
      <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
    } @else if (!items()!.length) {
      <div class="card"><p class="hint">{{ 'learning.media.empty' | transloco }}</p></div>
    } @else {
      <ul [attr.aria-label]="'learning.nav.media' | transloco">
        @for (m of items(); track m.id) {
          <li class="card" [attr.data-testid]="TID.media.row">
            <span class="thumb" aria-hidden="true">
              <!-- a video's poster (the learning CDN) in CORS mode, as the player asks for it; pictures as before -->
              @if (m.thumbUrl) { <img [src]="m.thumbUrl" [attr.crossorigin]="m.kind === 'video' ? 'anonymous' : null" alt="" loading="lazy" /> } @else { <tui-icon [icon]="m.kind === 'pdf' ? '@tui.file-type' : m.kind === 'video' ? '@tui.clapperboard' : '@tui.image'" /> }
            </span>
            <span class="info">
              <span class="name">{{ m.title }}</span>
              <span class="meta">{{ kindLabel(m.kind) }} · {{ size(m.bytes) }} · {{ m.createdAt | appDate }} · {{ 'learning.media.usedBy' | transloco: { n: m.usedBy } }}
                @if (m.ownerTeacher) { · {{ m.ownerTeacher.name }} }</span>
              @if (m.kind === 'video' && m.status !== 'ready') {
                <!-- Phase 9b (video-core): the processing state (waiting and why, place, ETA, stage, the failure's reason) -->
                <ecms-lrn-video-state [media]="m" />
              } @else if (m.failure) { <span class="fail">{{ i18n.l(failureLabel(m)) }}</span> }
            </span>
            <ecms-status-badge [value]="m.status" [options]="statusOptions" />
            <span class="acts">
              @if (m.kind === 'video' && m.status === 'failed') {
                <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.refresh-cw" (click)="retry(m)" data-testid="lrn-media-retry">{{ 'learning.video.retry' | transloco }}</button>
              }
              @if (m.kind === 'pdf' && m.status === 'ready') {
                <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.external-link" (click)="open(m)">{{ 'learning.lesson.openFile' | transloco }}</button>
              }
              <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" [disabled]="m.usedBy > 0" (click)="remove(m)"
                      [attr.data-testid]="TID.media.delete">{{ (m.usedBy > 0 ? 'learning.media.inUse' : 'common.delete') | transloco }}</button>
            </span>
          </li>
        }
      </ul>
      @if (next() !== null) {
        <div><button tuiButton type="button" size="m" appearance="secondary" (click)="more()">{{ 'learning.media.more' | transloco }}</button></div>
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningMediaPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  protected readonly kinds = KINDS;
  protected readonly statusOptions = MEDIA_STATUS_OPTIONS;
  protected readonly kind = signal<LrnMediaKind | 'all'>('all');
  protected readonly kindIndex = computed(() => KINDS.indexOf(this.kind()));
  protected readonly items = signal<LrnMediaDto[] | null>(null);
  protected readonly next = signal<number | null>(null);
  /** Phase 10 (W1): the storage meter, for the warning from 90 % (a failed read shows nothing) */
  protected readonly storage = signal<LrnUsageMeter | null>(null);

  /** Phase 9b (video-core): videos being processed are read again every 15 s */
  private readonly videoApi = inject(VideoApi);
  private poll: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.api.usage().then((u) => this.storage.set(u.storage), () => undefined);
    effect(() => {
      const k = this.kind();
      untracked(() => void this.fetch(k, null));
    });
    effect(() => {
      const busy = (this.items() ?? []).some((m) => m.kind === 'video' && ['uploaded', 'queued', 'processing'].includes(m.status));
      untracked(() => {
        if (this.poll) clearTimeout(this.poll);
        this.poll = busy ? setTimeout(() => void this.fetch(this.kind(), null), 15_000) : null;
      });
    });
    inject(DestroyRef).onDestroy(() => this.poll && clearTimeout(this.poll));
  }

  protected async retry(m: LrnMediaDto): Promise<void> {
    try {
      const next = await this.videoApi.retry(m.id);
      this.items.update((list) => (list ?? []).map((x) => (x.id === m.id ? next : x)));
    } catch (e) {
      this.toast.error(e);
    }
  }

  private async fetch(kind: LrnMediaKind | 'all', before: number | null): Promise<void> {
    try {
      const r = await this.api.media({ kind: kind === 'all' ? null : kind, before });
      this.items.set(before === null ? r.items : [...(this.items() ?? []), ...r.items]);
      this.next.set(r.next);
    } catch (e) {
      this.items.set(this.items() ?? []);
      this.toast.error(e);
    }
  }

  protected more(): void {
    void this.fetch(this.kind(), this.next());
  }

  protected kindLabel(k: LrnMediaKind): string {
    return this.i18n.l(MEDIA_KIND_OPTIONS.find((o) => o.value === k)!.label);
  }

  protected size(b: number): string {
    return bytesText(b, this.i18n.lang());
  }

  protected failureLabel(m: LrnMediaDto) {
    return LRN_MEDIA_FAILURE_LABELS[m.failure!];
  }

  protected async open(m: LrnMediaDto): Promise<void> {
    try {
      const link = await this.api.mediaFile(m.id);
      window.open(link.url, '_blank', 'noopener');
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async remove(m: LrnMediaDto): Promise<void> {
    if (!(await this.confirm.ask({ title: this.i18n.t('learning.media.deleteTitle'), message: m.title, danger: true, icon: 'trash-2' }))) return;
    try {
      await this.api.deleteMedia(m.id);
      this.items.update((list) => (list ?? []).filter((x) => x.id !== m.id));
      // Phase 10 (W1): a delete frees storage — the warning follows
      if (this.storage()) this.api.usage().then((u) => this.storage.set(u.storage), () => undefined);
    } catch (e) {
      this.toast.error(e);
    }
  }
}
