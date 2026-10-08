import { ChangeDetectionStrategy, Component } from '@angular/core';
import { provideTranslocoScope } from '@jsverse/transloco';
import { AdminPlaceholder } from '../admin-placeholder';

/** p1-0 placeholder of the CMS editor (W2): the `cms` translation scope is wired. */
@Component({
  selector: 'ecms-content-home-page',
  imports: [AdminPlaceholder],
  providers: [provideTranslocoScope('cms')],
  template: `<ecms-admin-placeholder titleKey="cms.title" icon="layout-template" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContentHomePage {}
