import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { SettingsSection } from './settings-section';

/**
 * /settings/center/subscription «اشتراك المركز» (the owner only): a link to the ONE subscription route
 * (docs/SAAS-DESIGN.md §1.3: /subscription under the root base, /admin/subscription under /admin — a router link
 * resolves both). Nothing is edited here. OWNER: W3.
 */
@Component({
  selector: 'ecms-subscription-section',
  imports: [RouterLink, TranslocoPipe, TuiButton, SettingsSection],
  providers: [provideTranslocoScope('subscription')],
  template: `
    <ecms-settings-section icon="calendar-sync" [title]="'subscription.settings.title' | transloco" [hint]="'subscription.settings.hint' | transloco"
                           [savable]="false" [attr.data-testid]="TID.subscription.settingsSection">
      <div class="body">
        <p>{{ 'subscription.settings.body' | transloco }}</p>
        <a tuiButton appearance="secondary" iconEnd="@tui.chevron-right" class="open" routerLink="/subscription" [attr.data-testid]="TID.subscription.settingsLink">
          {{ 'subscription.settings.open' | transloco }}
        </a>
      </div>
    </ecms-settings-section>
  `,
  styles: `
    .body { display: flex; flex-direction: column; align-items: flex-start; gap: var(--ecms-space-3); }
    .body p { margin: 0; color: var(--ecms-text-2); max-inline-size: 64ch; }
    /* the chevron points in the reading direction (docs/DESIGN.md §6) */
    .open::after { transform: scaleX(var(--tui-inline, 1)); }
    @media (max-width: 599.98px) { .open { align-self: stretch; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionSection {
  protected readonly TID = TID;
}
