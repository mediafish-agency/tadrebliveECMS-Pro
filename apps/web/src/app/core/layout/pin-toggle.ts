import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint } from '@taiga-ui/core';
import { filter, map } from 'rxjs';
import { TID } from '@ecms/shared';
import { NavPins } from './nav-pins';

/**
 * Pin the current page (path + query: a list keeps its filters) to the side menu's Favorites, or unpin it.
 *   <ecms-pin-toggle [label]="pageTitle" [icon]="'graduation-cap'" />
 * `label` is what the pin shows (a list passes the applied saved filter's name, else its title); the icon defaults to
 * the matching menu item's. The button's name stays «تثبيت في القائمة»; `aria-pressed` carries the state.
 */
@Component({
  selector: 'ecms-pin-toggle',
  imports: [TranslocoPipe, TuiButton, TuiHint],
  template: `
    <button tuiIconButton type="button" size="s" class="pin" [appearance]="pinned() ? 'secondary' : 'flat'"
            [iconStart]="pinned() ? '@tui.pin-off' : '@tui.pin'" [attr.aria-pressed]="pinned()"
            [tuiHint]="(pinned() ? 'nav.unpin' : 'nav.pin') | transloco" [attr.data-testid]="TID.pin.toggle" (click)="toggle()">
      {{ 'nav.pin' | transloco }}
    </button>
  `,
  styles: `
    :host { display: inline-flex; flex: none; }
    .pin { color: var(--ecms-text-2); }
    .pin[aria-pressed='true'] { color: var(--ecms-text); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PinToggle {
  /** the pin's label (max NOTIF_LIMITS.pinLabelMax characters are kept) */
  readonly label = input.required<string>();
  /** Lucide icon name (without `@tui.`); default: the matching menu item's */
  readonly icon = input<string | null>(null);
  protected readonly TID = TID;
  private pins = inject(NavPins);
  private router = inject(Router);
  protected readonly busy = signal(false);
  /** the current URL: lists rewrite their query (filters) with replaceUrl, which is a NavigationEnd too */
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  protected readonly pinned = computed(() => this.pins.isPinned(this.url()));

  /** the state flips at once (UserPrefs applies locally first); a second click waits for the save */
  protected async toggle(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await this.pins.toggle({ url: this.router.url, label: this.label(), icon: this.icon() });
    } finally {
      this.busy.set(false);
    }
  }
}
