import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { SelectionOption } from '@ecms/shared';
import { LabelPipe } from '../../core/i18n/pipes';

/** Colored pill for a selection value (color from the registry option: ok | warn | bad | info | muted). */
@Component({
  selector: 'ecms-status-badge',
  imports: [LabelPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tone]': 'tone()', '[class.empty]': '!option() && !value()' },
  styles: `
    :host {
      --tone-bg: var(--mat-sys-surface-container-high); --tone-fg: var(--mat-sys-on-surface-variant);
      display: inline-flex; align-items: center; gap: 6px; max-inline-size: 100%;
      padding-block: 2px; padding-inline: 10px; border-radius: 999px;
      background: var(--tone-bg); color: var(--tone-fg);
      font-size: 12px; font-weight: 600; line-height: 20px; white-space: nowrap;
    }
    :host.empty { display: none; }
    :host::before { content: ''; inline-size: 6px; block-size: 6px; border-radius: 50%; background: currentColor; flex: none; }
    :host([data-tone='ok']) { --tone-bg: light-dark(#e3f4e8, #17351f); --tone-fg: light-dark(#1d6b35, #8fd6a3); }
    :host([data-tone='warn']) { --tone-bg: light-dark(#fff1d6, #3d2c0b); --tone-fg: light-dark(#8a5300, #f2c26b); }
    :host([data-tone='bad']) { --tone-bg: light-dark(#fde4e2, #401614); --tone-fg: light-dark(#b42318, #f4a29b); }
    :host([data-tone='info']) { --tone-bg: light-dark(#e2ecf9, #13283f); --tone-fg: light-dark(#1b4f8a, #9cc3ee); }
    :host([data-tone='muted']) { --tone-bg: var(--mat-sys-surface-container-high); --tone-fg: var(--mat-sys-on-surface-variant); }
    span { overflow: hidden; text-overflow: ellipsis; }
  `,
  template: `<span>@if (option(); as o) { {{ o.label | l }} } @else { {{ value() }} }</span><ng-content />`,
})
export class StatusBadge {
  readonly value = input<string | null>(null);
  readonly options = input<SelectionOption[]>([]);
  protected readonly option = computed(() => this.options().find((o) => o.value === this.value()) ?? null);
  protected readonly tone = computed(() => this.option()?.color ?? 'muted');
}
