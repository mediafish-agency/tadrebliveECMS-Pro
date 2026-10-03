import { ChangeDetectionStrategy, Component, effect, inject, input } from '@angular/core';
import { provideTranslocoScope } from '@jsverse/transloco';
import { FormShell } from '../../engine/form/form-shell';
import { StudentFormState } from './student-form.state';
import { StudentHeader } from './student-header';
import { StudentTabs } from './student-tabs';

/**
 * Custom student form (FORM_OVERRIDES.student): engine form shell + header (avatar, code, status, stat buttons)
 * + tabs. Header and tabs are content of <ecms-form-shell>, so they share its FormStore.
 */
@Component({
  selector: 'ecms-student-form',
  imports: [FormShell, StudentHeader, StudentTabs],
  providers: [StudentFormState, provideTranslocoScope('students', 'payments')],
  template: `
    <ecms-form-shell model="student" [recordId]="recordId()">
      <ecms-student-header formHeader />
      <ecms-student-tabs />
    </ecms-form-shell>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentForm {
  private state = inject(StudentFormState);
  /** 'new' or the numeric id (passed by the engine's form host) */
  readonly recordId = input.required<string>();

  constructor() {
    effect(() => {
      const id = Number(this.recordId());
      this.state.studentId.set(Number.isInteger(id) && id > 0 ? id : null);
    });
  }
}
