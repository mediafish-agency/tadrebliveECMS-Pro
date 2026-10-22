import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import {
  TuiButton, TuiDataList, TuiDropdown, TuiFilterByInputPipe, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiTextfield,
} from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiChip, TuiComboBox, TuiInputNumber, TuiProgress, TuiSelect } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type ImportColumn, type ImportOptions, type ImportUploadResponse } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ImportStore, type ImportField } from './import-store';

/** sentinel option values (Taiga selects keep the dropdown open on falsy values) */
const SKIP = '__skip__';
const AUTO = '__auto__';
const CREATE = '__create__';

/** Step 2 — ربط الأعمدة: one row per file column → importable field (+ lookup key for relations), options, save as template. */
@Component({
  selector: 'ecms-import-step-mapping',
  imports: [
    FormsModule, ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiChevron, TuiChip, TuiComboBox, TuiDataList, TuiDropdown,
    TuiFilterByInputPipe, TuiHint, TuiIcon, TuiInput, TuiInputNumber, TuiLabel, TuiNotification, TuiProgress, TuiSelect, TuiTextfield,
    TranslocoDirective, ...I18N_PIPES,
  ],
  templateUrl: './step-mapping.html',
  styleUrl: './step-mapping.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportStepMapping {
  protected store = inject(ImportStore);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly SKIP = SKIP;
  protected readonly AUTO = AUTO;
  protected readonly CREATE = CREATE;
  protected readonly templateDraft = signal('');
  protected readonly headerDraft = signal<number | null>(null);
  protected readonly dateOrders: ImportOptions['dateOrder'][] = ['dmy', 'ymd', 'mdy'];
  protected readonly onExistingChoices: ImportOptions['onExisting'][] = ['update', 'skip', 'error'];
  protected readonly onErrorChoices: ImportOptions['onError'][] = ['abort', 'skip'];

  /** [SKIP, …field keys] in display order (required first) */
  protected readonly fieldKeys = computed(() => [SKIP, ...this.store.fields().map((f) => f.key)]);

  /* ---- stringify handlers (re-created on language change so Taiga re-renders the shown text) ---- */
  protected readonly fieldName = computed(() => {
    this.i18n.lang();
    const byKey = this.store.fieldByKey();
    return (k: string | null): string => (!k ? '' : k === SKIP ? this.i18n.t('import.mapping.skip') : this.i18n.l(byKey.get(k)?.label ?? { ar: k, en: k }));
  });
  protected readonly upsertName = computed(() => {
    this.i18n.lang();
    const choices = this.store.upsertChoices();
    return (v: string | null): string =>
      !v ? '' : v === CREATE ? this.i18n.t('import.options.createOnly') : this.i18n.t('import.options.matchBy', { keys: choices.find((c) => c.value === v)?.label ?? v });
  });
  protected readonly optionName = computed(() => {
    this.i18n.lang();
    return (prefix: string) => (v: string | null): string => (v ? this.i18n.t(`import.options.${prefix}.${v}`) : '');
  });
  protected readonly existingName = computed(() => this.optionName()('existing'));
  protected readonly dateName = computed(() => this.optionName()('date'));
  protected readonly errorName = computed(() => this.optionName()('error'));
  protected readonly templateNameOf = computed(() => {
    const list = this.store.upload()?.templates ?? [];
    return (id: number | null): string => list.find((t) => t.id === id)?.name ?? '';
  });
  protected readonly sheetName = (s: string | null): string => s ?? '';
  /** field key → stringify for its lookup-key select */
  protected readonly lookupNames = computed(() => {
    this.i18n.lang();
    const map = new Map<string, (k: string | null) => string>();
    for (const f of this.store.fields()) {
      if (!f.lookupKeys.length) continue;
      map.set(f.key, (k) =>
        !k ? '' : k === AUTO ? this.i18n.t('import.mapping.lookupAuto') : this.i18n.l(f.lookupKeys.find((x) => x.key === k)?.label ?? { ar: k, en: k }));
    }
    return map;
  });

  /**
   * One control per file column for the searchable field picker. The store stays the source of truth: a control
   * only writes back real choices (typing emits null while the text matches nothing), and is re-synced on blur.
   */
  protected readonly fieldCtrls = signal(new Map<number, FormControl<string | null>>());
  private subs = new Subscription();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.subs.unsubscribe());

    // (re)build the per-column controls whenever the file / sheet changes
    effect(() => {
      const cols = this.store.columns();
      untracked(() => {
        this.subs.unsubscribe();
        this.subs = new Subscription();
        const map = new Map<number, FormControl<string | null>>();
        for (const col of cols) {
          const ctrl = new FormControl<string | null>(this.desired(col.index));
          this.subs.add(ctrl.valueChanges.subscribe((v) => this.onField(col, v)));
          map.set(col.index, ctrl);
        }
        this.fieldCtrls.set(map);
      });
    });

    // store → controls (another column took a field, a template was applied …)
    effect(() => {
      const mapping = this.store.mapping();
      const ctrls = this.fieldCtrls();
      untracked(() => {
        for (const [index, ctrl] of ctrls) {
          const want = mapping[index]?.field ?? SKIP;
          if (ctrl.value !== want) ctrl.setValue(want, { emitEvent: false });
        }
      });
    });

    effect(() => {
      const up = this.store.upload();
      untracked(() => this.headerDraft.set(up?.headerRow ?? null));
    });
  }

  private desired(index: number): string {
    return this.store.mapping()[index]?.field ?? SKIP;
  }

  protected ctrl(col: ImportColumn): FormControl<string | null> {
    return this.fieldCtrls().get(col.index) ?? new FormControl<string | null>(SKIP);
  }

  protected entry(col: ImportColumn) {
    return this.store.mapping()[col.index] ?? null;
  }

  protected fieldOf(col: ImportColumn): ImportField | null {
    const e = this.entry(col);
    return e ? (this.store.fieldByKey().get(e.field) ?? null) : null;
  }

  /** a field already mapped to another column is disabled here */
  protected usedElsewhere(key: string, col: ImportColumn): boolean {
    if (key === SKIP) return false;
    const at = this.store.usedFields().get(key);
    return at !== undefined && at !== col.index;
  }

  protected isRequired(key: string): boolean {
    return !!this.store.fieldByKey().get(key)?.required;
  }

  private onField(col: ImportColumn, value: string | null) {
    if (value === null) return; // typing in progress / incomplete text
    const field = value === SKIP ? null : value;
    if ((this.entry(col)?.field ?? null) === field) return;
    this.store.setField(col.index, field);
  }

  /** blur with unfinished text: show the stored choice again */
  protected resync(col: ImportColumn) {
    const ctrl = this.ctrl(col);
    const want = this.desired(col.index);
    if (ctrl.value !== want) ctrl.setValue(want, { emitEvent: false });
  }

  protected onLookup(col: ImportColumn, value: string | null) {
    if (value) this.store.setLookupKey(col.index, value === AUTO ? null : value);
  }

  protected onUpsert(value: string | null) {
    if (value) this.store.setOption('upsertKey', value === CREATE ? null : value);
  }

  protected onSheet(sheet: string | null, up: ImportUploadResponse) {
    if (sheet && sheet !== up.sheet) this.store.changeSheet(sheet, up.headerRow);
  }

  protected applyHeaderRow(up: ImportUploadResponse) {
    const raw = this.headerDraft();
    const n = Math.max(1, Math.min(50, Math.trunc(Number(raw) || 1)));
    if (n !== up.headerRow) this.store.changeSheet(up.sheet, n);
    else this.headerDraft.set(n);
  }

  protected onTemplate(id: number | null) {
    if (id && id !== this.store.appliedTemplate()?.id) this.store.applyTemplate(id);
  }

  protected saveTemplate() {
    const name = this.templateDraft().trim();
    if (!name) return;
    this.store.templateName.set(name);
    this.templateDraft.set('');
  }
}
