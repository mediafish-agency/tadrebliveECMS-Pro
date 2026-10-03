import { Injectable, computed, signal } from '@angular/core';
import type { Domain } from '@ecms/shared';

/** Shared state of one group form (provided by GroupForm): saved id + a version bumped after enroll / session generation. */
@Injectable()
export class GroupFormState {
  readonly groupId = signal<number | null>(null);
  readonly version = signal(0);

  readonly enrollmentDomain = computed<Domain | null>(() => (this.groupId() ? ['groupId', '=', this.groupId()!] : null));
  readonly upcomingSessionsDomain = computed<Domain | null>(() =>
    this.groupId() ? { and: [['groupId', '=', this.groupId()!], ['date', '>=', '$today']] } : null,
  );

  refresh() {
    this.version.update((v) => v + 1);
  }
}
