import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { PageHeader } from '../../core/ui/page-header';
import { EmptyState } from '../../shared/ui/empty-state';

/** A console page waiting for its work package (p1-0): the title key and an icon, «قريبًا». */
@Component({
  selector: 'ecms-admin-placeholder',
  imports: [TranslocoPipe, PageHeader, EmptyState],
  template: `
    <section class="page" [attr.data-testid]="TID.admin.placeholder">
      <ecms-page-header [title]="titleKey() | transloco" [icon]="icon()" [pinnable]="false" />
      <ecms-empty-state [icon]="icon()" [title]="'common.comingSoonTitle' | transloco" [message]="'common.comingSoon' | transloco" />
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminPlaceholder {
  protected readonly TID = TID;
  readonly titleKey = input.required<string>();
  readonly icon = input('construction');
}
