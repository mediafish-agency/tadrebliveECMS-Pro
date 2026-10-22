import { Injectable, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoService } from '@jsverse/transloco';
import { filter } from 'rxjs';
import type { L } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/** Minimal text API used by engine helpers (errorText, facet labels). */
export interface TextSource {
  t(key: string, params?: Record<string, unknown>): string;
  l(label: L | null | undefined): string;
}

/**
 * Signal-aware translations for use inside computed()/templates outside *transloco:
 * preloads the core + `engine` scope files for the active language and re-evaluates readers once they arrive.
 */
@Injectable({ providedIn: 'root' })
export class EngineText implements TextSource {
  private transloco = inject(TranslocoService);
  private i18n = inject(I18nService);
  private readonly loaded = signal(0);

  constructor() {
    this.transloco.events$
      .pipe(filter((e) => e.type === 'translationLoadSuccess'), takeUntilDestroyed())
      .subscribe(() => this.loaded.update((n) => n + 1));
    effect(() => {
      const lang = this.i18n.lang();
      this.transloco.load(lang).subscribe({ error: () => undefined });
      this.transloco.load(`engine/${lang}`).subscribe({ error: () => undefined });
    });
  }

  t(key: string, params?: Record<string, unknown>): string {
    this.loaded();
    this.i18n.lang();
    return this.transloco.translate(key, params);
  }

  l(label: L | null | undefined): string {
    return this.i18n.l(label);
  }
}
