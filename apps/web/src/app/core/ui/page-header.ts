import { ChangeDetectionStrategy, Component, effect, inject, input } from '@angular/core';
import { PageTitle } from '../layout/page-title.service';

/**
 * Page title row: signal title (red chevron, mirrored in RTL) + subtitle, projected actions on the end side.
 * Also sets the document/breadcrumb title through PageTitle.
 *   <ecms-page-header [title]="…" [subtitle]="…"><button …>…</button></ecms-page-header>
 */
@Component({
  selector: 'ecms-page-header',
  template: `
    <header class="page-header">
      <div class="titles">
        <h1 class="signal-title">{{ title() }}</h1>
        @if (subtitle()) { <p class="subtitle">{{ subtitle() }}</p> }
      </div>
      <div class="actions"><ng-content /></div>
    </header>
  `,
  styles: `
    :host { display: block; }
    .page-header { align-items: flex-end; }
    .titles { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    h1 { font-size: 22px; line-height: 1.3; overflow-wrap: anywhere; }
    .subtitle { padding-inline-start: 19px; }
    .actions:empty { display: none; }
    @media (max-width: 599.98px) { h1 { font-size: 19px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  /** @deprecated kept for API compatibility; the signal chevron replaces page icons. */
  readonly icon = input<string | null>(null);

  constructor() {
    const pageTitle = inject(PageTitle);
    effect(() => pageTitle.set(this.title()));
  }
}
