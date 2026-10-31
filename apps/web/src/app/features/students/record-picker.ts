import { ChangeDetectionStrategy, Component, DestroyRef, booleanAttribute, computed, effect, inject, input, model, output, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TuiDataList, TuiDropdown, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiComboBox } from '@taiga-ui/kit';
import { catchError, debounceTime, distinctUntilChanged, map, of, switchMap, tap, type Observable } from 'rxjs';
import { TID, getModelDef, type Domain } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';

export type PickedRecord = Record<string, unknown> & { id: number };

/** Display text of a record: its `rec` field (or an M2O's display), plus nothing else. */
export function recordDisplay(model: string, r: PickedRecord | null | undefined): string {
  if (!r) return '';
  const rec = getModelDef(model)?.rec ?? 'name';
  const v = r[rec] ?? r['display'] ?? r['name'];
  if (v && typeof v === 'object' && 'display' in (v as object)) return String((v as { display: unknown }).display ?? '');
  return v == null ? `#${r.id}` : String(v);
}

/** Why a search has no records to show: `offline`: it could not reach the server; `failed`: the server refused or broke. */
export type PickerFailure = 'offline' | 'failed' | null;

/** A search that failed says so: an empty list here would read as «no such student». No status, or a gateway with no server behind it, is no connection. */
export function pickerSearch<T>(search: Observable<{ records: T[] }>): Observable<{ records: T[]; failure: PickerFailure }> {
  return search.pipe(
    map((r) => ({ records: r.records, failure: null as PickerFailure })),
    catchError((e: unknown) => {
      const status = e instanceof HttpErrorResponse ? e.status : 0;
      return of({ records: [] as T[], failure: (status === 0 || status === 502 || status === 503 || status === 504 ? 'offline' : 'failed') as PickerFailure });
    }),
  );
}

export function pickerEmptyLabel(failure: PickerFailure, lang: string): string {
  const ar = lang === 'ar';
  if (failure === 'offline') return ar ? 'لا يوجد اتصال. تحقّق من الشبكة وحاول مرة أخرى.' : 'No connection. Check your network and try again.';
  if (failure === 'failed') return ar ? 'تعذّر البحث. حاول مرة أخرى.' : 'The search failed. Try again.';
  return ar ? 'لا توجد نتائج مطابقة' : 'No matches';
}

/**
 * Searchable many2one picker over the generic engine (POST /api/m/:model/search) on Taiga's ComboBox, with an optional
 * subtitle per option (e.g. group capacity «18/25»). Server search is debounced (250 ms); the first page is offered
 * before typing.
 *   <ecms-record-picker model="group" [fields]="['name','capacity']" [(value)]="group" [subtitle]="fn" />
 */
@Component({
  selector: 'ecms-record-picker',
  imports: [ReactiveFormsModule, TuiChevron, TuiComboBox, TuiDataList, TuiDropdown, TuiLabel, TuiLoader, TuiTextfield],
  template: `
    <tui-textfield tuiChevron iconStart="@tui.search" class="picker" [stringify]="displayFn" [identityMatcher]="sameId">
      @if (label()) { <label tuiLabel>{{ label() }}</label> }
      <input tuiComboBox [formControl]="ctrl" [placeholder]="placeholder()" [required]="required()" [attr.data-testid]="testid()"
             autocomplete="off" (input)="onType($any($event.target).value)" />
      @if (loading()) { <tui-loader size="s" class="spin" /> }
      <tui-data-list *tuiDropdown [emptyContent]="loading() ? loadingLabel() : emptyLabel()">
        @for (r of results(); track r.id; let i = $index) {
          <button tuiOption type="button" [value]="r" [disabled]="optionDisabled()(r)" [attr.data-testid]="TID.m2o.option(i)">
            <span class="opt">
              <span class="opt-title">{{ display(r) }}</span>
              @if (subtitle()(r); as s) { <small class="opt-sub">{{ s }}</small> }
            </span>
          </button>
        }
      </tui-data-list>
    </tui-textfield>
    @if (hint()) { <small class="hint">{{ hint() }}</small> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 4px; min-inline-size: 0; }
    .picker { inline-size: 100%; }
    .spin { margin-inline-end: 4px; }
    .opt { display: flex; flex-direction: column; line-height: 1.35; padding-block: 2px; min-inline-size: 0; }
    .opt-title { min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; }
    .opt-sub { color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .hint { color: var(--ecms-text-2); font: var(--tui-typography-body-s); padding-inline: 4px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordPicker {
  private api = inject(ModelApi);
  private i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly model = input.required<string>();
  readonly fields = input<string[] | null>(null);
  readonly domain = input<Domain | null>(null);
  readonly label = input('');
  readonly placeholder = input('');
  readonly hint = input<string | null>(null);
  readonly testid = input<string | null>(null);
  readonly required = input(false, { transform: booleanAttribute });
  readonly disabled = input(false, { transform: booleanAttribute });
  /** keep the box empty after a pick (multi-select usage: parent collects picks) */
  readonly clearOnPick = input(false, { transform: booleanAttribute });
  readonly subtitle = input<(r: PickedRecord) => string | null>(() => null);
  readonly optionDisabled = input<(r: PickedRecord) => boolean>(() => false);

  readonly value = model<PickedRecord | null>(null);
  readonly picked = output<PickedRecord>();

  protected readonly ctrl = new FormControl<PickedRecord | null>(null);
  protected readonly results = signal<PickedRecord[]>([]);
  protected readonly loading = signal(false);
  protected readonly searched = signal(false);
  private readonly failure = signal<PickerFailure>(null);
  private readonly query = signal<string | null>(null);

  protected readonly emptyLabel = computed(() => pickerEmptyLabel(this.failure(), this.i18n.lang()));
  protected readonly loadingLabel = computed(() => (this.i18n.lang() === 'ar' ? 'جارٍ البحث…' : 'Searching…'));
  protected readonly displayFn = (v: PickedRecord | string | null): string => (v && typeof v === 'object' ? this.display(v) : (v ?? ''));
  protected readonly sameId = (a: PickedRecord | null, b: PickedRecord | null): boolean => !!a && !!b && a.id === b.id;

  constructor() {
    const destroyRef = inject(DestroyRef);
    // a picked option writes the record into the control; typing (no match yet) writes null
    this.ctrl.valueChanges.pipe(takeUntilDestroyed(destroyRef)).subscribe((v) => {
      if (v && typeof v === 'object') {
        if (v.id !== this.value()?.id) this.pick(v);
      } else if (this.value()) {
        this.value.set(null);
      }
    });

    toObservable(this.query)
      .pipe(
        debounceTime(250),
        distinctUntilChanged(),
        tap(() => this.loading.set(true)),
        switchMap((q) =>
          pickerSearch(this.api.search<Record<string, unknown>>(this.model(), {
            search: q?.trim() || undefined,
            domain: this.domain() ?? undefined,
            limit: 10,
            ...(this.fields() ? { fields: this.fields()! } : {}),
          })),
        ),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((r) => {
        this.results.set(r.records as PickedRecord[]);
        this.failure.set(r.failure);
        this.loading.set(false);
        this.searched.set(true);
      });

    // external value → control
    effect(() => {
      const v = this.value();
      const cur = this.ctrl.value;
      if (v && cur?.id !== v.id) this.ctrl.setValue(v, { emitEvent: false });
      if (!v && cur) this.ctrl.setValue(null, { emitEvent: false });
    });
    effect(() => (this.disabled() ? this.ctrl.disable({ emitEvent: false }) : this.ctrl.enable({ emitEvent: false })));
    // initial suggestions (first page) so the user can pick without typing
    this.query.set('');
  }

  protected display(r: PickedRecord): string {
    const base = recordDisplay(this.model(), r);
    const code = typeof r['code'] === 'string' && r['code'] ? ` · ${r['code']}` : '';
    return base + code;
  }

  protected onType(text: string) {
    // the shown text of a picked record is not a search
    const v = this.ctrl.value;
    if (v && typeof v === 'object' && this.display(v) === text) return;
    this.query.set(text);
  }

  protected pick(r: PickedRecord) {
    this.picked.emit(r);
    if (this.clearOnPick()) {
      this.value.set(null);
      this.query.set('');
      // after the ComboBox has finished taking the option (it stores it right after notifying the form)
      queueMicrotask(() => this.ctrl.setValue(null, { emitEvent: false }));
      return;
    }
    if (this.value()?.id !== r.id) this.value.set(r);
  }

  clear() {
    this.ctrl.setValue(null);
    this.value.set(null);
    this.query.set('');
  }
}
