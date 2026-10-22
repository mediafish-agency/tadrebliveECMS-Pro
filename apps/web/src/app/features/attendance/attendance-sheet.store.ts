import { DestroyRef, Injectable, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AttendanceApi } from '@ecms/client/attendance/attendance-api';
import { AttendanceSheetState } from '@ecms/client/attendance/attendance-sheet.state';

export { STATUS_ORDER, type SaveState, type ScanResult } from '@ecms/client/attendance/attendance-sheet.state';

/**
 * State of one attendance sheet: marks per student, dirty tracking and a debounced (1 s) batched autosave
 * of the rows changed here (PUT /api/sessions/:id/attendance). Provided per sheet page; the logic lives in AttendanceSheetState.
 */
@Injectable()
export class AttendanceSheetStore extends AttendanceSheetState {
  constructor() {
    const auth = inject(AuthService);
    const toast = inject(Toast);
    const i18n = inject(I18nService);
    super({
      api: inject(AttendanceApi),
      currentUser: () => auth.user()?.id ?? null,
      onSaveFailed: (e) => toast.error(e),
      // one toast for the whole batch; the rows themselves say why and offer the fix
      onRejected: (_rejected, rows) => toast.error({
        message: i18n.t('attendance.sheet.rejected', { names: rows.map((r) => r.name).join(i18n.lang() === 'ar' ? '، ' : ', ') }),
      }),
      // scores the server refused (the statuses were saved): one toast, the boxes say why
      onMarksRejected: (_rejected, rows) => toast.error({
        message: i18n.t('attendance.marks.rejectedToast', { names: rows.map((r) => r.name).join(i18n.lang() === 'ar' ? '، ' : ', ') }),
      }),
      // another device (the reception, the self check-in) marked these students since the sheet was loaded
      onKept: (_kept, rows) => toast.info(i18n.t('attendance.sheet.kept', { names: rows.map((r) => r.name).join(i18n.lang() === 'ar' ? '، ' : ', ') })),
    });
    // leaving the page (navigation, logout, session expiry): send pending marks once and stop every timer
    inject(DestroyRef).onDestroy(() => this.dispose());
  }
}
