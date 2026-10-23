import { ChangeDetectionStrategy, Component, computed, forwardRef, inject, input } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import type {
  LrnBlock, LrnBlockMath, LrnBlockquote, LrnBulletList, LrnCallout, LrnChemBlock, LrnDiagramNode, LrnHeading, LrnImage, LrnListItem, LrnMoleculeNode,
  LrnOrderedList, LrnParagraph, LrnTable,
} from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnDiagramView, LrnMoleculeView } from './lrn-diagram';
import { LrnImageView } from './lrn-image';
import { LrnInlineView } from './lrn-inline';
import { LrnMathDirective } from './lrn-math.directive';
import { LRN_CALLOUT_ICONS, LRN_CALLOUT_LABELS, blockAlign, blockDir, calloutTone } from './lrn-render';
import { LrnTableView } from './lrn-table';

/**
 * The block nodes of «التعلّم» content (L-W1; docs/PHASE9-LMS-PLAN.md §7.2, §7.4): one component per node type (Phase 9b:
 * the callout here, diagrams and molecules in lrn-diagram.ts; an unknown node is drawn as nothing — the schemaVersion
 * rule: the @switch has no default). The
 * containers (lists, list items, blockquotes) render their children through `<ecms-lrn-blocks>` again, so they live in
 * this one file (forwardRef: no module cycle). Paragraphs and headings keep their stored direction (else `dir="auto"`:
 * an Arabic line reads RTL and a Latin one LTR inside the same lesson) and their logical alignment.
 */

/** `<p ecms-lrn-paragraph [node]>` — an empty paragraph keeps its line (as in the editor). */
@Component({
  selector: 'p[ecms-lrn-paragraph]',
  imports: [LrnInlineView],
  host: { '[attr.dir]': 'dir()', '[style.text-align]': 'align()' },
  template: `<ecms-lrn-inline [content]="node().content" />@if (!node().content?.length) {<br />}`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnParagraphView {
  readonly node = input.required<LrnParagraph>();
  protected readonly dir = computed(() => blockDir(this.node().attrs?.dir));
  protected readonly align = computed(() => blockAlign(this.node().attrs?.align));
}

/** `<h2|h3|h4 ecms-lrn-heading [node]>` — the dispatcher picks the element by `level`. */
@Component({
  selector: 'h2[ecms-lrn-heading], h3[ecms-lrn-heading], h4[ecms-lrn-heading]',
  imports: [LrnInlineView],
  host: { '[attr.dir]': 'dir()', '[style.text-align]': 'align()' },
  template: `<ecms-lrn-inline [content]="node().content" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnHeadingView {
  readonly node = input.required<LrnHeading>();
  protected readonly dir = computed(() => blockDir(this.node().attrs.dir));
  protected readonly align = computed(() => blockAlign(this.node().attrs.align));
}

/** `<li ecms-lrn-list-item [node]>` */
@Component({
  selector: 'li[ecms-lrn-list-item]',
  imports: [forwardRef(() => LrnBlocksView)],
  template: `<ecms-lrn-blocks [blocks]="node().content" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnListItemView {
  readonly node = input.required<LrnListItem>();
}

/** `<ul ecms-lrn-bullet-list [node]>` */
@Component({
  selector: 'ul[ecms-lrn-bullet-list]',
  imports: [LrnListItemView],
  template: `@for (item of node().content; track $index) { <li ecms-lrn-list-item [node]="item"></li> }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnBulletListView {
  readonly node = input.required<LrnBulletList>();
}

/** `<ol ecms-lrn-ordered-list [node]>` (its `start`, when set) */
@Component({
  selector: 'ol[ecms-lrn-ordered-list]',
  imports: [LrnListItemView],
  host: { '[attr.start]': 'node().attrs?.start ?? null' },
  template: `@for (item of node().content; track $index) { <li ecms-lrn-list-item [node]="item"></li> }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnOrderedListView {
  readonly node = input.required<LrnOrderedList>();
}

/** `<blockquote ecms-lrn-blockquote [node]>` */
@Component({
  selector: 'blockquote[ecms-lrn-blockquote]',
  imports: [forwardRef(() => LrnBlocksView)],
  template: `<ecms-lrn-blocks [blocks]="node().content" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnBlockquoteView {
  readonly node = input.required<LrnBlockquote>();
}

/**
 * `<div ecms-lrn-callout [node]>` — «ملاحظة» / «نصيحة» / «تنبيه» (Phase 9b): a `role="note"` box, its tone a class
 * (colour, icon) AND a visible label in the app's language (never colour alone), its blocks inside.
 */
@Component({
  selector: 'div[ecms-lrn-callout]',
  imports: [TuiIcon, forwardRef(() => LrnBlocksView)],
  host: { role: 'note', '[class]': '"lrn-callout lrn-callout-" + tone()' },
  template: `
    <p class="lrn-callout-title"><tui-icon [icon]="icon()" aria-hidden="true" /><span>{{ label() }}</span></p>
    <ecms-lrn-blocks [blocks]="node().content" />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnCalloutView {
  readonly node = input.required<LrnCallout>();
  private readonly i18n = inject(I18nService);
  protected readonly tone = computed(() => calloutTone(this.node().attrs?.tone));
  protected readonly label = computed(() => LRN_CALLOUT_LABELS[this.tone()][this.i18n.lang()]);
  protected readonly icon = computed(() => LRN_CALLOUT_ICONS[this.tone()]);
}

/** `<div ecms-lrn-block-math [latex]>` — a display formula: a centred LTR block. */
@Component({
  selector: 'div[ecms-lrn-block-math]',
  hostDirectives: [{ directive: LrnMathDirective, inputs: ['latex', 'display'] }],
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnBlockMathView {}

/** `<div ecms-lrn-chem-block [chem]>` — a chemistry equation on its own line (mhchem), a centred LTR block. */
@Component({
  selector: 'div[ecms-lrn-chem-block]',
  hostDirectives: [{ directive: LrnMathDirective, inputs: ['chem', 'display'] }],
  host: { class: 'lrn-chem' },
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnChemBlockView {}

/** `<ecms-lrn-blocks [blocks]>` — draws a list of blocks, each by its node's component (`display: contents`). */
@Component({
  selector: 'ecms-lrn-blocks',
  imports: [
    LrnParagraphView, LrnHeadingView, LrnBulletListView, LrnOrderedListView, LrnBlockquoteView, LrnTableView, LrnImageView,
    LrnBlockMathView, LrnChemBlockView, LrnCalloutView, LrnDiagramView, LrnMoleculeView,
  ],
  host: { style: 'display: contents' },
  template: `
    @for (b of blocks(); track $index) {
      @switch (b.type) {
        @case ('paragraph') { <p ecms-lrn-paragraph [node]="cast.paragraph(b)"></p> }
        @case ('heading') {
          @switch (cast.heading(b).attrs.level) {
            @case (2) { <h2 ecms-lrn-heading [node]="cast.heading(b)"></h2> }
            @case (3) { <h3 ecms-lrn-heading [node]="cast.heading(b)"></h3> }
            @default { <h4 ecms-lrn-heading [node]="cast.heading(b)"></h4> }
          }
        }
        @case ('bulletList') { <ul ecms-lrn-bullet-list [node]="cast.bulletList(b)"></ul> }
        @case ('orderedList') { <ol ecms-lrn-ordered-list [node]="cast.orderedList(b)"></ol> }
        @case ('blockquote') { <blockquote ecms-lrn-blockquote [node]="cast.blockquote(b)"></blockquote> }
        @case ('horizontalRule') { <hr /> }
        @case ('table') { <div ecms-lrn-table [node]="cast.table(b)"></div> }
        @case ('blockMath') { <div ecms-lrn-block-math [latex]="cast.blockMath(b).attrs.latex" [display]="true"></div> }
        @case ('chemBlock') { <div ecms-lrn-chem-block [chem]="cast.chemBlock(b).attrs.ce" [display]="true"></div> }
        @case ('image') { <figure ecms-lrn-image [node]="cast.image(b)"></figure> }
        @case ('callout') { <div ecms-lrn-callout [node]="cast.callout(b)"></div> }
        @case ('diagram') { <figure ecms-lrn-diagram [node]="cast.diagram(b)"></figure> }
        @case ('molecule') { <figure ecms-lrn-molecule [node]="cast.molecule(b)"></figure> }
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnBlocksView {
  readonly blocks = input<readonly LrnBlock[] | undefined>(undefined);
  /** the template's narrowing (one cast per node type) */
  protected readonly cast = {
    paragraph: (b: LrnBlock) => b as LrnParagraph,
    heading: (b: LrnBlock) => b as LrnHeading,
    bulletList: (b: LrnBlock) => b as LrnBulletList,
    orderedList: (b: LrnBlock) => b as LrnOrderedList,
    blockquote: (b: LrnBlock) => b as LrnBlockquote,
    table: (b: LrnBlock) => b as LrnTable,
    blockMath: (b: LrnBlock) => b as LrnBlockMath,
    chemBlock: (b: LrnBlock) => b as LrnChemBlock,
    image: (b: LrnBlock) => b as LrnImage,
    callout: (b: LrnBlock) => b as LrnCallout,
    diagram: (b: LrnBlock) => b as LrnDiagramNode,
    molecule: (b: LrnBlock) => b as LrnMoleculeNode,
  };
}
