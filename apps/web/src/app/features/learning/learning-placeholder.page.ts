import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LRN_TID } from '@ecms/shared';
import { EmptyState } from '../../shared/ui/empty-state';
import { LEARNING_SCOPE } from './learning.scope';

/** OWNER: L-W2. p9-0's placeholder of `/learning` (reachable only while learning is available); W2 replaces it. */
@Component({
  selector: 'ecms-learning-placeholder',
  imports: [TranslocoPipe, EmptyState],
  providers: [LEARNING_SCOPE],
  template: `
    <div [attr.data-testid]="TID.placeholder">
      <ecms-empty-state icon="book-open-check" [title]="'learning.placeholder.title' | transloco" [message]="'learning.placeholder.message' | transloco" />
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningPlaceholderPage {
  protected readonly TID = LRN_TID;
}
