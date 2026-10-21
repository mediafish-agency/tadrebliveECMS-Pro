import { DOCUMENT, Directive, ElementRef, effect, inject, input, output } from '@angular/core';
import { chemLatex, lrnKatexOptions } from '@ecms/shared';
import { loadKatex } from './katex-loader';

/**
 * `<span ecmsLrnMath [latex]="…">` / `[chem]="…"` — a formula rendered by `katex.render(latex, host, OPTS)` (§7.4):
 * KaTeX builds DOM nodes inside the host; nothing here sets innerHTML, so Trusted Types stay possible. The host is an
 * LTR island (`dir="ltr"`, `unicode-bidi: isolate` in the content styles, §7.5). Until KaTeX arrives (its own chunk) the
 * host shows the source text; a formula KaTeX cannot render shows KaTeX's own error rendering (throwOnError false,
 * `--lrn-math-error`), and anything else that throws leaves the source text, marked `lrn-math-failed`.
 * Used by the renderer (shared/learning-content) and the editor's node views (shared/learning-editor).
 */
@Directive({
  selector: '[ecmsLrnMath]',
  host: { dir: 'ltr', '[class.lrn-math]': '!display()', '[class.lrn-math-block]': 'display()', translate: 'no' },
})
export class LrnMathDirective {
  /** LaTeX source (inlineMath / blockMath) */
  readonly latex = input<string | null>(null);
  /** mhchem source without `\ce{}` (chem / chemBlock); wins over `latex` */
  readonly chem = input<string | null>(null);
  /** a block formula (displayMode) */
  readonly display = input(false);
  /** after each render: true = KaTeX rendered (its error rendering included), false = the source text was left */
  readonly rendered = output<boolean>();

  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly doc = inject(DOCUMENT);
  private seq = 0;

  constructor() {
    effect(() => {
      const chem = this.chem();
      const source = chem != null ? chemLatex(chem) : (this.latex() ?? '');
      const display = this.display();
      const run = ++this.seq;
      if (!this.el.firstChild) this.el.textContent = source;
      loadKatex(this.doc).then(
        (katex) => {
          if (run !== this.seq) return;
          try {
            katex.render(source, this.el, lrnKatexOptions(display));
            this.el.classList.remove('lrn-math-failed');
            this.rendered.emit(true);
          } catch {
            this.fallback(source);
          }
        },
        () => run === this.seq && this.fallback(source),
      );
    });
  }

  private fallback(source: string): void {
    this.el.textContent = source;
    this.el.classList.add('lrn-math-failed');
    this.rendered.emit(false);
  }
}
