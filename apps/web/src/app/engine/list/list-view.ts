import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { Domain } from '@ecms/shared';

/**
 * OWNER: F2. Odoo-like list: control panel (search facets, filters, group-by, favorites, pager) + table.
 * PUBLIC CONTRACT (used by F3):
 *   <ecms-list-view model="enrollment" [domain]="['studentId','=',id]" [embedded]="true" [columns]="['groupId','state']" />
 *   - domain: fixed extra domain ANDed with the user's search (not shown as facets)
 *   - embedded: compact mode (no breadcrumbs/import; URL state not used)
 *   - columns: override visible columns
 *   - (rowOpen): emitted on row click; when not bound, navigates to /m/:model/:id
 *   - defaults: extra default values passed to "New" (embedded) via query params
 */
@Component({
  selector: 'ecms-list-view',
  template: '<p>{{ model() }} list (stub)</p>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListView {
  readonly model = input.required<string>();
  readonly domain = input<Domain | null>(null);
  readonly embedded = input(false);
  readonly columns = input<string[] | null>(null);
  readonly defaults = input<Record<string, unknown> | null>(null);
  readonly rowOpen = output<Record<string, unknown> & { id: number }>();
}
