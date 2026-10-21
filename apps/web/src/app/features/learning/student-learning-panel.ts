import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LRN_TID } from '@ecms/shared';
import { EmptyState } from '../../shared/ui/empty-state';
import { LEARNING_SCOPE } from './learning.scope';

/**
 * OWNER: L-W2. The student page's «التعلّم» tab (the form extension `learning`, features/form-extensions.ts): access
 * sources per course, progress, attempts, devices with reset, «بيانات الدخول إلى التعلّم» (issue / reset the PIN, shown
 * once, with the slip). p9-0's placeholder; W2 fills it from LEARNING_PATHS.student(recordId).
 */
@Component({
  selector: 'ecms-student-learning-panel',
  imports: [TranslocoPipe, EmptyState],
  providers: [LEARNING_SCOPE],
  template: `
    <div [attr.data-testid]="TID.studentTab.panel">
      <ecms-empty-state icon="book-open-check" [title]="'learning.studentTab.title' | transloco" [message]="'learning.studentTab.message' | transloco" />
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentLearningPanel {
  readonly recordId = input<number | null>(null);
  protected readonly TID = LRN_TID;
}
