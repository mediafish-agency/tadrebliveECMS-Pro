import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { isWritable, type FieldDef, type L } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { LabelPipe } from '../../core/i18n/pipes';
import { resolveModel, statusField } from '../domain/model-meta';
import { FieldWidget } from './field';
import { FormShell } from './form-shell';

interface SectionView {
  label: L | null;
  fields: string[];
}

/** OWNER: F2. Generic form built from ModelDef.form (or all writable fields), one card per section (2 columns → 1 on phones).
 *  <ecms-form-view model="teacher" recordId="new" /> */
@Component({
  selector: 'ecms-form-view',
  imports: [LabelPipe, FormShell, FieldWidget],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .section {
      padding-block: var(--ecms-space-5); padding-inline: var(--ecms-space-5);
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l);
    }
    .section-title { margin: 0 0 var(--ecms-space-4); font: var(--tui-typography-heading-h6); font-weight: 600; color: var(--ecms-text); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); align-items: start; }
    .grid ecms-field.wide { grid-column: 1 / -1; }
    @media (max-width: 719.98px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 599.98px) { .section { padding-block: var(--ecms-space-4); padding-inline: var(--ecms-space-4); } }
  `,
  template: `
    <ecms-form-shell class="sectioned" [model]="model()" [recordId]="recordId()" [defaults]="defaults()">
      @for (s of sections(); track $index) {
        <section class="section" [attr.aria-label]="s.label ? (s.label | l) : null">
          @if (s.label) { <h2 class="section-title signal-underline">{{ s.label | l }}</h2> }
          <div class="grid">
            @for (f of s.fields; track f) { <ecms-field [name]="f" /> }
          </div>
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

  protected readonly sections = computed<SectionView[]>(() => {
    const meta = resolveModel(this.model(), this.ctx);
    if (!meta) return [];
    const status = statusField(meta);
    const known = (k: string) => !!meta.fields[k] && !meta.fields[k]!.virtual && k !== status;
    if (meta.form?.length) return meta.form.map((s) => ({ label: s.label ?? null, fields: s.fields.filter(known) }));
    const editable = (k: string, f: FieldDef) => (isWritable(f) || k === meta.rec) && (f.type !== 'json' || f.widget === 'schedule');
    const fields = Object.entries(meta.fields).filter(([k, f]) => known(k) && editable(k, f)).map(([k]) => k);
    return [{ label: null, fields }];
  });
}
