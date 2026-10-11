import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';

/** OWNER: W6 (Phase 4). p4-0 placeholder of the portal's four pages (portal.routes.ts): W6 replaces each one. */
@Component({
  selector: 'ecms-portal-placeholder',
  imports: [TranslocoDirective],
  template: `<h1 class="title" *transloco="let t">{{ t('portal.title') }}</h1>`,
  styles: ':host { display: block; } .title { font: var(--ecms-font-heading); color: var(--ecms-text); }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalPlaceholderPage {
  /** 'home' | 'login' | 'student' | 'devices' (the route's data) */
  protected readonly page = inject(ActivatedRoute).snapshot.data['page'] as string;
}
