import { ChangeDetectionStrategy, Component, effect, inject, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { PageTitle } from '../layout/page-title.service';

/**
 * Page title row: icon + title (+ subtitle) and projected actions on the end side.
 * Also sets the document/breadcrumb title through PageTitle.
 *   <ecms-page-header icon="settings" [title]="…" [subtitle]="…"><button …>…</button></ecms-page-header>
 */
@Component({
  selector: 'ecms-page-header',
  imports: [MatIconModule],
  template: `
    <header class="page-header">
      @if (icon()) { <span class="icon-tile"><mat-icon>{{ icon() }}</mat-icon></span> }
      <div class="titles">
        <h1>{{ title() }}</h1>
        @if (subtitle()) { <div class="subtitle">{{ subtitle() }}</div> }
      </div>
      <div class="actions"><ng-content /></div>
    </header>
  `,
  styles: `
    .titles { display: flex; flex-direction: column; min-inline-size: 0; }
    .icon-tile {
      display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: 12px;
      background: var(--mat-sys-primary-container); color: var(--mat-sys-on-primary-container);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  readonly icon = input<string | null>(null);

  constructor() {
    const pageTitle = inject(PageTitle);
    effect(() => pageTitle.set(this.title()));
  }
}
