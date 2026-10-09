import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { ListView } from '../../../engine/list/list-view';
import { PLATFORM_SCOPE } from '../platform-api';

/**
 * /admin/leads «العملاء المحتملون»: the engine list of `lead` (search, filters «مفتوح» / «جديد» / «المسندة إليّ» /
 * «غير مسندة», group by, export to Excel or CSV); a row opens the lead page (/leads/:id), and the switch above leads
 * to the pipeline board.
 */
@Component({
  selector: 'ecms-leads-page',
  imports: [RouterLink, TranslocoPipe, ListView],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="views" [attr.aria-label]="'platform.leads.views' | transloco">
      <span class="view on" aria-current="page">{{ 'platform.leads.listView' | transloco }}</span>
      <a class="view" routerLink="/leads/board">{{ 'platform.leads.boardTitle' | transloco }}</a>
    </nav>
    <ecms-list-view model="lead" (rowOpen)="open($event)" />
  `,
  styles: `
    :host { display: block; }
    .views { display: flex; gap: var(--ecms-space-1); padding: var(--ecms-space-4) var(--ecms-space-5) 0; }
    .view { padding: 6px 14px; border-radius: var(--ecms-radius-pill); color: var(--ecms-text-2); font-size: 13px; font-weight: 500; text-decoration: none; }
    a.view:hover { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .view.on { background: var(--ecms-ink); color: var(--ecms-on-ink); }
    @media (max-width: 599.98px) { .views { padding-inline: var(--ecms-space-4); } }
  `,
})
export class LeadsPage {
  private router = inject(Router);
  protected open(row: { id: number }): void {
    void this.router.navigate(['/leads', row.id]);
  }
}
