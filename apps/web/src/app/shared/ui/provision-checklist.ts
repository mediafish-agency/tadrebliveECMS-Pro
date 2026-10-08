import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiIcon, TuiLoader } from '@taiga-ui/core';
import { type ProvisionStatus, type ProvisionStep } from '@ecms/shared';

const ORDER: readonly ProvisionStep[] = ['database', 'migrations', 'seed', 'domain'];
const ICONS: Record<ProvisionStep, string> = { database: 'database', migrations: 'workflow', seed: 'sprout', domain: 'globe' };

/**
 * Live provisioning steps: database → migrations → seed → domain (vertical timeline). Shared by the console's
 * «إضافة مركز جديد» / center detail and the signup wizard's «تجهيز مركزك» step; it brings its own `platform`
 * translation scope (platform.steps.*, platform.stepState.*).
 */
@Component({
  selector: 'ecms-provision-checklist',
  imports: [TranslocoPipe, TuiIcon, TuiLoader],
  providers: [provideTranslocoScope('platform')],
  template: `
    <ol class="steps" data-testid="tenant-steps" [attr.data-status]="status()?.status ?? 'provisioning'">
      @for (step of order; track step; let last = $last) {
        @let state = stateOf(step);
        <li class="step" [class]="state" [attr.data-step]="step" [attr.data-state]="state" [attr.aria-current]="state === 'running' ? 'step' : null">
          <span class="rail" aria-hidden="true">
            <span class="mark">
              @switch (state) {
                @case ('done') { <tui-icon icon="@tui.check" /> }
                @case ('running') { <tui-loader size="s" class="spin" /> }
                @case ('failed') { <tui-icon icon="@tui.x" /> }
                @default { <tui-icon [icon]="'@tui.' + icons[step]" /> }
              }
            </span>
            @if (!last) { <span class="line"></span> }
          </span>
          <span class="text">
            <span class="label">{{ 'platform.steps.' + step | transloco }}</span>
            <span class="state">{{ 'platform.stepState.' + state | transloco }}</span>
          </span>
        </li>
      }
    </ol>
    @if (status()?.error; as err) {
      <div class="notice bad err" role="alert"><tui-icon icon="@tui.circle-alert" /><span class="mono" dir="auto">{{ err }}</span></div>
    }
  `,
  styles: `
    :host { display: block; }
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .step { display: flex; gap: 14px; min-block-size: 56px; color: var(--ecms-text-3); }
    .rail { display: flex; flex-direction: column; align-items: center; flex: none; inline-size: 32px; }
    .mark {
      display: grid; place-items: center; inline-size: 32px; block-size: 32px; border-radius: 50%; flex: none;
      background: var(--ecms-surface-2); color: var(--ecms-text-3); border: 1px solid var(--ecms-border);
      tui-icon { font-size: 18px; }
    }
    .line { flex: 1; inline-size: 2px; min-block-size: 16px; margin-block: 4px; border-radius: 2px; background: var(--ecms-border); }
    .text { display: flex; flex-direction: column; padding-block: 5px 12px; min-inline-size: 0; }
    .label { font-weight: 500; }
    .state { font-size: 12px; }

    .step.done { color: var(--ecms-text); }
    .step.done .mark { background: var(--ecms-ok-bg); color: var(--ecms-ok); border-color: transparent; }
    .step.done .line { background: var(--ecms-ok); opacity: .5; }
    .step.done .state { color: var(--ecms-ok); }
    /* current step = the stepper's signal */
    .step.running { color: var(--ecms-text); }
    .step.running .mark { background: var(--ecms-surface); border-color: var(--ecms-signal); color: var(--ecms-signal); box-shadow: 0 0 0 4px var(--ecms-signal-soft); }
    .step.running .label { font-weight: 600; }
    .step.running .state { color: var(--ecms-signal-ink); }
    .step.failed { color: var(--ecms-bad); }
    .step.failed .mark { background: var(--ecms-bad-bg); color: var(--ecms-bad); border-color: transparent; }
    .spin { color: var(--ecms-signal); font-size: 18px; }
    .err { margin-block-start: 12px; }
    .err .mono { overflow-wrap: anywhere; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProvisionChecklist {
  protected readonly order = ORDER;
  protected readonly icons = ICONS;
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
