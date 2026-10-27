import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TuiChip } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { whatsappNumber, type FieldDef, type M2O } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, MoneyPipe, NumPipe, PhonePipe } from '../../core/i18n/pipes';
import { StatusBadge } from '../../shared/ui/status-badge';
import { UserAvatar } from '../../shared/ui/user-avatar';
import { DisplayFormats, type TextFormat } from '../display/display-formats';

const isM2O = (v: unknown): v is M2O => typeof v === 'object' && v !== null && 'display' in v;

/** One list cell rendered by field type. Free text and many2one names are <bdi class="trunc">: an Arabic name in the
 * English UI lines up with the column and truncates at its own logical end; a many2one to a user carries their avatar
 * (M2O.avatar) — lists, the phone cards (mobile-cards.ts renders through this cell) and read-only form fields. A field with a display format
 * (engine/display/display-formats.ts; `fmt` + the row's `record`) shows its words, then its reference left to right. */
@Component({
  selector: 'ecms-cell',
  imports: [TuiChip, TuiIcon, TranslocoPipe, StatusBadge, AppDatePipe, MoneyPipe, NumPipe, PhonePipe, UserAvatar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .num { font-variant-numeric: tabular-nums; }
    .neg { color: var(--ecms-bad); }
    .phone { display: inline-flex; align-items: center; gap: 6px; }
    .wa { position: relative; display: inline-grid; place-items: center; inline-size: 26px; block-size: 26px; border-radius: 50%; color: var(--ecms-ok);
      text-decoration: none; opacity: .75; transition: opacity var(--ecms-dur), background var(--ecms-dur); }
    /* phones: a 44px touch target around the small round icon */
    @media (max-width: 599.98px) { .wa::after { content: ''; position: absolute; inset: -9px; } }
    .wa:hover, .wa:focus-visible { opacity: 1; background: var(--ecms-ok-bg); outline: none; }
    .wa tui-icon { font-size: 17px; }
    .bool { font-size: 20px; vertical-align: middle; }
    .bool.on { color: var(--ecms-ok); }
    .bool.off { color: var(--ecms-border-strong); }
    .tags { display: inline-flex; gap: 4px; }
    .muted { color: var(--ecms-text-3); }
    .ref { color: var(--ecms-text-2); font-variant-numeric: tabular-nums; }
    .person { display: inline-flex; align-items: center; gap: 6px; max-inline-size: 100%; min-inline-size: 0; vertical-align: middle; }
  `,
  template: `
    @let v = value();
    @if (v === null || v === undefined || v === '') {
      <span class="muted" aria-hidden="true"></span>
    } @else if (shown(); as s) {
      <bdi class="trunc">{{ s.words }}</bdi>@if (s.ref) { · <bdi dir="ltr" class="ref">{{ s.ref }}</bdi> }
    } @else {
      @switch (def().type) {
        @case ('money') { <span class="num" [class.neg]="+v < 0">{{ $any(v) | money }}</span> }
        @case ('int') { <span class="num">{{ $any(v) | num }}</span> }
        @case ('decimal') { <span class="num">{{ $any(v) | num }}</span> }
        @case ('phone') {
          <span class="phone">
            <bdi dir="ltr">{{ $any(v) | phone }}</bdi>
            <a class="wa" [href]="'https://wa.me/' + wa()" target="_blank" rel="noopener" [attr.aria-label]="'engine.list.whatsapp' | transloco"
              (click.stop)="0"><tui-icon icon="@tui.message-circle" /></a>
          </span>
        }
        @case ('selection') { <ecms-status-badge [value]="$any(v)" [options]="def().options ?? []" /> }
        @case ('many2one') {
          <!-- a user (M2O.avatar: the change log, «سُجّل بواسطة»…): their «الصورة الشخصية» or initials before the name -->
          @if (person(); as p) { <span class="person"><ecms-user-avatar size="xs" [name]="p.name" [src]="p.src" /><bdi class="trunc">{{ p.name }}</bdi></span> }
          @else { <bdi class="trunc">{{ m2o() }}</bdi> }
        }
        @case ('bool') {
          <tui-icon class="bool" [class.on]="!!v" [class.off]="!v" [icon]="v ? '@tui.circle-check' : '@tui.minus'"
            role="img" [attr.aria-label]="(v ? 'common.yes' : 'common.no') | transloco" />
        }
        @case ('date') { <bdi class="num">{{ $any(v) | appDate }}</bdi> }
        @case ('datetime') { <bdi class="num">{{ $any(v) | appDate: 'datetime' }}</bdi> }
        @case ('time') { <bdi class="num">{{ $any(v) | appDate: 'time' }}</bdi> }
        @case ('tags') { <span class="tags">@for (t of tags(); track t) { <span tuiChip size="xxs" appearance="neutral">{{ t }}</span> }</span> }
        @case ('nid') { <bdi dir="ltr" class="num">{{ v }}</bdi> }
        @case ('email') { <bdi dir="ltr">{{ v }}</bdi> }
        @case ('json') { <span class="muted">…</span> }
        @default { <bdi class="trunc">{{ v }}</bdi> }
      }
    }
  `,
})
export class ListCell {
  readonly def = input.required<FieldDef>();
  readonly value = input<unknown>(null);
  /** the field's display format, if the model has one (DisplayFormats.text), and the row it reads for context */
  readonly fmt = input<TextFormat | null>(null);
  readonly record = input<Readonly<Record<string, unknown>> | null>(null);
  private i18n = inject(I18nService);
  private formats = inject(DisplayFormats);
  /** the format's words (null: none, or not translated yet → the value as the engine renders it) */
  protected readonly shown = computed(() => {
    const f = this.fmt();
    const v = this.value();
    const t = f && v !== null && v !== undefined && v !== '' ? f(v, this.record() ?? {}) : null;
    const words = this.formats.words(t);
    return words === null ? null : { words, ref: t!.ref ?? null };
  });
  protected readonly m2o = computed(() => {
    const v = this.value();
    return isM2O(v) ? v.display : v === null || v === undefined ? '' : String(v);
  });
  /** a many2one to a model with an avatar (users): {name, photo path} */
  protected readonly person = computed(() => {
    const v = this.value();
    return isM2O(v) && 'avatar' in v ? { name: v.display, src: v.avatar ?? null } : null;
  });
  protected readonly wa = computed(() => whatsappNumber(String(this.value() ?? '')));
  protected readonly tags = computed(() => {
    const v = this.value();
    const opts = this.def().options;
    const list = Array.isArray(v) ? v.map(String) : [];
    return opts ? list.map((x) => this.i18n.l(opts.find((o) => o.value === x)?.label) || x) : list;
  });
}
