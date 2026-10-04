import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TuiBadge, TuiStatus } from '@taiga-ui/kit';
import type { SelectionOption } from '@ecms/shared';
import { LabelPipe } from '../../core/i18n/pipes';

/** registry option color → Taiga status appearance */
const APPEARANCE: Record<string, string> = { ok: 'positive', warn: 'warning', bad: 'negative', info: 'info', muted: 'neutral' };

/**
 * Status pill for a selection value (Taiga TuiBadge + TuiStatus: colored dot + label).
 * Color comes from the registry option (ok | warn | bad | info | muted). Projected content, when given,
 * replaces the automatic label: <ecms-status-badge [value]="s" [options]="opts">{{ custom }}</ecms-status-badge>
 */
@Component({
  selector: 'ecms-status-badge',
  imports: [TuiBadge, TuiStatus, LabelPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tone]': 'tone()', '[class.empty]': '!option() && !value()' },
  styles: `
    :host { display: inline-flex; max-inline-size: 100%; vertical-align: middle; }
    :host.empty { display: none; }
    [tuiBadge] { max-inline-size: 100%; font-weight: 500; }
    .text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .proj:empty { display: none; }
    [tuiBadge]:has(.proj:not(:empty)) .auto { display: none; }
  `,
  template: `
    <span tuiBadge tuiStatus size="m" [appearance]="appearance()">
      <span class="text auto">@if (option(); as o) { {{ o.label | l }} } @else { {{ value() }} }</span>
      <span class="text proj"><ng-content /></span>
    </span>
  `,
})
export class StatusBadge {
  readonly value = input<string | null>(null);
  readonly options = input<SelectionOption[]>([]);
  protected readonly option = computed(() => this.options().find((o) => o.value === this.value()) ?? null);
  protected readonly tone = computed(() => this.option()?.color ?? 'muted');
  protected readonly appearance = computed(() => APPEARANCE[this.tone()] ?? 'neutral');
}
