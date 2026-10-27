import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TID, canManageStock, isTeacherLimited, type InvCountDto } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { ListView } from '../../../engine/list/list-view';
import { EmptyState } from '../../../shared/ui/empty-state';
import { NewCountDialog } from './new-count.dialog';

/**
 * /books/counts «الجرد» (stock:manage; inv-count:read reads): the stock counts (the engine list of `inv-count`: open,
 * posted, cancelled) and «جرد جديد». A row opens the count's page (/books/counts/:id) where the shelf is counted and
 * posted.
 */
@Component({
  selector: 'ecms-inv-counts-page',
  imports: [TranslocoDirective, TuiButton, PageHeader, ListView, EmptyState],
  providers: [provideTranslocoScope('inventory')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.inv.counts">
      <ecms-page-header [title]="t('inventory.counts.title')" [subtitle]="t('inventory.counts.subtitle')">
        @if (canManage()) {
          <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.plus" (click)="newCount()" [attr.data-testid]="TID.inv.countNew">
            {{ t('inventory.counts.new') }}
          </button>
        }
      </ecms-page-header>
      @if (!canRead()) {
        <div class="card"><ecms-empty-state icon="ban" [title]="t('inventory.common.notAllowed')" [message]="t('inventory.common.notAllowedHint')" /></div>
      } @else {
        <ecms-list-view model="inv-count" [embedded]="true" [createAction]="false" (rowOpen)="open($event.id)" />
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CountsPage {
  private auth = inject(AuthService);
  private dialogs = inject(EcmsDialogs);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  protected readonly TID = TID;

  readonly canManage = computed(() => canManageStock(this.auth.user()));
  readonly canRead = computed(() => {
    const u = this.auth.user();
    return this.canManage() || (!!u && !isTeacherLimited(u) && this.auth.can('inv-count:read'));
  });

  open(id: number) {
    void this.router.navigate(['/books/counts', id]);
  }

  async newCount() {
    const c = await this.dialogs.open<InvCountDto | undefined>(NewCountDialog, { size: 's', closable: false, destroyRef: this.destroyRef });
    if (c) this.open(c.id);
  }
}
