import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LEARN_TID } from '@ecms/shared';
import { EmptyState } from '../../../shared/ui/empty-state';

/** OWNER: L-W3. p9-0's placeholder of `/portal/learn` (reachable only while the learner area is open); W3 replaces it. */
@Component({
  selector: 'ecms-learn-placeholder',
  imports: [TranslocoPipe, EmptyState],
  template: `
    <div [attr.data-testid]="TID.placeholder">
      <ecms-empty-state icon="book-open-check" [title]="'portal.learn.placeholder.title' | transloco" [message]="'portal.learn.placeholder.message' | transloco" />
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnPlaceholderPage {
  protected readonly TID = LEARN_TID;
}
