import { DOCUMENT, DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { MatIconRegistry } from '@angular/material/icon';
import { TUI_DARK_MODE } from '@taiga-ui/core';
import type { UserSettings } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { AuthService } from '../auth/auth.service';
import { readLocalPrefs, writeLocalPrefs } from '../i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { BRANDS, brandKey } from './brands';

type Theme = UserSettings['theme'];
type Density = UserSettings['density'];

/**
 * OWNER: F1. Applies theme (light/dark/system), density and the center brand palette as classes on <html>.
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
  readonly brand = computed(() => brandKey(this.ctx.brand()));

  constructor() {
    // <mat-icon> ligatures render with the self-hosted Material Symbols (Rounded) font.
    inject(MatIconRegistry).setDefaultFontSetClass('material-symbols-rounded');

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
      const brand = this.brand();
      for (const b of BRANDS) cl.toggle(`brand-${b.key}`, b.key === brand && b.key !== 'nile');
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
