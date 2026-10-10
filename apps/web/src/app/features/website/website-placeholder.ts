import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { PageHeader } from '../../core/ui/page-header';
import { EmptyState } from '../../shared/ui/empty-state';

/** The builder's page until W5 lands (p3-0): the title and «قريبًا». */
@Component({
  selector: 'ecms-website-placeholder',
  imports: [TranslocoPipe, PageHeader, EmptyState],
  providers: [provideTranslocoScope('website')],
  template: `
    <section class="page" [attr.data-testid]="TID.website.status">
      <ecms-page-header [title]="'website.title' | transloco" icon="globe" [pinnable]="false" />
      <ecms-empty-state icon="globe" [title]="'common.comingSoonTitle' | transloco" [message]="'common.comingSoon' | transloco" />
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebsitePlaceholder {
  protected readonly TID = TID;
}
