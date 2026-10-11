import { InjectionToken, Injector, computed, inject, runInInjectionContext, type Signal, type Type } from '@angular/core';
import type { L } from '@ecms/shared';
import { FORM_EXTENSION_LIST } from '../../features/form-extensions';

/**
 * The engine's FORM EXTENSION SLOT (Phase 4, p4-0; docs/CONTRACTS.md «Phase 4 (portal) — step 0»): a feature adds a
 * lazy panel to a model's record page without touching the form that shows it. The generic FormView draws a visible
 * extension as a card under the sections; a custom form (the student page) draws it as a tab. The registrations are
 * features/form-extensions.ts (the token's default; like features/views.ts for FORM_OVERRIDES): only record pages —
 * lazy chunks — read them, and every panel is a lazy chunk of its own, so the initial bundle carries none of it.
 * First user: the student page's «البوابة» panel (W7: second guardians, «منع الوصول», login links + QR, sessions).
 */
export interface FormExtension {
  /** unique per model; the tab key on a custom form (`ext:<key>` in its tab state) */
  key: string;
  model: string;
  title: L;
  /** a Taiga icon name without the `@tui.` prefix */
  icon: string;
  /**
   * Shown only for a SAVED record and while this returns true. Called inside a computed, in an injection context
   * (inject() works): read signals — the user's permissions, AppContext's flags — so it updates by itself.
   */
  visible: () => boolean;
  /** the panel component (lazy); it receives the record's numeric id as its `recordId` input */
  load: () => Promise<Type<unknown>>;
  /** the tab's / card's data-testid */
  testId?: string;
}

/** Every registered extension (features/form-extensions.ts FORM_EXTENSION_LIST; a spec may provide its own list). */
export const FORM_EXTENSIONS = new InjectionToken<readonly FormExtension[]>('FORM_EXTENSIONS', { providedIn: 'root', factory: () => FORM_EXTENSION_LIST });

/** The visible extensions of a model for a saved record (`saved` false → none). Call in an injection context. */
export function formExtensionsFor(model: () => string, saved: () => boolean): Signal<readonly FormExtension[]> {
  const all = inject(FORM_EXTENSIONS);
  const injector = inject(Injector);
  return computed(() => {
    if (!saved()) return [];
    const m = model();
    return all.filter((e) => e.model === m && runInInjectionContext(injector, () => e.visible()));
  });
}
