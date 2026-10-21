import { DestroyRef, Injectable, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ExamSheetState } from './exam-sheet.state';
import { ExamsApi } from './exams-api';

/** One exam sheet per page (provided by ExamForm); the logic lives in ExamSheetState. */
@Injectable()
export class ExamSheetStore extends ExamSheetState {
  constructor() {
    const auth = inject(AuthService);
    const toast = inject(Toast);
    const i18n = inject(I18nService);
    super({
      api: inject(ExamsApi),
      currentUser: () => auth.user()?.id ?? null,
      onSaveFailed: (e) => toast.error(e),
      // one toast for the whole batch; the rows themselves say why
      onRejected: (rejected) => toast.error({ message: i18n.t('marks.exam.sheet.rejectedToast', { n: rejected.length }) }),
    });
    // leaving the page (navigation, sign-out): send pending rows once and stop every timer
    inject(DestroyRef).onDestroy(() => this.dispose());
  }
}
