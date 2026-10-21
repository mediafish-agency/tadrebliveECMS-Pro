import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { LrnTable, LrnTableRow } from '@ecms/shared';
import { LrnInlineView } from './lrn-inline';
import { blockAlign, blockDir } from './lrn-render';

/**
 * `<div ecms-lrn-table [node]>` — a table (v1: no merged cells, a cell holds paragraphs). A leading row of header
 * cells becomes the `<thead>` (`th scope="col"`); other header cells are row headers. The wrapper scrolls sideways
 * on a phone and is focusable so the keyboard can scroll it too (axe scrollable-region-focusable).
 */
@Component({
  selector: 'div[ecms-lrn-table]',
  imports: [LrnInlineView],
  host: { class: 'lrn-table-wrap', tabindex: '0' },
  template: `
    <table>
      @if (head(); as h) {
        <thead><tr>
          @for (cell of h.content; track $index) {
            <th scope="col">
              @for (p of cell.content; track $index) {
                <p [attr.dir]="dir(p.attrs?.dir)" [style.text-align]="align(p.attrs?.align)"><ecms-lrn-inline [content]="p.content" />@if (!p.content?.length) {<br />}</p>
              }
            </th>
          }
        </tr></thead>
      }
      <tbody>
        @for (row of body(); track $index) {
          <tr>
            @for (cell of row.content; track $index) {
              @if (cell.type === 'tableHeader') {
                <th scope="row">
                  @for (p of cell.content; track $index) {
                    <p [attr.dir]="dir(p.attrs?.dir)" [style.text-align]="align(p.attrs?.align)"><ecms-lrn-inline [content]="p.content" />@if (!p.content?.length) {<br />}</p>
                  }
                </th>
              } @else {
                <td>
                  @for (p of cell.content; track $index) {
                    <p [attr.dir]="dir(p.attrs?.dir)" [style.text-align]="align(p.attrs?.align)"><ecms-lrn-inline [content]="p.content" />@if (!p.content?.length) {<br />}</p>
                  }
                </td>
              }
            }
          </tr>
        }
      </tbody>
    </table>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnTableView {
  readonly node = input.required<LrnTable>();
  /** the first row, when every cell of it is a header cell */
  protected readonly head = computed<LrnTableRow | null>(() => {
    const first = this.node().content[0];
    return first && first.content.length && first.content.every((c) => c.type === 'tableHeader') ? first : null;
  });
  protected readonly body = computed(() => (this.head() ? this.node().content.slice(1) : this.node().content));
  protected readonly dir = blockDir;
  protected readonly align = blockAlign;
}
