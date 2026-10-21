import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LRN_TID } from '@ecms/shared';
import { LEARNING_SCOPE } from '../learning.scope';

/** OWNER: L-W2. p9-0's placeholder of the learning print pages. */
@Component({
  selector: 'ecms-learning-print-placeholder',
  imports: [TranslocoPipe],
  providers: [LEARNING_SCOPE],
  template: `<p [attr.data-testid]="TID.placeholder">{{ 'learning.print.message' | transloco }}</p>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningPrintPlaceholderPage {
  protected readonly TID = LRN_TID;
}
