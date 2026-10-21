import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, forwardRef, input } from '@angular/core';
import type { LrnDoc, LrnDocMedia } from '@ecms/shared';
import { LrnBlocksView } from './lrn-blocks';
import { LrnContentHost } from './lrn-content-host';

/**
 * `<ecms-lrn-content [doc] [docMedia]>` — the SPA's renderer of an «التعلّم» document (L-W1; docs/PHASE9-LMS-PLAN.md
 * §7.4): a course description, a text lesson's body, a question's stem / choices / explanation, a quiz's instructions —
 * in the staff preview, the portal and the print pages alike. An Angular component tree, one component per node type
 * (lrn-blocks.ts, lrn-inline.ts, lrn-table.ts, lrn-image.ts); formulas through `katex.render` (lrn-math.directive.ts,
 * KaTeX lazy). Nothing is ever set as innerHTML, and nothing here imports TipTap or MathLive (the editor is
 * shared/learning-editor/**, staff-only; learning-bundle.spec.ts). `docMedia` = the DTO's `docMedia` (the images'
 * public variants); a missing id shows its alt text. `[compact]` tightens the spacing (choices, list previews).
 */
@Component({
  selector: 'ecms-lrn-content',
  imports: [LrnBlocksView],
  providers: [{ provide: LrnContentHost, useExisting: forwardRef(() => LrnContent) }],
  host: { class: 'lrn-content', '[class.lrn-compact]': 'compact()' },
  encapsulation: ViewEncapsulation.None,
  styleUrl: './lrn-content.scss',
  template: `<ecms-lrn-blocks [blocks]="blocks()" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnContent extends LrnContentHost {
  readonly doc = input<LrnDoc | null | undefined>(null);
  readonly docMedia = input<LrnDocMedia | null>(null);
  readonly compact = input(false);
  protected readonly blocks = computed(() => (this.doc()?.type === 'doc' && Array.isArray(this.doc()?.content) ? this.doc()!.content : []));
}
