import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { ControlValueAccessor } from '@angular/forms';
import { MatAutocompleteModule, type MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInput, MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { Subject, catchError, debounceTime, distinctUntilChanged, firstValueFrom, of, switchMap, tap } from 'rxjs';
import { TID, type Domain, type M2O } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { AppContext } from '../../core/context/app-context';
import { resolveModel } from '../../engine/domain/model-meta';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';
import { useSymbolIcons } from './icons';

const isM2O = (v: unknown): v is M2O => typeof v === 'object' && v !== null && 'id' in v && 'display' in v;

/**
 * many2one picker. Value: record id | null (also accepts an {id, display} object in writeValue).
 * Searches with name_search (debounced 250 ms); emits (picked) with {id, display} or null on clear.
 *   <ecms-m2o-autocomplete formControlName="groupId" model="group" [domain]="['state','=','active']" label="المجموعة" />
 */
@Component({
  selector: 'ecms-m2o-autocomplete',
  imports: [MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule, TranslocoPipe],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    mat-form-field { inline-size: 100%; }
    .spin { margin-inline: 8px; }
  `,
  template: `
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      @if (label()) { <mat-label>{{ label() }}</mat-label> }
      <input matInput autocomplete="off" [matAutocomplete]="auto"
        [value]="text()" [disabled]="bridge.disabled()" [required]="required()" [placeholder]="placeholder() || ('engine.m2o.placeholder' | transloco)"
        [errorStateMatcher]="bridge.matcher" [attr.data-testid]="testId()" [attr.aria-label]="label()"
        (input)="onType($event)" (focus)="onFocus()" (blur)="onTouched()" />
      @if (loading()) {
        <mat-progress-spinner matIconSuffix class="spin" diameter="18" mode="indeterminate" />
      } @else if (current() && !bridge.disabled()) {
        <button matIconSuffix mat-icon-button type="button" (click)="clear()" [attr.aria-label]="'engine.m2o.clear' | transloco">
          <mat-icon>close</mat-icon>
        </button>
      }
      <mat-autocomplete #auto="matAutocomplete" [displayWith]="displayWith" (optionSelected)="onPick($event)" (closed)="onClosed()">
        @for (o of options(); track o.id; let i = $index) {
          <mat-option [value]="o" [attr.data-testid]="tid.m2o.option(i)">{{ o.display }}</mat-option>
        } @empty {
          @if (!loading() && searched()) {
            <mat-option disabled>{{ 'engine.m2o.noResults' | transloco }}</mat-option>
          }
        }
      </mat-autocomplete>
      @if (hint()) { <mat-hint>{{ hint() }}</mat-hint> }
      <mat-error>{{ error() }}</mat-error>
    </mat-form-field>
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
  private readonly matInput = viewChild(MatInput);
  private api = inject(ModelApi);
  private ctx = inject(AppContext);
  private copy = inject(EngineText);
  private destroyRef = inject(DestroyRef);

  protected readonly current = signal<M2O | null>(null);
  protected readonly text = signal('');
  protected readonly options = signal<M2O[]>([]);
  protected readonly loading = signal(false);
  protected readonly searched = signal(false);
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  private readonly terms = new Subject<string>();
  /** id written by the form whose display is not known yet (resolved from [initial] or fetched) */
  private readonly pendingId = signal<number | null>(null);
  private onChange: (v: number | null) => void = () => {};
  protected onTouched: () => void = () => {};
  protected readonly displayWith = (o: M2O | string | null) => (typeof o === 'string' ? o : (o?.display ?? ''));

  constructor() {
    useSymbolIcons();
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
    this.bridge.watch(() => [this.matInput()]);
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
    const q = (e.target as HTMLInputElement).value;
    this.text.set(q);
    this.terms.next(q.trim());
  }

  protected onFocus(): void {
    if (!this.searched()) this.terms.next(this.current() ? '' : this.text().trim());
  }

  protected onPick(e: MatAutocompleteSelectedEvent): void {
    const o = e.option.value as M2O;
    this.setCurrent(o);
    this.onChange(o.id);
    this.picked.emit(o);
  }

  protected onClosed(): void {
    // typed without picking: an emptied box clears the value, anything else snaps back to the current display
    if (!this.text().trim() && this.current()) return this.clear();
    this.text.set(this.current()?.display ?? '');
  }

  protected clear(): void {
    this.setCurrent(null);
    this.onChange(null);
    this.picked.emit(null);
    this.terms.next('');
  }

  private setCurrent(v: M2O | null): void {
    this.current.set(v);
    this.text.set(v?.display ?? '');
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
