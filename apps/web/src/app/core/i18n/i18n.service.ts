import { DOCUMENT, Injectable, computed, effect, inject, signal } from '@angular/core';
import { Directionality, type Direction } from '@angular/cdk/bidi';
import { TranslocoService } from '@jsverse/transloco';
import type { L, Lang } from '@ecms/shared';

const PREFS_KEY = 'ecms.prefs';
export function readLocalPrefs(): Record<string, any> {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { return {}; }
}
export function writeLocalPrefs(patch: Record<string, unknown>): void {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readLocalPrefs(), ...patch })); } catch { /* private mode */ }
}

/**
 * Language / direction / numerals. Arabic (ar-EG, RTL) is the default.
 * Switching is live: <html lang dir> (Taiga reads RTL from it), CDK Directionality and Transloco.
 * Taiga's own texts follow `lang()` through TUI_LANGUAGE (core/ui/taiga.providers.ts).
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private doc = inject(DOCUMENT);
  private transloco = inject(TranslocoService);
  private bidi = inject(Directionality);

  readonly lang = signal<Lang>(readLocalPrefs()['lang'] === 'en' ? 'en' : 'ar');
  readonly numerals = signal<'latn' | 'arab'>(readLocalPrefs()['numerals'] === 'arab' ? 'arab' : 'latn');
  readonly dir = computed<Direction>(() => (this.lang() === 'ar' ? 'rtl' : 'ltr'));
  readonly isRtl = computed(() => this.dir() === 'rtl');
  /** Intl locale used by every formatter. */
  readonly locale = computed(() => (this.lang() === 'ar' ? `ar-EG-u-nu-${this.numerals()}` : 'en-GB'));
  /** bumped whenever a translation file (core or scope) arrives, so `t()` inside computed/effects re-evaluates */
  private readonly loaded = signal(0);

  constructor() {
    this.transloco.events$.subscribe((e) => {
      if (e.type === 'translationLoadSuccess') this.loaded.update((n) => n + 1);
    });
    effect(() => {
      const lang = this.lang();
      const dir = this.dir();
      const html = this.doc.documentElement;
      html.lang = lang === 'ar' ? 'ar-EG' : 'en';
      html.dir = dir;
      const b = this.bidi as unknown as { valueSignal?: { set(v: Direction): void }; change: { emit(v: Direction): void }; value: Direction };
      if (b.value !== dir) {
        b.valueSignal?.set(dir);
        b.change.emit(dir);
      }
      this.transloco.setActiveLang(lang);
      writeLocalPrefs({ lang, numerals: this.numerals() });
    });
  }

  setLang(lang: Lang) { this.lang.set(lang); }
  toggle() { this.lang.update((l) => (l === 'ar' ? 'en' : 'ar')); }
  /** Pick the current-language string of a bilingual label. */
  l(label: L | null | undefined): string {
    if (!label) return '';
    return label[this.lang()] || label.ar || label.en;
  }
  /** Translate a key; reactive (signals) to the language and to translation files loading. */
  t(key: string, params?: Record<string, unknown>): string {
    this.lang();
    this.loaded();
    // until the language file arrives every key is "missing": render nothing (`loaded` re-runs callers) instead of the raw key
    const active = this.transloco.getActiveLang();
    if (Object.keys(this.transloco.getTranslation(active)).length === 0) return '';
    return this.transloco.translate(key, params);
  }
}
