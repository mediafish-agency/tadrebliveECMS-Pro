import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiInputDate, TuiSegmented } from '@taiga-ui/kit';
import { LRN_TID, type L, type LrnRelease } from '@ecms/shared';
import { dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

export interface UnitDialogData {
  title: L;
  release: LrnRelease;
}
export interface UnitDialogResult {
  title: L;
  release: LrnRelease;
}

/** OWNER: L-W2. A unit's title (Arabic required) and its release (now / from a date; drip and session are P2). */
@Component({
  selector: 'ecms-learning-unit-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiCalendar, TuiDropdown, TuiInputDate, TuiLabel, TuiSegmented, TuiTextfield, BilingualText],
  styles: [LRN_FORM_STYLES],
  template: `
    <form ngNoForm class="dialog-form" (submit.prevent)="save()">
      <ecms-bilingual-text [label]="'learning.outline.unitTitle' | transloco" [value]="title()" [max]="200" [required]="true" path="unit.title"
                           [missing]="{ ar: touched() && !title().ar.trim(), en: false }" [testId]="TID.course.unitTitle" (valueChange)="title.set($event)" />
      <div class="field">
        <span class="field-label" id="lrn-unit-release">{{ 'learning.lesson.release' | transloco }}</span>
        <tui-segmented size="s" class="lrn-seg" aria-labelledby="lrn-unit-release" [activeItemIndex]="dated() ? 1 : 0" (activeItemIndexChange)="setDated($event === 1)">
          <button type="button">{{ 'learning.release.now' | transloco }}</button>
          <button type="button">{{ 'learning.release.date' | transloco }}</button>
        </tui-segmented>
      </div>
      @if (dated()) {
        <tui-textfield>
          <label tuiLabel for="lrn-unit-at">{{ 'learning.release.dateLabel' | transloco }}</label>
          <input tuiInputDate id="lrn-unit-at" name="at" [ngModel]="at()" (ngModelChange)="at.set($event)" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" [attr.data-testid]="TID.course.unitSave">{{ 'common.save' | transloco }}</button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UnitDialog {
  protected readonly ctx = dialogContext<UnitDialogData, UnitDialogResult>();
  protected readonly TID = LRN_TID;
  protected readonly title = signal<L>({ ...this.ctx.data.title });
  protected readonly at = signal<string | null>(this.ctx.data.release.type === 'date' ? this.ctx.data.release.at.slice(0, 10) : null);
  protected readonly dated = signal(this.ctx.data.release.type === 'date');
  protected readonly touched = signal(false);
  private readonly release = computed<LrnRelease>(() => (this.dated() && this.at() ? { type: 'date', at: this.at()! } : { type: 'now' }));

  protected setDated(on: boolean): void {
    this.dated.set(on);
    if (on && !this.at()) this.at.set(new Date().toISOString().slice(0, 10));
  }

  protected save(): void {
    this.touched.set(true);
    const t = this.title();
    if (!t.ar.trim()) return;
    this.ctx.close({ title: { ar: t.ar.trim(), en: t.en.trim() }, release: this.release() });
  }
}
