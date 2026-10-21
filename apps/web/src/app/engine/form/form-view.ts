import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { isWritable, type L, type ModelDef } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { LabelPipe } from '../../core/i18n/pipes';
import { DisplayFormats } from '../display/display-formats';
import { resolveModel, statusField } from '../domain/model-meta';
import { FieldWidget } from './field';
import { FormExtensionOutlet } from './form-extension-outlet';
import { formExtensionsFor } from './form-extensions';
import { FormShell } from './form-shell';

/** json widgets the generic form can edit (field.ts); other json fields are left out of the automatic layout */
const JSON_EDITORS: ReadonlySet<string> = new Set(['schedule', 'bilingual', 'plan-features']);

interface SectionView {
  label: L | null;
  fields: string[];
}

/**
 * The automatic layout's fields (a model without ModelDef.form): every writable field and the record name. A model
 * with no writable field at all — a read-only record such as a center's subscription, an ops alert or a signup — shows
 * every field it can display instead (read-only), never an empty card. The status field is the statusbar's; json
 * fields only with an editor widget, or with a display format's rows (`jsonRows`, engine/display: the ops alert's
 * details as labelled rows).
 */
export function autoFormFields(meta: ModelDef, status: string | null, jsonRows: ReadonlySet<string> = new Set()): string[] {
  const shown = Object.entries(meta.fields).filter(([k, f]) =>
    !f.virtual && k !== status && (f.type !== 'json' || JSON_EDITORS.has(f.widget ?? '') || jsonRows.has(k)));
  if (!shown.some(([, f]) => isWritable(f))) return shown.map(([k]) => k);
  return shown.filter(([k, f]) => isWritable(f) || k === meta.rec).map(([k]) => k);
}

/** OWNER: F2. Generic form built from ModelDef.form (or all writable fields), one card per section (2 columns → 1 on phones).
 *  <ecms-form-view model="teacher" recordId="new" /> */
@Component({
  selector: 'ecms-form-view',
  imports: [LabelPipe, FormShell, FieldWidget, FormExtensionOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .section {
      padding-block: var(--ecms-space-5); padding-inline: var(--ecms-space-5);
      background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    .section-title { margin: 0 0 var(--ecms-space-4); font: var(--ecms-font-heading); color: var(--ecms-text); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); align-items: start; }
    .grid ecms-field.wide { grid-column: 1 / -1; }
    @media (max-width: 719.98px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 599.98px) { .section { padding-block: var(--ecms-space-4); padding-inline: var(--ecms-space-4); } }
  `,
  template: `
    <ecms-form-shell class="sectioned" [model]="model()" [recordId]="recordId()" [defaults]="defaults()">
      @for (s of sections(); track $index) {
        <section class="section" [attr.aria-label]="s.label ? (s.label | l) : null">
          @if (s.label) { <h2 class="section-title">{{ s.label | l }}</h2> }
          <div class="grid">
            @for (f of s.fields; track f) { <ecms-field [name]="f" /> }
          </div>
        </section>
      }
      <!-- the form extension slot (form-extensions.ts): a feature's lazy panel per saved record -->
      @for (ext of extensions(); track ext.key) {
        <section class="section" [attr.aria-label]="ext.title | l" [attr.data-testid]="ext.testId ?? null">
          <h2 class="section-title">{{ ext.title | l }}</h2>
          <ecms-form-extension [extension]="ext" [recordId]="savedId()!" />
        </section>
      }
    </ecms-form-shell>
  `,
})
export class FormView {
  readonly model = input.required<string>();
  readonly recordId = input.required<string>();
  /** extra defaults for a new record */
  readonly defaults = input<Record<string, unknown> | null>(null);
  private ctx = inject(AppContext);
  private formats = inject(DisplayFormats);
  /** the record's id once saved (null for 'new') */
  protected readonly savedId = computed(() => {
    const id = Number(this.recordId());
    return Number.isInteger(id) && id > 0 ? id : null;
  });
  protected readonly extensions = formExtensionsFor(() => this.model(), () => this.savedId() !== null);

  protected readonly sections = computed<SectionView[]>(() => {
    const meta = resolveModel(this.model(), this.ctx);
    if (!meta) return [];
    const status = statusField(meta);
    const known = (k: string) => !!meta.fields[k] && !meta.fields[k]!.virtual && k !== status;
    if (meta.form?.length) return meta.form.map((s) => ({ label: s.label ?? null, fields: s.fields.filter(known) }));
    return [{ label: null, fields: autoFormFields(meta, status, this.formats.rowFields(meta.name)) }];
  });
}
