import { ChangeDetectionStrategy, Component, Directive, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { TUI_DROPDOWN_HOST, TuiButton, TuiDropdown, TuiDropdownDirective, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiChip } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { TID, toLatinDigits, type M2O } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EngineText } from '../../shared/i18n/engine-text';
import { ListStore } from '../list/list-store';
import { facetView } from './facet-labels';

interface FieldSuggestion { kind: 'field'; field: string; label: string; m2o: boolean }
interface M2oSuggestion { kind: 'm2o'; field: string; option: M2O }
interface TextSuggestion { kind: 'text' }
type Suggestion = FieldSuggestion | M2oSuggestion | TextSuggestion;

const DIGITISH = /^[\d\s+()-]+$/;
const M2O_MATCHES = 8;
/** models with a «ابحث بـ…» placeholder naming what their search covers (engine.cp.searchBy.*); others say «بحث…» */
const SEARCH_HINTS = new Set([
  'student', 'teacher', 'user', 'group', 'session', 'attendance', 'enrollment', 'payment', 'installment', 'student-plan', 'tenant',
  'subject', 'grade', 'room', 'payment-plan', 'role', 'platform-admin',
]);

/**
 * Taiga's dropdown writes its ARIA state (aria-expanded, aria-controls, aria-haspopup) on TUI_DROPDOWN_HOST — by default
 * the element carrying [tuiDropdown], here the field's wrapper: a plain div, where those attributes are not allowed (axe
 * aria-allowed-attr). TuiDropdownOpen points the host at the focusable control inside; a manual dropdown does not, so
 * this does the same for it: `[ecmsDropdownHost]="input"` next to [tuiDropdown] puts the state on that input.
 */
@Directive({
  selector: '[tuiDropdown][ecmsDropdownHost]',
  providers: [{ provide: TUI_DROPDOWN_HOST, useFactory: () => inject(DropdownHost) }],
})
export class DropdownHost {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly ecmsDropdownHost = input<HTMLElement | null>(null);
  get nativeElement(): HTMLElement {
    return this.ecmsDropdownHost() ?? this.el.nativeElement;
  }
}

/** Search box with facet chips (Taiga chips) and «البحث في <field> عن: …» suggestions in a Taiga dropdown (Odoo-like). */
@Component({
  selector: 'ecms-search-bar',
  imports: [TuiButton, TuiChip, TuiDropdown, TuiIcon, TuiLoader, TranslocoDirective, DropdownHost],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './search-bar.scss',
  templateUrl: './search-bar.html',
})
export class SearchBar {
  protected readonly store = inject(ListStore);
  private api = inject(ModelApi);
  private i18n = inject(I18nService);
  private copy = inject(EngineText);
  protected readonly tid = TID;
  /** i18n key of the placeholder: what this model's search looks in («ابحث بالمجموعة أو الموضوع…») */
  protected readonly placeholderKey = computed(() => {
    const m = this.store.modelName();
    return SEARCH_HINTS.has(m) ? `engine.cp.searchBy.${m}` : 'engine.cp.search';
  });
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('box');

  protected readonly text = signal('');
  protected readonly open = signal(false);
  protected readonly active = signal(0);
  /** many2one field expanded to its top name_search matches */
  protected readonly expanded = signal<{ field: string; term: string; options: M2O[] | null } | null>(null);
  /** the options' id prefix (aria-activedescendant) */
  protected readonly listboxId = `cp-suggest-${Math.random().toString(36).slice(2, 8)}`;
  private readonly dropdown = viewChild(TuiDropdownDirective);

  constructor() {
    // Taiga's dropdown is the suggestions' listbox (TuiDropdownA11y gives it the role and the id the input controls); a
    // listbox needs a name (axe aria-input-field-name)
    effect(() => {
      const el: HTMLElement | undefined = this.dropdown()?.ref()?.location.nativeElement;
      el?.setAttribute('aria-label', this.copy.t('engine.cp.suggestions'));
    });
  }

  protected readonly chips = computed(() => {
    const m = this.store.meta();
    return m ? this.store.facets().map((f) => facetView(f, m, this.copy)) : [];
  });

  /** normalized query (Arabic-Indic digits → Latin) */
  protected readonly term = computed(() => toLatinDigits(this.text()).trim());

  protected readonly suggestions = computed<Suggestion[]>(() => {
    const m = this.store.meta();
    const q = this.term();
    if (!m || !q) return [];
    const digits = DIGITISH.test(q);
    const rank = (key: string, type: string): number => {
      const codeLike = /code|^id$/i.test(key);
      if (digits) return type === 'phone' || type === 'nid' ? 0 : codeLike ? 1 : 2;
      return type === 'many2one' ? 1 : codeLike ? 2 : 0;
    };
    const fields = Object.entries(m.fields)
      .filter(([, f]) => f.search && !f.virtual)
      .filter(([, f]) => digits || (f.type !== 'phone' && f.type !== 'nid'))
      .map(([key, f], i) => ({ key, f, r: rank(key, f.type), i }))
      .sort((a, b) => a.r - b.r || a.i - b.i);
    const out: Suggestion[] = [];
    const exp = this.expanded();
    for (const { key, f } of fields) {
      out.push({ kind: 'field', field: key, label: this.i18n.l(f.label), m2o: f.type === 'many2one' && !!f.relation });
      if (exp?.field === key && exp.term === q && exp.options) {
        for (const option of exp.options) out.push({ kind: 'm2o', field: key, option });
      }
    }
    out.push({ kind: 'text' });
    return out;
  });

  focus(): void {
    this.input().nativeElement.focus();
  }

  protected onInput(e: Event): void {
    this.text.set((e.target as HTMLInputElement).value);
    this.active.set(0);
    this.expanded.set(null);
    this.open.set(true);
  }

  protected onKeydown(e: KeyboardEvent): void {
    const list = this.suggestions();
    switch (e.code) {
      case 'ArrowDown':
        if (!list.length) return;
        e.preventDefault();
        this.open.set(true);
        this.active.update((i) => (i + 1) % list.length);
        break;
      case 'ArrowUp':
        if (!list.length) return;
        e.preventDefault();
        this.active.update((i) => (i - 1 + list.length) % list.length);
        break;
      case 'Enter':
      case 'NumpadEnter': {
        const s = list[this.active()] ?? list[0];
        if (s) {
          e.preventDefault();
          this.pick(s);
        }
        break;
      }
      case 'ArrowRight':
      case 'ArrowLeft': {
        // expand/collapse a many2one suggestion with the "inward" arrow (mirrored in RTL)
        const s = list[this.active()];
        if (s?.kind === 'field' && s.m2o && this.open() && list.length) {
          const inward = (e.code === 'ArrowLeft') === (this.i18n.dir() === 'rtl');
          if (inward) {
            e.preventDefault();
            void this.toggleExpand(s);
          }
        }
        break;
      }
      case 'Escape':
        if (this.open() && this.text()) {
          e.preventDefault();
          this.open.set(false);
        }
        break;
      case 'Backspace':
        if (!this.text() && (e.target as HTMLInputElement).selectionStart === 0) this.store.removeLastFacet();
        break;
    }
  }

  protected pick(s: Suggestion): void {
    const q = this.term();
    if (!q) return;
    const m = this.store.meta();
    if (s.kind === 'text') this.store.addText(q);
    else if (s.kind === 'm2o') this.store.addFieldValue(s.field, { op: '=', value: s.option.id, label: s.option.display });
    else {
      const type = m?.fields[s.field]?.type;
      // phones are stored as E.164 (+2010…): search the national number without the trunk 0
      const value = type === 'phone' ? q.replace(/\D/g, '').replace(/^(20|0)/, '') || q : q;
      this.store.addFieldValue(s.field, { op: 'ilike', value, label: q });
    }
    this.reset();
  }

  protected async toggleExpand(s: FieldSuggestion): Promise<void> {
    const q = this.term();
    const cur = this.expanded();
    if (cur?.field === s.field && cur.term === q) {
      this.expanded.set(null);
      return;
    }
    const rel = this.store.meta()?.fields[s.field]?.relation;
    if (!rel) return;
    this.expanded.set({ field: s.field, term: q, options: null });
    try {
      const options = await firstValueFrom(this.api.nameSearch(rel.model, { q, domain: rel.domain, limit: M2O_MATCHES }));
      if (this.expanded()?.field === s.field) this.expanded.set({ field: s.field, term: q, options });
    } catch {
      this.expanded.set(null);
    }
    this.input().nativeElement.focus();
  }

  protected isExpanded(s: Suggestion): boolean {
    const e = this.expanded();
    return s.kind === 'field' && e?.field === s.field && e.term === this.term();
  }

  protected isLoadingExpand(s: Suggestion): boolean {
    return this.isExpanded(s) && this.expanded()?.options === null;
  }

  protected onFocusOut(e: FocusEvent): void {
    const host = (e.currentTarget as HTMLElement) ?? null;
    if (!host?.contains(e.relatedTarget as Node | null)) this.open.set(false);
  }

  private reset(): void {
    this.text.set('');
    this.input().nativeElement.value = '';
    this.expanded.set(null);
    this.active.set(0);
    this.open.set(false);
    this.input().nativeElement.focus();
  }
}
