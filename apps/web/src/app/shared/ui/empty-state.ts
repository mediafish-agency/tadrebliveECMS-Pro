import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { symbolIcon } from './icons';

/** Friendly empty/error/404 state: icon, title, message and projected action buttons. */
@Component({
  selector: 'ecms-empty-state',
  imports: [TuiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--ecms-space-2);
      padding-block: var(--ecms-space-7); padding-inline: var(--ecms-space-4);
    }
    .icon {
      position: relative; display: grid; place-items: center; inline-size: 72px; block-size: 72px;
      margin-block-end: var(--ecms-space-3); border-radius: 22px;
      background: var(--ecms-surface-2); color: var(--ecms-text-2);
      box-shadow: inset 0 0 0 1px var(--ecms-border);
    }
    .icon tui-icon { font-size: 34px; }
    h2 { margin: 0; font: var(--tui-typography-heading-h6); color: var(--ecms-text); }
    p { margin: 0; max-inline-size: 46ch; color: var(--ecms-text-2); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); justify-content: center; margin-block-start: var(--ecms-space-3); }
    .actions:empty { display: none; }
  `,
  template: `
    <div class="icon" aria-hidden="true"><tui-icon [icon]="glyph()" /></div>
    @if (title()) { <h2>{{ title() }}</h2> }
    @if (message()) { <p>{{ message() }}</p> }
    <div class="actions"><ng-content /></div>
  `,
})
export class EmptyState {
  /** Lucide icon name without the `@tui.` prefix, e.g. 'inbox' */
  readonly icon = input('inbox');
  readonly title = input('');
  readonly message = input('');
  protected readonly glyph = computed(() => symbolIcon(this.icon(), 'inbox'));
}
