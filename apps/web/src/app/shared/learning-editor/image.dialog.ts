import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented } from '@taiga-ui/kit';
import { ImageCropperComponent, type ImageCroppedEvent } from 'ngx-image-cropper';
import { LRN_DOC_LIMITS, LRN_TID, type LrnImageWidth } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { FileDrop } from '../ui/file-drop';
import { MediaPrepareError } from '../site-editor/image-prepare';
import type { LrnImageAttrs } from './lrn-editor-bridge';
import { LrnEditorMedia } from './lrn-editor-media';
import { LRN_IMAGE_INPUT_TYPES } from './lrn-extensions';
import { prepareLrnImage } from './lrn-image-prepare';

export interface LrnImageDialogData {
  /** a new image: the file pasted / dropped (null = pick one here) */
  file: File | null;
  /** editing an image of the document (no crop: alt text, width, caption, delete) */
  attrs: LrnImageAttrs | null;
  /** the existing image's preview (edit mode) */
  previewSrc: string | null;
  media: LrnEditorMedia;
}

export type LrnImageDialogResult = { attrs: LrnImageAttrs } | { delete: true };

const WIDTHS: LrnImageWidth[] = ['auto', 25, 50, 75, 100];
const MAX_INPUT_MB = 30;

/**
 * «إدراج صورة» / «إعدادات الصورة» (L-W1; §7.7): pick (or take the pasted / dropped) file → crop and rotate
 * (ngx-image-cropper; its preview is a blob: URL, which the CSP allows) → the REQUIRED alt text, the width and an
 * optional caption → WebP 640 / 1280 (lrn-image-prepare.ts) → POST LEARNING_PATHS.images → the node `{mediaId, alt,
 * width, caption}`. Editing an existing image changes its attributes only (or deletes the node).
 */
@Component({
  selector: 'ecms-lrn-image-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiLabel, TuiSegmented, TuiTextfield, ImageCropperComponent, FileDrop],
  styles: `
    .crop { display: grid; gap: var(--ecms-space-2); }
    .crop image-cropper { max-block-size: min(52vh, 420px); background: var(--ecms-surface-2); border-radius: var(--ecms-radius-m); }
    .tools { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .preview { display: block; max-inline-size: 100%; max-block-size: 260px; margin-inline: auto; border-radius: var(--ecms-radius-m); }
    .widths { max-inline-size: 100%; overflow-x: auto; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); justify-content: flex-end; }
    .actions .danger { margin-inline-end: auto; }
    /* Taiga's destructive red on its tint is under 4.5:1 (axe): the app's darker red */
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
  `,
  template: `
    <div class="dialog-form" [attr.data-testid]="TID.editor.image">
      @if (!attrs()) {
        @if (!file()) {
          <ecms-file-drop [accept]="accept" [maxSizeMb]="maxMb" [testId]="TID.editor.image + '-file'" (file)="pick($event)" />
        } @else {
          <div class="crop">
            <image-cropper [imageFile]="file()!" [maintainAspectRatio]="false" [canvasRotation]="rotation()" format="png" output="blob"
                           [onlyScaleDown]="true" [autoCrop]="true" [cropperFrameAriaLabel]="'learning.editor.image.cropFrame' | transloco"
                           (imageCropped)="cropped($event)" (loadImageFailed)="failed('unreadable')" />
            <div class="tools">
              <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.rotate-ccw" (click)="rotate(-1)">{{ 'learning.editor.image.rotateLeft' | transloco }}</button>
              <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.rotate-cw" (click)="rotate(1)">{{ 'learning.editor.image.rotateRight' | transloco }}</button>
              <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.image" (click)="file.set(null)">{{ 'learning.editor.image.another' | transloco }}</button>
            </div>
          </div>
        }
      } @else if (data.previewSrc) {
        <img class="preview" [src]="data.previewSrc" [alt]="alt()" />
      }

      <div class="field">
        <tui-textfield [invalid]="altShown() && !alt().trim()">
          <label tuiLabel for="lrn-image-alt">{{ 'learning.editor.image.alt' | transloco }}</label>
          <input tuiInput id="lrn-image-alt" dir="auto" required [maxLength]="altMax" [ngModel]="alt()" (ngModelChange)="alt.set($event)" (blur)="altTouched.set(true)"
                 [attr.data-testid]="TID.editor.image + '-alt'" />
        </tui-textfield>
        @if (altShown() && !alt().trim()) { <tui-error [error]="'learning.editor.image.altMissing' | transloco" /> }
        @else { <small class="field-hint">{{ 'learning.editor.image.altHint' | transloco }}</small> }
      </div>

      <div class="field">
        <span class="field-label" id="lrn-image-width">{{ 'learning.editor.image.width' | transloco }}</span>
        <div class="widths">
          <tui-segmented size="s" aria-labelledby="lrn-image-width" [activeItemIndex]="widthIndex()" (activeItemIndexChange)="width.set(widths[$event]!)">
            @for (w of widths; track w) {
              <button type="button">{{ w === 'auto' ? ('learning.editor.image.widthAuto' | transloco) : w + '%' }}</button>
            }
          </tui-segmented>
        </div>
      </div>

      <tui-textfield>
        <label tuiLabel for="lrn-image-caption">{{ 'learning.editor.image.caption' | transloco }}</label>
        <input tuiInput id="lrn-image-caption" dir="auto" [maxLength]="captionMax" [ngModel]="caption()" (ngModelChange)="caption.set($event)" [attr.data-testid]="TID.editor.image + '-caption'" />
      </tui-textfield>

      <div class="actions">
        @if (attrs()) {
          <button tuiButton type="button" size="m" appearance="secondary-destructive" class="danger" iconStart="@tui.trash-2" (click)="remove()">{{ 'learning.editor.image.delete' | transloco }}</button>
        }
        <button tuiButton type="button" size="m" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" size="m" appearance="accent" [loading]="busy()" [disabled]="!canSave()" (click)="save()" [attr.data-testid]="TID.editor.image + '-save'">
          {{ (attrs() ? 'common.save' : 'learning.editor.image.insert') | transloco }}
        </button>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnImageDialog {
  protected readonly ctx = dialogContext<LrnImageDialogData, LrnImageDialogResult>();
  protected readonly data = this.ctx.data;
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly TID = LRN_TID;
  protected readonly widths = WIDTHS;
  protected readonly accept = LRN_IMAGE_INPUT_TYPES.join(',');
  protected readonly maxMb = MAX_INPUT_MB;
  protected readonly altMax = LRN_DOC_LIMITS.altMax;
  protected readonly captionMax = LRN_DOC_LIMITS.captionMax;

  protected readonly attrs = signal(this.data.attrs);
  protected readonly file = signal<File | null>(this.data.file);
  protected readonly rotation = signal(0);
  private readonly picture = signal<Blob | null>(null);
  protected readonly alt = signal(this.data.attrs?.alt ?? '');
  protected readonly altTouched = signal(false);
  protected readonly width = signal<LrnImageWidth>(this.data.attrs?.width ?? 'auto');
  protected readonly caption = signal(this.data.attrs?.caption ?? '');
  protected readonly busy = signal(false);
  protected readonly widthIndex = computed(() => Math.max(0, WIDTHS.indexOf(this.width())));
  protected readonly altShown = computed(() => this.altTouched() || !!this.attrs());
  protected readonly canSave = computed(() => !!this.alt().trim() && !this.busy() && (!!this.attrs() || !!this.picture()));

  protected pick(f: File): void {
    if (f.type === 'image/svg+xml' || (f.type && !(LRN_IMAGE_INPUT_TYPES as readonly string[]).includes(f.type))) return this.failed('unsupported');
    this.picture.set(null);
    this.rotation.set(0);
    this.file.set(f);
  }

  protected rotate(step: 1 | -1): void {
    this.rotation.update((r) => (r + step + 4) % 4);
  }

  protected cropped(e: ImageCroppedEvent): void {
    this.picture.set(e.blob ?? null);
  }

  protected failed(code: MediaPrepareError['code']): void {
    this.toast.error({ message: this.i18n.t(`learning.editor.image.errors.${code}`) });
    this.file.set(null);
  }

  protected remove(): void {
    this.ctx.close({ delete: true });
  }

  protected async save(): Promise<void> {
    const alt = this.alt().trim().slice(0, LRN_DOC_LIMITS.altMax);
    const caption = this.caption().trim().slice(0, LRN_DOC_LIMITS.captionMax) || null;
    this.altTouched.set(true);
    if (!alt) return;
    const existing = this.attrs();
    if (existing) {
      this.ctx.close({ attrs: { ...existing, alt, width: this.width(), caption } });
      return;
    }
    const picture = this.picture();
    if (!picture) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const prepared = await prepareLrnImage(picture, this.file()?.name ?? 'image');
      const media = await this.data.media.upload(prepared);
      this.ctx.close({ attrs: { mediaId: media.id, alt, width: this.width(), caption } });
    } catch (e) {
      if (e instanceof MediaPrepareError) this.toast.error({ message: this.i18n.t(`learning.editor.image.errors.${e.code}`) });
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
