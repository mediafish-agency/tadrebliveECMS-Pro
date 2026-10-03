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

/** OWNER: F2. Generic form built from ModelDef.form (or all writable fields). <ecms-form-view model="teacher" recordId="new" /> */
@Component({
  selector: 'ecms-form-view',
  imports: [LabelPipe, FormShell, FieldWidget],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .section + .section { margin-block-start: 20px; padding-block-start: 16px; border-block-start: 1px solid var(--mat-sys-outline-variant); }
    h2 { margin: 0 0 12px; font: var(--mat-sys-title-small); color: var(--mat-sys-primary); letter-spacing: .01em; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 20px; }
    .grid ecms-field.wide { grid-column: 1 / -1; }
    @media (max-width: 719.98px) { .grid { grid-template-columns: minmax(0, 1fr); } }
  `,
  template: `
    <ecms-form-shell [model]="model()" [recordId]="recordId()" [defaults]="defaults()">
      @for (s of sections(); track $index) {
        <section class="section" [attr.aria-label]="s.label ? (s.label | l) : null">
          @if (s.label) { <h2>{{ s.label | l }}</h2> }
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
