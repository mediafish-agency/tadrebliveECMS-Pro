import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import type { HttpErrorResponse } from '@angular/common/http';
import { FormControl, FormRecord, type AbstractControl } from '@angular/forms';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { isWritable, type ApiError, type FieldDef, type M2O, type ModelDef } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { validatorsFor } from '../../shared/forms/validators';
import { DisplayFormats } from '../display/display-formats';
import { canDo, resolveModel } from '../domain/model-meta';
import { m2oOf, toControlValue, toPayloadValue, valueKey } from './form-values';
import { PendingChanges } from './pending-changes';

type Rec = Record<string, unknown> & { id: number };

/**
 * OWNER: F2. State of one record form; provided by <ecms-form-shell> / <ecms-form-view>.
 * PUBLIC CONTRACT (used by F3 custom forms via inject(FormStore)):
 *   - add `providers: [FormStore]` to your custom form component to inject it yourself; the shell inside reuses it.
 *   - `form` is a FormRecord with one control per registry field (many2one controls hold ids;
 *     readonly/computed fields are disabled controls), `record()` keeps the API record ({id, display} for many2one).
 */
@Injectable()
export class FormStore {
  private api = inject(ModelApi);
  private auth = inject(AuthService);
  private ctx = inject(AppContext);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private router = inject(Router);
  /** the models' display formats (engine/display): the record's name, the read-only fields' words */
  readonly formats = inject(DisplayFormats);

  readonly model = signal('');
  readonly meta = signal<ModelDef | null>(null);
  /** null while creating */
  readonly recordId = signal<number | null>(null);
  /** last loaded record from the API (many2one values are {id, display}) */
  readonly record = signal<Rec | null>(null);
  readonly form = new FormRecord<AbstractControl>({});
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly dirty = signal(false);
  readonly notFound = signal(false);
  readonly loadError = signal<unknown>(null);
  /** bumps whenever controls are rebuilt (field widgets re-resolve their control) */
  readonly version = signal(0);
  /** live raw values of the form (signal mirror of form.getRawValue()) */
  readonly values = signal<Record<string, unknown>>({});

  readonly isNew = computed(() => this.recordId() === null);
  readonly canWrite = computed(() => {
    const m = this.meta();
    return !!m && canDo(this.auth, m, this.isNew() ? 'create' : 'update');
  });
  readonly canDelete = computed(() => {
    const m = this.meta();
    return !!m && !this.isNew() && canDo(this.auth, m, 'delete');
  });
  readonly canArchive = computed(() => {
    const m = this.meta();
    return !!m && !this.isNew() && !!m.archivable && canDo(this.auth, m, 'update');
  });
  readonly archived = computed(() => this.record()?.['active'] === false);
  /** display name of the record (breadcrumbs, the tab title): the record-name field's display format first */
  readonly displayName = computed(() => {
    const m = this.meta();
    const r = this.record();
    if (!m || !r) return '';
    const v = r[m.rec];
    const fmt = v === null || v === undefined || v === '' ? null : this.formats.text(m.name, m.rec);
    const words = fmt ? this.formats.plain(fmt(v, r)) : null;
    return words ?? m2oOf(v)?.display ?? (v === null || v === undefined || v === '' ? `#${r.id}` : String(v));
  });

  /** {id, display} of many2one values known locally (record, defaults, picks) */
  private readonly m2oKnown = signal<Record<string, M2O | null>>({});
  private baseline: Record<string, string> = {};
  private loadSeq = 0;

  constructor() {
    // the words of the model's display formats (engine/display): their translation scope, with the record
    this.formats.useScope(() => this.model());
    const unregister = inject(PendingChanges).register({ dirty: () => this.dirty() });
    const sub = this.form.valueChanges.subscribe(() => this.refreshState());
    inject(DestroyRef).onDestroy(() => {
      unregister();
      sub.unsubscribe();
    });
  }

  field(name: string): FieldDef | null {
    return this.meta()?.fields[name] ?? null;
  }

  control(name: string): AbstractControl | null {
    return this.form.get(name);
  }

  /** {id, display} for a many2one field's current value (for <ecms-m2o-autocomplete [initial]>). */
  m2oDisplay(name: string): M2O | null {
    return this.m2oKnown()[name] ?? null;
  }

  rememberM2o(name: string, v: M2O | null): void {
    this.m2oKnown.update((k) => ({ ...k, [name]: v }));
  }

  /** Set a field value as a user edit (marks dirty). */
  setValue(name: string, value: unknown): void {
    const c = this.form.get(name);
    if (!c) return;
    c.setValue(value);
    c.markAsDirty();
  }

  /** Load (id) or prepare a new record (null) for `model`. */
  async init(model: string, id: number | 'new', defaults?: Record<string, unknown>): Promise<void> {
    const numericId = id === 'new' ? null : id;
    // just saved /new → /:id: the record is already here
    if (model === this.model() && numericId !== null && this.record()?.id === numericId) return;
    const seq = ++this.loadSeq;
    const meta = resolveModel(model, this.ctx) ?? null;
    this.model.set(model);
    this.meta.set(meta);
    this.notFound.set(!meta);
    this.loadError.set(null);
    this.recordId.set(numericId);
    this.record.set(null);
    if (!meta) return;
    this.buildControls(meta);

    if (numericId === null) {
      const init: Record<string, unknown> = {};
      const known: Record<string, M2O | null> = {};
      for (const [k, f] of Object.entries(meta.fields)) {
        const v = defaults && k in defaults ? defaults[k] : f.default;
        if (v === undefined) continue;
        init[k] = toControlValue(f, v);
        if (f.type === 'many2one') known[k] = m2oOf(v);
      }
      this.m2oKnown.set(known);
      this.resetTo(init);
      return;
    }

    this.loading.set(true);
    try {
      const rec = await firstValueFrom(this.api.get<Record<string, unknown>>(model, numericId));
      if (seq !== this.loadSeq) return;
      this.applyRecord(rec);
    } catch (e) {
      if (seq !== this.loadSeq) return;
      if ((e as HttpErrorResponse)?.status === 404) this.notFound.set(true);
      else this.loadError.set(e);
    } finally {
      if (seq === this.loadSeq) this.loading.set(false);
    }
  }

  /** Save changed fields; returns the record id (navigates from /new to /:id). */
  async save(): Promise<number | null> {
    const meta = this.meta();
    if (!meta || this.saving() || !this.canWrite()) return null;
    this.form.markAllAsTouched();
    this.refreshState();
    if (this.form.invalid) {
      this.toast.info(this.i18n.t('engine.form.invalid'));
      return null;
    }
    const creating = this.isNew();
    const values = creating ? this.createValues(meta) : this.changedValues(meta);
    if (!creating && !Object.keys(values).length) {
      this.dirty.set(false);
      return this.recordId();
    }
    this.saving.set(true);
    try {
      const id = this.recordId();
      const rec = creating || id === null ? await firstValueFrom(this.api.create(meta.name, values)) : await firstValueFrom(this.api.update(meta.name, id, values));
      this.applyRecord({ ...this.record(), ...rec });
      this.toast.success(this.i18n.t('common.saved'));
      if (creating) this.afterCreate(meta.name, rec.id);
      return rec.id;
    } catch (e) {
      this.applyServerErrors(e);
      this.toast.error(e);
      return null;
    } finally {
      this.saving.set(false);
    }
  }

  discard(): void {
    const meta = this.meta();
    if (!meta) return;
    const r = this.record();
    if (r) {
      this.applyRecord(r);
      return;
    }
    const init: Record<string, unknown> = {};
    for (const [k, key] of Object.entries(this.baseline)) init[k] = JSON.parse(key) as unknown;
    this.resetTo(init);
  }

  async remove(): Promise<void> {
    const meta = this.meta();
    const id = this.recordId();
    if (!meta || id === null) return;
    await firstValueFrom(this.api.remove(meta.name, id));
    this.dirty.set(false);
  }

  /** Archive (false) / restore (true) the record (archivable models). */
  async setActive(active: boolean): Promise<void> {
    const meta = this.meta();
    const id = this.recordId();
    if (!meta || id === null) return;
    await firstValueFrom(this.api.bulk(meta.name, { ids: [id], action: active ? 'unarchive' : 'archive' }));
    await this.reload();
  }

  /** Reload the record from the server (e.g. after a custom action). */
  async reload(): Promise<void> {
    const meta = this.meta();
    const id = this.recordId();
    if (!meta || id === null) return;
    this.loading.set(true);
    try {
      this.applyRecord(await firstValueFrom(this.api.get<Record<string, unknown>>(meta.name, id)));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.loading.set(false);
    }
  }

  /* ------------------------------------------------------------------ internals */

  private buildControls(meta: ModelDef): void {
    for (const k of Object.keys(this.form.controls)) this.form.removeControl(k, { emitEvent: false });
    for (const [k, f] of Object.entries(meta.fields)) {
      if (f.virtual) continue;
      const c = new FormControl<unknown>(null, { validators: validatorsFor(f) });
      if (!isWritable(f)) c.disable({ emitEvent: false });
      this.form.addControl(k, c, { emitEvent: false });
    }
    this.version.update((v) => v + 1);
  }

  private applyRecord(rec: Record<string, unknown>): void {
    const meta = this.meta();
    if (!meta) return;
    const r = rec as Rec;
    this.record.set(r);
    this.recordId.set(r.id);
    const init: Record<string, unknown> = {};
    const known: Record<string, M2O | null> = {};
    for (const [k, f] of Object.entries(meta.fields)) {
      if (f.virtual) continue;
      init[k] = toControlValue(f, r[k]);
      if (f.type === 'many2one') known[k] = m2oOf(r[k]);
    }
    this.m2oKnown.set(known);
    this.resetTo(init);
  }

  private resetTo(values: Record<string, unknown>): void {
    const meta = this.meta();
    if (!meta) return;
    for (const [k, c] of Object.entries(this.form.controls)) c.reset(k in values ? values[k] : null, { emitEvent: false });
    this.baseline = {};
    for (const [k, f] of Object.entries(meta.fields)) if (!f.virtual) this.baseline[k] = valueKey(f, this.form.controls[k]?.value);
    this.form.updateValueAndValidity({ emitEvent: false });
    this.refreshState();
  }

  private refreshState(): void {
    this.values.set(this.form.getRawValue() as Record<string, unknown>);
    const meta = this.meta();
    this.dirty.set(!!meta && Object.keys(this.changedValues(meta)).length > 0);
  }

  private writableKeys(meta: ModelDef): [string, FieldDef][] {
    return Object.entries(meta.fields).filter(([k, f]) => isWritable(f) && !!this.form.controls[k]?.enabled);
  }

  private changedValues(meta: ModelDef): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, f] of this.writableKeys(meta)) {
      const v = this.form.controls[k]!.value as unknown;
      if (valueKey(f, v) !== this.baseline[k]) out[k] = toPayloadValue(f, v);
    }
    return out;
  }

  private createValues(meta: ModelDef): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, f] of this.writableKeys(meta)) {
      const v = toPayloadValue(f, this.form.controls[k]!.value);
      if (v !== null && !(Array.isArray(v) && !v.length && !f.required)) out[k] = v;
    }
    return out;
  }

  /** 422 issues → control errors (errors.server = {code, message}). */
  private applyServerErrors(e: unknown): void {
    const body = (e as HttpErrorResponse)?.error as ApiError | undefined;
    for (const issue of body?.issues ?? []) {
      const key = issue.path.split('.')[0] ?? issue.path;
      const c = this.form.get(key);
      if (!c) continue;
      c.setErrors({ ...c.errors, server: { code: issue.code, message: issue.message } });
      c.markAsTouched();
    }
  }

  private afterCreate(model: string, id: number): void {
    const url = this.router.url.split('?')[0] ?? '';
    if (url.endsWith(`/m/${model}/new`)) void this.router.navigate(['/m', model, id], { replaceUrl: true });
  }
}
