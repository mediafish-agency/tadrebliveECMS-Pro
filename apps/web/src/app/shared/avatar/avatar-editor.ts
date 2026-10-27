import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSwitch } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { PEOPLE_TID, userCan, type AccessMode, type MyProfile, type PermUser } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { UserAvatar } from '../ui/user-avatar';
import type { AvatarEndpoints } from './avatar-api';
import type { AvatarCropData } from './avatar-crop.dialog';

/**
 * «الصورة الشخصية» of one person (@ecms/shared people.ts): the photo (or the initials), «تغيير الصورة» (the lazy crop
 * dialog), «إزالة الصورة» (after a confirm step) and — for a user linked to a teacher while the portal is on — the
 * portal consent with its stamp. `mode`: `self` («إعداداتي»: «اعرض صورتي للطلاب وأولياء الأمور في البوابة») or `admin`
 * («الملف الشخصي»: «بموافقة المدرس»). While the subscription is read-only a new photo cannot be uploaded (the server
 * answers 402): the button is off with its hint; removing it and the consent still work. Projected content (the name,
 * the login) goes beside the photo, above the buttons.
 *   <ecms-avatar-editor [profile]="p" [endpoints]="api" mode="self" (changed)="p = $event"><div>…the name…</div></ecms-avatar-editor>
 */
/** read_only «اشتراك المركز»: no new photo until the subscription is paid (the server says 402); removing one stays possible. */
export const uploadAllowed = (access: AccessMode): boolean => access === 'full';
/** The portal consent applies to a user linked to a teacher, while the center's portal is on. */
export const showsConsent = (p: Pick<MyProfile, 'teacherLinked' | 'portalOn'>): boolean => p.teacherLinked && p.portalOn;
/** «الملف الشخصي» of another user (the users list): user:update. */
export const canEditProfiles = (u: PermUser | null | undefined): boolean => userCan(u, 'user:update');

@Component({
  selector: 'ecms-avatar-editor',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiSwitch, AppDatePipe, UserAvatar],
  template: `
    @let p = profile();
    <div class="editor">
      <ecms-user-avatar size="xl" [name]="p.name" [src]="p.avatar" />
      <div class="side">
        <ng-content />
        <div class="buttons">
          <button tuiButton type="button" size="s" appearance="secondary" [iconStart]="p.avatar ? '@tui.camera' : '@tui.image-plus'"
                  [disabled]="uploadOff() || !!busy()" (click)="change()" [attr.data-testid]="TID.change">
            {{ (p.avatar ? 'settings.avatar.change' : 'settings.avatar.add') | transloco }}
          </button>
          @if (p.avatar) {
            <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" class="danger" [loading]="busy() === 'remove'"
                    [disabled]="!!busy()" (click)="remove()" [attr.data-testid]="TID.remove">
              {{ 'settings.avatar.remove' | transloco }}
            </button>
          }
        </div>
        @if (uploadOff()) {
          <p class="hint" [attr.data-testid]="TID.disabledHint"><tui-icon icon="@tui.lock" />{{ 'settings.avatar.readOnly' | transloco }}</p>
        } @else {
          <p class="hint">{{ 'settings.avatar.hint' | transloco }}</p>
        }
      </div>
    </div>
    @if (showConsent()) {
      <div class="consent">
        <label class="switch-row">
          <input tuiSwitch type="checkbox" [ngModel]="!!p.portalPhoto" (ngModelChange)="consent($event)" [disabled]="!p.avatar || !!busy()"
                 [attr.data-testid]="TID.consent" />
          <span class="label">
            {{ (mode() === 'self' ? 'settings.avatar.consentSelf' : 'settings.avatar.consentAdmin') | transloco }}
            <span class="hint">
              @if (!p.avatar) {
                {{ 'settings.avatar.consentNeedsPhoto' | transloco }}
              } @else if (p.portalPhoto; as c) {
                <span [attr.data-testid]="TID.stamp">
                  {{ (c.self ? 'settings.avatar.stampSelf' : 'settings.avatar.stampAdmin') | transloco: { name: c.byName ?? '—' } }}
                  <bdi class="num">{{ c.at | appDate: 'datetime' }}</bdi>
                </span>
              } @else {
                {{ 'settings.avatar.consentOff' | transloco }}
              }
            </span>
          </span>
        </label>
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .editor { display: flex; align-items: center; gap: var(--ecms-space-4); flex-wrap: wrap; }
    .side { display: grid; gap: var(--ecms-space-2); min-inline-size: 0; flex: 1 1 220px; }
    .buttons { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .hint { margin: 0; color: var(--ecms-text-3); font-size: 13px; display: inline-flex; align-items: center; gap: 6px; }
    .hint tui-icon { font-size: 16px; }
    .danger { color: var(--ecms-bad); }
    .consent { margin-block-start: var(--ecms-space-3); padding-block-start: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .switch-row { display: flex; align-items: flex-start; gap: var(--ecms-space-3); cursor: pointer; }
    .switch-row input { flex: none; margin-block-start: 2px; }
    .label { display: grid; gap: 2px; font-weight: 500; }
    .label .hint { display: block; font-weight: 400; }
    .num { font-variant-numeric: tabular-nums; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AvatarEditor {
  protected readonly TID = PEOPLE_TID.editor;
  private readonly ctx = inject(AppContext);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);

  readonly profile = input.required<MyProfile>();
  readonly endpoints = input.required<AvatarEndpoints>();
  readonly mode = input<'self' | 'admin'>('self');
  readonly changed = output<MyProfile>();

  /** the action running now */
  protected readonly busy = signal<'upload' | 'remove' | 'consent' | null>(null);
  readonly uploadOff = computed(() => !uploadAllowed(this.ctx.access()));
  readonly showConsent = computed(() => showsConsent(this.profile()));

  async change(): Promise<void> {
    if (this.uploadOff() || this.busy()) return;
    this.busy.set('upload');
    try {
      const { AvatarCropDialog } = await import('./avatar-crop.dialog');
      const next = await this.dialogs.open<MyProfile, AvatarCropData>(AvatarCropDialog, {
        data: { endpoints: this.endpoints() }, label: this.i18n.t('settings.avatar.crop.title'), size: 'm',
      });
      if (next) this.done(next, 'settings.avatar.saved');
    } finally {
      this.busy.set(null);
    }
  }

  async remove(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('settings.avatar.removeTitle'), message: this.i18n.t('settings.avatar.removeConfirm'), danger: true, icon: 'trash-2',
    });
    if (!ok) return;
    await this.run('remove', () => this.endpoints().remove(), 'settings.avatar.removed');
  }

  async consent(on: boolean): Promise<void> {
    await this.run('consent', () => this.endpoints().consent(on), on ? 'settings.avatar.consentOn' : 'settings.avatar.consentOffSaved');
  }

  private async run(kind: 'remove' | 'consent', call: () => ReturnType<AvatarEndpoints['remove']>, saved: string): Promise<void> {
    this.busy.set(kind);
    try {
      this.done(await firstValueFrom(call()), saved);
    } catch (e) {
      this.toast.error(e);
      // the switch shows the server's state again
      this.changed.emit({ ...this.profile() });
    } finally {
      this.busy.set(null);
    }
  }

  private done(p: MyProfile, saved: string): void {
    this.changed.emit(p);
    this.toast.success(this.i18n.t(saved));
  }
}
