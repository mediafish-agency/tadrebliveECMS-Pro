import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslocoPipe } from '@jsverse/transloco';
import { TID, type ProvisionStatus, type ProvisionStep } from '@ecms/shared';

const ORDER: readonly ProvisionStep[] = ['database', 'migrations', 'seed', 'domain'];

/** Live provisioning steps: database → migrations → seed → domain. */
@Component({
  selector: 'ecms-provision-checklist',
  imports: [MatIconModule, MatProgressSpinnerModule, TranslocoPipe],
  template: `
    <ol class="steps" [attr.data-testid]="TID.platform.status" [attr.data-status]="status()?.status ?? 'provisioning'">
      @for (step of order; track step) {
        @let state = stateOf(step);
        <li class="step" [class]="state" [attr.data-step]="step" [attr.data-state]="state">
          <span class="mark">
            @switch (state) {
              @case ('done') { <mat-icon class="icon-filled">check_circle</mat-icon> }
              @case ('running') { <mat-spinner diameter="22" /> }
              @case ('failed') { <mat-icon class="icon-filled">cancel</mat-icon> }
              @default { <mat-icon>radio_button_unchecked</mat-icon> }
            }
          </span>
          <span class="label">{{ 'platform.steps.' + step | transloco }}</span>
        </li>
      }
    </ol>
    @if (status()?.error; as err) {
      <div class="notice bad err" role="alert"><mat-icon>error</mat-icon><span class="mono">{{ err }}</span></div>
    }
  `,
  styles: `
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .step { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 12px; color: var(--mat-sys-on-surface-variant); }
    .mark { display: grid; place-items: center; inline-size: 28px; block-size: 28px; }
    .step.done { color: var(--mat-sys-on-surface); .mark { color: var(--ecms-ok); } }
    .step.running { background: var(--ecms-info-bg); color: var(--mat-sys-on-surface); font-weight: 700; }
    .step.failed { background: var(--ecms-bad-bg); color: var(--ecms-bad); font-weight: 700; }
    .err { margin-block-start: 12px; }
    .err .mono { overflow-wrap: anywhere; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProvisionChecklist {
  protected readonly TID = TID;
  protected readonly order = ORDER;
  readonly status = input<ProvisionStatus | null>(null);

  stateOf(step: ProvisionStep): 'pending' | 'running' | 'done' | 'failed' {
    const s = this.status();
    const found = s?.steps?.find((x) => x.step === step)?.state;
    if (found) return found;
    if (s?.status === 'active') return 'done';
    // Before the first status arrives, show the first step as running.
    return step === 'database' && (!s || s.status === 'provisioning') ? 'running' : 'pending';
  }
}
