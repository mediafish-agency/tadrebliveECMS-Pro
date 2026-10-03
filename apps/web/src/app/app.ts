import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TuiRoot } from '@taiga-ui/core';

/** Root: <tui-root> hosts every Taiga portal (dialogs, dropdowns, hints, notifications). */
@Component({
  selector: 'ecms-root',
  imports: [RouterOutlet, TuiRoot],
  template: '<tui-root><router-outlet /></tui-root>',
  styles: ':host { display: block; min-block-size: 100dvh; } tui-root { min-block-size: 100dvh; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {}
