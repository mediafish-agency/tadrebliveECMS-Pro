import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import type { LoadProblem } from '@ecms/client/portal/portal-errors';

const ICONS: Record<LoadProblem, string> = { offline: '@tui.wifi-off', not_found: '@tui.user-x', section_off: '@tui.eye-off', error: '@tui.circle-alert' };

/**
 * OWNER: W6 (Phase 4). A load that failed, said kindly (offline-friendly): «تعذّر الاتصال…» with «إعادة المحاولة», a
 * student this number does not see «الطالب غير موجود» with the way back, a section the center switched off.
 */
@Component({
  selector: 'ecms-portal-problem',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiIcon],
  template: `
    <section class="problem" role="alert" *transloco="let t" [attr.data-problem]="problem()">
      <span class="ico" aria-hidden="true"><tui-icon [icon]="icon()" /></span>
      <h2>{{ t('portal.problem.' + problem() + '.title') }}</h2>
      <p>{{ t('portal.problem.' + problem() + '.hint') }}</p>
      @if (problem() === 'offline' || problem() === 'error') {
        <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.refresh-cw" (click)="retry.emit()">{{ t('portal.retry') }}</button>
      } @else if (problem() === 'not_found') {
        <a tuiButton appearance="secondary" size="m" routerLink="/portal">{{ t('portal.home.title') }}</a>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .problem { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 28px 16px; text-align: center; }
    .ico { display: grid; place-items: center; inline-size: 56px; block-size: 56px; border-radius: 18px; background: var(--ecms-surface-2); color: var(--ecms-text-2);
      tui-icon { font-size: 26px; } }
    h2 { margin: 4px 0 0; font: var(--ecms-font-heading); }
    p { margin: 0 0 8px; max-inline-size: 42ch; color: var(--ecms-text-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalProblem {
  readonly problem = input.required<LoadProblem>();
  readonly retry = output<void>();
  protected readonly icon = computed(() => ICONS[this.problem()]);
}
