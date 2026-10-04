import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, afterNextRender, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, type ControlValueAccessor } from '@angular/forms';
import { TuiDataList, TuiDropdown, TuiError, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiComboBox } from '@taiga-ui/kit';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { Subject, catchError, debounceTime, distinctUntilChanged, firstValueFrom, of, switchMap, tap } from 'rxjs';
import { TID, type Domain, type M2O } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { AppContext } from '../../core/context/app-context';
import { resolveModel } from '../../engine/domain/model-meta';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';
import { useLatinDigits } from '../forms/latin-digits';

const isM2O = (v: unknown): v is M2O => typeof v === 'object' && v !== null && 'id' in v && 'display' in v;

/**
 * many2one picker on Taiga UI (TuiComboBox fed by the server's name_search, 250 ms debounce).
 * Value: record id | null (writeValue also accepts an {id, display} object). Emits (picked) with {id, display},
 * or null when cleared. Typing without picking snaps back to the current record when the field loses focus.
 *   <ecms-m2o-autocomplete formControlName="groupId" model="group" [domain]="['state','=','active']" label="المجموعة" />
 */
@Component({
  selector: 'ecms-m2o-autocomplete',
  imports: [ReactiveFormsModule, TuiChevron, TuiComboBox, TuiDataList, TuiDropdown, TuiError, TuiLabel, TuiLoader, TuiTextfield, TranslocoPipe],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .hint { display: block; margin-block-start: 4px; color: var(--ecms-text-3); font-size: 12px; }
    .state { display: flex; align-items: center; justify-content: center; gap: 8px; min-block-size: 40px; padding-inline: 12px; color: var(--ecms-text-2); }
  `,
  template: `
    <tui-textfield tuiChevron [stringify]="stringify" [identityMatcher]="sameRecord" [tuiTextfieldCleaner]="!required()"
      [invalid]="bridge.invalid()" (focusin)="interacting = true" (pointerdown)="interacting = true" (focusout)="onFocusOut($event)">
      @if (label()) { <label tuiLabel>{{ label() }}@if (required()) {<span class="req" aria-hidden="true">*</span>}</label> }
      <input tuiComboBox autocomplete="off" [strict]="false" [formControl]="inner"
        [placeholder]="placeholder() || ('engine.m2o.placeholder' | transloco)"
        [attr.data-testid]="testId()" [attr.aria-label]="label()" (input)="onType($event)" (focus)="onFocus()" (blur)="onTouched()" />
      <tui-data-list *tuiDropdown [emptyContent]="empty">
        @for (o of options(); track o.id; let i = $index) {
          <button tuiOption type="button" [value]="o" [attr.data-testid]="tid.m2o.option(i)">{{ o.display }}</button>
        }
      </tui-data-list>
    </tui-textfield>
    <ng-template #empty>
      <div class="state">
        @if (loading()) { <tui-loader size="s" /> } @else { {{ (searched() ? 'engine.m2o.noResults' : 'engine.m2o.placeholder') | transloco }} }
      </div>
    </ng-template>
    @if (hint() && !bridge.showError()) { <small class="hint">{{ hint() }}</small> }
    <tui-error [error]="bridge.showError() ? error() : null" />
  `,
})
export class M2oAutocomplete implements ControlValueAccessor, OnInit {
  /** target model (registry key) */
  readonly model = input.required<string>();
  readonly domain = input<Domain | null | undefined>(null);
  readonly label = input('');
  readonly placeholder = input('');
  readonly hint = input<string | null>(null);
  readonly required = input(false);
  readonly testId = input<string | null>(null);
  /** display of the initial value (avoids an extra request); usually record[field] from the API */
  readonly initial = input<M2O | null | undefined>(null);
  readonly limit = input(8);
  readonly picked = output<M2O | null>();

  protected readonly tid = TID;
  protected readonly bridge = new ControlBridge(this);
  private api = inject(ModelApi);
  private ctx = inject(AppContext);
  private copy = inject(EngineText);
  private destroyRef = inject(DestroyRef);

  /** the combobox's own control: an M2O when a record is chosen, the typed text while searching */
  protected readonly inner = new FormControl<M2O | string | null>(null);
  protected readonly current = signal<M2O | null>(null);
  protected readonly options = signal<M2O[]>([]);
  protected readonly loading = signal(false);
  protected readonly searched = signal(false);
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  protected readonly stringify = (v: M2O | string | null): string => (typeof v === 'string' ? v : (v?.display ?? ''));
  protected readonly sameRecord = (a: M2O | string | null, b: M2O | string | null): boolean =>
    isM2O(a) && isM2O(b) ? a.id === b.id : a === b;
  private readonly terms = new Subject<string>();
  /** id written by the form whose display is not known yet (resolved from [initial] or fetched) */
  private readonly pendingId = signal<number | null>(null);
  private onChange: (v: number | null) => void = () => {};
  /**
   * true while the user is in the field (focus or pointer). Only then may an empty combobox value clear the record:
   * a null the combobox pushes on its own (e.g. while its text settles) must not blank the record or dirty the form.
   */
  protected interacting = false;
  protected onTouched: () => void = () => {};
  /**
   * false until the first render. Taiga's <tui-textfield> keeps the input text in a signal (tuiValue) that is bound to
   * the <input> only once its content query resolves, after the first effects pass; it then re-reads the still-empty
   * DOM value. A record written into the combobox before that is wiped: the text becomes '' and the non-strict
   * combobox (nonStrictControlEffect) pushes null. So the record reaches `inner` only after the first render.
   */
  private textReady = false;

  constructor() {
    useLatinDigits();
    // the textfield's text is bound to the <input> by now: show the record written before the first render
    afterNextRender(() => {
      this.textReady = true;
      this.inner.setValue(this.current(), { emitEvent: false });
    });
    // writeValue() may run before the parent updated [initial]: resolve after inputs settle
    effect(() => {
      const id = this.pendingId();
      if (id === null) return;
      const init = this.initial();
      untracked(() => {
        this.pendingId.set(null);
        if (this.current()?.id !== id) return;
        if (init && init.id === id) this.setCurrent(init);
        else void this.resolveDisplay(id);
      });
    });
    effect(() => (this.bridge.disabled() ? this.inner.disable({ emitEvent: false }) : this.inner.enable({ emitEvent: false })));
    this.inner.valueChanges.pipe(takeUntilDestroyed()).subscribe((v) => this.onInner(v));
    this.terms
      .pipe(
        debounceTime(250),
        distinctUntilChanged(),
        tap(() => this.loading.set(true)),
        switchMap((q) =>
          this.api.nameSearch(this.model(), { q, domain: this.domain() ?? undefined, limit: this.limit() }).pipe(catchError(() => of([] as M2O[]))),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((res) => {
        this.options.set(res);
        this.loading.set(false);
        this.searched.set(true);
      });
  }

  ngOnInit(): void {
    this.bridge.init();
  }

  writeValue(v: unknown): void {
    if (v === null || v === undefined || v === '') return this.setCurrent(null);
    if (isM2O(v)) return this.setCurrent(v);
    const id = Number(v);
    if (!Number.isFinite(id)) return this.setCurrent(null);
    const init = this.initial();
    if (init && init.id === id) return this.setCurrent(init);
    if (this.current()?.id === id && this.current()?.display !== '…') return;
    this.setCurrent({ id, display: '…' });
    this.pendingId.set(id);
  }
  registerOnChange(fn: (v: number | null) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.bridge.disabled.set(d);
  }

  protected onType(e: Event): void {
    this.terms.next((e.target as HTMLInputElement).value.trim());
  }

  protected onFocus(): void {
    if (!this.searched()) this.terms.next(this.current() ? '' : this.stringify(this.inner.value).trim());
  }

  /** the user typed without picking and left the field: show the current record again */
  protected onFocusOut(e: FocusEvent): void {
    const to = e.relatedTarget as HTMLElement | null;
    if (to && (to.closest('tui-dropdown') || (e.currentTarget as HTMLElement).contains(to))) return;
    this.interacting = false;
    if (typeof this.inner.value === 'string') this.inner.setValue(this.current(), { emitEvent: false });
  }

  private onInner(v: M2O | string | null): void {
    if (isM2O(v)) {
      if (v.id === this.current()?.id) return;
      this.current.set(v);
      this.onChange(v.id);
      this.picked.emit(v);
    } else if (v === null || v === '') {
      if (!this.current()) return;
      if (!this.interacting) {
        // not the user (the combobox settling its own state): keep the record and write it back once the combobox's
        // onChange has returned — TuiControl stores the new value only after notifying the form, so a synchronous
        // write-back would be dropped and leave the input blank
        const keep = this.current();
        queueMicrotask(() => {
          if (this.current() === keep) this.inner.setValue(keep, { emitEvent: false });
        });
        return;
      }
      this.current.set(null);
      this.onChange(null);
      this.picked.emit(null);
    }
    // a string is the search text being typed: nothing is committed until an option is picked
  }

  private setCurrent(v: M2O | null): void {
    this.current.set(v);
    if (this.textReady) this.inner.setValue(v, { emitEvent: false });
  }

  private async resolveDisplay(id: number): Promise<void> {
    const meta = resolveModel(this.model(), this.ctx);
    try {
      const rec = await firstValueFrom(this.api.get(this.model(), id));
      const raw = meta ? rec[meta.rec] : undefined;
      const display = isM2O(raw) ? raw.display : raw !== undefined && raw !== null ? String(raw) : `#${id}`;
      if (this.current()?.id === id) this.setCurrent({ id, display });
    } catch {
      if (this.current()?.id === id) this.setCurrent({ id, display: `#${id}` });
    }
  }
}
