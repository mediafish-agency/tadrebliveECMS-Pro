import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { CENTER_SEO_LIMITS, WEEKDAYS_EG_ORDER, WEEKDAY_LABELS, type CenterOpeningHours } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { TimeInput } from '../../shared/ui/time-input';
import { newHoursRow } from './settings-model';

/**
 * SEO-B «مواعيد العمل بالتفصيل»: the center's opening hours as rows — the days (a toggle per day, the Egyptian week from
 * Saturday) and «من» / «إلى» on the 12-hour clock (TimeInput) — up to CENTER_SEO_LIMITS.openingHoursRows rows. They
 * feed the site's JSON-LD (openingHoursSpecification: Google's hours) and show to visitors when the free-text «مواعيد
 * العمل» is empty. The rows go out as they are; the settings form flags an incomplete one (`hours`).
 */
@Component({
  selector: 'ecms-hours-editor',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiIcon, TimeInput],
  template: `
    <div class="hours" data-testid="website-hours">
      <div class="head">
        <span class="title"><tui-icon icon="@tui.clock" aria-hidden="true" />{{ 'website.settings.hoursDetail' | transloco }}</span>
        <small>{{ 'website.settings.hoursDetailHint' | transloco }}</small>
      </div>
      @for (r of value(); track $index; let i = $index) {
        <div class="row" [attr.data-testid]="'website-hours-row-' + i">
          <div class="days" role="group" [attr.aria-label]="'website.settings.hoursDays' | transloco">
            @for (d of week; track d) {
              <button type="button" class="day" [class.on]="r.days.includes(d)" [attr.aria-pressed]="r.days.includes(d)" [disabled]="readonly()"
                      [attr.data-testid]="'website-hours-day-' + i + '-' + d" (click)="toggleDay(i, d)">{{ dayLabel(d) }}</button>
            }
          </div>
          <div class="times">
            <ecms-time-input [ngModel]="r.opens" (ngModelChange)="patch(i, { opens: $event ?? '' })" [disabled]="readonly()"
                             [label]="'website.settings.hoursFrom' | transloco" [testId]="'website-hours-opens-' + i" />
            <ecms-time-input [ngModel]="r.closes" (ngModelChange)="patch(i, { closes: $event ?? '' })" [disabled]="readonly()"
                             [label]="'website.settings.hoursTo' | transloco" [testId]="'website-hours-closes-' + i" />
            <button tuiIconButton type="button" appearance="secondary-destructive" size="s" iconStart="@tui.trash-2" [disabled]="readonly()"
                    [attr.data-testid]="'website-hours-remove-' + i" (click)="remove(i)">{{ 'website.settings.hoursRemove' | transloco }}</button>
          </div>
        </div>
      }
      @if (invalid()) { <p class="error" role="alert"><tui-icon icon="@tui.circle-alert" aria-hidden="true" />{{ 'website.settings.hoursInvalid' | transloco }}</p> }
      @if (!readonly() && value().length < max) {
        <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.plus" class="add" data-testid="website-hours-add" (click)="add()">
          {{ 'website.settings.hoursAdd' | transloco }}</button>
      }
    </div>
  `,
  styles: `
    .hours { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .head { display: flex; flex-direction: column; gap: 2px; }
    .title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
    .head small { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); padding: var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .days { display: flex; flex-wrap: wrap; gap: 4px; }
    .day { min-inline-size: 44px; min-block-size: 36px; padding-inline: 8px; border-radius: var(--ecms-radius-s); border: 1px solid var(--ecms-border);
      background: var(--ecms-surface); color: var(--ecms-text-2); font: var(--ecms-font-caption); font-weight: 600; cursor: pointer; }
    .day.on { background: var(--ecms-signal-soft); border-color: var(--ecms-signal); color: var(--ecms-signal-ink); }
    .day:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .day:disabled { cursor: default; opacity: .7; }
    .times { display: flex; align-items: center; gap: var(--ecms-space-2); flex: 1 1 320px; min-inline-size: 0; }
    .times ecms-time-input { flex: 1 1 140px; }
    .add { align-self: flex-start; }
    .error { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-bad); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HoursEditor {
  readonly value = input<CenterOpeningHours[]>([]);
  readonly readonly = input(false);
  readonly invalid = input(false);
  readonly valueChange = output<CenterOpeningHours[]>();

  private readonly i18n = inject(I18nService);
  protected readonly week = WEEKDAYS_EG_ORDER;
  protected readonly max = CENTER_SEO_LIMITS.openingHoursRows;

  protected dayLabel(d: number): string {
    const l = WEEKDAY_LABELS[d];
    return l ? l.short[this.i18n.lang()] : String(d);
  }

  private emit(rows: CenterOpeningHours[]): void {
    if (!this.readonly()) this.valueChange.emit(rows);
  }

  protected toggleDay(i: number, d: number): void {
    this.emit(this.value().map((r, j) => (j === i ? { ...r, days: r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d] } : r)));
  }

  protected patch(i: number, p: Partial<CenterOpeningHours>): void {
    this.emit(this.value().map((r, j) => (j === i ? { ...r, ...p } : r)));
  }

  protected add(): void {
    this.emit([...this.value(), newHoursRow(this.value())]);
  }

  protected remove(i: number): void {
    this.emit(this.value().filter((_, j) => j !== i));
  }
}
