import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, finalize } from 'rxjs';
import {
  API, DEFAULT_IMPORT_OPTIONS, IMPORT_LIMITS, getModelDef,
  type FieldDef, type ImportCommitResponse, type ImportMapping, type ImportMappingEntry, type ImportOptions,
  type ImportRunRequest, type ImportUploadResponse, type ImportValidateResponse, type L,
} from '@ecms/shared';
import { ModelApi, saveBlob } from '../../core/api/model-api.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { mergeTemplateMapping } from './template-mapping';

export interface ImportField {
  key: string;
  def: FieldDef;
  label: L;
  required: boolean;
  /** many2one: relation keys the user can match on (code / name …) */
  lookupKeys: { key: string; label: L }[];
}

export type ImportBusy = 'upload' | 'sheet' | 'validate' | 'commit' | 'template' | 'download' | null;

const ACCEPTED = /\.(xlsx|csv)$/i;

/** All state of the import wizard (one per wizard page): upload → mapping → dry run → commit. */
@Injectable()
export class ImportStore {
  private http = inject(HttpClient);
  private api = inject(ModelApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  readonly model = signal('');
  readonly meta = computed(() => getModelDef(this.model()) ?? null);
  readonly step = signal(0);
  readonly busy = signal<ImportBusy>(null);
  readonly fileError = signal<string | null>(null);
  /** file chosen by the user, uploaded on «رفع الملف» */
  readonly staged = signal<File | null>(null);

  readonly upload = signal<ImportUploadResponse | null>(null);
  readonly mapping = signal<ImportMapping>({});
  readonly options = signal<ImportOptions>({ ...DEFAULT_IMPORT_OPTIONS });
  /** pending «حفظ كقالب» name; sent with the next dry run */
  readonly templateName = signal<string | null>(null);
  readonly appliedTemplate = signal<{ id: number; name: string } | null>(null);
  readonly validation = signal<ImportValidateResponse | null>(null);
  readonly result = signal<ImportCommitResponse | null>(null);

  readonly columns = computed(() => this.upload()?.columns ?? []);

  /** importable fields, required ones first (then registry order) */
  readonly fields = computed<ImportField[]>(() => {
    const meta = this.meta();
    if (!meta) return [];
    const list = Object.entries(meta.fields)
      .filter(([, f]) => f.imp)
      .map(([key, def]): ImportField => {
        const target = def.type === 'many2one' && def.relation ? getModelDef(def.relation.model) : undefined;
        return {
          key,
          def,
          label: def.label,
          required: !!def.required && def.default === undefined && !def.readonly,
          lookupKeys: (def.relation?.importKeys ?? []).map((k) => ({ key: k, label: target?.fields[k]?.label ?? { ar: k, en: k } })),
        };
      });
    return [...list.filter((f) => f.required), ...list.filter((f) => !f.required)];
  });
  readonly fieldByKey = computed(() => new Map(this.fields().map((f) => [f.key, f])));

  /** field → column index currently mapped to it */
  readonly usedFields = computed(() => {
    const used = new Map<string, number>();
    for (const [col, entry] of Object.entries(this.mapping())) if (entry) used.set(entry.field, Number(col));
    return used;
  });
  readonly missingRequired = computed(() => this.fields().filter((f) => f.required && !this.usedFields().has(f.key)));
  readonly mappedCount = computed(() => this.usedFields().size);
  readonly canValidate = computed(() => !!this.upload() && this.mappedCount() > 0 && !this.missingRequired().length);

  readonly upsertChoices = computed(() =>
    (this.meta()?.upsertKeys ?? []).map((keys) => ({
      value: keys.join('+'),
      label: keys.map((k) => this.i18n.l(this.meta()?.fields[k]?.label ?? { ar: k, en: k })).join(' + '),
    })),
  );

  reset() {
    this.step.set(0);
    this.upload.set(null);
    this.mapping.set({});
    this.options.set({ ...DEFAULT_IMPORT_OPTIONS });
    this.templateName.set(null);
    this.appliedTemplate.set(null);
    this.validation.set(null);
    this.result.set(null);
    this.fileError.set(null);
    this.staged.set(null);
  }

  /* ------------------------------------------------------------ step 1: upload */

  /** Validate type/size and keep the file until the user uploads it. */
  pickFile(file: File) {
    this.fileError.set(null);
    this.staged.set(null);
    if (!ACCEPTED.test(file.name)) return this.fileError.set(this.i18n.t('import.upload.badType'));
    if (file.size > IMPORT_LIMITS.maxBytes) return this.fileError.set(this.i18n.t('import.upload.tooBig', { mb: IMPORT_LIMITS.maxBytes / 1024 / 1024 }));
    this.staged.set(file);
  }

  uploadStaged() {
    const file = this.staged();
    if (!file || this.busy()) return;
    const body = new FormData();
    body.append('file', file, file.name);
    this.run('upload', this.http.post<ImportUploadResponse>(API.importUpload(this.model()), body), (r) => {
      this.staged.set(null);
      this.acceptUpload(r);
      this.step.set(1);
    });
  }

  changeSheet(sheet: string, headerRow: number) {
    const job = this.upload();
    if (!job) return;
    this.run('sheet', this.http.post<ImportUploadResponse>(API.importSheet(job.jobId), { sheet, headerRow }), (r) => this.acceptUpload(r));
  }

  downloadTemplate() {
    const meta = this.meta();
    const name = `${meta ? this.i18n.l(meta.label.many) : this.model()}.xlsx`;
    this.run('download', this.api.download(API.importTemplate(this.model()), name), saveBlob);
  }

  private acceptUpload(r: ImportUploadResponse) {
    this.upload.set(r);
    this.mapping.set(this.normalize(r.suggested, r.columns.map((c) => c.index)));
    this.validation.set(null);
    const matched = r.matchedTemplateId ? r.templates.find((t) => t.id === r.matchedTemplateId) : null;
    this.appliedTemplate.set(matched ?? null);
  }

  /* ------------------------------------------------------------ step 2: mapping */

  setField(column: number, field: string | null) {
    this.mapping.update((m) => {
      const next: ImportMapping = { ...m };
      // a field maps to one column only
      if (field) for (const [c, e] of Object.entries(next)) if (e?.field === field && Number(c) !== column) next[Number(c)] = null;
      next[column] = field ? { field, confidence: 1 } : null;
      return next;
    });
    this.validation.set(null);
  }

  setLookupKey(column: number, lookupKey: string | null) {
    this.mapping.update((m) => {
      const e = m[column];
      if (!e) return m;
      const entry: ImportMappingEntry = { ...e };
      if (lookupKey) entry.lookupKey = lookupKey;
      else delete entry.lookupKey;
      return { ...m, [column]: entry };
    });
    this.validation.set(null);
  }

  setOption<K extends keyof ImportOptions>(key: K, value: ImportOptions[K]) {
    this.options.update((o) => ({ ...o, [key]: value }));
    this.validation.set(null);
  }

  /**
   * Apply a saved template's mapping/options. Templates are stored by normalized header text, so they are matched
   * on the current headers; columns the template does not know keep their current mapping.
   */
  applyTemplate(id: number) {
    const tpl = this.upload()?.templates.find((t) => t.id === id);
    this.run('template', this.api.get<{ mapping?: unknown; options?: Partial<ImportOptions> | null }>('import-template', id), (r) => {
      this.mapping.set(mergeTemplateMapping(this.mapping(), this.columns(), r.mapping, this.fieldByKey()));
      if (r.options) this.options.set({ ...DEFAULT_IMPORT_OPTIONS, ...r.options });
      this.appliedTemplate.set(tpl ?? { id, name: `#${id}` });
      this.validation.set(null);
    });
  }

  /* ------------------------------------------------------------ step 3: dry run + commit */

  validate() {
    const job = this.upload();
    if (!job || !this.canValidate()) return;
    const savingTemplate = this.templateName();
    this.run('validate', this.http.post<ImportValidateResponse>(API.importValidate(job.jobId), this.request(true)), (r) => {
      this.validation.set(r);
      if (savingTemplate) {
        this.templateName.set(null);
        this.toast.success(this.i18n.t('import.mapping.templateSaved', { name: savingTemplate }));
      }
      this.step.set(2);
    });
  }

  commit(skipInvalid: boolean) {
    const job = this.upload();
    if (!job) return;
    const body = this.request(false);
    body.options = { ...body.options, onError: skipInvalid ? 'skip' : body.options.onError };
    this.run('commit', this.http.post<ImportCommitResponse>(API.importCommit(job.jobId), body), (r) => {
      this.result.set(r);
      this.step.set(3);
    });
  }

  downloadErrors() {
    const job = this.upload();
    if (!job) return;
    const url = this.result()?.errorFileUrl ?? this.validation()?.errorFileUrl ?? API.importErrors(job.jobId);
    this.run('download', this.api.download(url, `errors-${job.fileName.replace(/\.(xlsx|csv)$/i, '')}.xlsx`), saveBlob);
  }

  private request(withTemplate: boolean): ImportRunRequest {
    const name = this.templateName()?.trim();
    return {
      mapping: this.mapping(),
      options: this.options(),
      saveTemplate: withTemplate && name ? { name } : null,
    };
  }

  /** every column gets an entry (null = skip) and only importable fields survive */
  private normalize(m: ImportMapping, columns: number[]): ImportMapping {
    const known = this.fieldByKey();
    const out: ImportMapping = {};
    const used = new Set<string>();
    for (const c of columns) {
      const e = m[c] ?? null;
      out[c] = e && known.has(e.field) && !used.has(e.field) ? e : null;
      if (out[c]) used.add(e!.field);
    }
    return out;
  }

  private run<T>(kind: Exclude<ImportBusy, null>, obs: Observable<T>, ok: (r: T) => void) {
    this.busy.set(kind);
    obs.pipe(finalize(() => this.busy.set(null))).subscribe({ next: ok, error: (e) => this.toast.error(e) });
  }
}
