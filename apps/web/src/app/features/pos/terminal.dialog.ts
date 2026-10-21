import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiSegmented, TuiSwitch } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { RECEIPT_PAPERS, TID, toLatinDigits, type ReceiptPaper } from '@ecms/shared';
import { dialogContext } from '../../core/ui/dialogs';
import { TERMINAL_LIMITS, sanitizeTerminalSettings, type TerminalSettings } from '@ecms/client/pos/terminal-settings';

type NumberField = 'autoClearSec' | 'idleSec' | 'scanGapMs';

/**
 * «إعدادات الجهاز» of this reception PC (kept in its browser, terminal-settings.ts): the receipt paper of its printer,
 * the beep, auto print, the auto clear and idle times, the scanner's key gap. Resolves with the new settings (the page
 * stores them), null when cancelled. No <form> (NgForm would join the app's initial bundle, where @angular/forms lives);
 * the switches go through [ngModel], which Taiga's switch needs.
 */
@Component({
  selector: 'ecms-pos-terminal',
  imports: [FormsModule, TuiButton, TuiInput, TuiLabel, TuiSegmented, TuiSwitch, TuiTextfield, TranslocoDirective],
  providers: [provideTranslocoScope('pos')],
  template: `
    <div class="form" *transloco="let t; read: 'pos.terminal'" [attr.data-testid]="TID.pos.terminal.dialog">
      <p class="hint">{{ t('hint') }}</p>

      <fieldset class="field">
        <legend>{{ t('paper') }}</legend>
        <tui-segmented size="l" class="papers" [activeItemIndex]="paperIndex()" [attr.data-testid]="TID.pos.terminal.paper">
          @for (p of papers; track $index) {
            <button type="button" [attr.data-value]="p ?? 'center'" (click)="paper.set(p)"><bdi>{{ p ? t('papers.' + p) : t('paperCenter') }}</bdi></button>
          }
        </tui-segmented>
      </fieldset>

      <label tuiLabel class="switch">
        <input tuiSwitch type="checkbox" [ngModel]="beep()" [ngModelOptions]="{ standalone: true }" (ngModelChange)="beep.set($event)"
               [attr.data-testid]="TID.pos.terminal.beep" />
        {{ t('beep') }}
      </label>
      <label tuiLabel class="switch">
        <input tuiSwitch type="checkbox" [ngModel]="autoPrint()" [ngModelOptions]="{ standalone: true }" (ngModelChange)="autoPrint.set($event)"
               [attr.data-testid]="TID.pos.terminal.autoPrint" />
        {{ t('autoPrint') }}
      </label>
      <label tuiLabel class="switch">
        <input tuiSwitch type="checkbox" [ngModel]="autoFullscreen()" [ngModelOptions]="{ standalone: true }" (ngModelChange)="autoFullscreen.set($event)"
               [attr.data-testid]="TID.pos.terminal.autoFullscreen" />
        {{ t('autoFullscreen') }}
      </label>

      @for (f of numberFields; track f.key) {
        <tui-textfield>
          <label tuiLabel>{{ t(f.label) }}</label>
          <input tuiInput dir="ltr" inputmode="numeric" autocomplete="off" [value]="text()[f.key]"
                 (input)="setText(f.key, $any($event.target).value)" (keydown.enter)="save()" [attr.data-testid]="f.testId" />
        </tui-textfield>
        <small class="sub">{{ t('range', { min: limits[f.key][0], max: limits[f.key][1] }) }}@if (f.key !== 'scanGapMs') { · {{ t('zeroOff') }} }</small>
      }

      <div class="dialog-actions">
        <button tuiButton type="button" size="l" appearance="secondary" (click)="ctx.dismiss()">{{ t('cancel') }}</button>
        <button tuiButton type="button" size="l" appearance="primary" [attr.data-testid]="TID.pos.terminal.save" (click)="save()">{{ t('save') }}</button>
      </div>
    </div>
  `,
  styles: `
    .form { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .hint { margin: 0; color: var(--ecms-text-2); }
    .field { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    legend { font: var(--ecms-font-label); margin-block-end: var(--ecms-space-2); }
    .papers { inline-size: 100%; }
    .switch { display: flex; align-items: center; gap: var(--ecms-space-3); min-block-size: 56px; }
    .sub { margin-block-start: calc(-1 * var(--ecms-space-2)); color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .dialog-actions { display: flex; justify-content: flex-end; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TerminalDialog {
  protected readonly ctx = dialogContext<TerminalSettings, TerminalSettings>();
  protected readonly TID = TID;
  protected readonly limits = TERMINAL_LIMITS;
  protected readonly papers: readonly (ReceiptPaper | null)[] = [null, ...RECEIPT_PAPERS];
  protected readonly numberFields: readonly { key: NumberField; label: string; testId: string }[] = [
    { key: 'autoClearSec', label: 'autoClear', testId: TID.pos.terminal.autoClear },
    { key: 'idleSec', label: 'idle', testId: TID.pos.terminal.idle },
    { key: 'scanGapMs', label: 'scanGap', testId: TID.pos.terminal.scanGap },
  ];

  protected readonly paper = signal<ReceiptPaper | null>(this.ctx.data.paper);
  protected readonly beep = signal(this.ctx.data.beep);
  protected readonly autoPrint = signal(this.ctx.data.autoPrint);
  protected readonly autoFullscreen = signal(this.ctx.data.autoFullscreen);
  protected readonly text = signal<Record<NumberField, string>>({
    autoClearSec: String(this.ctx.data.autoClearSec), idleSec: String(this.ctx.data.idleSec), scanGapMs: String(this.ctx.data.scanGapMs),
  });

  protected paperIndex(): number {
    return this.papers.indexOf(this.paper());
  }

  protected setText(key: NumberField, value: string) {
    this.text.update((t) => ({ ...t, [key]: value }));
  }

  save(): void {
    const t = this.text();
    const num = (s: string) => toLatinDigits(s).trim();
    this.ctx.close(sanitizeTerminalSettings({
      paper: this.paper(), beep: this.beep(), autoPrint: this.autoPrint(), autoFullscreen: this.autoFullscreen(),
      autoClearSec: num(t.autoClearSec), idleSec: num(t.idleSec), scanGapMs: num(t.scanGapMs),
    }));
  }
}
