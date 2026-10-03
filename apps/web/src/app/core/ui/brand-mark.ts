import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { AppContext } from '../context/app-context';
import { I18nService } from '../i18n/i18n.service';

/** Center logo, or a tile with the center's initial (platform: the product mark). */
@Component({
  selector: 'ecms-brand-mark',
  template: `
    @if (logo() && !broken()) {
      <img [src]="logo()" [alt]="alt()" [style.inline-size.px]="size()" [style.block-size.px]="size()" (error)="broken.set(true)" />
    } @else {
      <span class="tile" [class.platform]="ctx.isPlatform()" [style.inline-size.px]="size()" [style.block-size.px]="size()"
            [style.font-size.px]="size() * 0.45" aria-hidden="true">{{ letter() }}</span>
    }
  `,
  styles: `
    :host { display: inline-flex; flex: none; }
    img { object-fit: contain; border-radius: 10px; background: var(--mat-sys-surface-container); }
    .tile {
      display: grid; place-items: center; border-radius: 10px; font-weight: 800;
      background: var(--mat-sys-primary); color: var(--mat-sys-on-primary);
    }
    .tile.platform { background: var(--mat-sys-tertiary); color: var(--mat-sys-on-tertiary); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandMark {
  readonly size = input(40);
  protected readonly ctx = inject(AppContext);
  private i18n = inject(I18nService);
  readonly broken = signal(false);
  readonly logo = computed(() => this.ctx.logoUrl());
  readonly alt = computed(() => this.i18n.l(this.ctx.displayName()));
  readonly letter = computed(() => (this.ctx.tenant() ? (this.alt().trim()[0] ?? 'E') : 'E'));
}
