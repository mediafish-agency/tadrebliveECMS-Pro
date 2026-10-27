import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiNumberFormat, TuiTextfield,
  type TuiNumberFormatSettings,
} from '@taiga-ui/core';
import type { TuiStringHandler } from '@taiga-ui/cdk';
import {
  TuiChevron, TuiInputChip, TuiInputColor, TuiInputDate, TuiInputNumber, TuiSelect, TuiSwitch, TuiTextarea,
} from '@taiga-ui/kit';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { EMPTY, merge, of, scan, switchMap } from 'rxjs';
import { TID, isWritable, type FieldDef, type NationalIdInfo } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { errorText } from '../../shared/forms/errors';
import { useLatinDigits } from '../../shared/forms/latin-digits';
import { EngineText } from '../../shared/i18n/engine-text';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { MoneyInput } from '../../shared/ui/money-input';
import { NidInput } from '../../shared/ui/nid-input';
import { PhoneInput } from '../../shared/ui/phone-input';
import { TimeInput } from '../../shared/ui/time-input';
import { ListCell } from '../list/list-cell';
import { FormStore } from './form-store';
import { BilingualInput } from './bilingual-input';
import { IconInput } from './icon-input';
import { planFeatureRows } from './json-widget-validators';
import { PlanFeaturesInput } from './plan-features-input';
import { ScheduleEditor } from './schedule-editor';
import { LabelFor } from './label-for';
import { UserAvatar } from '../../shared/ui/user-avatar';

type Widget =
  | 'char' | 'textarea' | 'number' | 'money' | 'bool' | 'date' | 'time' | 'selection' | 'm2o' | 'tags'
  | 'phone' | 'nid' | 'email' | 'schedule' | 'bilingual' | 'plan-features' | 'icon' | 'color' | 'password' | 'display';

const INT_FORMAT: Partial<TuiNumberFormatSettings> = { maximumFractionDigits: 0 };
const DECIMAL_FORMAT: Partial<TuiNumberFormatSettings> = { maximumFractionDigits: 4 };

/**
 * OWNER: F2. Renders label + Taiga widget + error for a registry field of the enclosing FormStore.
 *   <ecms-field name="phone" />   ·   <ecms-field name="notes" label="…" [readonly]="true" />
 * The host carries data-testid = TID.form.field(name); the native <input> inside is what tests type into.
 */
@Component({
  selector: 'ecms-field',
  imports: [
    ReactiveFormsModule, TranslocoPipe, LabelPipe,
    TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiNumberFormat, TuiTextfield,
    TuiChevron, TuiInputChip, TuiInputColor, TuiInputDate, TuiInputNumber, TuiSelect, TuiSwitch, TuiTextarea,
    M2oAutocomplete, MoneyInput, NidInput, PhoneInput, TimeInput, ListCell, ScheduleEditor, BilingualInput, PlanFeaturesInput, IconInput, UserAvatar,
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
  protected readonly intFormat = INT_FORMAT;
  protected readonly decimalFormat = DECIMAL_FORMAT;
  /** tags: Enter, Latin or Arabic comma */
  protected readonly tagSeparator = /[,،]/;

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
      // json widgets: schedule, bilingual, plan-features (W1); any other json field is shown read-only
      case 'json':
        return f.widget === 'schedule' || f.widget === 'bilingual' || f.widget === 'plan-features' ? f.widget : 'display';
      default:
        if (f.widget === 'icon') return 'icon';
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
  /** the message under the field: shown once the control is touched (blur, save attempt, 422 response) */
  protected readonly shownError = computed(() => {
    this.tick();
    const c = this.control();
    return c && c.invalid && c.touched ? this.error() || null : null;
  });

  /** a bilingual value in display mode: the Arabic and English texts (null when both are empty) */
  protected readonly bilingualText = computed<{ ar: string; en: string } | null>(() => {
    const v = this.displayValue() as Record<string, unknown> | null;
    if (!v || typeof v !== 'object') return null;
    const ar = typeof v['ar'] === 'string' ? v['ar'] : '';
    const en = typeof v['en'] === 'string' ? v['en'] : '';
    return ar || en ? { ar, en } : null;
  });

  /** a plan-features value in display mode: its rows (icon + texts) */
  protected readonly featureRows = computed(() => planFeatureRows(this.displayValue()));
  /** the field's display format (engine/display), if its model has one: the read-only value's words */
  protected readonly fmt = computed(() => this.store.formats.text(this.store.model(), this.name()));
  /** a json field's labelled rows (its display format's), in the current language; null = the field has none */
  protected readonly jsonRows = computed(() => {
    const rows = this.store.formats.rows(this.store.model(), this.name());
    const v = this.displayValue();
    if (!rows) return null;
    if (v === null || v === undefined) return [];
    return rows(v, this.store.record() ?? {}).map((r) => ({
      key: r.key, value: r.value, label: this.store.formats.words(r.label), words: this.store.formats.plain(r.words),
    }));
  });

  /** selection / tags label for a stored value */
  protected readonly optionLabel: TuiStringHandler<unknown> = (value) =>
    this.i18n.l(this.def()?.options?.find((o) => o.value === value)?.label) || String(value ?? '');

  constructor() {
    useLatinDigits();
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
