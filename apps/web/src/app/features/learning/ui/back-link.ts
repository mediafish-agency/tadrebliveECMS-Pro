import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiIcon } from '@taiga-ui/core';

/** OWNER: L-W2. «رجوع إلى …» above an editor page: a chevron that points back in either direction (RTL first). */
@Component({
  selector: 'ecms-lrn-back',
  imports: [RouterLink, TuiIcon],
  template: `<a class="back" [routerLink]="link()"><tui-icon icon="@tui.chevron-right" class="ico" aria-hidden="true" /><span>{{ label() }}</span></a>`,
  styles: `
    :host { display: block; }
    .back { display: inline-flex; align-items: center; gap: 4px; min-block-size: 44px; color: var(--ecms-text-2); text-decoration: none; font: var(--ecms-font-label); }
    .back:hover { color: var(--ecms-text); text-decoration: underline; }
    .back:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; border-radius: var(--ecms-radius-s); }
    .ico { font-size: 18px; transform: scaleX(calc(-1 * var(--tui-inline, 1))); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnBackLink {
  readonly link = input.required<string | (string | number)[]>();
  readonly label = input.required<string>();
}
