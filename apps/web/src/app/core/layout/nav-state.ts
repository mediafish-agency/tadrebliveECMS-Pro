import { DestroyRef, Injectable, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { Toast } from '../feedback/toast.service';
import { UserPrefs } from '../prefs/user-prefs.service';

/** A burst of accordion clicks is saved as one PATCH /api/settings/me. */
export const NAV_SAVE_DEBOUNCE_MS = 800;

/**
 * OWNER: F1. Side-menu accordion state (provided by the sidebar, one per shell).
 * - Seeded from the saved `UserSettings.nav.open` (section key → open).
 * - `reveal()` opens the group of the current page locally only: it is never saved, so a group the user closed
 *   opens again on its pages but stays closed elsewhere after a reload.
 * - `set()` is a user toggle: applied now, saved debounced (keys merge per key on the API, see mergeUserSettings).
 */
@Injectable()
export class NavState {
  private prefs = inject(UserPrefs);
  private toast = inject(Toast);
  private router = inject(Router);
  private readonly state = signal<Readonly<Record<string, boolean>>>({ ...this.prefs.settings().nav.open });
  private pending: Record<string, boolean> = {};
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** section key → open */
  readonly open = this.state.asReadonly();
  /** the current in-app URL (after redirects), path + query */
  readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  constructor() {
    // leaving the shell (sign-out) still saves the last toggles
    inject(DestroyRef).onDestroy(() => this.flush());
  }

  isOpen(key: string): boolean {
    return !!this.state()[key];
  }

  /** A user toggle: shown at once, saved after NAV_SAVE_DEBOUNCE_MS of quiet. */
  set(key: string, open: boolean): void {
    if (untracked(() => this.isOpen(key)) === open) return;
    this.state.update((s) => ({ ...s, [key]: open }));
    this.pending[key] = open;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), NAV_SAVE_DEBOUNCE_MS);
  }

  /** Opens the group of the current page (null = a top-level page: nothing to open). Local only, never saved. */
  reveal(key: string | null): void {
    if (!key) return;
    untracked(() => {
      if (!this.isOpen(key)) this.state.update((s) => ({ ...s, [key]: true }));
    });
  }

  /** Saves the pending toggles now. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const open = this.pending;
    this.pending = {};
    if (!Object.keys(open).length) return;
    this.prefs.save({ nav: { open } }).catch((e: unknown) => this.toast.error(e));
  }
}
