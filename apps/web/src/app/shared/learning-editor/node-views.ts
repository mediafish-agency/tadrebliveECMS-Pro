import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { AngularNodeViewComponent } from 'ngx-tiptap';
import type { LrnImageWidth } from '@ecms/shared';
import { LrnMathDirective } from '../learning-content/lrn-math.directive';
import { imageSources, imageWidthCss } from '../learning-content/lrn-render';
import { LrnEditorBridge } from './lrn-editor-bridge';

/**
 * The editor's node views (ngx-tiptap AngularNodeViewRenderer): formulas and chemistry rendered by the SAME KaTeX
 * directive as the renderer (what the teacher sees is what learners see), images from their public variants. A click
 * (or Enter on the selected node, lrn-extensions.ts) opens the popover / dialog through LrnEditorBridge. Each view is a
 * focusable-looking button for screen readers (role="button", an aria-label naming the formula or the image).
 */

/** inlineMath / blockMath / chem / chemBlock */
@Component({
  selector: 'ecms-lrn-formula-view',
  imports: [LrnMathDirective],
  host: {
    class: 'lrn-nv lrn-nv-formula',
    '[class.lrn-nv-block]': 'block()',
    '[class.lrn-nv-selected]': 'selected()',
    role: 'button',
    '[attr.aria-label]': 'label()',
    '[attr.contenteditable]': '"false"',
    '(click)': 'edit()',
  },
  template: `
    @if (chem() !== null) {
      <span ecmsLrnMath class="lrn-chem" [chem]="chem()" [display]="block()"></span>
    } @else {
      <span ecmsLrnMath [latex]="latex()" [display]="block()"></span>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnFormulaNodeView extends AngularNodeViewComponent {
  private readonly bridge = inject(LrnEditorBridge);
  protected readonly block = computed(() => this.node().type.name === 'blockMath' || this.node().type.name === 'chemBlock');
  protected readonly chem = computed<string | null>(() => (this.node().type.name.startsWith('chem') ? String(this.node().attrs['ce'] ?? '') : null));
  protected readonly latex = computed(() => String(this.node().attrs['latex'] ?? ''));
  protected readonly label = computed(() => (this.chem() !== null
    ? this.bridge.text('learning.editor.nv.chem', { source: this.chem() })
    : this.bridge.text('learning.editor.nv.math', { source: this.latex() })));

  protected edit(): void {
    const pos = this.getPos()();
    if (typeof pos === 'number') this.bridge.editFormula(pos);
  }
}

/** image */
@Component({
  selector: 'ecms-lrn-image-view',
  host: {
    class: 'lrn-nv lrn-nv-block lrn-nv-image',
    '[class.lrn-nv-selected]': 'selected()',
    '[style.inline-size]': 'widthCss()',
    role: 'button',
    '[attr.aria-label]': 'label()',
    '[attr.contenteditable]': '"false"',
    '[attr.data-drag-handle]': '""',
    '(click)': 'edit()',
  },
  template: `
    <figure class="lrn-image">
      @if (sources(); as s) {
        <img [src]="s.src" [attr.srcset]="s.srcset" [attr.sizes]="s.sizes" [alt]="alt()" draggable="false" />
      } @else {
        <span class="lrn-image-alt">{{ alt() || noAlt() }}</span>
      }
      @if (caption()) { <figcaption dir="auto">{{ caption() }}</figcaption> }
    </figure>
    @if (!alt()) { <span class="lrn-nv-warn">{{ noAlt() }}</span> }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnImageNodeView extends AngularNodeViewComponent {
  private readonly bridge = inject(LrnEditorBridge);
  private readonly mediaId = computed(() => (Number(this.node().attrs['mediaId']) || null));
  private readonly variants = computed(() => this.bridge.imageVariants(this.mediaId())());
  protected readonly alt = computed(() => String(this.node().attrs['alt'] ?? '').trim());
  protected readonly caption = computed(() => String(this.node().attrs['caption'] ?? ''));
  protected readonly widthCss = computed(() => imageWidthCss((this.node().attrs['width'] ?? 'auto') as LrnImageWidth));
  protected readonly sources = computed(() => {
    const id = this.mediaId();
    const v = this.variants();
    return id && v ? imageSources(id, (this.node().attrs['width'] ?? 'auto') as LrnImageWidth, { [id]: v }) : null;
  });
  protected readonly noAlt = computed(() => this.bridge.text('learning.editor.image.altMissing'));
  protected readonly label = computed(() => this.bridge.text('learning.editor.nv.image', { alt: this.alt() || this.noAlt() }));

  protected edit(): void {
    const pos = this.getPos()();
    if (typeof pos === 'number') this.bridge.editImage(pos);
  }
}
