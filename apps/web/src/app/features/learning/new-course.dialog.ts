import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { LRN_COURSE_LIMITS, LRN_TID, type L, type LrnCourseDto } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { LearningApi } from './learning-api';

export interface NewCourseData {
  /** a teacher-limited user creates their own course (the API sets the teacher) */
  pickTeacher: boolean;
}

/** OWNER: L-W2. «مقرر جديد»: the bilingual title (Arabic required) and, for center-wide staff, the teacher. */
@Component({
  selector: 'ecms-learning-new-course',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, BilingualText, M2oAutocomplete],
  template: `
    <form ngNoForm class="dialog-form" (submit.prevent)="create()">
      <ecms-bilingual-text [label]="'learning.courses.titleLabel' | transloco" [value]="title()" [max]="max" [required]="true" path="course.title"
                           [missing]="{ ar: touched() && !title().ar.trim(), en: false }" [testId]="TID.courses.createTitle" (valueChange)="title.set($event)" />
      @if (ctx.data.pickTeacher) {
        <ecms-m2o-autocomplete model="teacher" name="teacher" [label]="'learning.courses.teacher' | transloco" [hint]="'learning.courses.teacherHint' | transloco"
                               [ngModel]="teacherId()" (ngModelChange)="teacherId.set($event)" [testId]="TID.courses.createTeacher" />
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@tui.plus" [loading]="busy()" [attr.data-testid]="TID.courses.createSave">
          {{ 'learning.courses.create' | transloco }}
        </button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewCourseDialog {
  protected readonly ctx = dialogContext<NewCourseData, LrnCourseDto>();
  protected readonly TID = LRN_TID;
  protected readonly max = LRN_COURSE_LIMITS.titleMax;
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  protected readonly title = signal<L>({ ar: '', en: '' });
  protected readonly teacherId = signal<number | null>(null);
  protected readonly touched = signal(false);
  protected readonly busy = signal(false);
  private readonly valid = computed(() => !!this.title().ar.trim());

  protected async create(): Promise<void> {
    this.touched.set(true);
    if (!this.valid() || this.busy()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const t = this.title();
      // «في البوابة» by default: listing a course on the public site is an explicit choice (its settings)
      const c = await this.api.createCourse({ title: { ar: t.ar.trim(), en: t.en.trim() }, visibility: 'portal', ...(this.ctx.data.pickTeacher ? { teacherId: this.teacherId() } : {}) });
      this.ctx.close(c);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
