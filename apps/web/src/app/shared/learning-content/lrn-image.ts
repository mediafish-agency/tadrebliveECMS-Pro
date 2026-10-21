import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { LrnImage } from '@ecms/shared';
import { LrnContentHost } from './lrn-content-host';
import { imageSources, imageWidthCss } from './lrn-render';

/**
 * `<figure ecms-lrn-image [node]>` — a lesson / question image (§7.7): the variants of `docMedia[mediaId]` as a
 * responsive `<img>` (lazy, async decoding) with its REQUIRED alt text and the optional caption. An id the DTO did not
 * resolve (a deleted image) shows its alt text in a framed box instead (`role="img"`), never a broken image.
 */
@Component({
  selector: 'figure[ecms-lrn-image]',
  host: { class: 'lrn-image', '[style.inline-size]': 'widthCss()', '[class.lrn-image-missing]': '!sources()' },
  template: `
    @if (sources(); as s) {
      <img [src]="s.src" [attr.srcset]="s.srcset" [attr.sizes]="s.sizes" [alt]="node().attrs.alt" loading="lazy" decoding="async" />
    } @else {
      <span class="lrn-image-alt" role="img" [attr.aria-label]="node().attrs.alt">{{ node().attrs.alt }}</span>
    }
    @if (node().attrs.caption) { <figcaption dir="auto">{{ node().attrs.caption }}</figcaption> }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnImageView {
  readonly node = input.required<LrnImage>();
  private readonly host = inject(LrnContentHost, { optional: true });
  protected readonly sources = computed(() => imageSources(this.node().attrs.mediaId, this.node().attrs.width, this.host?.docMedia() ?? null));
  protected readonly widthCss = computed(() => imageWidthCss(this.node().attrs.width));
}
