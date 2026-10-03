import { ChangeDetectionStrategy, Component, computed, effect, inject, input, viewChild, viewChildren } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { COMMA, ENTER } from '@angular/cdk/keycodes';
import { CdkTextareaAutosize } from '@angular/cdk/text-field';
import type { ErrorStateMatcher } from '@angular/material/core';
import { MatChipGrid, MatChipsModule, type MatChipInputEvent } from '@angular/material/chips';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInput, MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { EMPTY, merge, of, scan, switchMap } from 'rxjs';
import { TID, isWritable, type FieldDef, type NationalIdInfo } from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { errorText } from '../../shared/forms/errors';
import { EngineText } from '../../shared/i18n/engine-text';
import { NumberInput } from '../../shared/forms/number-input';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { MoneyInput } from '../../shared/ui/money-input';
import { NidInput } from '../../shared/ui/nid-input';
import { PhoneInput } from '../../shared/ui/phone-input';
import { ListCell } from '../list/list-cell';
import { FormStore } from './form-store';
import { ScheduleEditor } from './schedule-editor';

type Widget =
  | 'char' | 'textarea' | 'number' | 'money' | 'bool' | 'date' | 'time' | 'selection' | 'm2o' | 'tags'
  | 'phone' | 'nid' | 'email' | 'schedule' | 'color' | 'password' | 'display';

const pad = (n: number) => String(n).padStart(2, '0');

/** OWNER: F2. Renders label + widget + errors for a registry field of the enclosing FormStore. <ecms-field name="phone" /> */
@Component({
  selector: 'ecms-field',
  imports: [
    ReactiveFormsModule, CdkTextareaAutosize, MatChipsModule, MatDatepickerModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatSlideToggleModule,
    TranslocoPipe, LabelPipe, NumberInput, M2oAutocomplete, MoneyInput, NidInput, PhoneInput, ListCell, ScheduleEditor,
  ],
  // fields are usually projected into custom forms, which provide their own scope: keep 'engine' for the widget itself
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-testid]': 'testId()', '[class.wide]': 'wide()', '[class.display]': "widget() === 'display'" },
  styleUrl: './field.scss',
  templateUrl: './field.html',
})
export class FieldWidget {
  readonly name = input.required<string>();
  /** optional label override */
  readonly label = input<string | null>(null);
  readonly readonly = input(false);

  protected readonly store = inject(FormStore);
  private i18n = inject(I18nService);
  private copy = inject(EngineText);
  private readonly inputs = viewChildren(MatInput);
  private readonly chipGrid = viewChild(MatChipGrid);
  protected readonly separators = [ENTER, COMMA] as const;

  protected readonly def = computed<FieldDef | null>(() => this.store.meta()?.fields[this.name()] ?? null);
  protected readonly control = computed(() => {
    this.store.version();
    return (this.store.form.get(this.name()) as FormControl<unknown> | null) ?? null;
  });
  /** bumps on every control event (value, status, touched) → OnPush-friendly error display */
  private readonly tick = toSignal(
    toObservable(this.control).pipe(
      switchMap((c) => (c ? merge(of(null), c.events) : EMPTY)),
      scan((n) => n + 1, 0),
    ),
    { initialValue: 0 },
  );
  protected readonly testId = computed(() => TID.form.field(this.name()));
  protected readonly caption = computed(() => this.label() ?? this.i18n.l(this.def()?.label));
  protected readonly required = computed(() => !!this.def()?.required);

  protected readonly widget = computed<Widget>(() => {
    const f = this.def();
    if (!f) return 'display';
    if (this.readonly() || !isWritable(f) || !this.store.canWrite()) return 'display';
    switch (f.type) {
      case 'text': return 'textarea';
      case 'int': case 'decimal': return 'number';
      case 'money': return 'money';
      case 'bool': return 'bool';
      case 'date': return 'date';
      case 'datetime': return 'display';
      case 'time': return 'time';
      case 'selection': return 'selection';
      case 'many2one': return f.relation ? 'm2o' : 'number';
      case 'tags': return 'tags';
      case 'phone': return 'phone';
      case 'nid': return 'nid';
      case 'email': return 'email';
      case 'json': return f.widget === 'schedule' ? 'schedule' : 'display';
      default:
        if (f.widget === 'textarea') return 'textarea';
        if (f.widget === 'color') return 'color';
        if (f.widget === 'password') return 'password';
        return 'char';
    }
  });
  protected readonly wide = computed(() => ['textarea', 'tags', 'schedule'].includes(this.widget()) || this.def()?.type === 'json');

  /** value to show in display mode (API record keeps many2one {id, display}) */
  protected readonly displayValue = computed(() => {
    const name = this.name();
    const rec = this.store.record();
    const vals = this.store.values();
    const f = this.def();
    if (f?.type === 'many2one') return this.store.m2oDisplay(name) ?? rec?.[name] ?? null;
    if (rec && (!f || !isWritable(f))) return rec[name] ?? null;
    return vals[name] ?? rec?.[name] ?? null;
  });

  protected readonly error = computed(() => {
    this.tick();
    return errorText(this.control()?.errors, this.copy);
  });

  protected readonly matcher: ErrorStateMatcher = {
    isErrorState: () => {
      const c = this.control();
      return !!c && c.invalid && (c.touched || c.dirty);
    },
  };

  protected readonly tags = computed(() => {
    this.tick();
    const v = this.control()?.value;
    return Array.isArray(v) ? (v as unknown[]).map(String) : [];
  });

  protected readonly dateValue = computed(() => {
    this.tick();
    const v = this.control()?.value;
    if (typeof v !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  });

  protected readonly timeValue = computed(() => {
    this.tick();
    const v = this.control()?.value;
    return typeof v === 'string' ? v.slice(0, 5) : '';
  });

  constructor() {
    // date/time/tags inputs have no NgControl of their own: keep their error state in sync with the store control
    effect(() => {
      this.tick();
      for (const i of this.inputs()) i.updateErrorState();
      this.chipGrid()?.updateErrorState();
    });
  }

  protected onDate(d: Date | null): void {
    const c = this.control();
    if (!c) return;
    c.setValue(d && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : null);
    c.markAsDirty();
  }

  protected onTime(e: Event): void {
    const c = this.control();
    if (!c) return;
    const v = (e.target as HTMLInputElement).value;
    c.setValue(v ? v.slice(0, 5) : null);
    c.markAsDirty();
  }

  protected touch(): void {
    this.control()?.markAsTouched();
  }

  protected addTag(e: MatChipInputEvent): void {
    const v = e.value.trim();
    const c = this.control();
    if (v && c && !this.tags().includes(v)) {
      c.setValue([...this.tags(), v]);
      c.markAsDirty();
    }
    e.chipInput.clear();
  }

  protected removeTag(t: string): void {
    const c = this.control();
    if (!c) return;
    c.setValue(this.tags().filter((x) => x !== t));
    c.markAsDirty();
  }

  protected optionLabel(value: string): string {
    return this.i18n.l(this.def()?.options?.find((o) => o.value === value)?.label) || value;
  }

  /** National ID → fill birthdate / gender / governorate of the same form when they are still empty. */
  protected onNid(info: NationalIdInfo): void {
    const meta = this.store.meta();
    if (!meta) return;
    const fill = (keys: string[], value: unknown) => {
      const key = keys.find((k) => meta.fields[k]);
      const c = key ? this.store.form.get(key) : null;
      if (!c || !c.enabled || (c.value !== null && c.value !== '' && c.value !== undefined) || value === null) return;
      if (meta.fields[key!]?.type === 'selection' && !meta.fields[key!]?.options?.some((o) => o.value === value)) return;
      c.setValue(value);
      c.markAsDirty();
    };
    fill(['birthdate', 'birthDate', 'dateOfBirth'], info.birthdate);
    fill(['gender'], info.gender);
    fill(['governorate'], info.governorate);
  }
}
