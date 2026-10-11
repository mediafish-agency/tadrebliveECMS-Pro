import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TID } from '@ecms/shared';

/**
 * OWNER: W7 (Phase 4). The student page's «البوابة» panel — a form extension (features/form-extensions.ts `portal`),
 * shown only while the portal is switched on and for portal:access. p4-0 placeholder: W7 builds it on
 * GET API.portalAdmin.student(id) (PortalStudentAccessDto) and the contacts / blocks / links / sessions routes.
 */
@Component({
  selector: 'ecms-student-portal-panel',
  template: `<div class="placeholder" [attr.data-testid]="TID.portalAdmin.panel"></div>`,
  styles: ':host { display: block; } .placeholder { min-block-size: 48px; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentPortalPanel {
  protected readonly TID = TID;
  /** the student's id (the form extension slot passes it) */
  readonly recordId = input.required<number>();
}
