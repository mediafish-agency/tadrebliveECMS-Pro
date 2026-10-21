import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { provideTranslocoScope } from '@jsverse/transloco';
import { FormShell } from '../../engine/form/form-shell';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ExamHeader } from './exam-header';
import { ExamNew } from './exam-new';
import { ExamSheetView } from './exam-sheet';
import { ExamSheetStore } from './exam-sheet.store';

/**
 * The exam page (FORM_OVERRIDES.exam, `/m/exam/:id`): the engine shell (breadcrumbs, save / discard of the exam's own
 * fields, delete), the header (group, date, maximum, published state, the copies in other groups, «نشر النتائج») and the
 * sheet where scores are entered. `/m/exam/new` («+ جديد» on the exams list) picks the group, then the create dialog.
 */
@Component({
  selector: 'ecms-exam-form',
  imports: [FormShell, ExamHeader, ExamSheetView, ExamNew],
  providers: [ExamSheetStore, provideTranslocoScope('marks')],
  template: `
    @if (examId()) {
      <ecms-form-shell model="exam" [recordId]="recordId()">
        <ecms-exam-header formHeader />
        <ecms-exam-sheet />
      </ecms-form-shell>
    } @else {
      <ecms-exam-new />
    }
  `,
  styles: `
    :host { display: block; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExamForm {
  private sheet = inject(ExamSheetStore);
  private i18n = inject(I18nService);
  /** 'new' or the numeric id (passed by the engine's form host) */
  readonly recordId = input.required<string>();
  protected readonly examId = computed(() => {
    const id = Number(this.recordId());
    return Number.isInteger(id) && id > 0 ? id : null;
  });

  constructor() {
    // the route's exam, again when the UI language changes (names come in it; rows being edited are kept).
    // load() reads signals of its own: they must not re-run this.
    effect(() => {
      const id = this.examId();
      this.i18n.lang();
      if (id) untracked(() => void this.sheet.load(id));
    });
  }
}
