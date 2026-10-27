import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID, type CenterResetConfirmResponse } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { markOwnReset } from '../../../core/context/center-resetting';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { SETTINGS_SCOPE } from './center-section.base';
import { leaveForProgress } from './center-reset';
import { CenterResetStore } from './center-reset.store';
import { CenterResetDialog, type ResetDialogData } from './reset.dialog';
import { SettingsSection } from './settings-section';

/** What a reset deletes, in the order the section lists it (settings.center.reset.goes.*). */
const GOES = ['students', 'groups', 'staff', 'attendance', 'fees', 'marks', 'learning', 'website', 'whatsapp'] as const;

/**
 * /settings/center/reset «إعادة تهيئة بيانات المركز» (the center owner only, while the platform offers it: extra-sections.ts;
 * center-wipe.ts): a danger zone for a fresh start — what goes (students, groups, staff, attendance, fees, marks, learning
 * content and videos, the website's pages and images, WhatsApp chats and the WhatsApp connection), what stays (the center
 * and its addresses, the subscription and its invoices, the owner's mobile and password), a word to export first, and
 * «إعادة تهيئة بيانات المركز» → CenterResetDialog with the center's counts read now. Once the reset is accepted (202) this
 * browser signs out (the reset ends every session) and waits on /reset-progress until the center answers again.
 */
@Component({
  selector: 'ecms-center-reset-section',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, SettingsSection],
  providers: [SETTINGS_SCOPE],
  template: `
    <ecms-settings-section icon="rotate-ccw" [title]="'settings.center.reset.title' | transloco" [hint]="'settings.center.reset.hint' | transloco"
                           [savable]="false" [attr.data-testid]="TID.centerReset.section">
      <div class="zone">
        <p class="lead">{{ 'settings.center.reset.lead' | transloco }}</p>
        <div class="lists">
          <div class="list goes" [attr.data-testid]="TID.centerReset.goes">
            <h3><tui-icon icon="@tui.trash-2" />{{ 'settings.center.reset.goesTitle' | transloco }}</h3>
            <ul>@for (g of goes; track g) { <li>{{ 'settings.center.reset.goes.' + g | transloco }}</li> }</ul>
          </div>
          <div class="list stays" [attr.data-testid]="TID.centerReset.stays">
            <h3><tui-icon icon="@tui.shield" />{{ 'settings.center.reset.staysTitle' | transloco }}</h3>
            <p>{{ 'settings.center.reset.stays' | transloco }}</p>
          </div>
        </div>
        <div class="notice warn" [attr.data-testid]="TID.centerReset.export">
          <tui-icon icon="@tui.download" />
          <span>{{ 'settings.center.reset.export' | transloco }} <a routerLink="/m/student">{{ 'settings.center.reset.exportLink' | transloco }}</a></span>
        </div>
        <div class="act">
          <button tuiButton type="button" appearance="primary-destructive" iconStart="@tui.rotate-ccw" (click)="open()" [loading]="opening()"
                  [attr.data-testid]="TID.centerReset.open">{{ 'settings.center.reset.open' | transloco }}</button>
        </div>
      </div>
    </ecms-settings-section>
  `,
  styles: `
    .zone { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .lead { margin: 0; color: var(--ecms-text-2); line-height: 1.7; max-inline-size: 72ch; }
    .lists { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3); }
    .list { padding: var(--ecms-space-3) var(--ecms-space-4); border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); min-inline-size: 0; }
    .list.goes { border-color: var(--ecms-bad); background: var(--ecms-bad-bg); }
    .list h3 { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0 0 var(--ecms-space-2); font-size: 15px; font-weight: 600; }
    .list.goes h3 tui-icon { color: var(--ecms-bad); }
    .list ul { margin: 0; padding-inline-start: 20px; display: flex; flex-direction: column; gap: 4px; color: var(--ecms-text-2); line-height: 1.6; }
    .list p { margin: 0; color: var(--ecms-text-2); line-height: 1.7; }
    .act { display: flex; justify-content: flex-start; }
    @media (max-width: 719.98px) {
      .lists { grid-template-columns: minmax(0, 1fr); }
      .act > [tuiButton] { flex: 1 1 auto; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CenterResetSection {
  protected readonly TID = TID;
  protected readonly goes = GOES;
  private store = inject(CenterResetStore);
  private dialogs = inject(EcmsDialogs);
  private auth = inject(AuthService);
  private router = inject(Router);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private destroyRef = inject(DestroyRef);
  readonly opening = signal(false);

  /** The counts read now, then the dialog; an accepted reset signs this browser out and waits on /reset-progress. */
  async open(): Promise<void> {
    if (this.opening()) return;
    this.opening.set(true);
    const info = await this.store.load();
    this.opening.set(false);
    if (!info?.enabled) {
      this.toast.error(null, 'settings.center.reset.unavailable');
      return;
    }
    const done = await this.dialogs.open<CenterResetConfirmResponse, ResetDialogData>(CenterResetDialog, {
      data: { info }, label: this.i18n.t('settings.center.reset.dialog.title'), size: 'm', destroyRef: this.destroyRef,
    });
    if (!done) return;
    await leaveForProgress({ mark: () => markOwnReset(), navigate: (url) => this.router.navigateByUrl(url), signOut: () => this.auth.signOutLocally() });
  }
}
