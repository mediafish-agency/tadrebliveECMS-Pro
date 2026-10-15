import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';

/** The steps of «كيف أربط رقم المركز؟» (`whatsapp.help.s<n>`). */
export const WA_HELP_STEPS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'] as const;

/**
 * The platform's help article with the full onboarding guide (docs/WHATSAPP.md, P's «the center's step-by-step Meta
 * onboarding guide in Arabic», published as a help post on the platform site).
 */
export const WA_HELP_PATH = '/help/whatsapp-business';

/**
 * OWNER: W1 (Phase 5). «كيف أربط رقم المركز؟»: the short version of the onboarding guide — a Meta Business app with
 * WhatsApp, the number and its two-step PIN, a System User and its permanent token (the two permissions), where each
 * id is, then test → save → receiving → templates → the notice → enable — and the link to the full guide.
 */
@Component({
  selector: 'ecms-wa-help-panel',
  imports: [TranslocoPipe, TuiIcon],
  template: `
    <div class="help" [id]="panelId()">
      <p class="intro">{{ 'whatsapp.help.intro' | transloco }}</p>
      <ol class="steps">
        @for (s of steps; track s; let i = $index) {
          <li><span class="n" aria-hidden="true">{{ i + 1 }}</span><span class="t">{{ 'whatsapp.help.' + s | transloco }}</span></li>
        }
      </ol>
      <p class="secrets"><tui-icon icon="@tui.lock-keyhole" /><span>{{ 'whatsapp.help.secrets' | transloco }}</span></p>
      <a class="guide" [href]="guideUrl()" target="_blank" rel="noopener">{{ 'whatsapp.help.guide' | transloco }}<tui-icon icon="@tui.external-link" /></a>
    </div>
  `,
  styles: `
    :host { display: block; }
    .help { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-4); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); }
    .intro { margin: 0; color: var(--ecms-text-2); line-height: 1.7; }
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); counter-reset: none; }
    .steps li { display: flex; align-items: flex-start; gap: var(--ecms-space-3); line-height: 1.7; }
    .n { flex: none; display: grid; place-items: center; inline-size: 24px; block-size: 24px; margin-block-start: 2px; border-radius: 50%;
      background: var(--ecms-ink); color: var(--ecms-on-ink); font: var(--ecms-font-caption); font-weight: 600; font-variant-numeric: tabular-nums; }
    .t { min-inline-size: 0; overflow-wrap: anywhere; }
    .secrets { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6;
      tui-icon { font-size: 16px; flex: none; margin-block-start: 2px; color: var(--ecms-ok); } }
    .guide { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; color: var(--ecms-link); font-weight: 500; text-decoration: none;
      min-block-size: 32px; tui-icon { font-size: 14px; } &:hover { text-decoration: underline; } }
    @media (max-width: 599.98px) { .guide { min-block-size: 44px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaHelpPanel {
  readonly guideUrl = input.required<string>();
  readonly panelId = input('wa-help');
  protected readonly steps = WA_HELP_STEPS;
}
