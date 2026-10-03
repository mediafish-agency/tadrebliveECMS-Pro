import { ChangeDetectionStrategy, Component, effect, inject, input } from '@angular/core';
import { provideTranslocoScope } from '@jsverse/transloco';
import { FormShell } from '../../engine/form/form-shell';
import { GroupBody } from './group-body';
import { GroupFormState } from './group-form.state';
import { GroupHeader } from './group-header';

/** Custom group form (FORM_OVERRIDES.group): engine shell + header actions + sections with the schedule editor. */
@Component({
  selector: 'ecms-group-form',
  imports: [FormShell, GroupHeader, GroupBody],
  providers: [GroupFormState, provideTranslocoScope('groups')],
  template: `
    <ecms-form-shell model="group" [recordId]="recordId()">
      <ecms-group-header formHeader />
      <ecms-group-body />
    </ecms-form-shell>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupForm {
  private state = inject(GroupFormState);
  /** 'new' or the numeric id (passed by the engine's form host) */
  readonly recordId = input.required<string>();

  constructor() {
    effect(() => {
      const id = Number(this.recordId());
      this.state.groupId.set(Number.isInteger(id) && id > 0 ? id : null);
    });
  }
}
