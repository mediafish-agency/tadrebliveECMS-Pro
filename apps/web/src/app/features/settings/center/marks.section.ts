import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiError, TuiIcon, TuiLabel, TuiNumberFormat, TuiTextfield } from '@taiga-ui/core';
import { TuiInputNumber, TuiSwitch } from '@taiga-ui/kit';
import { MARKS_LIMITS, MARK_RATINGS, TID, type CenterSettings } from '@ecms/shared';
import { formState } from '../../../core/forms/form-state';
import { LabelPipe, NumPipe } from '../../../core/i18n/pipes';
import { CenterSectionBase } from './center-section.base';
import { SettingsSection } from './settings-section';

/**
 * A default maximum, as the API and the database take it: above 0, at most MARKS_LIMITS.maxScoreMax, 2 decimals (the
 * field formats to 2 decimals, so 0.01 is the smallest it can hold).
 */
export const MARK_MAX_MIN = 0.01;
const maxCtrl = (fb: NonNullableFormBuilder) =>
  fb.control<number | null>(MARKS_LIMITS.defaultMax, [Validators.required, Validators.min(MARK_MAX_MIN), Validators.max(MARKS_LIMITS.maxScoreMax)]);

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    marksRecitationEnabled: [true],
    marksHomeworkEnabled: [true],
    marksRecitationMax: maxCtrl(fb),
    marksHomeworkMax: maxCtrl(fb),
  });
type MarksForm = ReturnType<typeof buildForm>;

/**
 * /settings/center/marks — «الدرجات»: the two score boxes of the attendance sheet (switch either off) and the maximum a
 * new mark gets (a mark keeps the maximum it was saved with), with the rating scale for reference.
 */
@Component({
  selector: 'ecms-marks-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiError, TuiIcon, TuiLabel, TuiNumberFormat, TuiTextfield, TuiInputNumber, TuiSwitch, LabelPipe, NumPipe, SettingsSection],
  template: `
    <ecms-settings-section icon="graduation-cap" [title]="'settings.center.sections.marks' | transloco" [hint]="'settings.center.hints.marks' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="marks" [formGroup]="form" (ngSubmit)="save()" [attr.data-testid]="TID.marks.settings.section">
        @for (m of kinds; track m.key) {
          <section class="kind" [class.off]="!form.controls[m.enabled].value" [attr.data-testid]="TID.marks.settings.kind(m.key)">
            <label class="switch-row">
              <input tuiSwitch type="checkbox" [formControlName]="m.enabled" [attr.data-testid]="m.enabledTid" />
              <span class="switch-text">
                <strong>{{ 'settings.center.marks.' + m.key + 'Enabled' | transloco }}</strong>
                <small>{{ 'settings.center.marks.' + m.key + 'Hint' | transloco }}</small>
              </span>
            </label>
            <div class="field" [attr.data-testid]="TID.settings.field(m.max)">
              <tui-textfield>
                <label tuiLabel>{{ 'settings.center.marks.max' | transloco }}</label>
                <input tuiInputNumber [formControlName]="m.max" [min]="minMax" [max]="limit" [tuiNumberFormat]="{ precision: 2 }"
                       [attr.data-testid]="m.maxTid" />
              </tui-textfield>
              <tui-error [formControlName]="m.max" />
            </div>
          </section>
        }

        <p class="note"><tui-icon icon="@tui.info" /><span>{{ 'settings.center.marks.note' | transloco }}</span></p>

        <figure class="ratings" [attr.data-testid]="TID.marks.settings.ratings">
          <figcaption>{{ 'settings.center.marks.ratings' | transloco }}</figcaption>
          <table>
            <thead><tr><th scope="col">{{ 'settings.center.marks.ratingCol' | transloco }}</th><th scope="col">{{ 'settings.center.marks.rangeCol' | transloco }}</th></tr></thead>
            <tbody>
              @for (r of ratings; track r.key; let i = $index) {
                <tr [attr.data-tone]="r.color">
                  <td><span class="dot" aria-hidden="true"></span>{{ r.label | l }}</td>
                  <td>
                    @if (i === 0) {
                      {{ 'settings.center.marks.rangeTop' | transloco: { min: (r.min | num: 0 : 'percent') } }}
                    } @else if (r.min > 0) {
                      {{ 'settings.center.marks.rangeMid' | transloco: { min: (r.min | num: 0 : 'percent'), max: (ratings[i - 1].min | num: 0 : 'percent') } }}
                    } @else {
                      {{ 'settings.center.marks.rangeBottom' | transloco: { max: (ratings[i - 1].min | num: 0 : 'percent') } }}
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </figure>
      </form>
    </ecms-settings-section>
  `,
  styles: `
    .marks { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .kind {
      display: grid; grid-template-columns: minmax(0, 1fr) 12rem; align-items: center; gap: var(--ecms-space-3) var(--ecms-space-5);
      padding-block-end: var(--ecms-space-4); border-block-end: 1px solid var(--ecms-border);
      &.off .field { opacity: .6; }
    }
    .switch-row { display: inline-flex; align-items: center; gap: 12px; cursor: pointer; }
    .switch-text { display: flex; flex-direction: column; gap: 2px; small { color: var(--ecms-text-3); font: var(--ecms-font-caption); } }
    .note { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); font-size: 13px;
      tui-icon { flex: none; font-size: 18px; color: var(--ecms-info); } }
    .ratings { margin: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); max-inline-size: 28rem; }
    figcaption { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    table { border-collapse: collapse; inline-size: 100%; font-size: 14px; }
    th { text-align: start; font: var(--ecms-font-label); color: var(--ecms-text-2); padding: 6px var(--ecms-space-3); border-block-end: 1px solid var(--ecms-border); }
    td { padding: 8px var(--ecms-space-3); border-block-end: 1px solid var(--ecms-border); font-variant-numeric: tabular-nums; }
    tr { --c: var(--ecms-text-3); }
    tr[data-tone='ok'] { --c: var(--ecms-ok); }
    tr[data-tone='info'] { --c: var(--ecms-info); }
    tr[data-tone='warn'] { --c: var(--ecms-warn); }
    tr[data-tone='bad'] { --c: var(--ecms-bad); }
    .dot { display: inline-block; inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--c); margin-inline-end: var(--ecms-space-2); }
    @media (max-width: 599.98px) { .kind { grid-template-columns: minmax(0, 1fr); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarksSection extends CenterSectionBase<MarksForm> {
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  protected readonly limit = MARKS_LIMITS.maxScoreMax;
  protected readonly minMax = MARK_MAX_MIN;
  protected readonly ratings = MARK_RATINGS;
  protected readonly kinds = [
    { key: 'recitation', enabled: 'marksRecitationEnabled', max: 'marksRecitationMax', enabledTid: TID.marks.settings.recitationEnabled, maxTid: TID.marks.settings.recitationMax },
    { key: 'homework', enabled: 'marksHomeworkEnabled', max: 'marksHomeworkMax', enabledTid: TID.marks.settings.homeworkEnabled, maxTid: TID.marks.settings.homeworkMax },
  ] as const;

  protected fromSettings(s: CenterSettings) {
    return {
      marksRecitationEnabled: s.marksRecitationEnabled ?? true, marksHomeworkEnabled: s.marksHomeworkEnabled ?? true,
      marksRecitationMax: s.marksRecitationMax ?? MARKS_LIMITS.defaultMax, marksHomeworkMax: s.marksHomeworkMax ?? MARKS_LIMITS.defaultMax,
    };
  }

  protected toPatch(v: ReturnType<MarksForm['getRawValue']>): Partial<CenterSettings> {
    return {
      marksRecitationEnabled: v.marksRecitationEnabled, marksHomeworkEnabled: v.marksHomeworkEnabled,
      marksRecitationMax: v.marksRecitationMax ?? MARKS_LIMITS.defaultMax, marksHomeworkMax: v.marksHomeworkMax ?? MARKS_LIMITS.defaultMax,
    };
  }
}
