import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ListView } from '../../../engine/list/list-view';
import { I18nService } from '../../../core/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { PLATFORM_SCOPE, loadPlatformScope } from '../platform-api';
import { PlatformAccess } from '../platform-access';
import { PlatformBadgesStore } from '../platform-badges';
import { SignupDialog, type SignupDialogData } from './signup.dialog';

/**
 * /admin/signups «طلبات التسجيل» (docs/SAAS-DESIGN.md §5.4, §5.6): the read-only engine list of `signup` (filter
 * «بانتظار الاعتماد»); a row opens the signup with «اعتماد» / «رفض» while it awaits approval (assisted mode,
 * `signup:approve`).
 */
@Component({
  selector: 'ecms-signups-page',
  imports: [ListView],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<ecms-list-view model="signup" [refresh]="refresh()" (rowOpen)="open($event)" />`,
})
export class SignupsPage {
  private dialogs = inject(EcmsDialogs);
  private i18n = inject(I18nService);
  private access = inject(PlatformAccess);
  private badges = inject(PlatformBadgesStore);
  private destroyRef = inject(DestroyRef);
  protected readonly refresh = signal(0);
  private readonly canDecide = computed(() => this.access.can('signup:approve'));

  constructor() {
    loadPlatformScope(); // the dialog title and the toasts read platform.* keys; this page's own template is the engine list
  }

  protected async open(row: { id: number }): Promise<void> {
    const decided = await this.dialogs.open<boolean, SignupDialogData>(SignupDialog, {
      label: this.i18n.t('platform.signups.title'), size: 'm', destroyRef: this.destroyRef,
      data: { id: row.id, canDecide: this.canDecide() },
    });
    if (!decided) return;
    this.refresh.update((n) => n + 1);
    void this.badges.refresh();
  }
}
