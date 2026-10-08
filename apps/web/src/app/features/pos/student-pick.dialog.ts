import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { dialogContext } from '../../core/ui/dialogs';
import { RecordPicker, type PickedRecord } from '../students/record-picker';

/** «بحث بالاسم» for touch: the student picker (name or code, the first page offered at once); resolves with the id. */
@Component({
  selector: 'ecms-pos-student-pick',
  imports: [TranslocoDirective, RecordPicker],
  providers: [provideTranslocoScope('pos')],
  template: `
    <div class="pick" *transloco="let t; read: 'pos.scan'">
      <ecms-record-picker model="student" [fields]="['nameAr', 'nameEn', 'code', 'gradeId']" [label]="t('pickLabel')"
        [placeholder]="t('pickPlaceholder')" [hint]="t('pickHint')" [subtitle]="subtitle" [testid]="TID.pos.nameSearch + '-input'"
        (picked)="pick($event)" />
    </div>
  `,
  styles: `.pick { display: flex; flex-direction: column; gap: var(--ecms-space-3); min-block-size: 120px; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentPickDialog {
  protected readonly ctx = dialogContext<void, number>();
  protected readonly TID = TID;

  protected readonly subtitle = (r: PickedRecord): string | null => (typeof r['code'] === 'string' ? r['code'] : null);

  protected pick(r: PickedRecord | null) {
    if (r) this.ctx.close(r.id);
  }
}
