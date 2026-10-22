import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { LrnDiagramNode, LrnMoleculeNode } from '@ecms/shared';
import { LrnContentHost } from './lrn-content-host';
import { diagramSources, imageWidthCss, moleculeSource } from './lrn-render';

/**
 * `<figure ecms-lrn-diagram [node]>` — an annotated diagram (Phase 9b, L-D; §7.7): the version's server-rendered SVG
 * (an `<img>`: it carries the REQUIRED alt text) over its background picture (`alt=""`, decoration), both from the DTO's
 * docMedia (`d<id>v<version>`), in one box the SVG gives its aspect. Never inline SVG. A diagram the DTO did not resolve
 * shows its alt text in a framed box (`role="img"`), like a missing image.
 */
@Component({
  selector: 'figure[ecms-lrn-diagram]',
  host: { class: 'lrn-image lrn-diagram', '[style.inline-size]': 'widthCss()', '[class.lrn-image-missing]': '!sources()' },
  template: `
    @if (sources(); as s) {
      <span class="lrn-diagram-box">
        @if (s.background; as b) {
          <img class="lrn-diagram-bg" [src]="b.src" [attr.srcset]="b.srcset" [attr.sizes]="b.sizes" alt="" loading="lazy" decoding="async" />
        }
        <img class="lrn-diagram-svg" [src]="s.svg" [alt]="node().attrs.alt" loading="lazy" decoding="async" />
      </span>
    } @else {
      <span class="lrn-image-alt" role="img" [attr.aria-label]="node().attrs.alt">{{ node().attrs.alt }}</span>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnDiagramView {
  readonly node = input.required<LrnDiagramNode>();
  private readonly host = inject(LrnContentHost, { optional: true });
  protected readonly sources = computed(() => {
    const a = this.node().attrs;
    return diagramSources(a.diagramId, a.version, a.width, this.host?.docMedia() ?? null);
  });
  protected readonly widthCss = computed(() => imageWidthCss(this.node().attrs.width) ?? '100%');
}

/**
 * `<figure ecms-lrn-molecule [node]>` — a chemical structure (Phase 9b, L-D): the SVG OpenChemLib drew on the server, an
 * `<img>` with the REQUIRED alt text; unresolved → the alt text.
 */
@Component({
  selector: 'figure[ecms-lrn-molecule]',
  host: { class: 'lrn-image lrn-molecule', '[style.inline-size]': 'widthCss()', '[class.lrn-image-missing]': '!src()' },
  template: `
    @if (src(); as s) {
      <img [src]="s" [alt]="node().attrs.alt" loading="lazy" decoding="async" />
    } @else {
      <span class="lrn-image-alt" role="img" [attr.aria-label]="node().attrs.alt">{{ node().attrs.alt }}</span>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnMoleculeView {
  readonly node = input.required<LrnMoleculeNode>();
  private readonly host = inject(LrnContentHost, { optional: true });
  protected readonly src = computed(() => moleculeSource(this.node().attrs.mediaId, this.host?.docMedia() ?? null));
  protected readonly widthCss = computed(() => imageWidthCss(this.node().attrs.width));
}
