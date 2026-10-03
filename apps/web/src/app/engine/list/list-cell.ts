import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoPipe } from '@jsverse/transloco';
import { whatsappNumber, type FieldDef, type M2O } from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { AppDatePipe, MoneyPipe, NumPipe, PhonePipe } from '../../core/i18n/pipes';
import { StatusBadge } from '../../shared/ui/status-badge';

const isM2O = (v: unknown): v is M2O => typeof v === 'object' && v !== null && 'display' in v;

/** One list cell rendered by field type. */
@Component({
  selector: 'ecms-cell',
  imports: [MatIconModule, TranslocoPipe, StatusBadge, AppDatePipe, MoneyPipe, NumPipe, PhonePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .num { font-variant-numeric: tabular-nums; }
    .neg { color: var(--mat-sys-error); }
    .phone { display: inline-flex; align-items: center; gap: 6px; }
    .wa { display: inline-grid; place-items: center; inline-size: 26px; block-size: 26px; border-radius: 50%; color: #1a8f4c; text-decoration: none; }
    .wa:hover, .wa:focus-visible { background: color-mix(in srgb, #25d366 18%, transparent); outline: none; }
    .wa mat-icon { font-size: 18px; inline-size: 18px; block-size: 18px; }
    .bool { font-size: 20px; inline-size: 20px; block-size: 20px; vertical-align: middle; }
    .bool.on { color: var(--mat-sys-primary); }
    .bool.off { color: var(--mat-sys-outline); }
    .tag { display: inline-block; padding-inline: 8px; margin-inline-end: 4px; border-radius: 6px; font-size: 12px;
      background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface-variant); }
    .muted { color: var(--mat-sys-outline); }
  `,
  template: `
    @let v = value();
    @if (v === null || v === undefined || v === '') {
      <span class="muted" aria-hidden="true"></span>
    } @else {
      @switch (def().type) {
        @case ('money') { <span class="num" [class.neg]="+v < 0">{{ $any(v) | money }}</span> }
        @case ('int') { <span class="num">{{ $any(v) | num }}</span> }
        @case ('decimal') { <span class="num">{{ $any(v) | num }}</span> }
        @case ('phone') {
          <span class="phone">
            <bdi dir="ltr">{{ $any(v) | phone }}</bdi>
            <a class="wa" [href]="'https://wa.me/' + wa()" target="_blank" rel="noopener" [attr.aria-label]="'engine.list.whatsapp' | transloco"
              (click)="$event.stopPropagation()"><mat-icon>chat</mat-icon></a>
          </span>
        }
        @case ('selection') { <ecms-status-badge [value]="$any(v)" [options]="def().options ?? []" /> }
        @case ('many2one') { {{ m2o() }} }
        @case ('bool') {
          <mat-icon class="bool" [class.on]="!!v" [class.off]="!v" [attr.aria-label]="(v ? 'common.yes' : 'common.no') | transloco">{{ v ? 'check_circle' : 'remove' }}</mat-icon>
        }
        @case ('date') { <bdi class="num">{{ $any(v) | appDate }}</bdi> }
        @case ('datetime') { <bdi class="num">{{ $any(v) | appDate: 'datetime' }}</bdi> }
        @case ('time') { <bdi class="num">{{ $any(v) | appDate: 'time' }}</bdi> }
        @case ('tags') { @for (t of tags(); track t) { <span class="tag">{{ t }}</span> } }
        @case ('nid') { <bdi dir="ltr" class="num">{{ v }}</bdi> }
        @case ('email') { <bdi dir="ltr">{{ v }}</bdi> }
        @case ('json') { <span class="muted">…</span> }
        @default { {{ v }} }
      }
    }
  `,
})
export class ListCell {
  readonly def = input.required<FieldDef>();
  readonly value = input<unknown>(null);
  private i18n = inject(I18nService);
  protected readonly m2o = computed(() => {
    const v = this.value();
    return isM2O(v) ? v.display : v === null || v === undefined ? '' : String(v);
  });
  protected readonly wa = computed(() => whatsappNumber(String(this.value() ?? '')));
  protected readonly tags = computed(() => {
    const v = this.value();
    const opts = this.def().options;
    const list = Array.isArray(v) ? v.map(String) : [];
    return opts ? list.map((x) => this.i18n.l(opts.find((o) => o.value === x)?.label) || x) : list;
  });
}
