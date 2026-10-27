import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { TuiAvatar } from '@taiga-ui/kit';
import { PEOPLE_TID, avatarSrc, initialsOf, type AvatarSize } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';

export type UserAvatarSize = 'xs' | 's' | 'm' | 'l' | 'xl';

/** The file a size shows: the 64 px one up to `s`, the 256 px one from `m` up (sharp on a 2× screen). */
export const avatarPxFor = (size: UserAvatarSize): AvatarSize => (size === 'xs' || size === 's' ? 64 : 256);

/**
 * A staff user's avatar «الصورة الشخصية» (@ecms/shared people.ts): their photo (`src` = the stored 256 px path; the
 * size picks the 64 or 256 px file, on the media CDN when there is one), else — and when the image fails to load —
 * their initials (initialsOf: a title skipped), else a person icon.
 *   <ecms-user-avatar [name]="u.name" [src]="u.avatar" size="s" />
 * Decorative by default (the name is beside it); `label` names it for a screen reader when it stands alone. `tone`:
 * `soft` (the surface tint) or `ink` (charcoal, the top bar and owners).
 */
@Component({
  selector: 'ecms-user-avatar',
  imports: [TuiAvatar],
  template: `
    <span [tuiAvatar]="letters() ?? '@tui.user-round'" [size]="size()" class="av" [class.ink]="tone() === 'ink'"
          [attr.data-testid]="TID.avatar" [attr.data-photo]="url() ? 'yes' : 'no'"
          [attr.role]="label() ? 'img' : null" [attr.aria-label]="label() || null" [attr.aria-hidden]="label() ? null : 'true'">
      @if (url(); as u) { <img [src]="u" alt="" loading="lazy" decoding="async" (error)="failed.set(u)" /> }
    </span>
  `,
  styles: `
    :host { display: inline-flex; flex: none; vertical-align: middle; }
    .av { background: var(--ecms-surface-3); color: var(--ecms-text); font-weight: 600; }
    .av.ink { background: var(--ecms-ink); color: var(--ecms-on-ink); }
    img { object-fit: cover; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserAvatar {
  protected readonly TID = PEOPLE_TID;
  private readonly ctx = inject(AppContext);
  readonly name = input<string | null | undefined>(null);
  /** the stored photo path (SessionUser.avatar, UserRef.avatar, M2O.avatar, teacherAvatar…), null = initials */
  readonly src = input<string | null | undefined>(null);
  readonly size = input<UserAvatarSize>('s');
  readonly tone = input<'soft' | 'ink'>('soft');
  readonly label = input<string | null>(null);
  /** the URL that failed to load: initials until another photo comes */
  protected readonly failed = signal<string | null>(null);

  readonly letters = computed(() => initialsOf(this.name()));
  readonly url = computed(() => {
    const u = avatarSrc(this.src(), avatarPxFor(this.size()), this.ctx.mediaBase());
    return u && u !== this.failed() ? u : null;
  });
}
