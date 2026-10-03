import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

/** OWNER: F1. Stub shell — replace with sidenav + topbar (keep class name + <router-outlet/>). */
@Component({
  selector: 'ecms-shell',
  imports: [RouterOutlet],
  template: '<router-outlet />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Shell {}
