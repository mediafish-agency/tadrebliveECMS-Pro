import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { EmptyState } from '../../shared/ui/empty-state';
import { LEARNING_SCOPE } from './learning.scope';

/** OWNER: L-W2. (scaffold; replaced in W2) */
@Component({
  selector: 'ecms-learning-settings-page',
  imports: [TranslocoPipe, EmptyState],
  providers: [LEARNING_SCOPE],
  template: `<ecms-empty-state icon="book-open-check" [title]="'learning.title' | transloco" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningSettingsPage {}
