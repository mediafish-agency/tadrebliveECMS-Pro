import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { LRN_TID, type L, type LrnLessonKind } from '@ecms/shared';
import { dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from '../../shared/site-editor/bilingual-text';

export interface NewLessonData {
  kind: LrnLessonKind;
}

/** OWNER: L-W2. A new lesson's title (Arabic required); the lesson editor opens next. */
@Component({
  selector: 'ecms-learning-new-lesson',
  imports: [FormsModule, TranslocoPipe, TuiButton, BilingualText],
  template: `
    <form ngNoForm class="dialog-form" (submit.prevent)="save()">
      <ecms-bilingual-text [label]="'learning.lesson.title' | transloco" [value]="title()" [max]="200" [required]="true" path="lesson.title"
                           [missing]="{ ar: touched() && !title().ar.trim(), en: false }" [testId]="TID.course.lessonTitle" (valueChange)="title.set($event)" />
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@tui.plus" [attr.data-testid]="TID.course.lessonCreate">{{ 'learning.outline.createLesson' | transloco }}</button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewLessonDialog {
  protected readonly ctx = dialogContext<NewLessonData, L>();
  protected readonly TID = LRN_TID;
  protected readonly title = signal<L>({ ar: '', en: '' });
  protected readonly touched = signal(false);

  protected save(): void {
    this.touched.set(true);
    const t = this.title();
    if (t.ar.trim()) this.ctx.close({ ar: t.ar.trim(), en: t.en.trim() });
  }
}
