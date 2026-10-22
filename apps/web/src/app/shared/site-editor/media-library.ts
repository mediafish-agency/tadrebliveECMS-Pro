import { ChangeDetectionStrategy, Component, DestroyRef, Injector, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiProgress } from '@taiga-ui/kit';
import { TID, mediaKindOf, type CmsMediaDto, type CmsMediaKind, type L } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { NumPipe } from '../../core/i18n/pipes';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { EmptyState } from '../ui/empty-state';
import { apiCode } from './draft-saver';
import { MEDIA_ACCEPT, MediaPrepareError } from './image-prepare';
import { MediaEditDialog, type MediaEditData, type MediaEditResult } from './media-edit.dialog';
import { SITE_EDITOR_API } from './editor-api';
import { MediaStore } from './media-store';
import { LabelFor } from './label-for';
import { VIDEO_ACCEPT, captureVideoFrame, durationText, isVideoFile } from './video-prepare';

/**
 * The media library grid «مكتبة الوسائط» (docs/SAAS-DESIGN.md §5.3): search by alt text, upload (several files; each
 * gets its alt text and focal point, then is prepared in the browser and uploaded), «عرض المزيد», and per image its
 * size, usage count, edit (alt / focal point) and delete — only when nothing uses it (the API answers 409
 * cms_media_in_use otherwise). In `pick` mode a click chooses the image instead (the media picker dialog).
 * Phase 7: the platform's library also holds MP4 videos (their poster is the thumbnail, a «فيديو» tag and the length
 * beside it); an upload of an MP4 captures its poster from a frame first (video-prepare.ts). `kind` limits the grid and
 * the upload to one kind (the picker of a field's mediaKind).
 */
@Component({
  selector: 'ecms-media-library',
  imports: [TuiButtonLoading, TuiProgress, FormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiHint, TuiInput, TuiLabel, LabelFor, TuiLoader, TuiTextfield, EmptyState, NumPipe],
  template: `
    <div class="bar">
      <tui-textfield iconStart="@tui.search" class="search">
        <label tuiLabel>{{ 'cms.media.search' | transloco }}</label>
        <input tuiInput autocomplete="off" [ngModel]="q()" (ngModelChange)="search($event)" />
      </tui-textfield>
      @if (canUpload()) {
        <label tuiButton appearance="accent" size="m" iconStart="@tui.upload" class="upload" [class.busy]="uploading()">
          {{ (uploading() ? 'cms.media.uploading' : kind() === 'video' ? 'cms.media.uploadVideo' : canVideo() ? 'cms.media.uploadAny' : 'cms.media.upload') | transloco }}
          <input type="file" multiple [accept]="accept()" class="file" [disabled]="uploading()" [attr.data-testid]="TID.cms.mediaUpload"
                 (change)="onFiles($event)" />
        </label>
      }
    </div>

    @if (quotaView(); as qv) {
      <div class="quota" [class.full]="qv.pct >= 90" [attr.data-testid]="TID.website.mediaQuota">
        <span>{{ qv.line }}</span>
        <progress tuiProgressBar size="xs" max="100" [value]="qv.pct"></progress>
      </div>
    }
    <tui-loader [loading]="store.loading() && !store.items().length" [overlay]="true">
      @if (store.error() && !store.items().length) {
        <ecms-empty-state icon="cloud-off" [title]="'cms.media.loadError' | transloco" [message]="'errors.generic' | transloco">
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="store.load(q(), true)">{{ 'common.retry' | transloco }}</button>
        </ecms-empty-state>
      } @else if (!store.items().length && !store.loading()) {
        <ecms-empty-state icon="images" [title]="(q() ? 'cms.media.noMatch' : 'cms.media.empty') | transloco" [message]="'cms.media.emptyHint' | transloco" />
      } @else {
        <ul class="grid" role="list">
          @for (m of store.items(); track m.id) {
            <li class="item" [class.picked]="selectedId() === m.id" [attr.data-testid]="TID.cms.mediaItem(m.id)">
              @if (mode() === 'pick') {
                <button type="button" class="thumb" [attr.aria-pressed]="selectedId() === m.id" (click)="pick.emit(m)">
                  <img [src]="thumb(m)" [alt]="altOf(m)" [style.object-position]="focalPos(m)" loading="lazy" decoding="async" />
                  @if (isVideo(m)) { <span class="vid-tag" aria-hidden="true">▶ {{ length(m) }}</span> }
                </button>
              } @else {
                <div class="thumb"><img [src]="thumb(m)" [alt]="altOf(m)" [style.object-position]="focalPos(m)" loading="lazy" decoding="async" />
                  @if (isVideo(m)) { <span class="vid-tag" aria-hidden="true">▶ {{ length(m) }}</span> }</div>
              }
              <div class="meta">
                <bdi class="alt" [class.missing]="!m.alt.ar.trim()">{{ altOf(m) || ('cms.media.noAlt' | transloco) }}</bdi>
                <span class="info">
                  @if (isVideo(m)) {
                    <span tuiBadge size="s" appearance="neutral">{{ 'cms.media.video' | transloco }} <bdi dir="ltr">{{ length(m) }}</bdi></span>
                  } @else {
                    <bdi dir="ltr">{{ m.width | num }}×{{ m.height | num }}</bdi>
                  }
                  @if (m.usage !== undefined) {
                    <span tuiBadge size="s" [appearance]="m.usage ? 'info' : 'neutral'">{{ m.usage ? ('cms.media.usage' | transloco: { n: (m.usage | num) }) : ('cms.media.unused' | transloco) }}</span>
                  }
                </span>
              </div>
              @if (mode() === 'manage' && canUpload()) {
                <div class="actions">
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.pencil" [tuiHint]="'cms.media.edit' | transloco" (click)="edit(m)">
                    {{ 'cms.media.edit' | transloco }}</button>
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" [disabled]="!!m.usage"
                          [tuiHint]="(m.usage ? 'cms.media.inUse' : 'common.delete') | transloco" (click)="remove(m)">{{ 'common.delete' | transloco }}</button>
                </div>
              }
            </li>
          }
        </ul>
        @if (!store.done()) {
          <div class="more">
            <button tuiButton type="button" appearance="secondary" size="s" [loading]="store.loading()" (click)="store.more()">{{ 'cms.media.more' | transloco }}</button>
          </div>
        }
      }
    </tui-loader>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .bar { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); align-items: center; }
    .search { flex: 1 1 240px; }
    .upload { position: relative; overflow: hidden; cursor: pointer; }
    .upload.busy { opacity: .7; pointer-events: none; }
    .file { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: var(--ecms-space-3); }
    .item {
      position: relative; display: flex; flex-direction: column; border-radius: var(--ecms-radius-m); overflow: hidden; background: var(--ecms-surface);
      box-shadow: inset 0 0 0 1px var(--ecms-border);
    }
    .item.picked { box-shadow: inset 0 0 0 2px var(--ecms-signal); }
    /* every tile is 4:3 whatever the picture's shape (the picture is cropped to it, never stretching the tile) */
    .thumb { position: relative; display: block; aspect-ratio: 4 / 3; overflow: hidden; padding: 0; border: 0; background: var(--ecms-surface-2); cursor: default; }
    button.thumb { cursor: pointer; }
    button.thumb:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .thumb img { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: cover; display: block; }
    .vid-tag { position: absolute; inset-block-end: 4px; inset-inline-start: 4px; padding: 1px 6px; border-radius: var(--ecms-radius-s); direction: ltr;
      background: rgb(0 0 0 / 66%); color: #fff; font: var(--ecms-font-caption); }
    .meta { display: flex; flex-direction: column; gap: 2px; padding: var(--ecms-space-2); min-inline-size: 0; }
    .alt { font: var(--ecms-font-caption); color: var(--ecms-text); overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .alt.missing { color: var(--ecms-warn); }
    .info { display: flex; align-items: center; justify-content: space-between; gap: 4px; font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .actions { position: absolute; inset-block-start: 4px; inset-inline-end: 4px; display: flex; gap: 2px; border-radius: var(--ecms-radius-s);
      background: color-mix(in srgb, var(--ecms-surface) 88%, transparent); }
    .more { display: flex; justify-content: center; }
    .quota { display: flex; flex-direction: column; gap: 4px; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .quota progress { max-inline-size: 320px; }
    .quota.full { color: var(--ecms-warn); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MediaLibrary {
  protected readonly TID = TID;
  readonly mode = input<'manage' | 'pick'>('manage');
  /** Phase 7: only this kind (the picker of a field's mediaKind); null = every item */
  readonly kind = input<CmsMediaKind | null>(null);
  readonly selectedId = input<number | null>(null);
  /** media:manage — upload, edit and delete */
  readonly canUpload = input(true);
  readonly pick = output<CmsMediaDto>();
  /** a file uploaded from here (the picker chooses it at once) */
  readonly uploaded = output<CmsMediaDto>();

  protected readonly store = inject(MediaStore);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  protected readonly q = signal(this.store.query());
  protected readonly uploading = signal(false);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly app = inject(AppContext);
  protected readonly thumb = (m: CmsMediaDto) => this.store.thumbOf(m, this.app.mediaBase()) ?? '';
  protected readonly isVideo = (m: CmsMediaDto) => mediaKindOf(m) === 'video';
  protected readonly length = (m: CmsMediaDto) => durationText(m.durationMs);
  /** the scope stores videos, and this grid may show them */
  protected readonly canVideo = computed(() => this.store.canVideo && this.kind() !== 'image');
  protected readonly accept = computed(() => (this.kind() === 'video' ? VIDEO_ACCEPT : this.canVideo() ? `${MEDIA_ACCEPT},${VIDEO_ACCEPT}` : MEDIA_ACCEPT));
  protected readonly altOf = (m: CmsMediaDto) => this.i18n.l(m.alt);
  /** the tile is cropped around the image's focal point, like the site's crops */
  protected readonly focalPos = (m: CmsMediaDto) => (m.focal ? `${Math.round(m.focal.x * 100)}% ${Math.round(m.focal.y * 100)}%` : null);
  protected readonly hasItems = computed(() => this.store.items().length > 0);
  private readonly texts = inject(SITE_EDITOR_API, { optional: true })?.texts;
  /** the scope's storage quota (a center's), with its line and how full it is */
  protected readonly quotaView = computed(() => {
    const q = this.store.quota();
    if (!q || !this.texts?.quota) return null;
    const pct = Math.min(100, Math.round(Math.max(q.maxBytes ? q.usedBytes / q.maxBytes : 0, q.maxCount ? q.usedCount / q.maxCount : 0) * 100));
    return { line: this.texts.quota(q), pct };
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.searchTimer && clearTimeout(this.searchTimer));
  }

  ngOnInit(): void {
    // the grid of this kind (a reload when the store showed another one)
    void this.store.load(this.store.query(), false, this.kind());
  }

  protected search(q: string): void {
    this.q.set(q);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.store.load(q, true, this.kind()), 300);
  }

  protected async onFiles(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    this.uploading.set(true);
    try {
      for (const file of files) {
        const row = await this.uploadOne(file);
        if (row) this.uploaded.emit(row);
      }
    } finally {
      this.uploading.set(false);
    }
  }

  /** Alt text + focal point first (the OG crop needs the point), then prepare and upload. */
  private async uploadOne(file: File): Promise<CmsMediaDto | null> {
    if (isVideoFile(file)) return this.uploadVideoOne(file);
    if (this.kind() === 'video') {
      this.toast.error({ message: this.i18n.t('cms.media.prepare.video_type') });
      return null;
    }
    const src = URL.createObjectURL(file);
    try {
      const meta = await this.dialogs.open<MediaEditResult, MediaEditData>(MediaEditDialog, {
        data: { src, alt: { ar: '', en: '' }, focal: null, upload: true }, label: this.i18n.t('cms.media.newTitle', { name: file.name }), size: 'm', injector: this.injector,
      });
      if (!meta) return null;
      const row = await this.store.upload(file, meta);
      this.toast.success(this.i18n.t('cms.media.uploaded'));
      return row;
    } catch (err) {
      if (err instanceof MediaPrepareError) this.toast.error({ message: this.i18n.t(`cms.media.prepare.${err.code}`) });
      else this.toast.error(err);
      return null;
    } finally {
      URL.revokeObjectURL(src);
    }
  }

  /**
   * Phase 7: an MP4 — its poster frame captured first (shown in the alt-text dialog, the focal point for its share
   * image), then the poster and the video uploaded (MediaStore.uploadVideo).
   */
  private async uploadVideoOne(file: File): Promise<CmsMediaDto | null> {
    if (!this.canVideo()) {
      this.toast.error({ message: this.i18n.t('cms.media.prepare.unsupported') });
      return null;
    }
    let src: string | null = null;
    try {
      const frame = await captureVideoFrame(file);
      src = URL.createObjectURL(frame);
      const meta = await this.dialogs.open<MediaEditResult, MediaEditData>(MediaEditDialog, {
        data: { src, alt: { ar: '', en: '' }, focal: null, upload: true }, label: this.i18n.t('cms.media.newVideoTitle', { name: file.name }), size: 'm', injector: this.injector,
      });
      if (!meta) return null;
      const row = await this.store.uploadVideo(file, meta, frame);
      this.toast.success(this.i18n.t('cms.media.uploadedVideo'));
      return row;
    } catch (err) {
      if (err instanceof MediaPrepareError) this.toast.error({ message: this.i18n.t(`cms.media.prepare.${err.code}`) });
      else if (apiCode(err) === 'cms_media_invalid' || apiCode(err) === 'cms_media_too_large') this.toast.error({ message: this.i18n.t('cms.media.prepare.video_refused') });
      else this.toast.error(err);
      return null;
    } finally {
      if (src) URL.revokeObjectURL(src);
    }
  }

  protected async edit(m: CmsMediaDto): Promise<void> {
    const res = await this.dialogs.open<MediaEditResult, MediaEditData>(MediaEditDialog, {
      data: { src: this.thumb(m), alt: m.alt, focal: m.focal }, label: this.i18n.t('cms.media.editTitle'), size: 'm', injector: this.injector,
    });
    if (!res) return;
    try {
      await this.store.update(m.id, { alt: res.alt, focal: res.focal });
      this.toast.success(this.i18n.t('cms.saved'));
    } catch (err) {
      this.toast.error(err);
    }
  }

  protected async remove(m: CmsMediaDto): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('cms.media.deleteTitle'), message: this.i18n.t('cms.media.deleteMessage'), confirmText: this.i18n.t('common.delete'), danger: true, icon: 'trash-2',
    });
    if (!ok) return;
    try {
      await this.store.remove(m.id);
      this.toast.success(this.i18n.t('cms.media.deleted'));
    } catch (err) {
      if (apiCode(err) === 'cms_media_in_use') this.toast.error({ message: this.i18n.t('cms.media.inUse') });
      else this.toast.error(err);
    }
  }
}

/** The alt text of a media row in `lang`, falling back to Arabic. */
export const mediaAlt = (alt: L | undefined | null, lang: 'ar' | 'en'): string => (alt ? alt[lang] || alt.ar : '');
