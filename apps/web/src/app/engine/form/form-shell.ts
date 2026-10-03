import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { FormStore } from './form-store';

/**
 * OWNER: F2. Frame for custom forms: breadcrumbs, save/discard/delete, record pager, statusbar.
 * PUBLIC CONTRACT (used by F3):
 *   <ecms-form-shell model="student" [recordId]="recordId()">
 *     <div formHeader>…stat buttons…</div>
 *     …<ecms-field name="nameAr" /> inside your own layout (tabs etc.)…
 *   </ecms-form-shell>
 * Provides FormStore to its content.
 */
@Component({
  selector: 'ecms-form-shell',
  providers: [FormStore],
  template: '<ng-content select="[formHeader]" /><ng-content />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FormShell {
  readonly model = input.required<string>();
  readonly recordId = input.required<string>();
  readonly defaults = input<Record<string, unknown> | null>(null);
}
