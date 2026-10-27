import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { ImageCropperComponent, type ImageCroppedEvent } from 'ngx-image-cropper';
import { firstValueFrom } from 'rxjs';
import { AVATAR_LIMITS, PEOPLE_TID, type MyProfile } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { FileDrop } from '../ui/file-drop';
import { MEDIA_INPUT_TYPES, MediaPrepareError } from '../site-editor/image-prepare';
import type { AvatarEndpoints } from './avatar-api';
import { avatarFormData, prepareAvatar } from './avatar-prepare';

export interface AvatarCropData {
  /** whose photo: the user's own («إعداداتي») or another user's («الملف الشخصي») */
  endpoints: AvatarEndpoints;
}

/**
 * «تغيير الصورة» (@ecms/shared people.ts; LAZY: the editor imports it on the click, so ngx-image-cropper stays out of
 * the settings chunks): pick a picture (ecms-file-drop: PNG, JPEG, WebP, AVIF, GIF up to AVATAR_LIMITS.inputMaxMb) → a
 * square, round crop with rotate (ngx-image-cropper, as image.dialog.ts; its preview is a blob: URL, which the CSP
 * allows) → WebP 256² + 64² (avatar-prepare.ts) → the upload → closes with the new MyProfile.
 */
@Component({
  selector: 'ecms-avatar-crop-dialog',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, ImageCropperComponent, FileDrop],
  styles: `
    .crop { display: grid; gap: var(--ecms-space-2); }
    .crop image-cropper { max-block-size: min(52vh, 420px); background: var(--ecms-surface-2); border-radius: var(--ecms-radius-m); }
    .tools { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .hint { margin: 0; color: var(--ecms-text-3); font-size: 13px; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); justify-content: flex-end; }
  `,
  template: `
    <div class="dialog-form" [attr.data-testid]="TID.dialog">
      @if (!file()) {
        <ecms-file-drop [accept]="accept" [maxSizeMb]="maxMb" [label]="'settings.avatar.crop.pick' | transloco"
                        [hint]="'settings.avatar.crop.pickHint' | transloco: { size: maxMb }" [testId]="TID.file" (file)="pick($event)" />
      } @else {
        <div class="crop">
          <image-cropper [imageFile]="file()!" [maintainAspectRatio]="true" [aspectRatio]="1" [roundCropper]="true" [canvasRotation]="rotation()"
                         format="png" output="blob" [resizeToWidth]="512" [onlyScaleDown]="true" [autoCrop]="true"
                         [cropperFrameAriaLabel]="'settings.avatar.crop.frame' | transloco"
                         (imageCropped)="cropped($event)" (loadImageFailed)="failed('unreadable')" />
          <div class="tools">
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.rotate-ccw" (click)="rotate(-1)">{{ 'settings.avatar.crop.rotateLeft' | transloco }}</button>
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.rotate-cw" (click)="rotate(1)" [attr.data-testid]="TID.rotate">{{ 'settings.avatar.crop.rotateRight' | transloco }}</button>
            <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.image" (click)="file.set(null)">{{ 'settings.avatar.crop.another' | transloco }}</button>
          </div>
          <p class="hint">{{ 'settings.avatar.crop.hint' | transloco }}</p>
        </div>
      }
      <div class="actions">
        <button tuiButton type="button" size="m" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" size="m" appearance="accent" [loading]="busy()" [disabled]="!picture() || busy()" (click)="save()" [attr.data-testid]="TID.save">
          {{ 'settings.avatar.crop.save' | transloco }}
        </button>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AvatarCropDialog {
  protected readonly ctx = dialogContext<AvatarCropData, MyProfile>();
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly TID = PEOPLE_TID.crop;
  protected readonly accept = MEDIA_INPUT_TYPES.join(',');
  protected readonly maxMb = AVATAR_LIMITS.inputMaxMb;

  protected readonly file = signal<File | null>(null);
  protected readonly rotation = signal(0);
  protected readonly picture = signal<Blob | null>(null);
  protected readonly busy = signal(false);

  protected pick(f: File): void {
    if (f.type === 'image/svg+xml' || (f.type && !(MEDIA_INPUT_TYPES as readonly string[]).includes(f.type))) return this.failed('unsupported');
    if (f.size > AVATAR_LIMITS.inputMaxMb * 1024 * 1024) return this.failed('too_large');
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
    this.toast.error({ message: this.i18n.t(`settings.avatar.errors.${code}`) });
    this.file.set(null);
    this.picture.set(null);
  }

  protected async save(): Promise<void> {
    const picture = this.picture();
    if (!picture) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const prepared = await prepareAvatar(picture);
      const profile = await firstValueFrom(this.ctx.data.endpoints.upload(avatarFormData(prepared)));
      this.ctx.close(profile);
    } catch (e) {
      if (e instanceof MediaPrepareError) this.toast.error({ message: this.i18n.t(`settings.avatar.errors.${e.code}`) });
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
