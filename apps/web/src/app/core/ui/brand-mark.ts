import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal } from '@angular/core';
import { AppContext } from '../context/app-context';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/** Center logo, or a charcoal tile with the center's initial (platform / no center: the red chevron app mark). */
@Component({
  selector: 'ecms-brand-mark',
  template: `
    @if (logo() && !broken()) {
      <img [src]="logo()" [alt]="decorative() ? '' : alt()" [style.inline-size.px]="size()" [style.block-size.px]="size()" (error)="broken.set(true)" />
    } @else if (ctx.tenant()) {
      <span class="tile" [style.inline-size.px]="size()" [style.block-size.px]="size()" [style.font-size.px]="size() * 0.46"
            aria-hidden="true">{{ letter() }}</span>
    } @else {
      <img src="brand/mark.svg" alt="" [style.inline-size.px]="size()" [style.block-size.px]="size()" class="mark" />
    }
  `,
  styles: `
    :host { display: inline-flex; flex: none; }
    img { object-fit: contain; border-radius: 10px; background: var(--ecms-surface-2); }
    img.mark { background: none; border-radius: 0; } /* the red chevron, no tile */
    .tile {
      display: grid; place-items: center; border-radius: 10px; font-weight: 600; line-height: 1;
      background: var(--ecms-ink); color: var(--ecms-on-ink);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandMark {
  readonly size = input(40);
  /** the center's name is written next to the mark (the topbar's brand link): the logo's alt is empty, so it is not read twice */
  readonly decorative = input(false);
  protected readonly ctx = inject(AppContext);
  private i18n = inject(I18nService);
  readonly logo = computed(() => this.ctx.logoUrl());
  /** the logo failed to load; a new logo (upload, removal) gets a fresh chance */
  readonly broken = linkedSignal({ source: this.logo, computation: () => false });
  readonly alt = computed(() => this.i18n.l(this.ctx.displayName()));
  readonly letter = computed(() => this.alt().trim()[0] ?? 'E');
}
