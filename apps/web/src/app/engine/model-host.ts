import { ChangeDetectionStrategy, Component, type Type, computed, inject, input, resource } from '@angular/core';
import { NgComponentOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TuiButton, TuiLoader } from '@taiga-ui/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { AppContext } from '../core/context/app-context';
import { FORM_OVERRIDES } from '../features/views';
import { EmptyState } from '../shared/ui/empty-state';
import { resolveModel } from './domain/model-meta';
import { FormView } from './form/form-view';
import { unsavedChangesGuard } from './form/pending-changes';
import { ListView } from './list/list-view';

/**
 * Make sure the current route asks before leaving a form with unsaved edits.
 * (Route config lives in app.routes.ts; until it declares `canDeactivate: [unsavedChangesGuard]` the host adds it.)
 */
function ensureUnsavedGuard(route: ActivatedRoute): void {
  const cfg = route.routeConfig;
  if (cfg && !cfg.canDeactivate?.includes(unsavedChangesGuard)) cfg.canDeactivate = [...(cfg.canDeactivate ?? []), unsavedChangesGuard];
}

/** 404 / lazy-loading states sit on the page canvas like the pages they stand in for. */
const HOST_STYLES = `
  :host { display: block; }
  ecms-empty-state { min-block-size: calc(100dvh - var(--ecms-topbar-h)); justify-content: center; }
  .loading { display: grid; place-items: center; min-block-size: calc(100dvh - var(--ecms-topbar-h)); }
`;

/** OWNER: F2. Route host for /m/:model — renders <ecms-list-view [model]> (404 state for unknown models). */
@Component({
  selector: 'ecms-model-list-host',
  imports: [RouterLink, TuiButton, TranslocoDirective, EmptyState, ListView],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: HOST_STYLES,
  template: `
    @if (known()) {
      @for (m of [model()]; track m) {
        <ecms-list-view [model]="m" />
      }
    } @else {
      <ng-container *transloco="let t">
        <ecms-empty-state icon="travel_explore" [title]="t('engine.notFound.title')" [message]="t('engine.notFound.message')">
          <a tuiButton appearance="secondary" iconStart="@font.home" routerLink="/">{{ t('engine.notFound.home') }}</a>
        </ecms-empty-state>
      </ng-container>
    }
  `,
})
export class ModelListHost {
  readonly model = input.required<string>();
  private ctx = inject(AppContext);
  protected readonly known = computed(() => !!resolveModel(this.model(), this.ctx));
}

/** OWNER: F2. Route host for /m/:model/:id ('new' | id) — FORM_OVERRIDES[model] or generic <ecms-form-view>. */
@Component({
  selector: 'ecms-model-form-host',
  imports: [NgComponentOutlet, RouterLink, TuiButton, TuiLoader, TranslocoDirective, EmptyState, FormView],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: HOST_STYLES,
  template: `
    @if (!known()) {
      <ng-container *transloco="let t">
        <ecms-empty-state icon="travel_explore" [title]="t('engine.notFound.title')" [message]="t('engine.notFound.message')">
          <a tuiButton appearance="secondary" iconStart="@font.home" routerLink="/">{{ t('engine.notFound.home') }}</a>
        </ecms-empty-state>
      </ng-container>
    } @else if (hasOverride()) {
      @if (override.value(); as cmp) {
        <ng-container *ngComponentOutlet="cmp; inputs: { recordId: id() }" />
      } @else if (override.error()) {
        <ecms-form-view [model]="model()" [recordId]="id()" />
      } @else {
        <div class="loading"><tui-loader size="l" /></div>
      }
    } @else {
      @for (m of [model()]; track m) {
        <ecms-form-view [model]="m" [recordId]="id()" />
      }
    }
  `,
})
export class ModelFormHost {
  readonly model = input.required<string>();
  readonly id = input.required<string>();
  private ctx = inject(AppContext);

  protected readonly known = computed(() => !!resolveModel(this.model(), this.ctx));
  protected readonly hasOverride = computed(() => Object.prototype.hasOwnProperty.call(FORM_OVERRIDES, this.model()));
  protected readonly override = resource<Type<unknown> | undefined, string | undefined>({
    params: () => (this.hasOverride() ? this.model() : undefined),
    loader: ({ params }) => FORM_OVERRIDES[params]!(),
  });

  constructor() {
    ensureUnsavedGuard(inject(ActivatedRoute));
  }
}
