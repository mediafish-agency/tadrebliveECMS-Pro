import { DOCUMENT, DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { TUI_DARK_MODE } from '@taiga-ui/core';
import type { UserSettings } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';
import { readLocalPrefs, writeLocalPrefs } from '@ecms/client/i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { brandKey } from './brands';

type Theme = UserSettings['theme'];
type Density = UserSettings['density'];

/**
 * OWNER: F1. Applies theme (light/dark/system) and density.
 * Dark mode drives Taiga through TUI_DARK_MODE (<body tuiTheme="dark">); `html.dark` / `html.compact` stay for
 * the boot splash and density-aware styles. The tadreb.live identity is fixed: center brand palettes are no longer applied.
 * Signed in → follows the user's saved settings; signed out → follows the local (pre-boot) prefs.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private doc = inject(DOCUMENT);
  private auth = inject(AuthService);
  private prefs = inject(UserPrefs);
  private ctx = inject(AppContext);

  private readonly guestTheme = signal<Theme>(asTheme(readLocalPrefs()['theme']));
  private readonly guestDensity = signal<Density>(readLocalPrefs()['density'] === 'compact' ? 'compact' : 'comfortable');
  private readonly systemDark = signal(false);

  readonly theme = computed<Theme>(() => (this.auth.isLoggedIn() ? this.prefs.settings().theme : this.guestTheme()));
  readonly density = computed<Density>(() => (this.auth.isLoggedIn() ? this.prefs.settings().density : this.guestDensity()));
  readonly isDark = computed(() => this.theme() === 'dark' || (this.theme() === 'system' && this.systemDark()));
  /** @deprecated The center brand palette is no longer applied (fixed tadreb.live identity). Kept for API compatibility. */
  readonly brand = computed(() => brandKey(this.ctx.brand()));

  constructor() {
    const mq = this.doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
    if (mq) {
      this.systemDark.set(mq.matches);
      const onChange = (e: MediaQueryListEvent) => this.systemDark.set(e.matches);
      mq.addEventListener('change', onChange);
      inject(DestroyRef).onDestroy(() => mq.removeEventListener('change', onChange));
    }

    // Taiga reads <body tuiTheme>; TUI_DARK_MODE drives it.
    const tuiDark = inject(TUI_DARK_MODE);
    effect(() => tuiDark.set(this.isDark()));

    effect(() => {
      const cl = this.doc.documentElement.classList;
      cl.toggle('dark', this.isDark());
      cl.toggle('compact', this.density() === 'compact');
      this.doc.documentElement.style.colorScheme = this.isDark() ? 'dark' : 'light';
    });
  }

  /** Flip light ⇄ dark (from "system" goes to the opposite of what is shown now). */
  async toggle(): Promise<void> {
    await this.setTheme(this.isDark() ? 'light' : 'dark');
  }

  async setTheme(theme: Theme): Promise<void> {
    if (this.auth.isLoggedIn()) {
      await this.prefs.save({ theme });
    } else {
      this.guestTheme.set(theme);
      writeLocalPrefs({ theme });
    }
  }
}

function asTheme(v: unknown): Theme {
  return v === 'dark' || v === 'system' ? v : 'light';
}
