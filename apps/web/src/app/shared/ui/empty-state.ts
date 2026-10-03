import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { useSymbolIcons } from './icons';

/** Friendly empty/error/404 state: icon, title, message and projected action buttons. */
@Component({
  selector: 'ecms-empty-state',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; padding-block: 48px; padding-inline: 16px; }
    .icon { inline-size: 72px; block-size: 72px; border-radius: 50%; display: grid; place-items: center;
      background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); margin-block-end: 8px; }
    .icon mat-icon { font-size: 36px; inline-size: 36px; block-size: 36px; }
    h2 { margin: 0; font: var(--mat-sys-title-medium); color: var(--mat-sys-on-surface); }
    p { margin: 0; max-inline-size: 46ch; color: var(--mat-sys-on-surface-variant); }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-block-start: 12px; }
    .actions:empty { display: none; }
  `,
  template: `
    <div class="icon" aria-hidden="true"><mat-icon>{{ icon() }}</mat-icon></div>
    @if (title()) { <h2>{{ title() }}</h2> }
    @if (message()) { <p>{{ message() }}</p> }
    <div class="actions"><ng-content /></div>
  `,
})
export class EmptyState {
  readonly icon = input('inbox');
  readonly title = input('');
  readonly message = input('');
  constructor() {
    useSymbolIcons();
  }
}
