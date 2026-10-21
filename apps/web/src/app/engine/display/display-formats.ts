import { Injectable, InjectionToken, effect, inject, untracked } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { DISPLAY_FORMAT_LIST } from '../../features/display-formats';
import { displayWords, type DisplayFormat, type DisplayText, type RowsFormat, type TextFormat } from './display-text';

export type { DisplayFormat, DisplayRow, DisplayText, RowsFormat, TextFormat } from './display-text';

/**
 * The engine's DISPLAY FORMATS (small fixes 2026-10-21; docs/CONTRACTS.md «Small fixes 2026-10-21»): a feature says how
 * a model's stored codes read, without touching the generic list or form. A field's TEXT format turns a value (and its
 * record, for context) into words — the list's cell, the phone cards, the form's read-only field, a group's header and
 * the record's name in the breadcrumbs all use it; a json field's ROWS format turns it into labelled rows, which the
 * generic form then shows (a json field without an editor and without rows stays hidden). The registrations are
 * features/display-formats.ts (the token's default, like features/form-extensions.ts); only the engine's lazy chunks
 * read them. Nothing registered = the engine's own rendering, byte for byte. First user: the console's `ops-alert`.
 */

/** Every registered format (features/display-formats.ts DISPLAY_FORMAT_LIST; a spec may provide its own list). */
export const DISPLAY_FORMATS = new InjectionToken<readonly DisplayFormat[]>('DISPLAY_FORMATS', { providedIn: 'root', factory: () => DISPLAY_FORMAT_LIST });

@Injectable({ providedIn: 'root' })
export class DisplayFormats {
  private readonly i18n = inject(I18nService);
  private readonly transloco = inject(TranslocoService);
  private readonly byModel = new Map(inject(DISPLAY_FORMATS).map((f) => [f.model, f]));

  /** The text format of a model's field, if one is registered. */
  text(model: string | null | undefined, field: string | null | undefined): TextFormat | null {
    return (model && field && this.byModel.get(model)?.text?.[field]) || null;
  }

  /** The rows format of a model's json field, if one is registered. */
  rows(model: string | null | undefined, field: string | null | undefined): RowsFormat | null {
    return (model && field && this.byModel.get(model)?.rows?.[field]) || null;
  }

  /** The json fields of a model that have rows (the generic form shows them). */
  rowFields(model: string | null | undefined): ReadonlySet<string> {
    return new Set(Object.keys((model && this.byModel.get(model)?.rows) || {}));
  }

  /** A text's words in the current language (reactive: language, translation files); null = show the raw value. */
  words(t: DisplayText | null | undefined): string | null {
    return t ? displayWords(t, (k, p) => this.i18n.t(k, p), (l) => this.i18n.l(l)) : null;
  }

  /** Words, then the reference («غير موجودة في mediafish · SUB-2026-000004»): a tab title, a breadcrumb. */
  plain(t: DisplayText | null | undefined): string | null {
    const w = this.words(t);
    return w === null ? null : t!.ref ? `${w} · ${t!.ref}` : w;
  }

  /**
   * Load the scope of the shown model's formats, again on a language switch (call in an injection context: the list's and
   * the form's stores). Until it arrives every format answers null and the raw values show.
   */
  useScope(model: () => string | null | undefined): void {
    effect(() => {
      const scope = this.byModel.get(model() ?? '')?.scope;
      const lang = this.i18n.lang();
      if (scope) untracked(() => this.transloco.load(`${scope}/${lang}`).subscribe({ error: () => undefined }));
    });
  }
}
