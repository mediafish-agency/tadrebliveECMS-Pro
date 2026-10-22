import { ChangeDetectionStrategy, Component, ElementRef, Renderer2, effect, inject, input } from '@angular/core';
import type { LrnBlank, LrnChem, LrnInline, LrnInlineMath, LrnMark, LrnText } from '@ecms/shared';
import { LRN_LINK_REL, orderedMarks, safeHref } from './lrn-render';
import { LrnMathDirective } from './lrn-math.directive';

/** The element each mark draws (outermost first, lrn-render.ts orderedMarks). */
const MARK_TAG: Record<LrnMark['type'], string> = { link: 'a', bold: 'strong', italic: 'em', underline: 'u', subscript: 'sub', superscript: 'sup' };

/**
 * `<span ecms-lrn-text [node]>` — a text node with its marks: nested `a` / `strong` / `em` / `u` / `sub` / `sup` built
 * with the Renderer (createElement + a text node: the text is never parsed as markup). Links are https only
 * (safeHref), with rel="noopener noreferrer nofollow ugc" and target="_blank" (§7.3).
 */
@Component({
  selector: 'span[ecms-lrn-text]',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnTextView {
  readonly node = input.required<LrnText>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly r = inject(Renderer2);

  constructor() {
    effect(() => {
      const { text, marks } = this.node();
      for (const c of Array.from(this.host.childNodes)) this.r.removeChild(this.host, c);
      let parent: HTMLElement = this.host;
      for (const m of orderedMarks(marks)) {
        const el = this.r.createElement(MARK_TAG[m.type]) as HTMLElement;
        if (m.type === 'link') {
          this.r.setAttribute(el, 'href', safeHref(m.attrs.href)!);
          this.r.setAttribute(el, 'rel', LRN_LINK_REL);
          this.r.setAttribute(el, 'target', '_blank');
        }
        this.r.appendChild(parent, el);
        parent = el;
      }
      this.r.appendChild(parent, this.r.createText(text));
    });
  }
}

/** `<span ecms-lrn-inline-math [node]>` — an inline formula: an LTR island rendered by KaTeX. */
@Component({
  selector: 'span[ecms-lrn-inline-math]',
  hostDirectives: [{ directive: LrnMathDirective, inputs: ['latex'] }],
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnInlineMathView {}

/** `<span ecms-lrn-chem [node]>` — inline chemistry (mhchem `\ce{…}`), an LTR island. */
@Component({
  selector: 'span[ecms-lrn-chem]',
  hostDirectives: [{ directive: LrnMathDirective, inputs: ['chem'] }],
  host: { class: 'lrn-chem' },
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnChemView {}

/**
 * `<span ecms-lrn-blank>` — a cloze question's blank (P3, L-T; only in a stem): a line to fill, numbered in the
 * document's order by a CSS counter (lrn-content.scss `lrn-blank`), so «(2)» here is «الفراغ 2» in the taker's inputs.
 * Nothing of the key is ever near it (the key is the version's `answer.blanks`).
 */
@Component({
  selector: 'span[ecms-lrn-blank]',
  host: { class: 'lrn-blank' },
  template: '<span class="lrn-blank-line" aria-hidden="true"></span>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnBlankView {}

/**
 * `<ecms-lrn-inline [content]>` — a run of inline nodes (a paragraph's, a heading's, a cell's): text, hard breaks,
 * formulas, chemistry and (P3) a cloze's blanks. `display: contents`, so it adds no box of its own.
 */
@Component({
  selector: 'ecms-lrn-inline',
  imports: [LrnTextView, LrnInlineMathView, LrnChemView, LrnBlankView],
  host: { style: 'display: contents' },
  template: `
    @for (n of content(); track $index) {
      @switch (n.type) {
        @case ('text') { <span ecms-lrn-text [node]="asText(n)"></span> }
        @case ('hardBreak') { <br /> }
        @case ('inlineMath') { <span ecms-lrn-inline-math [latex]="asMath(n).attrs.latex"></span> }
        @case ('chem') { <span ecms-lrn-chem [chem]="asChem(n).attrs.ce"></span> }
        @case ('blank') { <span ecms-lrn-blank [attr.data-blank]="asBlank(n).attrs.id"></span> }
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnInlineView {
  readonly content = input<readonly LrnInline[] | undefined>(undefined);
  protected asText = (n: LrnInline) => n as LrnText;
  protected asMath = (n: LrnInline) => n as LrnInlineMath;
  protected asChem = (n: LrnInline) => n as LrnChem;
  protected asBlank = (n: LrnInline) => n as LrnBlank;
}
